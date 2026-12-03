// Icônes de l'exploration (spec 0017, critère 7 et maquette piste A), partagées par la barre
// d'icônes (exploration_rail.js) et par les mesures du panneau déplié, et hauteur de la légende
// pour que l'exploration s'arrête au-dessus d'elle. Chargé à la demande par interface.js, hors
// première vue. Aucun HTML injecté : les icônes sont construites, décoratives (aria-hidden).

const SVG = "http://www.w3.org/2000/svg";

// Formes de chaque icône : [élément, attributs]
const ICONES = {
  election: [["path", { d: "M4 11h16v9H4z" }], ["path", { d: "M8 11V4h8v7" }], ["path", { d: "M10 7h4" }]],
  tete: [["path", { d: "M4 20v-7h5v7M9 20V7h6v13M15 20v-5h5v5" }]],
  part: [["circle", { cx: 12, cy: 12, r: 8 }], ["path", { d: "M12 4v8h8" }]],
  participation: [
    ["circle", { cx: 9, cy: 8, r: 3 }],
    ["path", { d: "M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" }],
    ["circle", { cx: 17, cy: 9, r: 2.5 }],
    ["path", { d: "M16.5 14.2c2.6.5 4.5 2.8 4.5 5.8" }],
  ],
  evolution: [["path", { d: "M3 17l6-6 4 4 8-8" }], ["path", { d: "M15 7h6v6" }]],
  comparer: [["path", { d: "M4 8h15l-3-3" }], ["path", { d: "M20 16H5l3 3" }]],
  report: [["path", { d: "M3 6h5c5 0 5 12 10 12h3" }], ["path", { d: "M3 18h5c2 0 3-2 4-5" }], ["path", { d: "M18 15l3 3-3 3" }]],
  echelle: [["path", { d: "M12 3l9 5-9 5-9-5z" }], ["path", { d: "M3 13l9 5 9-5" }]],
  deplier: [["path", { d: "M9 6l6 6-6 6" }]],
};
export const ICONE_MESURE = {
  tete: "tete",
  candidat_tete: "tete",
  part_liste: "part",
  part_candidat: "part",
  participation: "participation",
  ecart_participation: "evolution",
  ecart_elections: "comparer",
  solde_apparent: "report",
  taux_maintien: "report",
};

export function icone(nom, taille = 18) {
  const svg = document.createElementNS(SVG, "svg");
  for (const [cle, valeur] of Object.entries({ width: taille, height: taille, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) {
    svg.setAttribute(cle, valeur);
  }
  for (const [element, attributs] of ICONES[nom] ?? ICONES.part) {
    const forme = document.createElementNS(SVG, element);
    for (const [cle, valeur] of Object.entries(attributs)) forme.setAttribute(cle, valeur);
    svg.append(forme);
  }
  return svg;
}

// Mesures du panneau déplié : interface.js redessine les boutons à chaque changement ; l'icône est
// remise à chaque redessin. Styles par CSSOM (la CSP refuse les attributs style, pas le CSSOM).
function decorerMesures(groupe) {
  if (!groupe) return;
  const decorer = () => {
    for (const b of groupe.querySelectorAll(".option")) {
      if (b.firstElementChild?.localName === "svg") continue;
      const svg = icone(ICONE_MESURE[b.dataset.valeur], 15);
      svg.style.flex = "none";
      b.prepend(svg);
      const texte = b.querySelector(".segment-texte");
      if (texte) texte.style.flex = "1";
    }
  };
  new MutationObserver(decorer).observe(groupe, { childList: true });
  decorer();
}

// Légende en bas à gauche : sa hauteur (repliée, dépliée, masquée) borne celle de l'exploration
// (style.css, --h-legende), pour que les deux panneaux ne se superposent jamais
function suivreLegende() {
  const legende = document.querySelector(".panneau-legende");
  if (!legende) return;
  const scene = legende.closest(".scene") ?? document.documentElement;
  const mesurer = () => scene.style.setProperty("--h-legende", `${legende.offsetHeight}px`);
  new ResizeObserver(mesurer).observe(legende);
  mesurer();
}

export function installer() {
  decorerMesures(document.querySelector("#choix-indicateur + .segments"));
  suivreLegende();
}
