// Couleurs des sélections comparées (demande du propriétaire du 08/11/2026), module chargé à la
// demande par carte_f5_page.js ; fonctions pures, testées sous Node.
//
// La comparaison de deux sélections garde, autant que possible, les couleurs politiques des
// candidatures cochées : la sélection qui pèse plus d'un côté (A, ou l'élection la plus récente)
// donne la teinte des valeurs positives, l'autre celle des négatives. Même poids visuel des deux
// côtés : chaque rampe est construite en OKLCH avec les mêmes paliers de clarté, la teinte seule
// change ; presque blanc près de 0. Repli sur orange et bleu si les deux teintes se confondent
// (teintes proches, couleur grise, ou confusion pour un daltonien rouge-vert).

// Couleur d'une sélection : celle de la famille politique des candidatures cochées (ADR 0016 :
// une catégorie, la sienne ; gauche au sens large en rose ; droite au sens large en bleu), sinon
// celle que partagent le plus de candidatures cochées (à égalité, la première dans l'ordre de la
// liste) ; null sans candidature ni couleur
export function couleurSelection(listes, cles) {
  const cochees = (listes ?? []).filter((x) => cles?.includes(x.cle));
  if (cochees.length && cochees.every((x) => x.categorie)) {
    const famille = couleurFamille(cochees);
    if (famille) return famille.toLowerCase();
  }
  const comptes = new Map();
  for (const x of listes ?? []) if (cles?.includes(x.cle) && x.couleur) comptes.set(x.couleur.toLowerCase(), (comptes.get(x.couleur.toLowerCase()) ?? 0) + 1);
  let meilleure = null;
  for (const [c, n] of comptes) if (!meilleure || n > comptes.get(meilleure)) meilleure = c;
  return meilleure;
}

