// Volet de réglages du téléphone (spec 0026), chargé par interface.js sur téléphone seulement.
// Mêmes listes que le panneau « Exploration » : un bouton de tour écrit dans la liste du tour ;
// les autres ouvrent le panneau en feuille du bas, limité à une partie (data-feuille, style.css).
// Le volet se rabat en une ligne « élection · tour · mesure ». Aucun HTML injecté.

const ELECTIONS_ABREGEES = [
  [/^Présidentielle\b/, "Prés."],
  [/^Législatives\b/, "Légis."],
  [/^Européennes\b/, "Euro."],
  [/^Municipales\b/, "Muni."],
];
const TOURS_COURTS = { dernier: "Dernier", t1: "1er", t2: "2nd" };
const TOURS_LIGNE = { dernier: "Dernier tour", t1: "1er tour", t2: "2nd tour" };
const ENTRE_TOURS = "1er → 2nd";
// Parties qui se referment dès le choix fait ; la troisième ligne (listes, comparaison) reste ouverte
const FERMETURE_AU_CHOIX = new Set(["election", "echelle", "mesure"]);

const el = (id) => document.getElementById(id);

function creer(balise, classe, texte) {
  const n = document.createElement(balise);
  if (classe) n.className = classe;
  if (texte != null) n.textContent = texte;
  return n;
}

function chevron() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true", class: "chevron-volet" })) svg.setAttribute(k, v);
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", "M6 9l6 6 6-6");
  svg.append(p);
  return svg;
}

function texteChoisi(select) {
  return select && select.selectedIndex >= 0 ? select.options[select.selectedIndex].textContent.trim() : "";
}

