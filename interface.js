// Interface de la carte (spec 0012, maquette « Carte électorale ») : les listes de choix deviennent
// des boutons (segments, options), sans changer la logique de carte.js, qui garde les
// <select> comme seule source de vérité. Chaque bouton écrit dans sa liste et déclenche son
// événement « change » ; toute écriture de carte.js dans la liste redessine les boutons.
// Script classique, aucune dépendance.
"use strict";
const MESURE_DEMANDEE = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("indicateur");

// Libellé « Participation (% des inscrits) » : texte principal et précision entre parenthèses
function decouperLibelle(texte) {
  const m = /^(.*?)\s*\(([^()]*)\)$/.exec(texte);
  if (m) return { texte: m[1], precision: m[2] };
  const annee = /^(.*\S)\s+(\d{4})$/.exec(texte);
  return annee ? { texte: annee[1], precision: annee[2] } : { texte, precision: "" };
}

// Segments trop longs pour une ligne : libellé court à l'écran, libellé complet pour les lecteurs
// d'écran et au survol (échelle sur une ligne, spec 0017, critère 4)
const LIBELLES_COURTS = { "Département": "Dép.", "Bureau de vote": "Bureau", Circonscription: "Circ." };

// Un seul redessin par tâche, quelles que soient les écritures qui le demandent
function planifierRedessin(dessiner) {
  let prevu = false;
  return () => {
    if (prevu) return;
    prevu = true;
    queueMicrotask(() => {
      prevu = false;
      dessiner();
    });
  };
}

// Résumé des réglages dans l'en-tête du panneau (visible quand il est replié, sur téléphone)
function majResume() {
  const zone = document.getElementById("resume-reglages");
  if (!zone) return;
  const texte = (id) => {
    const s = document.getElementById(id);
    return s && !s.hidden && s.selectedIndex >= 0 ? decouperLibelle(s.options[s.selectedIndex].textContent).texte : "";
  };
  const election = document.getElementById("choix-election");
  const nomElection = election?.selectedIndex >= 0 ? election.options[election.selectedIndex].textContent : "";
  zone.textContent = [nomElection, texte("choix-tour"), texte("choix-indicateur")].filter(Boolean).join(", ");
}

function segmenter(select, forme) {
  const groupe = document.createElement("div");
  groupe.className = `segments segments-${forme}`;
  groupe.setAttribute("role", "group");
  const etiquette = document.querySelector(`label[for="${select.id}"]`);
  if (etiquette?.id) groupe.setAttribute("aria-labelledby", etiquette.id);
  // L'aide liée à la liste (« le choix du tour ne s'applique pas ») suit les boutons
  if (select.getAttribute("aria-describedby")) groupe.setAttribute("aria-describedby", select.getAttribute("aria-describedby"));
  select.after(groupe);

  const planifier = planifierRedessin(dessiner);

  function dessiner() {
    const options = [...select.options];
    select.classList.add("remplace-actif");
    groupe.hidden = select.hidden || !options.length;
    if (groupe.hidden) {
      majResume();
      return groupe.replaceChildren();
    }
    const focus = groupe.contains(document.activeElement) ? document.activeElement.dataset.valeur : null;
    groupe.replaceChildren(
      ...options.map((o) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = forme === "options" ? "option" : "segment";
        b.dataset.valeur = o.value;
        // Liste désactivée (la mesure compare les deux tours) : aucun bouton enfoncé
        const actif = o.value === select.value && !select.disabled;
        b.setAttribute("aria-pressed", String(actif));
        b.disabled = select.disabled || o.disabled;
        const { texte, precision } = decouperLibelle(o.textContent);
        const principal = document.createElement("span");
        principal.className = "segment-texte";
        principal.textContent = (forme === "segments" && LIBELLES_COURTS[texte]) || texte;
        b.append(principal);
        // Libellé abrégé ou précision : le libellé complet pour les lecteurs d'écran
        // (« Participation (% des inscrits) ») ; au survol s'il n'est pas tout entier à l'écran.
        // Une précision longue (« 2nd s'il a eu lieu, sinon 1er ») n'est pas affichée sur un segment.
        const abrege = principal.textContent !== texte;
        const precisionVisible = Boolean(precision) && !(forme === "segments" && precision.length > 12);
        // Le nom commence par le texte visible (WCAG 2.5.3) : « Dép. (Département) »
        if (abrege) b.setAttribute("aria-label", `${principal.textContent} (${o.textContent})`);
        else if (precision) b.setAttribute("aria-label", o.textContent);
        if (abrege || (precision && !precisionVisible)) b.title = o.textContent;
        if (precisionVisible) {
          const p = document.createElement("span");
          p.className = "tag";
          p.textContent = precision;
          b.append(p);
        }
        b.addEventListener("click", () => ecrireChoix(select, o.value));
        return b;
      }),
    );
    if (focus != null) groupe.querySelector(`[data-valeur="${CSS.escape(focus)}"]`)?.focus();
    // L'explication d'une liste désactivée s'affiche au survol, sans décaler les réglages
    const aide = document.getElementById(select.getAttribute("aria-describedby") ?? "");
    groupe.title = select.disabled && aide ? aide.textContent : "";
    majResume();
  }

  surveiller(select, planifier);
  dessiner();
}