const lineaire = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const rgbLineaire = (hex) => [1, 3, 5].map((i) => lineaire(parseInt(hex.slice(i, i + 2), 16) / 255));
function oklab([r, g, b]) {
  const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function rgbDepuisOklab([L, a, b]) {
  const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3);
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
const dansGamut = (rgb) => rgb.every((c) => c >= -1e-4 && c <= 1 + 1e-4);
const hexDepuisRgb = (rgb) => `#${rgb.map((c) => Math.round(gamma(Math.min(1, Math.max(0, c))) * 255).toString(16).padStart(2, "0")).join("")}`;

// Teinte (radians) et chroma OKLCH d'une couleur
function oklch(hex) {
  const [L, a, b] = oklab(rgbLineaire(hex));
  return { L, C: Math.hypot(a, b), h: Math.atan2(b, a) };
}
// Couleur de clarté L, de la teinte h, au chroma C réduit jusqu'à tenir dans le gamut sRGB
function teinteOklch(L, C, h) {
  let c = C;
  let rgb = rgbDepuisOklab([L, c * Math.cos(h), c * Math.sin(h)]);
  while (!dansGamut(rgb) && c > 0) {
    c = Math.max(0, c - 0.005);
    rgb = rgbDepuisOklab([L, c * Math.cos(h), c * Math.sin(h)]);
  }
  return hexDepuisRgb(rgb);
}
// Cinq paliers, du plus soutenu au plus clair : mêmes clartés que la rampe orange et bleu par
// défaut, chroma décroissant vers le blanc
const CLARTES = [0.6, 0.68, 0.77, 0.86, 0.94];
const CHROMAS = [1, 0.85, 0.62, 0.4, 0.16];
function rampeOklch(hex) {
  const { C, h } = oklch(hex);
  const chroma = Math.max(C, 0.12); // une couleur peu saturée garde une rampe lisible
  return CLARTES.map((L, i) => teinteOklch(L, chroma * CHROMAS[i], h));
}

// Vision deutéranope et protanope (matrices de Viénot, Brettel et Mollon, 1999, sur le RGB linéaire)
const DALTONISMES = [
  [0.29275, 0.70725, 0, 0.29275, 0.70725, 0, -0.02234, 0.02234, 1],
  [0.11238, 0.88762, 0, 0.11238, 0.88762, 0, 0.00401, -0.00401, 1],
];
const vue = (m, [r, g, b]) => [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b];
const distance = (x, y) => {
  const oy = oklab(y);
  return Math.hypot(...oklab(x).map((v, i) => v - oy[i]));
};

// Rampes { baisses, hausses } aux couleurs des deux sélections, ou null (repli sur orange et bleu) :
// couleur manquante ou grise, teintes à moins de 70°, ou deux teintes moyennes trop proches pour un
// daltonien rouge-vert (écart OKLab sous 0,1)
export function rampesSelection(couleurPlus, couleurMoins) {
  if (!couleurPlus || !couleurMoins) return null;
  const [p, m] = [oklch(couleurPlus), oklch(couleurMoins)];
  if (p.C < 0.05 || m.C < 0.05) return null;
  const ecartTeinte = Math.abs(((p.h - m.h + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  if (ecartTeinte < (70 * Math.PI) / 180) return null;
  const hausses = rampeOklch(couleurPlus);
  const baissesInverses = rampeOklch(couleurMoins);
  const [vp, vm] = [rgbLineaire(hausses[1]), rgbLineaire(baissesInverses[1])];
  if (DALTONISMES.some((matrice) => distance(vue(matrice, vp), vue(matrice, vm)) < 0.1)) return null;
  // Rampe des baisses : la plus soutenue d'abord (classe la plus basse), le plus clair près de 0
  return { baisses: baissesInverses, hausses: [...hausses].reverse() };
}

// Rampes d'une comparaison de sélections (carte_f5_page.js) : la sélection récente (ou A) pour les
// valeurs positives, l'autre pour les négatives ; undefined : orange et bleu
export function rampesDe(s) {
  return rampesSelection(couleurSelection(s.listes.recente, s.cles.recente), couleurSelection(s.listes.ancienne, s.cles.ancienne)) ?? undefined;
}

// Couleur d'une candidature comme sur la carte de son élection : catégorie de la nuance
// (municipales, législatives) ; teinte du catalogue (européennes) ; sinon teinte du candidat lue
// dans candidats.json (présidentielles, spec 0019)
export function couleurCategorie(categorie) {
  const palette = paletteCategories();
  return palette[categorie] ?? palette.sans_nuance;
}
export function couleurCandidat(candidats, teintes) {
  return (x) => {
    if (teintes) return teintes[x.no_panneau] ?? "#c9c7c1";
    return x.teinte ?? candidats.t1.find((c) => c.nom === x.nom && c.prenom === x.prenom)?.teinte ?? "#c9c7c1";
  };
}

// Couleur de la part d'une ou plusieurs candidatures (demande du propriétaire du 10/11/2026),
// d'après la catégorie de la nuance de chacune ([{ nuance, categorie }]) : une seule catégorie, sa
// couleur (extrême droite seule : marron ; extrême gauche seule : rouge) ; sinon la gauche au sens
// large (extrême gauche, gauche et écologistes) en rose, la droite au sens large (centre, droite,
// extrême droite) en bleu. Autre mélange, ou candidature sans nuance : null (rampe neutre)
const GAUCHE_LARGE = new Set(["EXG", "GAU"]);
// Écologistes rangés parmi les divers par la grille (LECO aux municipales et européennes, ECO aux
// législatives) : comptés à gauche pour la couleur et le choix par groupe, leur couleur reste la leur
// (demande du propriétaire du 11/11/2026)
const ECOLOGISTES = new Set(["LECO", "ECO"]);
export const groupeDe = (x) => (ECOLOGISTES.has(x?.nuance) ? "GAU" : x?.categorie);
const DROITE_LARGE = new Set(["CENT", "DTE", "EXD"]);
export function couleurFamille(candidatures) {
  const palette = paletteCategories();
  if (!candidatures?.length || candidatures.some((c) => !c?.categorie || c.categorie === "sans_nuance" || !palette[c.categorie])) return null;
  const categories = new Set(candidatures.map((c) => c.categorie));
  if (categories.size === 1) return palette[candidatures[0].categorie];
  if (candidatures.every((c) => GAUCHE_LARGE.has(groupeDe(c)))) return palette.GAU;
  if (candidatures.every((c) => DROITE_LARGE.has(c.categorie))) return palette.DTE;
  return null;
}

// Choix par groupe (ADR 0016, décision 4) : au-dessus d'une liste de cases, un bouton par
// catégorie présente coche toutes ses candidatures, ou les décoche si elles le sont toutes déjà.
// cases : le conteneur des cases ; candidatureDe : valeur d'une case -> { categorie, nuance } (son
// groupe : groupeDe, écologistes à gauche). Le changement est
// annoncé à la page par un événement « change » sur la dernière case touchée, comme un clic.
const NOMS_CATEGORIES = { EXG: "Extrême gauche", GAU: "Gauche", DIV: "Divers", CENT: "Centre", DTE: "Droite", EXD: "Extrême droite" };
export function barreGroupes(cases, candidatureDe) {
  const barre = Object.assign(document.createElement("div"), { className: "barre-groupes" });
  barre.setAttribute("role", "group");
  barre.setAttribute("aria-label", "Cocher par famille politique");
  const palette = paletteCategories();
  const entrees = () => [...cases.querySelectorAll("input[type=checkbox]")];
  const membres = (cat) => entrees().filter((x) => groupeDe(candidatureDe(x.value)) === cat);
  const presentes = Object.keys(NOMS_CATEGORIES).filter((cat) => membres(cat).length);
  const boutons = presentes.map((cat) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "bouton-groupe" });
    const pastille = b.appendChild(Object.assign(document.createElement("span"), { className: "pastille-groupe" }));
    pastille.style.backgroundColor = palette[cat];
    pastille.setAttribute("aria-hidden", "true");
    b.append(NOMS_CATEGORIES[cat]);
    b.addEventListener("click", () => {
      const m = membres(cat);
      const tout = m.every((x) => x.checked);
      const changees = m.filter((x) => x.checked === tout);
      for (const x of changees) x.checked = !tout;
      changees.at(-1)?.dispatchEvent(new Event("change", { bubbles: true }));
      maj();
    });
    return [cat, b];
  });
  const maj = () => {
    for (const [cat, b] of boutons) b.setAttribute("aria-pressed", String(membres(cat).every((x) => x.checked)));
  };
  cases.addEventListener("change", maj);
  cases.addEventListener("coches", maj); // coches posées par la page (adresse, autre mesure)
  barre.append(...boutons.map(([, b]) => b));
  maj();
  return presentes.length > 1 ? barre : null;
}