// Geste vertical sur `zone`, au doigt (événements tactiles, défilement de la page empêché : les
// événements « pointer » sont annulés dès que le navigateur prend le geste, retour du propriétaire
// du 04/12/2026) ou à la souris. Le volet suit le pouce (demande du 13/12/2026, comme une feuille de
// Google Maps) : debut() au premier déplacement de plus de SEUIL_DEBUT px, suivre(dy) à chaque
// déplacement, fin(dy, vitesse) au lâcher (vitesse en px/ms, positive vers le bas). Sans fin : bas()
// ou haut() au-delà de SEUIL_GESTE px. Le clic qui suit un geste est ignoré, pour
// qu'un glisser sur un bouton ne le déclenche pas.
const SEUIL_DEBUT = 8;
const SEUIL_GESTE = 30;
const GESTE_VIF = 0.5;
export function glisser(zone, { debut, suivre, fin, bas, haut }) {
  let depart = null;
  let actif = false;
  let geste = false;
  let points = [];
  const commencer = (y) => {
    depart = y;
    actif = false;
    points = [[y, performance.now()]];
  };
  const bouger = (y) => {
    if (depart == null || (!actif && Math.abs(y - depart) < SEUIL_DEBUT)) return;
    if (!actif) debut?.();
    actif = true;
    points = [...points.slice(-4), [y, performance.now()]];
    suivre?.(y - depart);
  };
  // Vitesse sur les derniers déplacements (un doigt arrêté avant le lâcher n'a plus d'élan)
  const vitesse = (y) => {
    const maintenant = performance.now();
    const recents = [...points, [y, maintenant]].filter(([, t]) => maintenant - t < 100);
    const [y0, t0] = recents[0];
    return maintenant - t0 > 0 ? (y - y0) / (maintenant - t0) : 0;
  };
  const conclure = (y) => {
    if (depart == null) return;
    const dy = y - depart;
    depart = null;
    if (!actif && Math.abs(dy) < SEUIL_DEBUT) return; // un simple toucher : le clic suit
    if (!actif) debut?.();
    actif = false;
    geste = true;
    setTimeout(() => (geste = false), 300);
    if (fin) return fin(dy, vitesse(y));
    if (Math.abs(dy) >= SEUIL_GESTE) (dy > 0 ? bas : haut)?.();
  };
  const annuler = () => {
    if (actif) fin?.(0, 0);
    depart = null;
    actif = false;
  };
  zone.addEventListener("touchstart", (e) => (e.touches.length === 1 ? commencer(e.targetTouches[0].clientY) : annuler()), { passive: true });
  zone.addEventListener(
    "touchmove",
    (e) => {
      if (depart == null) return;
      if (e.cancelable) e.preventDefault();
      if (e.touches.length > 1) return annuler(); // deuxième doigt : le geste s'arrête
      bouger(e.targetTouches[0]?.clientY ?? e.touches[0].clientY);
    },
    { passive: false },
  );
  zone.addEventListener("touchend", (e) => conclure(e.changedTouches[0].clientY));
  zone.addEventListener("touchcancel", annuler);
  zone.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button === 0) commencer(e.clientY);
  });
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || depart == null) return;
    if (e.buttons === 0) return annuler(); // bouton relâché hors de la fenêtre
    bouger(e.clientY);
  });
  document.addEventListener("pointerup", (e) => e.pointerType === "mouse" && conclure(e.clientY));
  zone.addEventListener(
    "click",
    (e) => {
      if (!geste) return;
      geste = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}

// Hauteur la plus proche de là où le geste mène (position au lâcher prolongée par l'élan)
const ELAN = 200; // ms
export function hauteurVisee(hauteur, vitesse, hauteurs) {
  const visee = hauteur - vitesse * ELAN;
  return hauteurs.reduce((a, b) => (Math.abs(b - visee) < Math.abs(a - visee) ? b : a));
}

// Fin du glisser : l'élément rejoint la hauteur choisie, puis fini() pose l'état (classes, aria)
// Un nouveau geste pendant le calage le termine d'abord (terminerCalage) : l'état est posé, puis
// les hauteurs mesurées sans la hauteur imposée
const DUREE_CALAGE = 200;
const calages = new Map();
function terminerCalage(element) {
  const c = calages.get(element);
  if (!c) return;
  clearTimeout(c.minuterie);
  c.terminer();
}
function caler(element, propriete, valeur, fini) {
  terminerCalage(element);
  const immediat = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.classList.add("cale");
  element.style[propriete] = valeur;
  const terminer = () => {
    calages.delete(element);
    element.classList.remove("cale", "glisse");
    element.style[propriete] = "";
    fini();
  };
  calages.set(element, { terminer, minuterie: setTimeout(terminer, immediat ? 0 : DUREE_CALAGE) });
}
const borner = (v, min, max) => Math.min(max, Math.max(min, v));

export function abregerElection(nom) {
  for (const [motif, court] of ELECTIONS_ABREGEES) if (motif.test(nom)) return nom.replace(motif, court);
  return nom;
}

// Chaque enfant du formulaire reçoit sa partie : élection, tour, échelle, mesure, puis « detail »
// (groupes de la troisième ligne). Un enfant ajouté plus tard, sans partie, n'est montré qu'avec
// le détail (style.css).
export function marquerParties(form) {
  const debuts = { "etiquette-election": "election", "etiquette-tour": "tour", "etiquette-echelle": "echelle", "etiquette-indicateur": "mesure" };
  let partie = null;
  for (const enfant of form.children) {
    if (debuts[enfant.id]) partie = debuts[enfant.id];
    else if (enfant.id?.startsWith("groupe-")) partie = "detail";
    if (partie) enfant.dataset.partie = partie;
  }
}

// Résumé de la troisième ligne : la partie visible qui demande un choix de plus
function resumeDetail() {
  if (!el("groupe-comparer")?.hidden) return { libelle: "Comparer avec", valeur: texteChoisi(el("choix-comparer")) || "À choisir" };
  if (!el("groupe-solde")?.hidden) {
    // La mesure de la carte et sa valeur pour la commune choisie, sinon ce qu'il reste à faire
    // (la note du résumé : choisir, cliquer une commune, non calculable)
    const nom = texteChoisi(el("choix-indicateur")).replace(/\s*\([^)]*\)$/, "");
    const ligne = [...(el("solde-resume")?.querySelectorAll(".kv") ?? [])].find((p) => p.firstChild?.textContent === nom);
    const note = el("solde-resume")?.querySelector(".aide")?.textContent;
    return { libelle: nom || "Du 1er au 2nd tour", valeur: ligne?.querySelector("strong")?.textContent ?? note ?? "Choisir les listes" };
  }
  if (!el("groupe-candidat")?.hidden) {
    const cases = el("cumul") && !el("cumul").hidden ? [...el("cases-cumul").querySelectorAll("input:checked")] : [];
    // « 6 · La gauche unie pour Nantes » : numéro et nom, sans la nuance « , Union de la gauche (LUG) »
    const nom = (c) => (c.closest("label")?.querySelector(".nom-choix")?.textContent ?? "").replace(/, [^,]+ \([A-Z]+\)$/, "").trim();
    const noms = cases.map((c) => (nom(c) ? `${c.value} · ${nom(c)}` : "")).filter(Boolean);
    const valeur = noms.length ? noms[0] + (noms.length > 1 ? ` + ${noms.length - 1}` : "") : texteChoisi(el("choix-candidat"));
    return { libelle: (el("titre-cases") && !el("cumul").hidden ? el("titre-cases").textContent : el("etiquette-candidat")?.textContent) || "Choix", valeur: valeur || "À choisir" };
  }
  return null;
}