// carte.js écrit `value` sans événement (synchroniserChoix) : l'écriture redessine aussi. Plusieurs
// affichages peuvent suivre une même liste (panneau déplié et barre d'icônes) : la propriété
// `value` n'est redéfinie qu'une fois, chaque écriture prévient tous les abonnés.
const abonnes = new WeakMap();
function surveiller(select, planifier) {
  if (!abonnes.has(select)) {
    const liste = [];
    abonnes.set(select, liste);
    const valeur = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
    Object.defineProperty(select, "value", {
      configurable: true,
      get() {
        return valeur.get.call(this);
      },
      set(v) {
        valeur.set.call(this, v);
        for (const f of liste) f();
      },
    });
  }
  abonnes.get(select).push(planifier);
  select.addEventListener("change", planifier);
  new MutationObserver(planifier).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "disabled"] });
}

// --- Exploration réduite en barre d'icônes (spec 0017, critère 7)
// Module chargé à la demande (exploration_rail.js), hors première vue : au premier repli du panneau
// sur grand écran, ou d'office quand il s'ouvre réduit (1 024 px de large ou moins).
function ecrireChoix(select, valeur) {
  if (select.value === valeur) return;
  select.value = valeur;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

let railCharge = null;
function brancherRail() {
  const replier = document.querySelector(".panneau-reglages button.replier");
  if (!replier) return;
  const grandEcran = window.matchMedia("(min-width: 900px)");
  const charger = () => {
    if (railCharge || replier.getAttribute("aria-expanded") !== "false" || !grandEcran.matches) return;
    railCharge = import("./exploration_rail.js?v=a98af946ce")
      .then((m) => m.installer({ surveiller, planifierRedessin, ecrireChoix, LIBELLES_COURTS }))
      // Le panneau passe à la largeur de la barre : la carte recalcule ses marges (carte.js)
      .then(() => window.dispatchEvent(new Event("resize")))
      .catch((erreur) => {
        railCharge = null; // le panneau replié garde son en-tête ; un nouveau repli réessaiera
        console.error(erreur);
      });
  };
  new MutationObserver(charger).observe(replier, { attributes: true, attributeFilter: ["aria-expanded"] });
  grandEcran.addEventListener("change", charger);
  charger();
}

// Volet du téléphone (spec 0026), chargé à la demande
let volet = null;
function brancherVolet() {
  const tel = window.matchMedia("(max-width: 899.98px) and (min-height: 480px)");
  const charger = () => {
    if (volet || !tel.matches || !document.querySelector(".scene")) return;
    volet = import("./exploration_telephone.js?v=a98af946ce")
      .then((m) => m.installer({ surveiller, planifierRedessin, ecrireChoix, LIBELLES_COURTS, decouperLibelle }))
      .then(() => window.dispatchEvent(new Event("resize")))
      .catch((e) => {
        volet = null;
        console.error(e);
      });
  };
  tel.addEventListener("change", charger);
  charger();
}

// Élections classées par année, la plus récente en tête (spec 0017, critère 5) : année et dates
// viennent des attributs data-annee et data-dates des options (carte.js)
function grouperParAnnee(options) {
  const groupes = new Map();
  for (const o of [...options].reverse()) {
    const annee = o.dataset.annee || "";
    if (!groupes.has(annee)) groupes.set(annee, []);
    groupes.get(annee).push(o);
  }
  return [...groupes].sort(([a], [b]) => b.localeCompare(a));
}

// Liste déroulante des élections : bouton « Élection : … » et liste d'options (motif ARIA de la
// liste déroulante à sélection unique). Flèches, Début et Fin pour parcourir, Entrée ou Espace pour
// choisir, Échap pour fermer ; le focus revient au bouton.
function derouler(select) {
  const etiquette = document.querySelector(`label[for="${select.id}"]`);
  const bouton = document.createElement("button");
  bouton.type = "button";
  bouton.className = "deroulant";
  bouton.id = `${select.id}-bouton`;
  bouton.setAttribute("aria-haspopup", "listbox");
  bouton.setAttribute("aria-expanded", "false");
  const valeur = document.createElement("span");
  valeur.id = `${select.id}-valeur`;
  valeur.className = "deroulant-valeur";
  bouton.setAttribute("aria-labelledby", `${etiquette.id} ${valeur.id}`);
  bouton.append(valeur);
  const liste = document.createElement("div");
  liste.id = `${select.id}-liste`;
  liste.className = "liste-deroulante";
  liste.setAttribute("role", "listbox");
  liste.setAttribute("aria-labelledby", etiquette.id);
  liste.tabIndex = -1;
  liste.hidden = true;
  bouton.setAttribute("aria-controls", liste.id);
  select.classList.add("remplace-actif");
  select.after(bouton, liste);

  const options = () => [...liste.querySelectorAll('[role="option"]')];
  const activer = (option) => {
    for (const o of options()) o.classList.toggle("active", o === option);
    if (!option) return;
    liste.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  };
  const fermer = (rendreFocus) => {
    if (liste.hidden) return;
    liste.hidden = true;
    bouton.setAttribute("aria-expanded", "false");
    if (rendreFocus) bouton.focus();
  };
  const choisir = (option) => {
    fermer(true);
    if (!option || select.value === option.dataset.valeur) return;
    select.value = option.dataset.valeur;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };

  function dessiner() {
    // Élection changée hors de la liste (adresse, carte.js) : la liste se ferme, rien n'y reste actif
    fermer(liste.contains(document.activeElement));
    liste.removeAttribute("aria-activedescendant");
    const choisie = select.options[select.selectedIndex];
    valeur.textContent = choisie?.textContent ?? "";
    bouton.disabled = select.disabled || !select.options.length;
    liste.replaceChildren(
      ...grouperParAnnee(select.options).map(([annee, membres]) => {
        const groupe = document.createElement("div");
        groupe.setAttribute("role", "group");
        const titre = document.createElement("p");
        titre.className = "annee-liste";
        titre.id = `${liste.id}-${annee || "autres"}`;
        titre.textContent = annee || "Autres";
        groupe.setAttribute("aria-labelledby", titre.id);
        groupe.append(
          titre,
          ...membres.map((o) => {
            const ligne = document.createElement("div");
            ligne.setAttribute("role", "option");
            ligne.id = `${liste.id}-${o.index}`;
            ligne.dataset.valeur = o.value;
            ligne.setAttribute("aria-selected", String(o.value === select.value));
            const nom = document.createElement("span");
            nom.textContent = o.textContent;
            ligne.append(nom);
            if (o.dataset.dates) {
              const dates = document.createElement("span");
              dates.className = "tag";
              dates.textContent = o.dataset.dates;
              ligne.append(dates);
            }
            ligne.addEventListener("click", () => choisir(ligne));
            return ligne;
          }),
        );
        return groupe;
      }),
    );
    majResume();
  }

  // Le focusout de la liste la ferme avant le clic sur le bouton (Safari ne donne pas le focus au
  // bouton) : l'état d'avant le clic décide d'ouvrir ou de fermer
  let ouverteAvantClic = false;
  bouton.addEventListener("pointerdown", () => {
    ouverteAvantClic = !liste.hidden;
  });
  bouton.addEventListener("click", () => {
    if (ouverteAvantClic || !liste.hidden) {
      ouverteAvantClic = false;
      return fermer(true);
    }
    liste.hidden = false;
    bouton.setAttribute("aria-expanded", "true");
    activer(options().find((o) => o.getAttribute("aria-selected") === "true") ?? options()[0]);
    liste.focus();
  });
  liste.addEventListener("keydown", (e) => {
    const toutes = options();
    const i = toutes.findIndex((o) => o.classList.contains("active"));
    const aller = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: toutes.length - 1 }[e.key];
    if (aller !== undefined) {
      e.preventDefault();
      activer(toutes[Math.max(0, Math.min(toutes.length - 1, aller))]);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choisir(toutes[i]);
    } else if (e.key === "Escape") {
      // Échap ferme la liste seulement : ni l'infobulle ni la commune choisie (carte.js)
      e.preventDefault();
      e.stopPropagation();
      fermer(true);
    } else if (e.key === "Tab") {
      fermer(false);
    }
  });
  liste.addEventListener("focusout", (e) => {
    if (!liste.contains(e.relatedTarget) && e.relatedTarget !== bouton) fermer(false);
  });
  document.addEventListener("click", (e) => {
    if (!liste.hidden && !liste.contains(e.target) && !bouton.contains(e.target)) fermer(false);
  });

  surveiller(select, planifierRedessin(dessiner));
  dessiner();
}

