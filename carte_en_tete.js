// « En tête » aux départements et aux régions, infobulles en barres, part d'une ou plusieurs
// nuances aux législatives (spec 0021, demandes du propriétaire du 24/11/2026). Fonctions pures,
// testées sous Node ; module chargé à la demande (jamais par la première vue).

import { couleurCategorie, couleurFamille } from "./couleurs_selection.js?v=19eeb3ff99";

// Sous Node (tests), la palette des catégories vient de carte_calcul.js, que la page charge comme
// script ordinaire avant ce module
if (typeof globalThis.paletteCategories !== "function" && typeof process !== "undefined") {
  const { createRequire } = await import("node:module");
  globalThis.paletteCategories = createRequire(import.meta.url)("./carte_calcul.js?v=19eeb3ff99").paletteCategories;
}

const NOMS_TOURS = { t1: "1er tour", t2: "2nd tour", dernier: "dernier tour" };
const DE_L_ECHELLE = { commune: "de la commune", departement: "du département", region: "de la région", circonscription: "de la circonscription" };
const pourcent = (v) => `${v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
const nombre = (v) => v.toLocaleString("fr-FR");

// Légende du dernier tour (décision 3) : les tours sont mêlés, commune par commune
export const LEGENDE_DERNIER = "Dernier tour : voix du tour décisif de chaque circonscription (le 2nd s'il a eu lieu, sinon le 1er), commune par commune ; une commune partagée dont une partie seulement a eu un 2nd tour compte au 1er.";

// Candidature (ou nuance) en tête d'une entité : la seule qui a le plus de voix ; à égalité,
// aucune (motif d'égalité, jamais une couleur au hasard) ; sans aucune voix, rien
export function teteEntite(voix) {
  const entrees = Object.entries(voix ?? {}).filter(([, v]) => v > 0);
  if (!entrees.length) return { cle: null, egalite: false, vide: true };
  const maximum = Math.max(...entrees.map(([, v]) => v));
  const premiers = entrees.filter(([, v]) => v === maximum).map(([cle]) => cle);
  return premiers.length > 1 ? { cle: null, egalite: true, exAequo: premiers } : { cle: premiers[0], voix: maximum, egalite: false };
}

// Phrases des états sans valeur (commune des législatives)
const ETATS = {
  pas_de_2nd_tour: "Pas de 2nd tour à l'échelle de la commune : député élu au 1er tour, ou 2nd tour dans une partie seulement de ses circonscriptions.",
  sans_exprime: "Aucune voix exprimée à ce tour.",
};

// Infobulle d'une commune, d'un département ou d'une région, sur le modèle d'un bureau : les
// trois premières candidatures en barres (ex aequo de la troisième compris), avec numéro de
// panneau s'il existe, couleur et part des exprimés, puis la ligne « En tête ».
// candidatures : {clé: {nom, numero|null, couleur}} (clé : numéro de panneau ou code de nuance)
export function contenuInfobulleEntite({ echelle, nom, tour, voix, exprimes, candidatures, etat }) {
  const titre = [nom, NOMS_TOURS[tour]].filter(Boolean).join(", ");
  const base = `% des exprimés ${DE_L_ECHELLE[echelle] ?? ""}`.trim();
  if (ETATS[etat]) return { titre, barres: [], enTete: null, base, texte: `${titre}. ${ETATS[etat]}` };
  const candidature = (cle) => candidatures?.[cle] ?? { nom: cle, numero: null, couleur: null };
  const classees = Object.entries(voix ?? {})
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  if (!(exprimes > 0) || !classees.length) return { titre, barres: [], enTete: null, base, texte: `${titre}. ${ETATS.sans_exprime}` };
  const troisieme = classees[2]?.[1];
  const gardees = troisieme == null ? classees : classees.filter(([, v]) => v >= troisieme);
  const barres = gardees.map(([cle, v]) => {
    const c = candidature(cle);
    return { cle, numero: c.numero ?? null, nom: c.nom, couleur: c.couleur, part: (v * 100) / exprimes, voix: v };
  });
  const tete = teteEntite(voix);
  const enTete = tete.cle ? { cle: tete.cle, nom: candidature(tete.cle).nom, part: (tete.voix * 100) / exprimes } : null;
  const lignes = barres.map((b) => `${b.numero != null ? `${b.numero} ` : ""}${b.nom} : ${pourcent(b.part)}`);
  const fin = enTete ? `En tête : ${enTete.nom}, ${pourcent(enTete.part)}` : tete.egalite ? "En tête : égalité de voix" : "";
  return { titre, barres, enTete, base, texte: [titre, ...lignes, base, fin].filter(Boolean).join(". ") };
}

// Part cumulée d'une ou plusieurs nuances, en % des exprimés ; null (jamais 0) sans exprimés ou
// sans 2nd tour. aucunCandidat : aucune nuance cochée n'a de voix ici (0 %, résultat publié)
export function partNuances({ voix, exprimes, nuances, etat }) {
  const somme = (nuances ?? []).reduce((s, n) => s + (voix?.[n] ?? 0), 0);
  const aucunCandidat = !(nuances ?? []).some((n) => voix != null && Object.hasOwn(voix, n));
  if (etat === "pas_de_2nd_tour" || !(exprimes > 0)) return { valeur: null, voix: somme, exprimes: exprimes ?? null, aucunCandidat };
  return { valeur: (somme * 100) / exprimes, voix: somme, exprimes, aucunCandidat };
}

// Texte de l'infobulle de la part cumulée de nuances
export function contenuInfobulleCumulNuances({ nom, tour, voix, exprimes, nuances, libelles, echelle = "commune" }) {
  const p = partNuances({ voix, exprimes, nuances });
  const noms = (nuances ?? []).map((n) => libelles?.[n] ?? n).join(", ");
  const titre = [nom, NOMS_TOURS[tour]].filter(Boolean).join(", ").replace(/^./, (x) => x.toUpperCase());
  const quoi = `${(nuances ?? []).length > 1 ? "Part cumulée des nuances" : "Part de la nuance"} ${noms}`;
  const valeur = p.valeur == null ? "aucune voix exprimée" : `${pourcent(p.valeur)} des exprimés (${nombre(p.voix)} voix sur ${nombre(p.exprimes)} exprimés)`;
  // Commune : aucun candidat de ces nuances dans sa circonscription ; département, région : aucune
  // voix dans aucune de ses communes (revue du 24/11/2026 : « circonscription » n'y a pas de sens)
  const plusieurs = (nuances ?? []).length > 1;
  const absent = !p.aucunCandidat ? "" : echelle === "commune" ? `Aucun candidat de ${plusieurs ? "ces nuances" : "cette nuance"} dans la circonscription` : `Aucune voix pour ${plusieurs ? "ces nuances" : "cette nuance"} ${{ region: "dans la région", circonscription: "dans la circonscription" }[echelle] ?? "dans le département"}`;
  return { texte: [titre, `${quoi} : ${valeur}`, absent].filter(Boolean).join(". "), valeur: p.valeur, aucunCandidat: p.aucunCandidat };
}

// Couleur de la part de nuances cochées : règle de l'ADR 0016 (écologistes à gauche)
export function couleurPartNuances({ nuances, categories }) {
  return couleurFamille((nuances ?? []).map((n) => ({ nuance: n, categorie: categories?.[n] })));
}

// Une case par nuance de nuances.json : libellé du ministère, catégorie, couleur de la catégorie
export function casesNuances(nuancesJson) {
  // Codes revalidés comme ceux de l'adresse (carte_calcul.js) : ils entrent dans un chemin de fichier
  return Object.entries(nuancesJson?.nuances ?? {}).filter(([code]) => /^[A-Z]{1,4}$/.test(code)).map(([code, n]) => ({ code, libelle: n.libelle, categorie: n.categorie, couleur: couleurCategorie(n.categorie) }));
}

// Candidatures d'un tour pour les infobulles et la légende : {clé: {nom, numero, couleur}}. Aux
// législatives, une par nuance (clé : son code ; couleur : celle de sa catégorie) ; sinon une par
// panneau (couleur : celle de la carte, teinte du candidat ou de la liste)
export function candidaturesDe(etatPage, tour) {
  if (etatPage.entree.id.endsWith("_legi")) {
    return Object.fromEntries(Object.entries(etatPage.nuances?.nuances ?? {}).map(([code, n]) => [code, { nom: n.libelle, numero: null, couleur: couleurCategorie(n.categorie) }]));
  }
  const teintes = etatPage.entree.teintes; // européennes : teinte de chaque liste
  return Object.fromEntries(
    (etatPage.candidats?.[tour] ?? []).map((x) => [String(x.no_panneau), { nom: x.libelle_abrege ?? `${x.prenom} ${x.nom}`, numero: x.no_panneau, couleur: teintes?.[x.no_panneau] ?? x.teinte ?? "#c9c7c1" }]),
  );
}
