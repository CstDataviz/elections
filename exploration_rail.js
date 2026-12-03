// Exploration réduite en barre d'icônes (spec 0017, critère 7), chargée à la demande par
// interface.js. Mêmes listes que le panneau déplié : chaque bouton écrit dans la liste et déclenche
// « change ». Le nom complet de chaque icône est son aria-label ; une bulle le montre au survol et
// au focus, Échap la masque (WCAG 1.4.13). Aucun HTML injecté : les icônes sont construites.

import { icone, ICONE_MESURE } from "./icones.js?v=a98af946ce";

const TOURS_COURTS = { dernier: "Der.", t1: "1er", t2: "2nd" };

function legende(texte) {
  return Object.assign(document.createElement("span"), { className: "rcap", textContent: texte });
}

function boutonRail(nom, contenu, { classe = "rb", appuye = null } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = classe;
  b.setAttribute("aria-label", nom);
  if (appuye !== null) b.setAttribute("aria-pressed", String(appuye));
  b.append(...contenu);
  const bulle = Object.assign(document.createElement("span"), { className: "bulle", textContent: nom });
  bulle.setAttribute("aria-hidden", "true");
  b.append(bulle);
  b.addEventListener("keydown", (e) => {
    // Échap ne masque que la bulle visible ; sinon il garde son effet ailleurs (carte.js)
    if (e.key === "Escape" && getComputedStyle(bulle).display !== "none") {
      e.stopPropagation();
      b.classList.add("bulle-masquee");
    }
  });
  const montrer = () => b.classList.remove("bulle-masquee");
  b.addEventListener("blur", montrer);
  b.addEventListener("mouseleave", montrer);
  return b;
}

// Feuille de la barre, chargée une fois (comme celle de l'export) ; la barre n'est ajoutée
// qu'une fois la feuille appliquée, pour ne jamais s'afficher sans style
function chargerFeuille() {
  if (document.querySelector('link[href="exploration_rail.css?v=a98af946ce"]')) return Promise.resolve();
  return new Promise((ok, echec) => {
    const lien = Object.assign(document.createElement("link"), { rel: "stylesheet", href: "exploration_rail.css?v=a98af946ce" });
    lien.addEventListener("load", ok);
    lien.addEventListener("error", () => echec(new Error("exploration_rail.css indisponible")));
    document.head.append(lien);
  });
}