// --- Légende compacte (maquette) : rampe des classes, seuils aux jonctions, motifs à part
// Décor tiré de la liste de la légende, qui reste le texte de référence (dans « Détail »).
function dessinerRampe() {
  const zone = document.getElementById("legende-rampe");
  const liste = document.getElementById("legende-classes");
  if (!zone || !liste) return;
  const entrees = [...liste.children].map((li) => {
    const p = li.querySelector(".pastille");
    const motif = ["hachures", "points", "egalite"].find((m) => p?.classList.contains(m));
    // Rapport de force : le groupe des intensités d'un candidat est repris tel quel
    const groupe = li.querySelector(".pastilles");
    return { couleur: motif ? null : p?.style.backgroundColor, motif, groupe, texte: li.textContent.replace(/\s+/g, " ").trim() };
  });
  const classes = entrees.filter((e) => e.couleur && !/^(0 voix|aucun changement)/i.test(e.texte));
  const categoriel = classes.length && !/\d/.test(classes.map((e) => e.texte.split("(")[0]).join(""));
  const enfants = [];
  if (classes.length > 1 && !categoriel) {
    const rampe = document.createElement("div");
    rampe.className = "rampe";
    for (const e of classes) rampe.appendChild(document.createElement("span")).style.backgroundColor = e.couleur;
    const bornes = document.createElement("div");
    bornes.className = "bornes";
    const unite = classes.some((e) => /points/.test(e.texte)) ? " pts" : classes.some((e) => /%/.test(e.texte)) ? " %" : "";
    classes.slice(1).forEach((e, i) => {
      const n = e.texte.match(/[−-]?\+?\d[\d   ]*(?:,\d+)?/)?.[0];
      if (!n) return;
      const s = bornes.appendChild(document.createElement("span"));
      // Seuils entiers sans « ,0 » ; au-delà de six classes, l'unité (dite par la base) se
      // chevaucherait avec la graduation voisine
      s.textContent = n.trim().replace(/,0+$/, "") + (i === classes.length - 2 && classes.length <= 6 ? unite : "");
      s.style.left = `${((i + 1) * 100) / classes.length}%`;
    });
    enfants.push(rampe, bornes);
    // Phrase « À gauche… à droite… » retirée (demande du propriétaire du 08/11/2026)
  }
  // Catégories et états particuliers : pastille et libellé court
  for (const e of entrees.filter((x) => !classes.includes(x) || categoriel)) {
    const ligne = document.createElement("div");
    // Cas particulier : masqué dans la légende repliée du téléphone (spec 0026)
    ligne.className = e.motif || !categoriel ? "rampe-etat etat-particulier" : "rampe-etat";
    if (e.groupe) ligne.appendChild(e.groupe.cloneNode(true));
    else {
      const p = ligne.appendChild(document.createElement("span"));
      p.className = e.motif ? `pastille ${e.motif}` : "pastille";
      if (e.couleur) p.style.backgroundColor = e.couleur;
    }
    ligne.append(e.texte.split(" (")[0].replace(/^Hachures : /, "").replace(/ : .*$/, ""));
    enfants.push(ligne);
  }
  zone.replaceChildren(...enfants);
  // Nom de l'image : les classes en texte, pour qui ne voit pas la rampe
  zone.setAttribute("aria-label", `Classes de couleur : ${entrees.map((e) => e.texte.split(" (")[0]).join(" ; ")}.`);
}