// Feuille du volet, chargée une fois ; le volet n'est ajouté qu'une fois la feuille appliquée, pour
// ne jamais s'afficher sans style (comme la barre d'icônes, exploration_rail.js)
function chargerFeuille() {
  if (document.querySelector('link[href="exploration_telephone.css?v=19eeb3ff99"]')) return Promise.resolve();
  return new Promise((ok, echec) => {
    const lien = Object.assign(document.createElement("link"), { rel: "stylesheet", href: "exploration_telephone.css?v=19eeb3ff99" });
    lien.addEventListener("load", ok);
    lien.addEventListener("error", () => echec(new Error("exploration_telephone.css indisponible")));
    document.head.append(lien);
  });
}

export async function installer({ surveiller, planifierRedessin, ecrireChoix, LIBELLES_COURTS, decouperLibelle }) {
  const scene = document.querySelector(".scene");
  const panneau = document.querySelector(".panneau-reglages");
  const replier = panneau?.querySelector("button.replier");
  const form = el("choix");
  const [election, tour, echelle, indicateur] = ["choix-election", "choix-tour", "choix-echelle", "choix-indicateur"].map(el);
  if (!scene || !replier || !form || !election || !tour || !echelle || !indicateur) throw new Error("Volet du téléphone : réglages introuvables");
  await chargerFeuille();
  marquerParties(form);

  // --- Volet ---------------------------------------------------------------------------------
  const volet = creer("section", "volet");
  volet.setAttribute("aria-label", "Réglages de la carte");
  const poignee = creer("button", "poignee poignee-volet");
  poignee.type = "button";
  poignee.setAttribute("aria-expanded", "true");
  poignee.setAttribute("aria-controls", "volet-contenu");
  poignee.setAttribute("aria-label", "Replier les réglages");
  poignee.append(creer("span", "trait"));
  const ligne = creer("button", "ligne-volet");
  ligne.type = "button";
  ligne.hidden = true;
  ligne.setAttribute("aria-expanded", "false");
  ligne.setAttribute("aria-controls", "volet-contenu");
  const ligneTexte = creer("span", "ligne-volet-texte");
  ligne.append(creer("span", "trait"), ligneTexte);
  const contenu = creer("div", "volet-contenu");
  contenu.id = "volet-contenu";

  const boutonChoix = (libelle, partie) => {
    const b = creer("button", "choix-volet");
    b.type = "button";
    b.dataset.partie = partie;
    b.setAttribute("aria-haspopup", "dialog");
    const textes = creer("span", "choix-volet-textes");
    const valeur = creer("span", "choix-volet-valeur");
    textes.append(creer("span", "choix-volet-libelle", libelle), valeur);
    b.append(textes, chevron());
    b.addEventListener("click", () => ouvrir(partie, b));
    return { bouton: b, valeur, libelle: textes.firstChild };
  };
  const bElection = boutonChoix("Élection", "election");
  const bEchelle = boutonChoix("Échelle", "echelle");
  const bMesure = boutonChoix("Mesure", "mesure");
  const bDetail = boutonChoix("", "detail");
  const tours = creer("div", "segments-volet");
  tours.setAttribute("role", "group");
  tours.setAttribute("aria-label", "Tour");
  const entreTours = creer("p", "fixe-volet");
  entreTours.append(creer("span", "choix-volet-libelle", "Tours"), creer("span", "choix-volet-valeur", ENTRE_TOURS));
  const rang = (...enfants) => {
    const r = creer("div", "rang-volet");
    r.append(...enfants);
    return r;
  };
  const rangDetail = rang(bDetail.bouton);
  contenu.append(rang(bElection.bouton, bEchelle.bouton), rang(bMesure.bouton, tours, entreTours), rangDetail);
  volet.append(poignee, ligne, contenu);
  document.getElementById("panneau-fiche").after(volet);

  const etatVolet = (oui) => {
    contenu.hidden = oui;
    ligne.hidden = !oui;
    poignee.hidden = oui; // replié : la ligne entière déplie
    volet.classList.toggle("volet-replie", oui);
  };
  const replie = (oui) => {
    etatVolet(oui);
    poignee.setAttribute("aria-expanded", String(!oui));
    poignee.setAttribute("aria-label", oui ? "Déplier les réglages" : "Replier les réglages");
    const avaitFocus = volet.contains(document.activeElement);
    if (avaitFocus) (oui ? ligne : poignee).focus({ preventScroll: true });
    window.dispatchEvent(new Event("resize")); // la carte prend la place libérée
  };
  const replier_ = () => {
    fermer(); // une feuille ouverte ne survit pas au volet replié
    replie(true);
  };
  poignee.addEventListener("click", replier_);
  ligne.addEventListener("click", () => replie(false));
  // Glisser le doigt sur le volet : il suit le pouce, montré déplié et coupé à la hauteur du doigt,
  // entre la ligne repliée et le volet entier, puis se cale sur la plus proche des deux
  let course = null;
  glisser(volet, {
    debut: () => {
      terminerCalage(volet);
      const replieAvant = contenu.hidden;
      etatVolet(true);
      const min = volet.offsetHeight;
      etatVolet(false);
      const max = volet.offsetHeight;
      course = { min, max, depart: replieAvant ? min : max, hauteur: replieAvant ? min : max };
      volet.classList.add("glisse");
      volet.style.height = `${course.depart}px`;
    },
    suivre: (dy) => {
      course.hauteur = borner(course.depart - dy, course.min, course.max);
      volet.style.height = `${course.hauteur}px`;
    },
    fin: (dy, vitesse) => {
      const cible = hauteurVisee(course.hauteur, vitesse, [course.min, course.max]);
      caler(volet, "height", `${cible}px`, () => (cible === course.min ? replier_() : replie(false)));
    },
  });

  function dessiner() {
    const nomElection = texteChoisi(election);
    const mesure = decouperLibelle(texteChoisi(indicateur)).texte;
    const nomEchelle = decouperLibelle(texteChoisi(echelle)).texte;
    bElection.valeur.textContent = nomElection;
    bEchelle.valeur.textContent = LIBELLES_COURTS[nomEchelle] ?? nomEchelle;
    bMesure.valeur.textContent = mesure;
    // Tours : deux tours comparés (aide « le choix du tour ne s'applique pas » montrée par carte.js)
    // ou tour unique (européennes) : pas de boutons
    const comparesDeux = !el("aide-tour")?.hidden;
    const plusieurs = !tour.hidden && tour.options.length > 1;
    entreTours.hidden = !comparesDeux;
    tours.hidden = comparesDeux || !plusieurs;
    tours.replaceChildren(
      ...(tours.hidden ? [] : [...tour.options]).map((o) => {
        const b = creer("button", "segment", TOURS_COURTS[o.value] ?? o.textContent);
        b.type = "button";
        b.setAttribute("aria-label", o.textContent);
        b.setAttribute("aria-pressed", String(o.value === tour.value));
        b.disabled = o.disabled;
        b.addEventListener("click", () => ecrireChoix(tour, o.value));
        return b;
      }),
    );
    const detail = resumeDetail();
    rangDetail.hidden = !detail;
    if (detail) {
      bDetail.libelle.textContent = detail.libelle;
      bDetail.valeur.textContent = detail.valeur;
    }
    const nomTour = comparesDeux ? ENTRE_TOURS : plusieurs ? (TOURS_LIGNE[tour.value] ?? texteChoisi(tour)) : "";
    ligneTexte.replaceChildren(creer("strong", "", abregerElection(nomElection)), ...[nomTour, mesure].filter(Boolean).flatMap((t) => [creer("span", "sep-volet", " · "), t]));
    ligne.setAttribute("aria-label", `Déplier les réglages : ${[nomElection, nomTour, mesure].filter(Boolean).join(", ")}`);
  }
  const planifier = planifierRedessin(dessiner);
  for (const s of [election, tour, echelle, indicateur, el("choix-comparer"), el("choix-candidat")].filter(Boolean)) surveiller(s, planifier);
  const observateur = new MutationObserver(planifier);
  for (const id of ["groupe-comparer", "groupe-candidat", "groupe-solde", "cumul", "aide-tour"]) if (el(id)) observateur.observe(el(id), { attributes: true, attributeFilter: ["hidden"] });
  for (const id of ["solde-resume", "cases-cumul"]) if (el(id)) observateur.observe(el(id), { childList: true, subtree: true });
  el("cases-cumul")?.addEventListener("change", planifier);
  dessiner();

  // --- Feuilles du bas : le panneau Exploration, limité à une partie ---------------------------
  let origine = null;
  let ouverture = false; // le clic qui ouvre la feuille remonte au document : il ne la ferme pas
  const ouvert = () => replier.getAttribute("aria-expanded") === "true";
  function ouvrir(partie, bouton) {
    origine = bouton;
    ouverture = true;
    setTimeout(() => (ouverture = false));
    panneau.dataset.feuille = partie;
    if (!ouvert()) replier.click(); // carte.js : contenu montré, marges de la carte
    // Liste des élections ouverte après ce clic, que la liste referme sinon en remontant au document
    if (partie === "election") return setTimeout(() => el("choix-election-bouton")?.click());
    const cible = panneau.querySelector(`#choix > [data-partie="${partie}"] [aria-pressed="true"], #choix > [data-partie="${partie}"] input:checked`) ?? panneau.querySelector(`#choix > [data-partie="${partie}"] button:not(:disabled), #choix > [data-partie="${partie}"] input, #choix > [data-partie="${partie}"] select`);
    (cible ?? replier).focus();
  }
  function fermer() {
    if (ouvert()) replier.click();
  }
  // Fermée par la croix, Échap, un toucher ailleurs ou un choix : le focus revient au volet
  new MutationObserver(() => {
    if (ouvert()) return;
    const dedans = panneau.contains(document.activeElement) || document.activeElement === document.body;
    delete panneau.dataset.feuille;
    if (dedans && origine?.isConnected && !origine.closest("[hidden]")) origine.focus();
    origine = null;
  }).observe(replier, { attributes: true, attributeFilter: ["aria-expanded"] });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panneau.dataset.feuille && !e.defaultPrevented) fermer();
  });
  // Toucher hors de la feuille : il la ferme seulement, sans choisir une commune sur la carte
  // (phase de capture : arrêté avant MapLibre ; le fond assombri n'est qu'une ombre)
  document.addEventListener(
    "click",
    (e) => {
      if (ouverture || !panneau.dataset.feuille || !ouvert() || panneau.contains(e.target) || !e.target.isConnected) return;
      e.stopPropagation();
      e.preventDefault();
      fermer();
    },
    true,
  );
  for (const s of [election, echelle, indicateur]) {
    s.addEventListener("change", () => {
      if (FERMETURE_AU_CHOIX.has(panneau.dataset.feuille)) setTimeout(fermer);
    });
  }
  // Élection déjà choisie touchée de nouveau : aucun « change », la feuille se ferme quand même
  el("choix-election-liste")?.addEventListener("click", (e) => {
    if (panneau.dataset.feuille === "election" && e.target.closest('[role="option"]')) setTimeout(fermer);
  });
  // Panneau déplié hors de toute feuille (passage d'un grand écran au téléphone) : replié, le volet
  // le remplace ; sortie du téléphone : feuille fermée
  if (ouvert() && !panneau.dataset.feuille) replier.click();
  window.matchMedia("(max-width: 899.98px) and (min-height: 480px)").addEventListener("change", (m) => {
    if (!m.matches) fermer();
  });

  // --- Fiche en deux hauteurs ------------------------------------------------------------------
  const fiche = el("panneau-fiche");
  const poigneeFiche = creer("button", "poignee poignee-fiche");
  poigneeFiche.type = "button";
  poigneeFiche.setAttribute("aria-expanded", "false");
  poigneeFiche.setAttribute("aria-controls", "contenu-analyse");
  poigneeFiche.setAttribute("aria-label", "Voir toute la fiche");
  poigneeFiche.append(creer("span", "trait"));
  fiche.prepend(poigneeFiche);
  const hauteurFiche = (entiere) => {
    if (fiche.classList.contains("fiche-entiere") === entiere) return;
    fiche.classList.toggle("fiche-entiere", entiere);
    poigneeFiche.setAttribute("aria-expanded", String(entiere));
    poigneeFiche.setAttribute("aria-label", entiere ? "Réduire la fiche" : "Voir toute la fiche");
    window.dispatchEvent(new Event("resize"));
  };
  poigneeFiche.addEventListener("click", () => hauteurFiche(!fiche.classList.contains("fiche-entiere")));
  // La fiche suit le pouce, de cachée (la bulle reste) à entière, et se cale sur la plus proche de
  // ses trois hauteurs : cachée, aperçu, entière
  let courseFiche = null;
  const hauteurAvec = (entiere) => {
    const avant = fiche.classList.contains("fiche-entiere");
    fiche.classList.toggle("fiche-entiere", entiere);
    const h = fiche.offsetHeight;
    fiche.classList.toggle("fiche-entiere", avant);
    return h;
  };
  glisser(poigneeFiche, {
    debut: () => {
      terminerCalage(fiche);
      const depart = fiche.offsetHeight;
      courseFiche = { depart, hauteur: depart, apercu: hauteurAvec(false), entiere: hauteurAvec(true) };
      fiche.classList.add("glisse");
      fiche.style.height = `${depart}px`;
    },
    suivre: (dy) => {
      courseFiche.hauteur = borner(courseFiche.depart - dy, 0, courseFiche.entiere);
      fiche.style.height = `${courseFiche.hauteur}px`;
    },
    fin: (dy, vitesse) => {
      const { apercu, entiere, hauteur } = courseFiche;
      const cible = hauteurVisee(hauteur, vitesse, [0, apercu, entiere]);
      caler(fiche, "height", `${cible}px`, () => {
        if (cible === 0) {
          hauteurFiche(false); // rouverte par la bulle, elle revient en aperçu
          return el("fermer-selection")?.click(); // cachée, la sélection reste
        }
        hauteurFiche(cible === entiere && entiere > apercu);
      });
    },
  });
  // Feuille : son en-tête suit le pouce vers le bas ; lâchée assez bas (ou d'un geste vif), elle se ferme
  // (feuille seulement : en grand écran, le panneau ne bouge pas)
  let feuilleGlissee = false;
  glisser(panneau.querySelector(".entete-panneau"), {
    debut: () => {
      terminerCalage(panneau);
      feuilleGlissee = Boolean(panneau.dataset.feuille);
    },
    suivre: (dy) => feuilleGlissee && (panneau.style.transform = `translateY(${Math.max(0, dy)}px)`),
    fin: (dy, vitesse) => {
      if (!feuilleGlissee) return;
      const ferme = dy > panneau.offsetHeight / 3 || vitesse > GESTE_VIF;
      caler(panneau, "transform", ferme ? "translateY(100%)" : "translateY(0)", () => ferme && fermer());
    },
  });
  // --- Bulle du lieu observé (demande du propriétaire du 03/12/2026) ---------------------------
  // La croix de la fiche la cache sans quitter la sélection ; la bulle, en haut, garde le nom du
  // lieu : la toucher rouvre la fiche, sa croix quitte la sélection. Toucher la carte (un bureau, la
  // ville) rouvre aussi la fiche.
  const bulle = creer("div", "bulle-lieu");
  bulle.setAttribute("role", "group");
  bulle.setAttribute("aria-label", "Lieu observé");
  const bulleNom = creer("button", "bulle-lieu-nom");
  bulleNom.type = "button";
  const bulleSortie = creer("button", "bulle-lieu-sortie", "×");
  bulleSortie.type = "button";
  bulle.append(bulleNom, bulleSortie);
  bulle.hidden = true;
  scene.append(bulle);
  const fermerFiche = el("fermer-selection");
  let sortie = false;
  const masquerFiche = (oui) => {
    if (fiche.classList.contains("fiche-masquee") === oui) return;
    fiche.classList.toggle("fiche-masquee", oui);
    bulleNom.setAttribute("aria-expanded", String(!oui));
    window.dispatchEvent(new Event("resize"));
  };
  fermerFiche?.addEventListener(
    "click",
    (e) => {
      if (sortie || !window.matchMedia("(max-width: 899.98px) and (min-height: 480px)").matches) return;
      e.stopImmediatePropagation(); // la fiche se cache, la sélection reste (carte.js n'est pas prévenu)
      masquerFiche(true);
      bulleNom.focus();
    },
    true,
  );
  bulleNom.addEventListener("click", () => masquerFiche(!fiche.classList.contains("fiche-masquee")));
  bulleSortie.addEventListener("click", () => {
    sortie = true;
    fermerFiche?.click();
    sortie = false;
  });
  // Un toucher (pas un déplacement de la carte, qui finit aussi par un clic) rouvre la fiche
  let appui = null;
  el("carte")?.addEventListener("pointerdown", (e) => (appui = [e.clientX, e.clientY]));
  el("carte")?.addEventListener("click", (e) => {
    if (appui && Math.hypot(e.clientX - appui[0], e.clientY - appui[1]) < 8) masquerFiche(false);
  });
  const majBulle = () => {
    const nom = (el("titre-selection")?.textContent ?? "").split(" : ")[0].trim();
    bulle.hidden = el("selection")?.hidden !== false || !nom;
    bulleNom.textContent = nom;
    bulleSortie.setAttribute("aria-label", `Quitter ${nom}`);
    if (bulle.hidden) masquerFiche(false);
  };

  // Une autre commune, ou la fiche fermée : la suivante s'ouvre en aperçu (critère 8)
  let titrePrecedent = null;
  const remettre = () => {
    const titre = el("titre-selection")?.textContent ?? "";
    if (titre !== titrePrecedent) masquerFiche(false);
    titrePrecedent = titre;
    hauteurFiche(false);
    majBulle();
  };
  if (el("selection")) new MutationObserver(remettre).observe(el("selection"), { attributes: true, attributeFilter: ["hidden"] });
  if (el("titre-selection")) new MutationObserver(remettre).observe(el("titre-selection"), { childList: true, characterData: true, subtree: true });
  majBulle();
}