export async function installer({ surveiller, planifierRedessin, ecrireChoix, LIBELLES_COURTS }) {
  // Légende de l'échelle sous son icône (40 px de large)
  const ECHELLES_COURTES = { ...LIBELLES_COURTS, Commune: "Comm.", "Région": "Rég." };
  const panneau = document.querySelector(".panneau-reglages");
  const replier = panneau?.querySelector("button.replier");
  const [election, tour, indicateur, echelle] = ["choix-election", "choix-tour", "choix-indicateur", "choix-echelle"].map((id) => document.getElementById(id));
  // Élément manquant : erreur, rattrapée par interface.js (le panneau garde son en-tête)
  if (!replier || !election || !tour || !indicateur || !echelle) throw new Error("Exploration réduite : réglages introuvables");
  await chargerFeuille();
  const rail = document.createElement("nav");
  rail.className = "rail";
  rail.setAttribute("aria-label", "Exploration réduite");
  panneau.append(rail);
  // Déplier puis donner le focus au réglage demandé dans le panneau
  const deplier = () => {
    if (replier.getAttribute("aria-expanded") === "false") replier.click();
    replier.focus();
  };
  const choisi = (select) => select.options[select.selectedIndex];

  // Élection et échelle : liste à côté de la barre, sans déplier le panneau (demande du
  // propriétaire du 08/11/2026). Bouton à état (aria-expanded) ; Échap, clic ailleurs ou choix la
  // referment, le focus revient au bouton de la barre.
  const menu = document.createElement("div");
  menu.className = "rail-menu";
  menu.id = "rail-menu";
  menu.setAttribute("role", "group");
  menu.hidden = true;
  panneau.append(menu);
  let ouvreur = null;
  const fermerMenu = (rendreFocus) => {
    if (menu.hidden) return;
    menu.hidden = true;
    ouvreur?.setAttribute("aria-expanded", "false");
    if (rendreFocus) ouvreur?.focus();
  };
  menu.addEventListener("keydown", (e) => {
    const boutons = [...menu.querySelectorAll("button:not(:disabled)")];
    const i = boutons.indexOf(document.activeElement);
    if (e.key === "Escape") fermerMenu(true);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") boutons[(i + (e.key === "ArrowDown" ? 1 : -1) + boutons.length) % boutons.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target) && !ouvreur?.contains(e.target)) fermerMenu(false);
  });
  // Élections classées par année, la plus récente en tête, comme la liste du panneau déplié
  function grouper(options) {
    const groupes = new Map();
    for (const o of [...options].reverse()) {
      const annee = o.dataset.annee || "Autres";
      if (!groupes.has(annee)) groupes.set(annee, []);
      groupes.get(annee).push(o);
    }
    return [...groupes].sort(([a], [b]) => b.localeCompare(a));
  }
  function brancherMenu(bouton, nom, select, groupes) {
    bouton.setAttribute("aria-expanded", "false");
    bouton.setAttribute("aria-controls", menu.id);
    bouton.addEventListener("click", () => {
      const ouvert = !menu.hidden && ouvreur === bouton;
      fermerMenu(false);
      if (ouvert) return;
      ouvreur = bouton;
      menu.setAttribute("aria-label", nom);
      menu.replaceChildren(
        ...groupes.flatMap(([titre, membres]) => [
          ...(titre ? [Object.assign(document.createElement("p"), { className: "rail-menu-titre", textContent: titre })] : []),
          ...membres.map((o) => {
            const b = document.createElement("button");
            b.type = "button";
            b.setAttribute("aria-pressed", String(o.value === select.value));
            b.disabled = o.disabled;
            b.append(Object.assign(document.createElement("span"), { textContent: o.textContent }));
            if (o.dataset.dates) b.append(Object.assign(document.createElement("span"), { className: "tag", textContent: o.dataset.dates }));
            b.addEventListener("click", () => {
              fermerMenu(true);
              ecrireChoix(select, o.value);
            });
            return b;
          }),
        ]),
      );
      menu.hidden = false;
      // Face au bouton ; remonte s'il dépasserait le bas de la carte (16 px de marge)
      const bas = (panneau.offsetParent?.clientHeight ?? innerHeight) - panneau.offsetTop - 16 - menu.offsetHeight;
      menu.style.top = `${Math.max(16 - panneau.offsetTop, Math.min(bouton.offsetTop, bas))}px`;
      bouton.setAttribute("aria-expanded", "true");
      (menu.querySelector('[aria-pressed="true"]') ?? menu.querySelector("button"))?.focus();
    });
  }

  function dessiner() {
    fermerMenu(rail.contains(document.activeElement) || menu.contains(document.activeElement));
    const enfants = [];
    const bDeplier = boutonRail("Déplier l'exploration", [icone("deplier")], { classe: "rb rb-deplier" });
    bDeplier.addEventListener("click", () => deplier());
    enfants.push(bDeplier);
    const bElection = boutonRail(`Élection : ${choisi(election)?.textContent ?? ""}`, [icone("election"), legende(choisi(election)?.dataset.annee ?? "")]);
    brancherMenu(bElection, "Élection", election, grouper(election.options));
    enfants.push(bElection);
    if (!tour.hidden && tour.options.length) {
      const groupe = document.createElement("div");
      groupe.className = "rail-groupe";
      groupe.setAttribute("role", "group");
      groupe.setAttribute("aria-label", "Tour");
      // Tour sans objet pour la mesure : l'explication du panneau déplié, au survol du groupe
      if (tour.disabled) groupe.title = document.getElementById("aide-tour")?.textContent ?? "";
      for (const o of tour.options) {
        const court = TOURS_COURTS[o.value] ?? o.textContent;
        const b = boutonRail(court === o.textContent ? court : `${court} (${o.textContent})`, [court], { classe: "rt", appuye: o.value === tour.value && !tour.disabled });
        b.disabled = tour.disabled || o.disabled;
        b.addEventListener("click", () => ecrireChoix(tour, o.value));
        groupe.append(b);
      }
      enfants.push(groupe);
    }
    const mesures = document.createElement("div");
    mesures.className = "rail-groupe";
    mesures.setAttribute("role", "group");
    mesures.setAttribute("aria-label", "Mesure");
    for (const o of indicateur.options) {
      const b = boutonRail(o.textContent, [icone(ICONE_MESURE[o.value])], { appuye: o.value === indicateur.value });
      b.disabled = o.disabled;
      b.addEventListener("click", () => ecrireChoix(indicateur, o.value));
      mesures.append(b);
    }
    enfants.push(mesures);
    const nomEchelle = choisi(echelle)?.textContent ?? "";
    const courte = ECHELLES_COURTES[nomEchelle] ?? nomEchelle;
    const bEchelle = boutonRail(`${courte} (échelle : ${nomEchelle})`, [icone("echelle"), legende(courte)]);
    brancherMenu(bEchelle, "Échelle", echelle, [["", [...echelle.options]]]);
    enfants.push(bEchelle);
    // Le focus reste sur le même bouton après le redessin : même libellé, sinon même place
    const avant = [...rail.querySelectorAll("button")];
    const actif = avant.indexOf(document.activeElement);
    const libelle = actif >= 0 ? document.activeElement.getAttribute("aria-label") : null;
    rail.replaceChildren(...enfants);
    if (actif >= 0) {
      const apres = [...rail.querySelectorAll("button")];
      (apres.find((b) => b.getAttribute("aria-label") === libelle) ?? apres[Math.min(actif, apres.length - 1)])?.focus();
    }
  }

  const planifier = planifierRedessin(dessiner);
  for (const select of [election, tour, indicateur, echelle]) surveiller(select, planifier);
  dessiner();
}