// --- Tableau et limites, ouverts à la demande (demande du propriétaire du 30/10/2026)
function brancherSousCarte() {
  const zone = document.getElementById("sous-carte");
  if (!zone) return;
  const ouvrir = () => {
    zone.hidden = false;
  };
  // Tout lien vers un élément de la zone l'ouvre avant que le navigateur n'y défile
  document.addEventListener("click", (e) => {
    const lien = e.target.closest?.('a[href^="#"]');
    if (lien && zone.querySelector(lien.getAttribute("href"))) ouvrir();
  });
  if (location.hash && zone.querySelector(location.hash)) ouvrir();
  // carte.js donne parfois le focus au titre du tableau (retour de focus) : il ouvre la zone
  const titre = document.getElementById("titre-tableau");
  const focusInitial = titre.focus.bind(titre);
  titre.focus = (options) => {
    ouvrir();
    focusInitial(options);
  };
  // Sans WebGL, le tableau est le seul accès aux chiffres : ouvert d'office
  const sansWebgl = document.getElementById("sans-webgl");
  new MutationObserver(() => {
    if (!sansWebgl.hidden) ouvrir();
  }).observe(sansWebgl, { attributes: true, attributeFilter: ["hidden"] });
  document.getElementById("retour-carte").addEventListener("click", () => {
    zone.hidden = true;
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    // Retour au lien qui a ouvert la zone : celui de la bande du bas (téléphone), sinon le menu
    const lien = document.querySelector('.bande-basse a[href="#titre-tableau"]');
    (lien?.offsetParent ? lien : document.querySelector(".outils details:last-of-type > summary"))?.focus({ preventScroll: true });
  });
}

// --- Messages brefs (copie du lien, export)

let minuterieToast = null;
// La zone reste dans l'arbre (role="status") : le texte écrit après coup est annoncé
function toast(texte) {
  const zone = document.getElementById("toast");
  if (!zone) return;
  zone.classList.remove("sortie");
  zone.textContent = "";
  clearTimeout(minuterieToast);
  requestAnimationFrame(() => (zone.textContent = texte));
  minuterieToast = setTimeout(() => {
    zone.classList.add("sortie");
    minuterieToast = setTimeout(() => (zone.textContent = ""), 250);
  }, 4000);
}

async function copierLien() {
  try {
    await navigator.clipboard.writeText(location.href);
    toast("Lien de la vue copié : il rouvre la même carte, au même endroit.");
    // Retour visible sur le bouton « Partager » (le menu s'est refermé)
    const bouton = document.querySelector(".menu-partage summary") ?? document.getElementById("partager");
    bouton.classList.add("fait");
    setTimeout(() => bouton.classList.remove("fait"), 1500);
  } catch {
    // Presse-papiers refusé (page hors HTTPS, permission) : l'adresse reste dans la barre du navigateur
    toast("Copie impossible ici : copiez l'adresse affichée par le navigateur, elle décrit la vue.");
  }
}


// --- Menu des pages : se referme à Échap et au clic ailleurs

function brancherMenu(menu) {
  // Un choix dans le menu le referme
  menu.addEventListener("click", (e) => {
    if (!e.target.closest(".article-menu, ul a")) return;
    // Le focus revient au bouton du menu, jamais sur la page (WCAG 2.4.3) ; un lien suit son cours
    const surBouton = e.target.closest(".article-menu");
    menu.open = false;
    if (surBouton) menu.querySelector("summary").focus();
  });
  document.addEventListener("click", (e) => {
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });
  menu.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });
}

function demarrerInterface() {
  const formes = { "choix-tour": "segments", "choix-echelle": "segments", "choix-indicateur": "options" }; // liste ou candidat : liste déroulante (08/11/2026)
  for (const [id, forme] of Object.entries(formes)) {
    const select = document.getElementById(id);
    if (select) segmenter(select, forme);
  }
  const election = document.getElementById("choix-election");
  if (election) derouler(election);
  import("./icones.js?v=a98af946ce").then((m) => m.installer(), console.error);
  brancherRail();
  brancherVolet();
  document.getElementById("partager")?.addEventListener("click", copierLien);
  for (const menu of document.querySelectorAll("details.menu-pages")) brancherMenu(menu);
  // Téléphone : commune choisie résumée sous la carte (critère 27)
  const selection = document.getElementById("selection");
  const resume = document.getElementById("resume-mobile");
  if (selection && resume) {
    const majResumeMobile = () => {
      const valeur = document.querySelector("#selection-indicateur .valeur-grande")?.textContent;
      const titre = document.getElementById("titre-selection")?.textContent ?? "";
      resume.hidden = selection.hidden || !titre;
      document.getElementById("resume-mobile-texte").textContent = valeur ? `${titre} : ${valeur}` : titre;
    };
    new MutationObserver(majResumeMobile).observe(selection, { attributes: true, attributeFilter: ["hidden"], childList: true, subtree: true, characterData: true });
    // « Voir la fiche » : le focus va au titre de la fiche (focalisable, tabindex -1)
    resume.querySelector("a").addEventListener("click", () => document.getElementById("titre-selection").focus());
  }
  brancherSousCarte();
  const liste = document.getElementById("legende-classes");
  if (liste) new MutationObserver(dessinerRampe).observe(liste, { childList: true, subtree: true, attributes: true });
}

if (typeof document !== "undefined") demarrerInterface();
if (typeof module !== "undefined") module.exports = { decouperLibelle, grouperParAnnee };
