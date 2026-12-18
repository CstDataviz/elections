// F3 : calculs de la carte des résultats (spec 0004 ; municipales 2026 et catalogue : spec 0006,
// ADR 0005).
// Fonctions pures, sans accès à la page ni à la carte : testées sous Node (tests/js/), chargées
// telles quelles par le navigateur. « Non calculable » vaut toujours null, jamais 0 ; une
// commune sans résultat à un tour est null, jamais une commune à zéro.
"use strict";

const PETITE_BASE = 50; // inscrits (participation) ou exprimés (part) : en dessous, pourcentages fragiles
const ZOOM_DETAIL = 8; // à partir de ce zoom, les contours détaillés des départements se chargent
const TOURS = ["t1", "t2"];
const INDICATEURS = ["participation", "ecart_participation", "part_candidat"];
const NOM_TOUR = { t1: "1er tour", t2: "2nd tour" };
const CODE_COMMUNE = /^(?:[0-9]{5}|2[AB][0-9]{3}|ZZ[0-9]{3})$/;

// Palettes de la carte (spec 0012, décision 2 ; choix du propriétaire du 30/10/2026) : plus la
// valeur est forte, plus la teinte est soutenue ; une valeur faible part vers le blanc, pour le
// contraste entre classes. Séquentielle : du blanc bleuté au bleu vif ; divergente : orange
// (baisse) ↔ blanc ↔ bleu (hausse), lisible par les daltoniens. Chaque classe a un contraste
// d'au moins 3:1 sur le fond #111214 (4,3:1 à 17:1) ; classes voisines distinctes sous les trois
// daltonismes (ΔE ≥ 10, simulation de Machado ; dernier bleu foncé le 03/11/2026 pour la tritanopie).
const PALETTES = {
  sequentielle: ["#eef4fd", "#c2d9f8", "#8fbaf3", "#5c9cf5", "#2a76e6"],
  divergente: ["#e8742a", "#f0a066", "#f4d3b8", "#cfe0f8", "#80b1f2", "#2a76e6"],
};

const nombreFrancais = new Intl.NumberFormat("fr-FR");
const comparateurFrancais = new Intl.Collator("fr", { sensitivity: "base" });
const fini = (v) => typeof v === "number" && Number.isFinite(v);
const division = (a, b) => (!fini(a) || !fini(b) || b === 0 ? null : (a * 100) / b);
const effectif = (n) => nombreFrancais.format(n);

// --- Indicateurs ---------------------------------------------------------------------------

function participation(c) {
  return c ? division(c.votants, c.inscrits) : null;
}

// Voix d'un ou plusieurs panneaux ; une absente : null
function voixDe(c, panneau) {
  const voix = c?.voix ? [panneau].flat().map((p) => c.voix[p]) : [];
  return voix.length && voix.every(fini) ? voix.reduce((a, b) => a + b) : null;
}
const partCandidat = (c, panneau) => (c ? division(voixDe(c, panneau), c.exprimes) : null);
// Candidatures d'une part : la principale, puis les additionnées
const panneaux = (m) => [m.candidat, ...(m.ajouts ?? [])];

function ecartDeuxTours(c1, c2) {
  const p1 = participation(c1);
  const p2 = participation(c2);
  return p1 == null || p2 == null ? null : p2 - p1;
}

function valeurMesure(mesure, c1, c2) {
  const c = mesure.tour === "t2" ? c2 : c1;
  if (mesure.indicateur === "participation") return participation(c);
  if (mesure.indicateur === "part_candidat") return partCandidat(c, panneaux(mesure));
  if (mesure.indicateur === "ecart_participation") return ecartDeuxTours(c1, c2);
  return null;
}

// Une base nulle n'est pas une petite base : la valeur n'est simplement pas calculable.
function petiteBase(c, indicateur) {
  if (!c) return false;
  const base = indicateur === "part_candidat" ? c.exprimes : c.inscrits;
  return fini(base) && base > 0 && base < PETITE_BASE;
}

// --- Classes et couleurs -------------------------------------------------------------------

// Une valeur égale à un seuil va dans la classe supérieure (légende, spec « Classes »).
function classer(valeur, seuils) {
  if (!fini(valeur)) return null;
  return seuils.filter((s) => valeur >= s).length;
}

function elementsLegende(valeurs, seuils, couleurs) {
  const comptes = new Array(seuils.length + 1).fill(0);
  let manquantes = 0;
  for (const v of valeurs) {
    const classe = classer(v, seuils);
    if (classe == null) manquantes += 1;
    else comptes[classe] += 1;
  }
  return [
    ...comptes.map((communes, classe) => ({ classe, couleur: couleurs[classe], communes })),
    { manquant: true, couleur: null, communes: manquantes },
  ];
}

function palette(type) {
  return [...PALETTES[type]];
}

// Écart de participation exactement nul : ni baisse ni hausse, donc une teinte neutre, gris clair
// hors des deux gammes, hors des classes (décision du propriétaire du 18/10/2026).
const NEUTRE = "#a9a7a1";
const TOLERANCE_NUL = 1e-9; // différence de deux pourcentages égaux, aux arrondis près
const ecartNul = (mesure, valeur) => mesure.indicateur === "ecart_participation" && fini(valeur) && Math.abs(valeur) < TOLERANCE_NUL;

function couleurValeur(mesure, valeur, seuils, couleurs) {
  if (ecartNul(mesure, valeur)) return NEUTRE;
  const classe = classer(valeur, seuils);
  return classe == null ? null : couleurs[classe];
}

// Légende de la mesure : pour l'écart, les communes à écart nul ont leur propre entrée, placée
// entre les baisses et les hausses, et ne sont comptées dans aucune classe.
function elementsLegendeMesure(mesure, valeurs, seuils, couleurs) {
  if (mesure.indicateur !== "ecart_participation") return elementsLegende(valeurs, seuils, couleurs);
  const nuls = valeurs.filter((v) => ecartNul(mesure, v)).length;
  const elements = elementsLegende(valeurs.filter((v) => !ecartNul(mesure, v)), seuils, couleurs);
  const premiereHausse = seuils.filter((s) => s <= 0).length;
  elements.splice(premiereHausse, 0, { neutre: true, couleur: NEUTRE, communes: nuls });
  return elements;
}

// Couleurs des classes quand des seuils ont été fusionnés (moins de classes que de teintes) :
// teintes réparties sur la gamme ; en divergent, chaque côté garde les teintes proches du centre.
function couleursClasses(type, seuils) {
  const teintes = PALETTES[type];
  if (type === "divergente") {
    const negatives = seuils.filter((s) => s <= 0).length;
    const positives = seuils.length + 1 - negatives;
    return [...teintes.slice(3 - negatives, 3), ...teintes.slice(3, 3 + positives)];
  }
  const n = seuils.length + 1;
  if (n === 1) return [teintes[2]];
  return Array.from({ length: n }, (_, i) => teintes[Math.round((i * (teintes.length - 1)) / (n - 1))]);
}

// Motifs des états sans couleur : trait gris #8A8A8A (5,4:1 sur le fond) sur fond transparent ;
// la texture, pas seulement la couleur, distingue chaque état (spec 0006, décision 3).
const TRAIT_MOTIF = [138, 138, 138, 255];
const COTE_MOTIF = 8;

function genererMotif(trace) {
  const data = new Uint8Array(COTE_MOTIF * COTE_MOTIF * 4);
  for (let y = 0; y < COTE_MOTIF; y++) {
    for (let x = 0; x < COTE_MOTIF; x++) if (trace(x, y)) data.set(TRAIT_MOTIF, (y * COTE_MOTIF + x) * 4);
  }
  return { width: COTE_MOTIF, height: COTE_MOTIF, data };
}

// Hachures obliques : donnée manquante
const genererMotifManquant = () => genererMotif((x, y) => (x + y) % COTE_MOTIF < 2);
// Points : pas de 2nd tour (municipales, vue du 2nd tour)
const genererMotifPoints = () => genererMotif((x, y) => x % 4 < 2 && y % 4 < 2 && (x < 4) === (y < 4));
// Traits verticaux : égalité de voix entre listes de catégories différentes
const genererMotifEgalite = () => genererMotif((x) => x % 4 === 0);

// --- Municipales : liste en tête (spec 0006) ----------------------------------------------------

const CATEGORIES = ["EXG", "GAU", "DIV", "CENT", "DTE", "EXD"];
// Mêmes couleurs que nuances.json (elections/f3_carte.py) ; contraste ≥ 3:1 sur #111214
const PALETTE_CATEGORIES = {
  EXG: "#F2460D",
  GAU: "#E8708A",
  DIV: "#45C4B0",
  CENT: "#F2C14E",
  DTE: "#5C9CF5",
  EXD: "#A0703C",
  sans_nuance: "#5F6168",
};

function paletteCategories() {
  return { ...PALETTE_CATEGORIES };
}

const possede = (objet, cle) => objet != null && cle != null && Object.hasOwn(objet, cle);

// Le 2nd tour s'il a eu lieu, sinon le 1er ; null pour une commune absente des deux.
function dernierTour(code, tetes) {
  if (possede(tetes.t2, code)) return "t2";
  return possede(tetes.t1, code) ? "t1" : null;
}

// tete = [nuance, voix, exprimés, nombre de listes, (nuances des listes à égalité)]. Égalité entre
// catégories différentes (ou avec une liste sans nuance) : aucune catégorie n'est choisie.
// Candidat en tête d'une commune (présidentielle) : le plus de voix ; égalité en tête signalée,
// jamais départagée ; sans exprimé ou sans voix : non calculable, jamais un zéro.
// c = {exprimes, voix: {panneau: voix}}
function candidatEnTete(c) {
  if (!c?.voix || !fini(c.exprimes) || c.exprimes <= 0) return { etat: "non_calculable" };
  const lignes = Object.entries(c.voix).filter(([, v]) => fini(v));
  if (!lignes.length) return { etat: "non_calculable" };
  const max = Math.max(...lignes.map(([, v]) => v));
  if (!(max > 0)) return { etat: "non_calculable" };
  const premiers = lignes.filter(([, v]) => v === max).map(([p]) => Number(p));
  const candidats = lignes.filter(([, v]) => v > 0).length;
  if (premiers.length > 1) return { etat: "egalite", panneaux: premiers, voix: max, part: (max * 100) / c.exprimes, candidats };
  return { etat: "valeur", panneau: premiers[0], voix: max, part: (max * 100) / c.exprimes, candidats };
}

// Rapport de force (demande du propriétaire du 30/10/2026) : la teinte dit qui est en tête,
// l'intensité sa part des exprimés. Duel : moins de 55 %, 55 à 60, 60 à 70, 70 % et plus ; trois
// candidatures ou plus : moins de 30 %, 30 à 40, 40 à 50, 50 % et plus. Classe la plus faible vers
// le blanc, comme les autres palettes ; une valeur égale à un seuil va dans la classe supérieure.
const SEUILS_DUEL = [55, 60, 70];
const SEUILS_PLURIEL = [30, 40, 50];
const VERS_LE_BLANC = [0.62, 0.4, 0.18, 0];
function intensiteTete(part, candidats) {
  const seuils = candidats === 2 ? SEUILS_DUEL : SEUILS_PLURIEL;
  return { classe: classer(part, seuils), seuils };
}
function teinteIntensite(hex, classe) {
  const t = VERS_LE_BLANC[classe] ?? 0;
  const canal = (i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + 255 * t);
  return `#${[1, 3, 5].map((i) => canal(i).toString(16).padStart(2, "0")).join("")}`;
}

// Gamme de n classes dans la teinte d'un candidat (part d'un candidat, demande du propriétaire du
// 04/11/2026) : du plus clair (82 % vers le blanc) à la teinte elle-même
function rampeTeinte(hex, n) {
  const canal = (i, t) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + 255 * t);
  return Array.from({ length: n }, (_, k) => {
    const t = n > 1 ? 0.82 * (1 - k / (n - 1)) : 0;
    return `#${[1, 3, 5].map((i) => canal(i, t).toString(16).padStart(2, "0")).join("")}`;
  });
}

function categorieTete(tete, nuances) {
  const [nuance, , , listes, egalite] = tete;
  const enTete = egalite ?? [nuance];
  const base = { egalite: Boolean(egalite), listeUnique: listes === 1 };
  if (enTete.every((n) => !n)) return { etat: "sans_nuance", categorie: null, ...base };
  const categories = new Set(enTete.map((n) => (n ? nuances.nuances[n]?.categorie ?? null : null)));
  if (categories.size === 1 && !categories.has(null)) return { etat: "categorie", categorie: [...categories][0], ...base };
  return { etat: "egalite", categorie: null, ...base };
}

// Codes sans résultat de l'appariement, en ensembles (préparés une fois par fichier)
const ensemblesAppariement = new WeakMap();
function codesSansValeur(appariement) {
  if (!ensemblesAppariement.has(appariement)) {
    ensemblesAppariement.set(appariement, {
      nonTraitees: new Set(appariement.non_traitees?.liste ?? []),
      sansResultat: new Set((appariement.contours_sans_resultat?.liste ?? []).map((e) => e.code)),
    });
  }
  return ensemblesAppariement.get(appariement);
}

// État d'une commune dans une vue {tour, indicateur} ; `tour` est le tour réellement retenu.
// « Sans nuance » est un état de la commune, jamais une donnée manquante.
function etatCommune(code, vue, donnees) {
  const { tetes } = donnees;
  const vide = { categorie: null, tour: null, egalite: false, listeUnique: false };
  const sans = codesSansValeur(donnees.appariement);
  if (sans.nonTraitees.has(code)) return { etat: "non_traitee", ...vide };
  if (!possede(tetes.t1, code)) return { etat: "sans_resultat", ...vide };
  const ecart = vue.indicateur === "ecart_participation";
  const tour = ecart ? "t2" : vue.tour === "dernier" ? dernierTour(code, tetes) : vue.tour;
  if (!possede(tetes[tour], code)) return { etat: "pas_de_2nd_tour", ...vide };
  if (vue.indicateur !== "tete") return { etat: "valeur", ...vide, tour };
  return { ...categorieTete(tetes[tour][code], donnees.nuances), tour };
}

// Légende de la liste en tête : communes et inscrits (du tour retenu) par entrée, jamais de voix.
// La somme des communes égale le nombre de contours dessinés.
function elementsLegendeMunicipales(donnees, vue) {
  const vueTete = { tour: vue.tour, indicateur: "tete" };
  const comptes = new Map();
  const compter = (cle, inscrits, listeUnique) => {
    const e = comptes.get(cle) ?? { cle, communes: 0, inscrits: 0, dontListeUnique: 0 };
    e.communes += 1;
    e.inscrits = inscrits == null || e.inscrits == null ? null : e.inscrits + inscrits;
    e.dontListeUnique += listeUnique ? 1 : 0;
    comptes.set(cle, e);
  };
  for (const code of Object.keys(donnees.tetes.t1)) {
    const e = etatCommune(code, vueTete, donnees);
    const tour = e.tour ?? "t1";
    const inscrits = donnees.participations[tour]?.[code]?.[0] ?? null;
    compter(e.etat === "categorie" ? e.categorie : e.etat, inscrits, e.listeUnique);
  }
  // Polynésie : inscrits du 1er tour donnés par l'appariement ; contours sans résultat : aucun
  // inscrit connu, null et jamais 0
  const { non_traitees: nonTraitees, contours_sans_resultat: sansResultat } = donnees.appariement;
  if (nonTraitees?.liste.length) {
    comptes.set("non_traitee", { cle: "non_traitee", communes: nonTraitees.liste.length, inscrits: nonTraitees.inscrits ?? null, dontListeUnique: 0 });
  }
  if (sansResultat?.liste.length) {
    comptes.set("sans_resultat", { cle: "sans_resultat", communes: sansResultat.liste.length, inscrits: null, dontListeUnique: 0 });
  }
  const zero = (cle) => ({ cle, communes: 0, inscrits: 0, dontListeUnique: 0 });
  const categories = CATEGORIES.map((cle) => {
    const c = donnees.nuances.categories[cle];
    const nuances = Object.entries(donnees.nuances.nuances)
      .filter(([, n]) => n.categorie === cle)
      .map(([code, n]) => ({ code, libelle: n.libelle }));
    return { ...(comptes.get(cle) ?? zero(cle)), libelle: c.libelle, couleur: c.couleur, origine: c.origine, nuances };
  });
  const elements = [...categories, comptes.get("sans_nuance") ?? zero("sans_nuance")];
  if (comptes.has("egalite")) elements.push(comptes.get("egalite"));
  if (vue.tour === "t2") elements.push(comptes.get("pas_de_2nd_tour") ?? zero("pas_de_2nd_tour"));
  for (const cle of ["non_traitee", "sans_resultat"]) if (comptes.has(cle)) elements.push(comptes.get(cle));
  return elements;
}

// --- Municipales : panneau et infobulle d'une commune (spec 0006, critère 14) -----------------

// commune = enregistrement de f4/2026_muni/dep-<dep>.json : {code, nom, t1, t2 | null, listes:
// {t1: [[panneau, libellé, nuance, voix]], t2: [[panneau, libellé, nuance, tête, voix]]}}
const VILLES_DEUX_SCRUTINS = new Set(["75056", "69123", "13055"]);
// Mentions signalées par contenuPanneauMunicipales, dans l'ordre d'affichage ; l'infobulle reprend
// toutes sauf « sans nuance », déjà dite à la place de la nuance.
const MENTIONS_TETE = {
  listeUnique: "Une seule liste se présentait : liste unique.",
  sansNuance: "Le ministère n'attribue pas de nuance dans cette commune.",
  egalite: "Égalité de voix entre les listes en tête : la première dans l'ordre de la source est affichée.",
  anomalie: "Anomalie de la source : la liste en tête a plus de voix que d'exprimés ; la part est affichée telle quelle.",
};
const PAS_DE_2ND_TOUR = "pas de 2nd tour : sièges attribués dès le 1er tour, selon le ministère de l'Intérieur";

// Législatives : 2nd tour dans une partie seulement des circonscriptions de la commune (Toulouse)
const T2_PARTIEL = "le 2nd tour n'a eu lieu que dans une partie de ses circonscriptions : il se lit à l'échelle de la circonscription ou du bureau";

function tourTexte(tour, commune, dates) {
  const base = `${NOM_TOUR[tour]} du ${dateCourte(dates[tour])}`;
  if (tour === "t1" && commune.t2_partiel) return `${base}, 2nd tour dans une partie de ses circonscriptions`;
  return tour === "t1" && !commune.t2 ? `${base}, pas de 2nd tour` : base;
}

function contenuPanneauMunicipales(commune, vue, nuances, dates) {
  const tour = vue.tour === "dernier" ? (commune.t2 ? "t2" : "t1") : vue.tour;
  const lien = lienTousResultats(commune.code, commune.nom);
  const commun = { titre: commune.nom, lienFiche: lien?.href ?? null, titreLien: lien?.texte ?? null };
  if (!commune[tour]) {
    return { ...commun, etat: "pas_de_2nd_tour", tour, tete: null, mentions: [], message: `Dans cette commune, ${commune.t2_partiel ? T2_PARTIEL : PAS_DE_2ND_TOUR}.` };
  }
  const { exprimes, votants, inscrits } = commune[tour];
  const listes = commune.listes[tour]
    .map((l) => {
      const voix = l[l.length - 1];
      const part = division(voix, exprimes);
      return { panneau: l[0], libelle: l[1], nuance: l[2] || null, voix, part, partTexte: formaterPourcentage(part) };
    })
    .sort((a, b) => b.voix - a.voix);
  const maximum = listes[0].voix;
  const aEgalite = listes.filter((l) => l.voix === maximum);
  const tete = [listes[0].nuance, maximum, exprimes, listes.length, ...(aEgalite.length > 1 && maximum > 0 ? [aEgalite.map((l) => l.nuance)] : [])];
  const c = categorieTete(tete, nuances);
  const participationTour = division(votants, inscrits);
  const indicateurs = { listeUnique: c.listeUnique, sansNuance: c.etat === "sans_nuance", egalite: c.egalite, anomalie: maximum > exprimes };
  const mentions = [];
  // Législatives : commune partagée, le chiffre additionne des candidats de scrutins distincts
  const circs = commune.circonscriptions?.length ?? 0;
  // ou plusieurs candidats de la nuance en tête (noms séparés par « ; »)
  if (circs > 1 || (circs && / ; |candidats de cette nuance/.test(listes[0].libelle))) mentions.push(`${circs > 1 ? `Commune partagée entre ${circs} circonscriptions : v` : "V"}oix des candidats de même nuance additionnées, part calculée sur les exprimés de toute la commune : ce n'est le résultat d'aucun candidat, et pas forcément la nuance du candidat arrivé premier.`);
  else if (VILLES_DEUX_SCRUTINS.has(commune.code)) {
    mentions.push("Deux élections ont eu lieu le même jour : le conseil municipal, élu sur toute la ville (résultats ci-dessus), et les conseils d'arrondissement, élus par secteur, qui ne sont pas affichés.");
  }
  for (const cle of Object.keys(MENTIONS_TETE)) if (indicateurs[cle]) mentions.push(MENTIONS_TETE[cle]);
  if (fini(exprimes) && exprimes < PETITE_BASE) mentions.push(`Moins de ${PETITE_BASE} exprimés : quelques voix suffisent à faire varier fortement les parts.`);
  return {
    ...commun,
    etat: c.etat,
    tour,
    tourTexte: tourTexte(tour, commune, dates),
    tete: {
      libelle: listes[0].libelle,
      nuance: listes[0].nuance,
      nuanceLibelle: listes[0].nuance ? nuances.nuances[listes[0].nuance]?.libelle ?? null : null,
      categorie: c.categorie,
      voix: maximum,
      part: listes[0].part,
      partTexte: listes[0].partTexte,
      base: "exprimés du même tour",
    },
    nombreDeListes: listes.length,
    // Toutes les listes du tour, de la plus forte à la plus faible, avec la catégorie de leur nuance
    // (fiche colorée, spec 0017, critère 17)
    listes: listes.map((l) => ({ ...l, categorie: l.nuance ? nuances.nuances[l.nuance]?.categorie ?? null : null })),
    indicateurs,
    participation: { valeur: participationTour, valeurTexte: formaterPourcentage(participationTour), base: "inscrits" },
    mentions,
  };
}

function texteInfobulleMunicipales({ code, nom, etat, vue, commune, nuances, dates }) {
  const titre = nom ?? code;
  if (etat === "non_traitee") return `${titre} : Polynésie française, résultats non traités par le site.`;
  if (etat === "sans_resultat" || !commune) return `${titre} : Aucun résultat sous ce code dans les fichiers du ministère.`;
  const p = contenuPanneauMunicipales(commune, vue, nuances, dates);
  if (etat === "pas_de_2nd_tour" || !p.tete) return `${titre} : ${commune.t2_partiel ? T2_PARTIEL : PAS_DE_2ND_TOUR}.`;
  const nuance = p.tete.nuance ? `${p.tete.nuanceLibelle ?? p.tete.nuance} (${p.tete.nuance})` : "le ministère n'attribue pas de nuance dans cette commune";
  const texte = `${titre}, ${p.tourTexte}. Liste en tête : ${p.tete.libelle}, ${nuance} ; ${effectif(p.tete.voix)} voix, ${p.tete.partTexte} des exprimés.`;
  const notes = ["listeUnique", "egalite", "anomalie"].filter((cle) => p.indicateurs[cle]).map((cle) => MENTIONS_TETE[cle]);
  return [texte, ...notes].join(" ");
}

// --- Municipales : tableau du département et décompte national (spec 0006, critère 25) -------

// Une ligne par commune du fichier du département (f4), au tour retenu par la vue ; une ligne
// « non traitée » sans aucune valeur par commune de Polynésie. Jamais de zéro à la place d'une absence.
function lignesTableauMunicipales({ communes, vue, nuances, dates, nonTraitees = [] }) {
  const lignes = communes.map((commune) => {
    const p = contenuPanneauMunicipales(commune, vue, nuances, dates);
    const base = { code: commune.code, nom: commune.nom, tour: p.tour, etat: p.etat };
    if (!p.tete) return { ...base, inscrits: null, voix: null, part: null, partTexte: "—", listes: null, categorie: null };
    return {
      ...base,
      inscrits: commune[p.tour].inscrits,
      libelleListe: p.tete.libelle,
      nuance: p.tete.nuance,
      nuanceLibelle: p.tete.nuanceLibelle,
      categorie: p.tete.categorie,
      categorieLibelle: p.tete.categorie ? nuances.categories[p.tete.categorie]?.libelle ?? null : null,
      voix: p.tete.voix,
      part: p.tete.part,
      partTexte: p.tete.partTexte,
      listes: p.nombreDeListes,
      egalite: p.indicateurs.egalite,
      petiteBase: fini(commune[p.tour].exprimes) && commune[p.tour].exprimes < PETITE_BASE,
    };
  });
  for (const { code, nom } of nonTraitees) {
    lignes.push({ code, nom, etat: "non_traitee", tour: null, inscrits: null, voix: null, part: null, partTexte: "—", listes: null, categorie: null });
  }
  return lignes;
}

const LIBELLES_DECOMPTE = {
  sans_nuance: "Sans nuance attribuée",
  egalite: "Égalité entre listes de catégories différentes",
  pas_de_2nd_tour: "Pas de 2nd tour",
  non_traitee: "Polynésie française (non traitée ; inscrits du 1er tour)",
  sans_resultat: "Aucun résultat sous ce code",
};

// Décompte national de la légende en tableau à en-têtes associés (th scope=col et scope=row)
function structureDecompteNational(legende) {
  return {
    legende: "Décompte national : communes et inscrits par catégorie de la liste en tête",
    entetesColonnes: ["Catégorie ou état", "Communes", "Dont à liste unique", "Inscrits de ces communes (pas des voix)"],
    lignes: legende.map((e) => ({
      entete: e.libelle ?? LIBELLES_DECOMPTE[e.cle] ?? e.cle,
      cellules: [effectif(e.communes), effectif(e.dontListeUnique ?? 0), e.inscrits == null ? "—" : effectif(e.inscrits)],
    })),
  };
}

// --- Textes --------------------------------------------------------------------------------

// Une part positive arrondie à 0,00 se lirait « aucune voix » : « moins de 0,01 % »
function formaterPourcentage(v) {
  if (fini(v) && v > 0 && v < 0.005) return "moins de 0,01\u00a0%";
  if (!fini(v)) return "—";
  // Moitié vers le haut comme le ministère (0,425 donne 0,43)
  const c = Math.sign(v) * Math.round(+Math.abs(v * 100).toPrecision(12));
  return `${(c / 100).toFixed(2).replace(".", ",")} %`;
}

function formaterPoints(v) {
  if (!fini(v)) return "—";
  const signe = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${signe}${Math.abs(v).toFixed(2).replace(".", ",")} points`;
}

const formaterValeur = (mesure, v) =>
  mesure.indicateur === "ecart_participation" ? formaterPoints(v) : formaterPourcentage(v);

function descriptionMesure(mesure) {
  if (mesure.indicateur === "part_candidat") {
    return { base: "exprimés", formule: `${mesure.ajouts ? "somme des voix des candidatures choisies" : "voix"} ÷ exprimés du même tour × 100` };
  }
  if (mesure.indicateur === "ecart_participation") {
    return {
      base: "inscrits",
      formule: "participation au 2nd tour moins participation au 1er tour, en points de pourcentage (chacune : votants ÷ inscrits du même tour) ; une hausse ne dit pas quels électeurs sont venus voter en plus, ni une baisse lesquels se sont abstenus",
    };
  }
  return { base: "inscrits", formule: "votants ÷ inscrits du même tour × 100" };
}

function enteteTableau(mesure, nomCandidat) {
  if (mesure.indicateur === "part_candidat") {
    return `Part ${mesure.ajouts ? "cumulée " : nomCandidat ? `de ${nomCandidat} ` : "du candidat "}au ${NOM_TOUR[mesure.tour]} (% des exprimés)`;
  }
  if (mesure.indicateur === "ecart_participation") {
    return "Écart de participation entre les tours (points ; base : inscrits)";
  }
  return `Participation au ${NOM_TOUR[mesure.tour]} (% des inscrits)`;
}

function effectifsTexte(mesure, c1, c2) {
  const participationTour = (c) => (c ? `${effectif(c.votants)} votants sur ${effectif(c.inscrits)} inscrits` : "aucun résultat");
  if (mesure.indicateur === "ecart_participation") {
    return `1er tour : ${participationTour(c1)} ; 2nd tour : ${participationTour(c2)}`;
  }
  const c = mesure.tour === "t2" ? c2 : c1;
  if (!c) return `Aucun résultat au ${NOM_TOUR[mesure.tour]}`;
  if (mesure.indicateur === "part_candidat") {
    // Voix pas encore chargées : on ne fabrique pas de zéro
    const voix = voixDe(c, panneaux(mesure));
    return `${voix == null ? "voix non disponibles" : `${effectif(voix)} voix`} sur ${effectif(c.exprimes)} exprimés`;
  }
  return participationTour(c);
}

function mentionsCommune(code, enregistrements, indicateur) {
  const mentions = [];
  if (enregistrements.some((c) => petiteBase(c, indicateur))) {
    const base = indicateur === "part_candidat" ? "exprimés" : "inscrits";
    mentions.push(`Petite base : moins de ${PETITE_BASE} ${base}, quelques électeurs suffisent à faire varier fortement le pourcentage.`);
  }
  if (code === "75056") {
    mentions.push("Le total de Paris comprend le bureau JUS1 : vote par correspondance des personnes détenues de toute la France.");
  }
  return mentions;
}

function contenuCommune({ code, nom, t1, t2 }, mesure) {
  const valeur = valeurMesure(mesure, t1, t2);
  const enregistrements = mesure.indicateur === "ecart_participation" ? [t1, t2] : [mesure.tour === "t2" ? t2 : t1];
  return {
    titre: nom,
    valeur,
    valeurTexte: formaterValeur(mesure, valeur),
    base: descriptionMesure(mesure).base,
    effectifs: effectifsTexte(mesure, t1, t2),
    mentions: mentionsCommune(code, enregistrements, mesure.indicateur),
  };
}

// Lien du panneau vers la fiche de la commune, tous scrutins (F4, spec 0005)
function lienTousResultats(code, nom) {
  if (typeof code !== "string" || !CODE_COMMUNE.test(code)) return null;
  return { href: `commune.html?code=${code}`, texte: `Tous les résultats de ${nom}` };
}

// Résumé « Sur la carte » d'une commune pour un tour : effectifs et participation. Les voix des
// candidats sont dans la fiche (spec 0007, décision 1).
function contenuPanneau({ code, nom, resultat, annee }) {
  const valeur = participation(resultat);
  const mentions = mentionsCommune(code, [resultat], "participation");
  // Élection ancienne sur les communes d'aujourd'hui (ADR 0017) : une somme est dite comme telle
  const epoque = Object.values(resultat?.epoque ?? {}).map((e) => e.nom).join(", ");
  if (resultat?.partagee) mentions.push(`Valeur partagée : somme de ${epoque} (${annee}), redécoupées depuis, comptée une fois par département et région.`);
  else if (resultat?.regroupe?.length > 1) mentions.push(`Somme des ${resultat.regroupe.length} communes de ${annee} : ${epoque}.`);
  if (resultat && fini(resultat.exprimes) && resultat.exprimes > 0 && resultat.exprimes < PETITE_BASE) {
    mentions.push(`Moins de ${PETITE_BASE} exprimés : les parts des candidats sont fragiles.`);
  }
  return {
    titre: nom,
    effectifs: { inscrits: resultat.inscrits, votants: resultat.votants, exprimes: resultat.exprimes },
    participation: { valeur, valeurTexte: formaterPourcentage(valeur), base: "inscrits" },
    mentions,
  };
}

// --- Bandeau de comptage ---------------------------------------------------------------------

function construireBandeau(appariement, communes, mesure) {
  const tour = mesure.tour ?? "t2";
  const a = appariement[tour];
  const horsCarte = new Set();
  for (const categorie of Object.values(a.hors_carte.categories)) for (const e of categorie.liste) horsCarte.add(e.code);
  for (const e of a.sans_contour.liste) horsCarte.add(e.code);
  const donneesManquantes = { communes: 0, inscrits: 0 };
  const petitesBases = { communes: 0 };
  for (const [code, c] of Object.entries(communes[tour] ?? {})) {
    if (horsCarte.has(code)) continue; // le bandeau parle de la carte
    const valeur = valeurMesure(mesure, communes.t1?.[code] ?? null, communes.t2?.[code] ?? null);
    if (valeur == null) {
      donneesManquantes.communes += 1;
      donneesManquantes.inscrits += fini(c.inscrits) ? c.inscrits : 0;
    }
    if (petiteBase(c, mesure.indicateur)) petitesBases.communes += 1;
  }
  return {
    cartographiees: { communes: a.cartographiees.communes, inscrits: a.cartographiees.inscrits },
    sansContour: { communes: a.sans_contour.communes, inscrits: a.sans_contour.inscrits },
    horsCarte: { communes: a.hors_carte.communes, inscrits: a.hors_carte.inscrits },
    contoursSansResultat: { communes: a.contours_sans_resultat.communes },
    donneesManquantes,
    petitesBases,
  };
}

// --- Vue de la carte -----------------------------------------------------------------------

// Une emprise qui touche le bord de la vue compte comme visible (décision 5 du 16/10/2026).
const touche = ([ouest, sud, est, nord], vue) => !(est < vue.ouest || ouest > vue.est || nord < vue.sud || sud > vue.nord);

function choisirDepartements(vue, index, dejaCharges) {
  if (!fini(vue.zoom) || vue.zoom < ZOOM_DETAIL) return [];
  const charges = new Set(dejaCharges);
  return Object.keys(index)
    .sort()
    .filter((dep) => !charges.has(dep) && touche(index[dep].emprise, vue));
}

function departementCourant({ departementSelection, departementChoisi, zoom, centre, index }) {
  if (departementSelection) return departementSelection;
  if (departementChoisi) return departementChoisi;
  if (!centre || !fini(zoom) || zoom < ZOOM_DETAIL) return null;
  const point = { ouest: centre.lon, est: centre.lon, sud: centre.lat, nord: centre.lat };
  return Object.keys(index).sort().find((dep) => touche(index[dep].emprise, point)) ?? null;
}

const NOMS_TERRITOIRES = {
  971: "Guadeloupe",
  972: "Martinique",
  973: "Guyane",
  974: "La Réunion",
  975: "Saint-Pierre-et-Miquelon",
  976: "Mayotte",
  977: "Saint-Barthélemy",
  978: "Saint-Martin",
  984: "Terres australes et antarctiques françaises",
  986: "Wallis-et-Futuna",
  987: "Polynésie française",
  988: "Nouvelle-Calédonie",
  989: "Clipperton",
};

// Niveau de zoom qui montre une emprise entière dans une fenêtre d'environ 800 pixels
function vueEmprise([ouest, sud, est, nord]) {
  const largeur = Math.max(est - ouest, (nord - sud) * 1.5, 0.05);
  const zoom = Math.log2((360 * 800) / (512 * largeur));
  return { centre: { lat: (sud + nord) / 2, lon: (ouest + est) / 2 }, zoom: Math.min(12, Math.max(3, Math.round(zoom * 4) / 4)) };
}

function listerRaccourcis(index) {
  const raccourcis = [{ code: "metropole", nom: "France métropolitaine", vue: { centre: { lat: 46.6, lon: 2.4 }, zoom: 5 } }];
  const corse = ["2A", "2B"].filter((d) => index[d]).map((d) => index[d].emprise);
  if (corse.length) {
    const emprise = [Math.min(...corse.map((e) => e[0])), Math.min(...corse.map((e) => e[1])), Math.max(...corse.map((e) => e[2])), Math.max(...corse.map((e) => e[3]))];
    raccourcis.push({ code: "corse", nom: "Corse", vue: vueEmprise(emprise) });
  }
  for (const code of Object.keys(index).sort()) {
    if (!/^9[78][0-9]$/.test(code)) continue;
    raccourcis.push({ code, nom: NOMS_TERRITOIRES[code] ?? `Territoire ${code}`, vue: vueEmprise(index[code].emprise) });
  }
  return raccourcis;
}

function annonceZone(nom) {
  return `Carte centrée sur ${nom}.`;
}

// Le code vient des propriétés du contour, que les deux couches (couleurs, hachures) partagent :
// une commune sans valeur, transparente dans la couche colorée, reste désignable.
function communeSousPointeur(entites) {
  for (const entite of entites ?? []) {
    const code = entite?.properties?.code;
    if (typeof code === "string" && CODE_COMMUNE.test(code)) return code;
  }
  return null;
}

// --- Tableau -------------------------------------------------------------------------------

// `aucunVotant` : codes à l'état « aucun votant publié » (spec 0009, toutes les élections) ; leur
// valeur n'est pas une abstention mesurée, et une part sans exprimé n'est pas calculable.
function lignesTableau({ departement, communes, mesure, sansContour, aucunVotant = [] }) {
  const sans = new Set(sansContour);
  const sansVotant = new Set(aucunVotant);
  const codes = new Set();
  for (const tour of TOURS) {
    for (const [code, c] of Object.entries(communes[tour] ?? {})) if (c.dep === departement) codes.add(code);
  }
  const tourAffiche = mesure.tour === "t1" ? "t1" : "t2";
  return [...codes].sort().map((code) => {
    const c1 = communes.t1?.[code] ?? null;
    const c2 = communes.t2?.[code] ?? null;
    const c = tourAffiche === "t1" ? c1 : c2;
    const aucun = sansVotant.has(code);
    const valeur = aucun ? null : valeurMesure(mesure, c1, c2);
    const sansExprime = mesure.indicateur === "part_candidat" && c?.exprimes === 0;
    return {
      code,
      nom: (c1 ?? c2).nom,
      inscrits: c ? c.inscrits : null,
      valeur,
      valeurTexte: aucun ? "aucun votant publié" : sansExprime ? "non calculable (0 exprimé)" : formaterValeur(mesure, valeur),
      ...(aucun ? { etat: "aucun_votant" } : {}),
      petiteBase: petiteBase(c, mesure.indicateur),
      sansContour: sans.has(code),
    };
  });
}

// Tri stable ; les valeurs absentes restent à la fin dans les deux sens.
function trierLignes(lignes, cle, sens) {
  const signe = sens === "desc" ? -1 : 1;
  return [...lignes].sort((a, b) => {
    const va = a[cle];
    const vb = b[cle];
    if (va == null || vb == null) return (va == null) - (vb == null);
    return signe * (typeof va === "string" ? comparateurFrancais.compare(va, vb) : va - vb);
  });
}

// --- Catalogue des élections ---------------------------------------------------------------

// elections.json est écrit compacté (ADR 0003, budget de 30 Ko) par elections/catalogue.py ; ses
// règles, dépliées ici à l'identique : `mots` nommés dans le catalogue, phrases de `limites` en
// commun dans `textes` (un nombre est un indice), échelle qui hérite des mesures, tours et réglage
// par défaut de l'élection, `true` pour un chemin de l'échelle du bureau qui suit le modèle,
// comparaisons en tableaux. Un catalogue déjà déplié ressort inchangé.
const CHEMINS_BUREAU = {
  appariement: (id) => `${id}/appariement_bureaux.json`,
  valeurs: (id) => `${id}/bureaux/dep-{dep}.json`,
  coherence: (id) => `${id}/coherence_bureaux.json`,
  classes: (id) => `${id}/classes_bureaux.json`,
};
const copie = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const paireCatalogue = (x) => {
  if (!Array.isArray(x)) return x;
  if (x.length === 2) return { recente: x[0], tour_recente: x[1], ancienne: x[0], tour_ancienne: x[1], meme: true };
  const [r, tr, a, ta] = x;
  return { recente: r, tour_recente: tr, ancienne: a, tour_ancienne: ta, dossier: `f5/${r}_${tr}__${a}_${ta}` };
};
function deplierCatalogue(compact) {
  const { mots = {}, textes = [], ...catalogue } = copie(compact);
  for (const e of catalogue.elections ?? []) {
    if (typeof e.mots === "string") e.mots = copie(mots[e.mots]);
    if (e.limites) e.limites = e.limites.map((t) => (typeof t === "number" ? textes[t] : t));
    for (const [nom, echelle] of Object.entries(e.echelles ?? {})) {
      if (nom === "bureau") {
        for (const [cle, chemin] of Object.entries(CHEMINS_BUREAU)) if (echelle[cle] === true) echelle[cle] = chemin(e.id);
        continue;
      }
      for (const cle of ["mesures", "tours", "defaut"]) if (!(cle in echelle) && cle in e) echelle[cle] = copie(e[cle]);
    }
  }
  for (const cle of ["comparaisons", "memes_elections"]) if (catalogue[cle]) catalogue[cle] = catalogue[cle].map(paireCatalogue);
  return catalogue;
}

// --- État de la vue et adresse partageable -------------------------------------------------

// Élection, tour et mesure par défaut : ceux du catalogue (elections.json) ; l'état initial
// reprend le catalogue de l'ADR 0005 (municipales 2026, liste en tête, dernier tour).
function etatInitial() {
  return { election: "2026_muni", tour: "dernier", indicateur: "tete", candidat: null, t1: null, t2: null, commune: null, echelle: "commune", zone: null, centre: null, zoom: null };
}

// Liste des élections (spec 0017, critère 5) : année et dates de chaque élection, pour la classer
// par année et l'écrire : « 15 et 22 mars », « 30 juin et 7 juillet », « 9 juin »
function datesElection(dates) {
  const jours = ["t1", "t2"].filter((t) => dates?.[t]).map((t) => dates[t].split("-").map(Number));
  if (jours.length < 2) return jours.length ? dateCourte(dates.t1 ?? dates.t2) : "";
  const [[, m1, j1], [, m2, j2]] = jours;
  return m1 === m2 ? `${j1} et ${j2} ${MOIS[m2 - 1]}` : `${j1} ${MOIS[m1 - 1]} et ${j2} ${MOIS[m2 - 1]}`;
}

function elementsSelecteurElection(catalogue) {
  return catalogue.elections.map(({ id, libelle, millesime, dates }) => ({
    id,
    libelle,
    // Le millésime du catalogue est celui des contours (2025 pour les municipales 2026) : le libellé d'abord
    annee: /\d{4}$/.exec(libelle)?.[0] ?? millesime ?? "",
    dates: datesElection(dates),
  }));
}

function serialiserAdresse(etat) {
  const parties = [`election=${etat.election}`, `tour=${etat.tour}`, `indicateur=${etat.indicateur}`];
  if (etat.candidat != null) parties.push(`candidat=${etat.candidat}`);
  if (etat.ajouts?.length && ["part_candidat", "part_liste"].includes(etat.indicateur)) parties.push(`ajouts=${etat.ajouts.join(",")}`);
  if (etat.t1?.length && etat.t2 != null && MESURES_SOLDE.includes(etat.indicateur)) parties.push(`t1=${etat.t1.join(",")}`, `t2=${etat.t2}`);
  // Législatives : la circonscription dont les candidats sont sélectionnés (spec 0013)
  if (etat.circonscription && (MESURES_SOLDE.includes(etat.indicateur) || etat.indicateur === "part_liste")) parties.push(`circonscription=${etat.circonscription}`);
  if (etat.nuances?.length && etat.indicateur === "part_liste") parties.push(`nuances=${etat.nuances}`); // spec 0021
  if (etat.comparer != null && etat.indicateur === ECART_ELECTIONS) parties.push(`comparer=${etat.comparer}`, `tour_comparer=${etat.tour_comparer}`);
  // Comparer deux sélections (spec 0014) : candidatures ou nuances de chaque élection
  if (etat.selection && etat.indicateur === ECART_ELECTIONS) parties.push(`selection=${etat.selection.join(",")}`, `selection_comparer=${(etat.selection_comparer ?? []).join(",")}`);
  if (etat.echelle != null && etat.echelle !== "commune") parties.push(`echelle=${etat.echelle}`);
  if (etat.zone != null) parties.push(`zone=${etat.zone}`);
  if (etat.commune != null) parties.push(`commune=${etat.commune}`);
  if (etat.centre != null) parties.push(`centre=${etat.centre.lat.toFixed(4)},${etat.centre.lon.toFixed(4)}`);
  if (etat.zoom != null) parties.push(`zoom=${etat.zoom.toFixed(2)}`);
  return `?${parties.join("&")}`;
}

const DECIMAL = /^-?[0-9]{1,3}(?:\.[0-9]+)?$/;

// Solde apparent (spec 0011) : mesure de l'échelle du bureau, gardée seulement avec une sélection
// complète et valide (candidats du 1er tour, candidature du 2nd) ; sinon la mesure par défaut.
const MESURES_SOLDE = ["solde_apparent", "taux_maintien"];
function selectionSolde(p, entree, etat, contexte) {
  const vide = { t1: null, t2: null };
  if (!MESURES_SOLDE.includes(p.get("indicateur")) || !(entree.echelles?.bureau?.mesures ?? []).includes(p.get("indicateur"))) return vide;
  const t1 = (p.get("t1") ?? "").split(",");
  const t2 = p.get("t2") ?? "";
  const numero = /^[0-9]{1,3}$/;
  const permis = (tour, n) => !contexte.candidats?.[tour]?.length || contexte.candidats[tour].includes(n);
  const circ = /^[0-9A-Z]{4}$/.test(p.get("circonscription") ?? "") ? { circonscription: p.get("circonscription") } : {};
  if (!t1.every((x) => numero.test(x)) || !numero.test(t2)) return { ...vide, ...circ };
  const selection = { t1: [...new Set(t1.map(Number))], t2: Number(t2) };
  if (!selection.t1.every((n) => permis("t1", n)) || !permis("t2", selection.t2)) return { ...vide, ...circ };
  return { ...selection, indicateur: p.get("indicateur"), ...circ };
}

// Lecture tolérante : un paramètre invalide, ou qui n'existe pas pour l'élection (tour
// « dernier » de la présidentielle, candidat des municipales), est ignoré, jamais recopié.
function lireAdresse(texte, contexte) {
  const p = new URLSearchParams(texte);
  const { catalogue } = contexte;
  const entree = catalogue.elections.find((e) => e.id === p.get("election")) ?? catalogue.elections.find((e) => e.id === catalogue.defaut);
  // Échelle d'abord : elle fixe les tours et les mesures permis (spec 0008, critère 11)
  const echelle = ECHELLES.includes(p.get("echelle")) && choixPourEchelle(entree, p.get("echelle")).mesures.length ? p.get("echelle") : "commune";
  const choix = choixPourEchelle(entree, echelle);
  const etat = { ...etatInitial(), election: entree.id, echelle, tour: choix.defaut.tour, indicateur: choix.defaut.indicateur };
  if (choix.tours.includes(p.get("tour"))) etat.tour = p.get("tour");
  if (choix.mesures.includes(p.get("indicateur"))) etat.indicateur = p.get("indicateur");
  const candidat = /^[0-9]{1,2}$/.test(p.get("candidat") ?? "") ? Number(p.get("candidat")) : null;
  // Part d'une liste : le numéro de liste de la commune de l'adresse (vérifié avec ses listes, à l'affichage)
  if (etat.indicateur === "part_liste" && candidat != null) etat.candidat = candidat;
  const ajouts = new Set((p.get("ajouts") ?? "").split(",").filter((x) => /^[0-9]{1,2}$/.test(x)).map(Number));
  ajouts.delete(candidat);
  // Listes additionnées d'une commune (municipales) : vérifiées avec ses listes, à l'affichage
  if (etat.indicateur === "part_liste" && candidat != null && ajouts.size && !p.has("circonscription")) etat.ajouts = [...ajouts];
  // Part d'un candidat des législatives : sa circonscription (vérifiée avec la commune, à l'affichage)
  if (etat.indicateur === "part_liste" && /^[0-9A-Z]{4}$/.test(p.get("circonscription") ?? "")) etat.circonscription = p.get("circonscription");
  const nuances = (p.get("nuances") ?? "").split(",").filter((x) => /^[A-Z]{1,4}$/.test(x));
  if (etat.indicateur === "part_liste" && nuances.length && !etat.circonscription) etat.nuances = nuances;
  if (etat.indicateur === "part_candidat") {
    if (candidat != null && (contexte.candidats[etat.tour] ?? []).includes(candidat)) etat.candidat = candidat;
    else etat.indicateur = choix.defaut.indicateur;
    if (etat.candidat != null && ajouts.size && [...ajouts].every((n) => contexte.candidats[etat.tour].includes(n))) etat.ajouts = [...ajouts];
  }
  Object.assign(etat, selectionSolde(p, entree, etat, contexte));
  if (etat.indicateur === ECART_ELECTIONS) {
    // La mesure d'écart n'a d'effet qu'avec une paire du catalogue (spec 0010, critère 12)
    const paire = comparaisonDe(catalogue.comparaisons, etat.election, etat.tour, p.get("comparer"), p.get("tour_comparer"));
    const sel = (cle) => (p.get(cle) ?? "").split(",").filter((x) => /^\w{1,8}$/.test(x));
    if (paire) Object.assign(etat, { comparer: p.get("comparer"), tour_comparer: p.get("tour_comparer") }, p.has("selection") ? { selection: sel("selection"), selection_comparer: sel("selection_comparer") } : {});
    else etat.indicateur = choix.mesures.includes("participation") ? "participation" : choix.defaut.indicateur;
  }
  if (echelle === "commune") {
    const commune = p.get("commune");
    if (commune && CODE_COMMUNE.test(commune) && new Set(contexte.communes).has(commune)) etat.commune = commune;
  } else {
    // Seules les entités qui ont une valeur dans l'élection peuvent être choisies
    const zone = p.get("zone");
    if (zone && (contexte.zones?.[entree.id]?.[echelle] ?? []).includes(zone)) etat.zone = zone;
  }
  const centre = (p.get("centre") ?? "").split(",");
  if (centre.length === 2 && centre.every((v) => DECIMAL.test(v))) {
    const [lat, lon] = centre.map(Number);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) etat.centre = { lat, lon };
  }
  const zoom = p.get("zoom") ?? "";
  if (/^[0-9]{1,2}(?:\.[0-9]+)?$/.test(zoom) && Number(zoom) >= contexte.zoomMin && Number(zoom) <= contexte.zoomMax) {
    etat.zoom = Number(zoom);
  }
  return etat;
}

// --- Changement d'élection, historique, déplacement (spec 0006, ADR 0005) -------------------

const NOM_MESURE = {
  tete: "liste en tête",
  candidat_tete: "candidat en tête",
  part_liste: "part d'une liste",
  participation: "participation",
  ecart_participation: "écart de participation entre les tours",
  part_candidat: "part d'un candidat",
  ecart_elections: "écart avec une autre élection",
  solde_apparent: "report de voix probable",
  taux_maintien: "taux de maintien apparent",
};
const ECART_ELECTIONS = "ecart_elections";

// Paire du catalogue qui compare deux élections et leurs tours, quel que soit l'ordre du choix
// (spec 0010) ; null si elle n'est pas offerte.
function comparaisonDe(comparaisons, election, tour, comparer, tourComparer) {
  const meme = (c, r, tr, a, ta) => c.recente === r && c.tour_recente === tr && c.ancienne === a && c.tour_ancienne === ta;
  return (comparaisons ?? []).find((c) => meme(c, election, tour, comparer, tourComparer) || meme(c, comparer, tourComparer, election, tour)) ?? null;
}
const NOM_TOUR_CATALOGUE = { ...NOM_TOUR, dernier: "dernier tour" };

// La commune choisie reste choisie si son code existe dans l'élection cible ; sinon la sélection
// est levée et l'annonce le dit. Un même code peut désigner un autre territoire (F4).
function communeApresChangement(code, cible, codesCible) {
  if (code == null) return { commune: null, annonce: null, rappel: null };
  if (!new Set(codesCible).has(code)) {
    return { commune: null, annonce: `Le code ${code} n'a pas de résultat pour ${cible.libelle} : aucune commune n'est choisie.`, rappel: null };
  }
  return {
    commune: code,
    annonce: null,
    rappel: "Un même code peut désigner un territoire différent d'une élection à l'autre (communes nouvelles) : le nom et les chiffres sont ceux de l'élection affichée.",
  };
}

// Tour et mesure gardés s'ils existent dans l'élection cible ; sinon remplacés, avec une annonce
// par réglage forcé. Centre, zoom et commune ne sont pas touchés ici.
function reglagesApresChangement(etat, cible, comparaisons = []) {
  if (etat.election === cible.id) return { etat: { ...etat }, annonces: [] };
  const annonces = [];
  const suivant = { ...etat, election: cible.id };
  // Échelle gardée si l'élection l'a (circonscription : législatives) ; tours et mesures permis
  if (etat.echelle && etat.echelle !== "commune" && !cible.echelles?.[etat.echelle]) {
    Object.assign(suivant, { echelle: "commune", zone: null });
    annonces.push(`${cible.libelle} n'a pas cette échelle : la carte montre les communes.`);
  }
  const choix = choixPourEchelle(cible, suivant.echelle ?? "commune");
  if (!choix.tours.includes(etat.tour)) {
    suivant.tour = choix.tours.includes("t2") ? "t2" : choix.defaut.tour;
    annonces.push(`Le ${NOM_TOUR_CATALOGUE[etat.tour]} n'existe pas pour ${cible.libelle} : la carte montre le ${NOM_TOUR_CATALOGUE[suivant.tour]}.`);
  }
  if (!choix.mesures.includes(etat.indicateur)) {
    suivant.indicateur = choix.defaut.indicateur;
    annonces.push(`La mesure « ${NOM_MESURE[etat.indicateur]} » n'existe pas pour ${cible.libelle} : la carte montre « ${NOM_MESURE[suivant.indicateur]} ».`);
  } else if (etat.indicateur === "part_candidat") {
    // Un numéro de panneau désigne un autre candidat ou une autre liste d'une élection à l'autre
    suivant.indicateur = choix.defaut.indicateur;
    annonces.push(`Les candidats et les listes diffèrent d'une élection à l'autre : la carte montre « ${NOM_MESURE[suivant.indicateur]} » pour ${cible.libelle}.`);
  }
  if (suivant.indicateur === ECART_ELECTIONS && !comparaisonDe(comparaisons, cible.id, suivant.tour, etat.comparer, etat.tour_comparer)) {
    suivant.indicateur = choix.mesures.includes("participation") ? "participation" : choix.defaut.indicateur;
    annonces.push(`${cible.libelle} ne se compare pas avec l'élection choisie : la carte montre « ${NOM_MESURE[suivant.indicateur]} ».`);
  }
  if (suivant.indicateur !== "part_candidat") suivant.candidat = null;
  delete suivant.ajouts; // candidatures additionnées : propres à l'élection
  if (suivant.indicateur !== ECART_ELECTIONS) {
    delete suivant.comparer;
    delete suivant.tour_comparer;
  }
  // Les candidatures diffèrent d'une élection à l'autre : la sélection repart de zéro
  if (suivant.selection) Object.assign(suivant, { selection: [], selection_comparer: [] });
  return { etat: suivant, annonces };
}

// Le choix ou l'abandon d'une commune ou d'une entité, et le changement d'élection ajoutent une
// entrée à l'historique (« Précédent » y revient) ; tout le reste la remplace, y compris un
// changement d'échelle qui ne choisit rien (spec 0008, décision 9 et critère 20). Un changement
// d'échelle qui choisit une entité (le département de la commune, la région du département)
// ajoute une entrée.
function modeHistorique(avant, apres) {
  if (avant.election !== apres.election || avant.commune !== apres.commune) return "push";
  const zoneAvant = avant.zone ?? null;
  const zoneApres = apres.zone ?? null;
  if (zoneAvant === zoneApres) return "replace";
  return avant.echelle === apres.echelle || zoneApres !== null ? "push" : "replace";
}

// Fil d'Ariane (spec 0007, décision 5) : France › région › département › commune, dérivé de l'état
// de la carte. `contours` : index.json des contours de l'élection ({dep: {region: {code, libelle}
// | null}}) ; `departements` : departements.json de l'élection ; `commune` : {code,
// libelleResultats, libelleIndex} ou null. Une région d'un seul département (outre-mer) et un
// territoire hors région n'ont pas de niveau « région ». Aux échelles agrégées (spec 0008), `zone`
// est l'entité choisie ; le niveau « région » passe à l'échelle de la région avec elle choisie.
function filAriane({ commune, departement, contours, departements, echelle = "commune", zone = null, nomZone = null }) {
  const niveaux = [{ libelle: "France", courant: false, action: { type: "france" } }];
  if ((echelle === "region" || echelle === "circonscription") && zone) {
    const region = Object.values(contours ?? {}).find((d) => d?.region?.code === zone)?.region;
    niveaux.push({ libelle: region?.libelle ?? nomZone ?? departements?.[zone] ?? NOMS_TERRITOIRES[zone] ?? zone, courant: true, action: null });
    return niveaux;
  }
  if (echelle === "departement") departement = zone;
  if (!departement) {
    niveaux[0].courant = true;
    niveaux[0].action = null;
    return niveaux;
  }
  const region = contours?.[departement]?.region ?? null;
  const memeRegion = Object.values(contours ?? {}).filter((d) => d?.region?.code === region?.code).length;
  if (region && memeRegion > 1) niveaux.push({ libelle: region.libelle, courant: false, action: { type: "region", region: region.code } });
  const nomDepartement = departements?.[departement] ?? NOMS_TERRITOIRES[departement] ?? departement;
  niveaux.push({ libelle: nomDepartement, courant: !commune, action: commune ? { type: "departement", departement } : null });
  if (commune) {
    // Libellé du ministère pour l'élection affichée, sinon celui de l'index national, sinon le
    // code ; jamais le nom du contour
    const libelle = commune.libelleResultats ?? commune.libelleIndex ?? commune.code;
    niveaux.push({ libelle, courant: true, action: null, ...(departement === "ZZ" ? { precision: "circonscription consulaire" } : {}) });
  }
  return niveaux;
}

// Où rendre le focus quand le panneau de la commune se ferme (spec 0007, décision 7). « fermer »
// (bouton ou Échap) : d'où le choix a été fait ; « precedent » ou « fil » : jamais sur un élément
// masqué, et rien à déplacer si le focus n'était pas dans le panneau.
function cibleRetourFocus({ origine, cause, ligneExiste, focusDansPanneau }) {
  if (cause === "fermer") {
    if (origine === "tableau") return ligneExiste ? "ligne" : "titre-tableau";
    return origine === "recherche" ? "recherche" : "carte";
  }
  if (!focusDansPanneau) return null;
  return cause === "fil" ? "fil" : "titre-tableau";
}

// Boutons de direction : un tiers de la hauteur ou de la largeur de la vue.
function deplacerCentre(centre, direction, emprise) {
  const pasLat = (emprise.nord - emprise.sud) / 3;
  const pasLon = (emprise.est - emprise.ouest) / 3;
  const decalage = { nord: [pasLat, 0], sud: [-pasLat, 0], est: [0, pasLon], ouest: [0, -pasLon] }[direction] ?? [0, 0];
  return { lat: centre.lat + decalage[0], lon: centre.lon + decalage[1] };
}

// --- Titres et textes qui nomment l'élection affichée (spec 0006, critères 17 et 26) ----------

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
// « 2026-03-15 » -> « 15 mars »
function dateCourte(iso) {
  const [, mois, jour] = iso.split("-").map(Number);
  return `${jour} ${MOIS[mois - 1]}`;
}

function titresPage(entree, vue) {
  const tours = ["t1", "t2"].filter((t) => entree.dates?.[t]).map((t) => `${NOM_TOUR[t]} le ${dateCourte(entree.dates[t])}`);
  const precision = vue.indicateur === "tete" ? ", liste en tête" : "";
  return {
    titreDocument: `Carte des résultats – ${entree.libelle}`,
    sousTitre: `${entree.libelle}${tours.length ? ` (${tours.join(", ")})` : ""}, par ${NOM_ECHELLE[vue.echelle ?? "commune"]}${precision}`,
  };
}

function resumeCarte(entree, vue) {
  // Un seul tour (européennes) : pas de numéro de tour ; une liste, pas un candidat
  const tour = vue.indicateur === "ecart_participation" ? " entre les deux tours" : entree.tours.length > 1 ? ` au ${NOM_TOUR_CATALOGUE[vue.tour]}` : "";
  const nom = vue.indicateur === "part_candidat" && nomSelecteurCandidat(entree) === "Liste" ? "part d'une liste" : NOM_MESURE[vue.indicateur];
  return `Carte ${entree.libelle} : ${nom}${tour}, par ${NOM_ECHELLE[vue.echelle ?? "commune"]}.`;
}

function texteMillesimeContours(entree) {
  return `Contours des communes au 1er janvier ${entree.millesime}`;
}

function selectionner(etat, code) {
  return { ...etat, commune: code };
}

function deselectionner(etat) {
  return { ...etat, commune: null };
}

function changerTour(etat, tour) {
  return TOURS.includes(tour) ? { ...etat, tour } : etat;
}

// Le numéro de panneau change d'un tour à l'autre : le candidat est retrouvé par son nom.
function changerTourAvecCandidat(etat, tour, candidats) {
  if (!TOURS.includes(tour)) return { etat, annonce: null };
  if (etat.indicateur !== "part_candidat" || etat.candidat == null) return { etat: { ...etat, tour }, annonce: null };
  const actuel = (candidats[etat.tour] ?? []).find((c) => c.no_panneau === etat.candidat);
  const retrouve = actuel && (candidats[tour] ?? []).find((c) => c.nom === actuel.nom && c.prenom === actuel.prenom);
  if (retrouve) return { etat: { ...etat, tour, candidat: retrouve.no_panneau }, annonce: null };
  const nom = actuel ? `${actuel.prenom} ${actuel.nom}` : "Ce choix";
  return {
    etat: { ...etat, tour, indicateur: "participation", candidat: null },
    annonce: `${nom} ne figure pas au ${NOM_TOUR[tour]} : la carte montre la participation.`,
  };
}

// --- Échelles département et région (spec 0008, ADR 0006) ---------------------------------
// Chaque chiffre d'un département ou d'une région est la somme des communes du fichier communal
// du ministère (elections/f3_carte.py) ; la page ne fait que lire et rapporter ces sommes.

const ECHELLES = ["commune", "departement", "region", "circonscription"];
const NOM_ECHELLE = { commune: "commune", departement: "département", region: "région", bureau: "bureau de vote", circonscription: "circonscription" };
const NOM_ECHELLE_PLURIEL = { departement: "départements", region: "régions", circonscription: "circonscriptions" };
const A_L_ECHELLE = { commune: "de la commune", departement: "du département", region: "de la région", circonscription: "de la circonscription" };

// Mesures et tours permis à une échelle, d'après le catalogue ; sans bloc `echelles`, seule la
// commune existe.
// « Part d'une liste » (municipales, par bureau de la commune choisie) : seuils fixes, les listes
// n'étant pas les mêmes d'une commune à l'autre. « Candidat en tête » et « Part d'une liste » sont
// déclarées par le catalogue (elections/export_f3.py), comme les autres mesures.
const SEUILS_PART_LISTE = [20, 30, 40, 50];
function choixPourEchelle(entree, echelle) {
  const bloc = entree.echelles?.[echelle];
  if (bloc) return { mesures: [...bloc.mesures], tours: [...bloc.tours], defaut: { ...bloc.defaut } };
  if (echelle === "commune") return { mesures: [...entree.mesures], tours: [...entree.tours], defaut: { ...entree.defaut } };
  return { mesures: [], tours: [], defaut: { ...entree.defaut } };
}

// Changement d'échelle : tour et mesure gardés s'ils sont permis, sinon remplacés par ceux du
// catalogue, avec une annonce par réglage forcé. Revenir à la commune ne restaure rien.
function reglagesApresEchelle(etat, echelle, entree) {
  const choix = choixPourEchelle(entree, echelle);
  const suivant = { ...etat, echelle };
  const annonces = [];
  const ou = `à l'échelle ${A_L_ECHELLE[echelle]}`;
  if (!choix.tours.includes(etat.tour)) {
    suivant.tour = choix.defaut.tour;
    annonces.push(`Le ${NOM_TOUR_CATALOGUE[etat.tour]} n'existe pas ${ou} : la carte montre le ${NOM_TOUR_CATALOGUE[suivant.tour]}.`);
  }
  if (!choix.mesures.includes(etat.indicateur)) {
    suivant.indicateur = choix.defaut.indicateur;
    annonces.push(`La mesure « ${NOM_MESURE[etat.indicateur]} » n'existe pas ${ou} : la carte montre « ${NOM_MESURE[suivant.indicateur]} ».`);
  }
  if (suivant.indicateur !== "part_candidat") suivant.candidat = null;
  delete suivant.ajouts; // candidatures additionnées : propres à l'élection
  return { etat: suivant, annonces };
}

// `donnees` : {t1: {code: enregistrement}, t2: {...}} (<tour>/departements.json ou regions.json).
// Une entité absente ou sans base vaut null, jamais 0.
// Législatives, municipales : l'enregistrement du 2nd tour porte `t1`, le 1er tour des seules
// communes qui ont eu un 2nd tour ; l'évolution compare ces mêmes communes (audit global D4)
const premierTourEcart = (mesure, t1, t2) => (mesure.indicateur === "ecart_participation" && t2?.t1) || t1;
// Entité dont aucune commune n'est comptée au 2nd tour (seulement des communes partagées à 2nd tour
// partiel) : pas d'effectifs à montrer
const sansCommuneComptee = (mesure, t2) => mesure.indicateur === "ecart_participation" && t2?.t1 && !t2.communes;
function valeurEntite(donnees, code, mesure) {
  const t2 = donnees?.t2?.[code] ?? null;
  return valeurMesure(mesure, premierTourEcart(mesure, donnees?.t1?.[code] ?? null, t2), t2);
}

const ETATS_ENTITE = [
  ["avec_valeur", "valeur", null],
  ["hors_carte", "hors_carte", "hors carte : chiffres dans le tableau"],
  ["non_traitees", "non_traitee", "non traité par le site"],
  ["sans_election", "sans_election", "pas d'élection municipale"],
  ["sans_resultat", "sans_resultat", "aucun résultat dans la source"],
];

// État d'une entité d'après l'échelle de appariement_echelles.json ; une entité inconnue n'a
// jamais de valeur.
function etatEntite(code, appariement) {
  for (const [cle, etat, libelle] of ETATS_ENTITE) {
    if (possede(appariement?.[cle], code)) return { etat, libelle };
  }
  return { etat: "inconnue", libelle: "entité inconnue pour cette élection" };
}

// Légende : des départements ou des régions, jamais des communes. Les entités sans valeur ont
// leur propre entrée par état, hors des classes ; les entités hors carte ne sont pas dessinées.
function elementsLegendeEchelle(entites, seuils, couleurs) {
  const dessinees = entites.filter((e) => e.etat !== "hors_carte");
  const comptes = new Array(seuils.length + 1).fill(0);
  const etats = new Map();
  for (const e of dessinees) {
    const classe = e.etat === "valeur" ? classer(e.valeur, seuils) : null;
    if (classe != null) comptes[classe] += 1;
    else {
      const etat = e.etat === "valeur" ? "non_calculable" : e.etat;
      etats.set(etat, (etats.get(etat) ?? 0) + 1);
    }
  }
  return [
    ...comptes.map((entites, classe) => ({ classe, couleur: couleurs[classe], entites })),
    ...[...etats].map(([etat, entites]) => ({ etat, couleur: null, entites })),
  ];
}

function bandeauEchelle(appariement, echelle) {
  const n = (cle) => Object.keys(appariement?.[cle] ?? {}).length;
  const circ = echelle === "circonscription";
  const parties = [
    echelle === "region"
      ? `${n("avec_valeur")} régions et territoires avec une valeur, dont ${n("hors_region")} hors région`
      : `${n("avec_valeur")} ${circ ? "circonscriptions" : "départements et territoires"} avec une valeur`,
  ];
  if (n("sans_resultat")) parties.push(`${n("sans_resultat")} sans résultat`);
  if (n("non_traitees")) parties.push(`${n("non_traitees")} non traité${n("non_traitees") > 1 ? "s" : ""}`);
  if (n("sans_election")) parties.push(`${n("sans_election")} sans élection municipale`);
  if (n("hors_carte")) parties.push(`${n("hors_carte")} hors carte, dans le tableau`);
  return { texte: `${parties.join(" ; ")}. ${circ ? "Chiffres du fichier publié par circonscription" : "Chaque valeur est une somme de communes"}.` };
}

// Circonscription (spec 0013) : chiffres du fichier publié par circonscription, pas une somme
function descriptionMesureEchelle(mesure, echelle) {
  if (echelle === "circonscription" && mesure.indicateur === "participation") return { base: "inscrits", formule: "votants ÷ inscrits de la circonscription, au même tour, × 100 (fichier publié par circonscription)" };
  if (mesure.indicateur === "part_candidat") {
    return { base: "exprimés", formule: `somme des voix${mesure.ajouts ? " des candidatures choisies" : ""} ÷ somme des exprimés des communes, au même tour, × 100 ; ce n'est pas la moyenne des communes` };
  }
  if (mesure.indicateur === "ecart_participation") {
    return {
      base: "inscrits de chaque tour",
      formule: "participation au 2nd tour moins participation au 1er tour, en points (chacune : somme des votants ÷ somme des inscrits du même tour) ; une hausse ne dit pas quels électeurs sont venus voter en plus, ni une baisse lesquels se sont abstenus",
    };
  }
  return { base: "inscrits", formule: "somme des votants ÷ somme des inscrits des communes, au même tour, × 100 ; ce n'est pas la moyenne des communes" };
}

const MOTIFS_EXCLUSION = { sans_resultat: "aucun résultat", non_traitee: "non traitée par le site", pas_d_election: "pas d'élection" };
const PLM_DEPARTEMENTS = { 75: "Paris", 69: "Lyon", 13: "Marseille" };
const PLM_REGIONS = { 11: "Paris", 84: "Lyon", 93: "Marseille" };
// Une part positive arrondie à 0,0 se lirait « aucune voix » : elle est dite « moins de 0,1 % »
const formaterPart = (v) => (!fini(v) ? "—" : v > 0 && v < 0.05 ? "moins de 0,1 %" : `${v.toFixed(1).replace(".", ",")} %`);

// Écart d'une entité dont une commune n'a voté qu'au 1er tour : les deux sommes ne portent pas
// sur les mêmes communes, il n'est pas calculé (appariement_echelles.json, spec 0008)
const ecartNonCalcule = (mesure, code, appariement) => mesure.indicateur === "ecart_participation" && possede(appariement?.ecart_non_calcule, code);

// Effectifs qui composent la valeur, pour chaque tour qu'elle compare
function effectifsEntite(mesure, t1, t2) {
  const base = (c) => (c ? (mesure.indicateur === "part_candidat" ? `${effectif(panneaux(mesure).reduce((s, p) => s + (c.voix?.[p] ?? 0), 0))} voix / ${effectif(c.exprimes)} exprimés` : `${effectif(c.votants)} votants / ${effectif(c.inscrits)} inscrits`) : "aucun résultat");
  if (mesure.indicateur === "ecart_participation") return `1er tour : ${base(t1)} ; 2nd tour : ${base(t2)}`;
  return base(mesure.tour === "t2" ? t2 : t1);
}

// Panneau d'un département ou d'une région. `entite` : {code, nom, echelle, election, valeurs
// (enregistrement du tour de la mesure), valeursT1?, valeursT2? (écart), horsRegion?,
// horsCarte?, ecartNonCalcule?, nomsExclues? ({code: nom})} ;
// `contexte` : {candidats} à la présidentielle, {decompte} aux municipales (communes par
// catégorie de liste en tête, avec leurs inscrits, jamais des voix).
function contenuPanneauEntite(entite, mesure, contexte = {}) {
  const v = entite.valeurs ?? {};
  const t2 = entite.valeursT2 ?? (mesure.tour === "t2" ? v : null);
  const t1 = premierTourEcart(mesure, entite.valeursT1 ?? (mesure.tour === "t2" ? null : v), t2);
  const valeur = entite.ecartNonCalcule && mesure.indicateur === "ecart_participation" ? null : valeurMesure(mesure, t1, t2);
  const description = descriptionMesureEchelle(mesure, entite.echelle);
  const municipales = Boolean(contexte.decompte);
  const mentions = [];
  if (valeur == null && entite.ecartNonCalcule && mesure.indicateur === "ecart_participation") {
    mentions.push("Écart non calculé : une commune n'a de résultat qu'au 1er tour, les deux tours ne portent pas sur les mêmes communes.");
  }
  if (mesure.indicateur === "ecart_participation" && t2?.t1 && t2.communes) {
    const n = t2.communes;
    mentions.push(`Évolution calculée sur ${n > 1 ? `les ${effectif(n)} communes qui ont` : "la seule commune qui a"} eu un 2nd tour, les mêmes aux deux tours (${effectif(t2.t1.inscrits)} inscrits au 1er tour${entite.valeursT1 ? ` sur ${effectif(entite.valeursT1.inscrits)}` : ""}).`);
  } else if (mesure.indicateur === "ecart_participation" && entite.valeursT1 && !t2 && !entite.deuxToursPartout) mentions.push("Aucune commune n'a eu de 2nd tour : pas d'évolution à calculer.");
  // Législatives : commune partagée dont une partie seulement des circonscriptions a eu un 2nd tour
  const partielles = mesure.indicateur === "ecart_participation" ? t2?.partielles : null;
  if (partielles) {
    mentions.push(partielles.communes > 1
      ? `${effectif(partielles.communes)} communes partagées entre circonscriptions, avec un 2nd tour dans une partie seulement de leurs circonscriptions (${effectif(partielles.inscrits)} inscrits au 1er tour), ne sont pas comptées : leur chiffre ne couvrirait qu'une partie de leurs électeurs.`
      : `Une commune partagée entre circonscriptions, avec un 2nd tour dans une partie seulement de ses circonscriptions (${effectif(partielles.inscrits)} inscrits au 1er tour), n'est pas comptée : son chiffre ne couvrirait qu'une partie de ses électeurs.`);
  }
  if (entite.horsCarte) mentions.push("Hors carte : pas de contour ; ses « communes » sont les lignes de résultats de la source.");
  if (entite.horsRegion) mentions.push("Territoire hors région : il n'appartient à aucune région, ses chiffres sont les siens.");
  const plm = (entite.echelle === "region" ? PLM_REGIONS : PLM_DEPARTEMENTS)[entite.code];
  if (/^2022_pres$/.test(entite.election) && plm === "Paris") {
    mentions.push("Le total comprend le bureau JUS1 de Paris : vote par correspondance des personnes détenues de toute la France.");
  }
  if (municipales && plm && entite.election.endsWith("_muni")) {
    mentions.push(`${plm} : seule l'élection du conseil municipal sur toute la ville est comptée, jamais celle des conseils d'arrondissement par secteur.`);
  }
  // Communes « aucun votant publié » de l'entité : comptées telles que publiées, et nommées
  const sansVotant = v.aucun_votant_publie?.liste ?? [];
  if (sansVotant.length) mentions.push(`Aucun votant publié, cause non établie : ${sansVotant.map((x) => `${x.nom} (${x.code})`).join(", ")} ; comptées telles que publiées.`);
  if (v.anomalies?.length) {
    mentions.push(`Chiffres publiés incohérents entre eux, comptés tels quels : ${v.anomalies.join(", ")}.`);
  }
  const nomExclue = (code) => (entite.nomsExclues?.[code] ? `${entite.nomsExclues[code]} (${code})` : code);
  const contenu = {
    titre: `${entite.nom} (${entite.code})`,
    valeurTexte: formaterValeur(mesure, valeur),
    base: `Base : ${description.base}`,
    formule: description.formule,
    effectifs: sansCommuneComptee(mesure, t2) ? "Aucune commune comptée au 2nd tour" : mesure.indicateur === "ecart_participation" ? effectifsEntite(mesure, t1, t2) : fini(v.inscrits) ? `${effectif(v.inscrits)} inscrits, ${effectif(v.votants)} votants, ${effectif(v.exprimes)} exprimés` : "Aucun résultat",
    // La participation de l'entité, quelle que soit la mesure affichée (spec 0009, critère 12)
    participation: fini(v.inscrits) ? `Participation : ${formaterPourcentage(participation(v))} (base : inscrits)` : null,
    // Évolution sur les communes à 2nd tour : celles-là seules sont comptées (audit global D4)
    communes: ((n) => `${effectif(n)} commune${n > 1 ? "s" : ""} comptée${n > 1 ? "s" : ""}`)((mesure.indicateur === "ecart_participation" && t2?.t1 ? t2.communes : v.communes) ?? 0),
    exclues: (v.exclues ?? []).length
      ? `${effectif(v.exclues.length)} non comptée${v.exclues.length > 1 ? "s" : ""}, jamais pour zéro (cause non établie par la source quand il n'y a aucun résultat) : ${v.exclues.map((x) => `${nomExclue(x.code)}, ${MOTIFS_EXCLUSION[x.motif] ?? x.motif}`).join(" ; ")}`
      : null,
    mentions,
  };
  // Candidats (présidentielle) ou listes (européennes, libellé complet tel que publié)
  if (!municipales && v.voix && contexte.candidats) {
    contenu.candidats = contexte.candidats.map((c) => {
      const voix = v.voix[c.no_panneau];
      return [c.libelle ?? `${c.prenom} ${c.nom}`, voix == null ? "—" : voixSurExprimes(v, c.no_panneau), `${formaterPart(division(voix, v.exprimes))} des exprimés`];
    });
  }
  if (municipales) {
    contenu.decompte = {
      titre: "Communes par catégorie de leur liste en tête, au dernier tour où chacune a voté (2nd tour s'il a eu lieu, sinon 1er)",
      note: `Inscrits de ces communes, pas des voix ; la catégorie est celle de la liste en tête de chaque commune, jamais celle ${entite.echelle === "region" ? "de la région" : "du département"}${v.communes === 1 ? ", qui ne compte ici qu'une commune" : ""}`,
      lignes: contexte.decompte.map((d) => [d.libelle, `${effectif(d.communes)} commune${d.communes > 1 ? "s" : ""}`, d.inscrits == null ? "inscrits non disponibles" : `${effectif(d.inscrits)} inscrits`]),
    };
  }
  if (entite.echelle === "departement" && !entite.horsCarte) contenu.lien = { texte: "Voir les communes du département", departement: entite.code };
  return contenu;
}

// Tableau des entités d'une échelle : chaque entité de l'appariement, valeur ou état, et les
// lignes hors carte (Français de l'étranger). `donnees` ({t1, t2}) sert à l'écart.
function structureTableauEntites({ echelle, mesure, valeurs, donnees, appariement, libelles }) {
  const unite = NOM_ECHELLE[echelle];
  const codes = ETATS_ENTITE.flatMap(([cle]) => Object.keys(appariement?.[cle] ?? {}));
  const lignes = codes.map((code) => {
    const enregistrement = valeurs?.[code] ?? null;
    const nonCalcule = ecartNonCalcule(mesure, code, appariement);
    const valeur = nonCalcule ? null : donnees ? valeurEntite(donnees, code, mesure) : valeurMesure(mesure, enregistrement, enregistrement);
    const { etat, libelle } = etatEntite(code, appariement);
    const exclues = enregistrement?.exclues?.length ?? 0;
    return {
      code,
      nom: libelles?.[code] ?? NOMS_TERRITOIRES[code] ?? code,
      valeur,
      valeurTexte: formaterValeur(mesure, valeur),
      inscrits: enregistrement?.inscrits ?? null,
      effectifs: sansCommuneComptee(mesure, donnees?.t2?.[code]) ? "aucune commune comptée au 2nd tour" : enregistrement ? effectifsEntite(mesure, premierTourEcart(mesure, donnees?.t1?.[code] ?? enregistrement, donnees?.t2?.[code]), donnees ? (donnees.t2?.[code] ?? null) : enregistrement) : "—",
      communes: enregistrement?.communes ?? null,
      communesTexte: mesure.indicateur === "ecart_participation" && donnees?.t2?.[code]?.t1 ? `${effectif(donnees.t2[code].communes)} à 2nd tour` : enregistrement ? `${effectif(enregistrement.communes)}${exclues ? ` (${effectif(exclues)} exclue${exclues > 1 ? "s" : ""})` : ""}` : "—",
      etat,
      etatTexte: [libelle, nonCalcule ? "écart non calculé" : null].filter(Boolean).join(", "),
      horsCarte: etat === "hors_carte",
      horsRegion: possede(appariement?.hors_region, code),
    };
  });
  return {
    caption: `Valeurs par ${unite} : ${enteteTableau(mesure, null)}, ${echelle === "circonscription" ? "fichier publié par circonscription" : `somme des communes de chaque ${unite}`}`,
    entetes: [unite[0].toUpperCase() + unite.slice(1), "Code", enteteTableau(mesure, null), "Effectifs de la base", "Communes comptées (exclues)", "État"],
    lignes,
  };
}

// Département d'une commune, par la règle du site (elections/departements.py)
const departementDe = (code) => (/^9[78]/.test(code) ? code.slice(0, 3) : code.slice(0, 2));

function regionDe(departement, contours) {
  if (!possede(contours, departement)) return null;
  return contours[departement].region?.code ?? departement;
}

// Passer d'une échelle à l'autre : la commune choisie devient son département ou sa région, le
// département choisi devient sa région ou le département du tableau des communes ; une région
// choisie ne choisit rien de plus. `contexte` : {contours (index.json), zones}.
function passerEchelle(etat, echelle, { contours, zones } = {}) {
  if (etat.echelle === echelle) return { etat: { ...etat }, annonces: [] };
  const suivant = { ...etat, echelle, commune: null, zone: null, departementChoisi: null };
  const annonces = [];
  const departement = etat.commune ? departementDe(etat.commune) : etat.echelle === "departement" ? etat.zone : null;
  if (echelle === "commune") {
    if (departement) suivant.departementChoisi = departement;
    return { etat: suivant, annonces };
  }
  // Circonscription : une commune peut en avoir plusieurs, aucune n'est choisie d'office
  if (!departement || echelle === "circonscription") return { etat: suivant, annonces };
  const cible = echelle === "departement" ? departement : regionDe(departement, contours);
  const permises = zones?.[etat.election]?.[echelle];
  if (cible != null && (!permises || permises.includes(cible))) suivant.zone = cible;
  else annonces.push(`${etat.commune ?? departement} n'a pas d'entité à l'échelle ${A_L_ECHELLE[echelle]} : aucune entité n'est choisie.`);
  return { etat: suivant, annonces };
}

// Changement d'élection à une échelle agrégée : l'entité reste choisie si elle a une valeur dans
// l'élection cible ; sinon la sélection est levée et l'annonce le dit.
function zoneApresChangement(zone, echelle, cible, zonesCible) {
  if (zone == null) return { zone: null, annonce: null };
  if ((zonesCible?.[echelle] ?? []).includes(zone)) return { zone, annonce: null };
  return { zone: null, annonce: `${zone} n'a pas de valeur pour ${cible.libelle} : aucune entité n'est choisie.` };
}

// Emprise d'une région (ou d'un territoire hors région) : union de celles de ses départements
function empriseRegion(code, index) {
  const emprises = Object.entries(index ?? {})
    .filter(([dep, e]) => (e.region?.code ?? dep) === code)
    .map(([, e]) => e.emprise);
  if (!emprises.length) return null;
  return [Math.min(...emprises.map((e) => e[0])), Math.min(...emprises.map((e) => e[1])), Math.max(...emprises.map((e) => e[2])), Math.max(...emprises.map((e) => e[3]))];
}

function texteLimitesEchelles(entree) {
  return [
    "Échelles département et région : chaque chiffre est la somme des communes du fichier communal du ministère de l'Intérieur.",
    ...(entree.controle_publie ? [`Pour cette élection, cette somme est identique aux chiffres ${entree.controle_publie} que publie le ministère.`] : []),
    "Un pourcentage rapporte deux sommes (par exemple, la somme des votants à la somme des inscrits) : ce n'est pas la moyenne des communes.",
    "Chaque échelle a ses propres classes : une couleur ne se compare pas d'une échelle à l'autre.",
    "Les communes sans résultat dans la source ne sont pas comptées, ni pour zéro ; chaque département dit combien il en exclut.",
    "Le département 69 réunit le Rhône et la Métropole de Lyon.",
    "Les collectivités d'outre-mer n'appartiennent à aucune région : à l'échelle de la région, elles sont dessinées avec leurs propres chiffres.",
    `Les limites des départements et des régions sont celles des communes, simplifiées pour la vue nationale (${entree.millesime}).`,
  ].join(" ");
}

// --- Européennes 2024 (spec 0009) : un tour, 38 listes nationales ---------------------------

// La liste « Tour » n'est affichée que s'il y a plusieurs tours à choisir
const listeTourVisible = (entree, echelle) => choixPourEchelle(entree, echelle).tours.length > 1;

// Libellé d'une mesure : celui du catalogue s'il en donne un (« Part d'une liste »), sinon le nom
// commun ; aucun libellé propre à une élection n'est écrit ici
const libelleMesure = (entree, indicateur) => entree.libelles_mesures?.[indicateur] ?? NOM_MESURE[indicateur];

// Nom accessible du choix du candidat ou de la liste, d'après le libellé de la mesure
const nomSelecteurCandidat = (entree) => (/liste/i.test(libelleMesure(entree, "part_candidat")) ? "Liste" : "Candidat");

// Options du choix d'une liste, dans l'ordre des panneaux, libellé abrégé tel que publié
const elementsSelecteurListe = (candidats) => candidats.map((c) => ({ valeur: c.no_panneau, libelle: `N° ${c.no_panneau} : ${c.libelle_abrege}` }));

// « X voix / Y exprimés » : une liste sans voix dans la commune y a 0 voix publiées
const voixSurExprimes = (resultat, panneau) => `${effectif(resultat.voix?.[panneau] ?? 0)} voix / ${effectif(resultat.exprimes)} exprimés`;

const possedeCode = (liste, code) => (liste ?? []).some((x) => (x.code ?? x) === code);

// État d'une commune aux européennes : six états jamais confondus (spec 0009, critère 13).
// `appariement` = appariement.json["t1"] ; `participation` = [inscrits, votants, exprimés] | null.
function etatCommuneEuropeennes({ code, mesure, participation, voix, appariement }) {
  const horsCarte = Object.values(appariement?.hors_carte?.categories ?? {}).some((x) => possedeCode(x.liste, code));
  if (horsCarte) return { etat: "hors_carte", libelle: "hors carte : chiffres dans le tableau" };
  if (!participation) return { etat: "sans_resultat", libelle: "aucun résultat dans la source (hachures)" };
  if (possedeCode(appariement?.aucun_votant_publie?.liste, code)) return { etat: "aucun_votant", libelle: "aucun votant publié : la cause n'est pas établie (hachures)" };
  if (mesure.indicateur === "part_candidat") {
    if (participation[2] === 0) return { etat: "zero_exprime", libelle: "non calculable : 0 exprimé (hachures)" };
    if (voix === 0) return { etat: "zero_voix", libelle: "0 voix pour cette liste" };
  }
  return { etat: "valeur", libelle: "valeur calculée" };
}

// Teinte de la classe « 0 voix » : distincte des hachures (absence de donnée) et des classes,
// contraste supérieur à 3:1 sur le fond sombre #111214
const couleurZeroVoix = () => "#b98ae0"; // violet : ni le gris des hachures, ni la gamme bleue, ni l'orange

// Légende d'une part de liste : la classe « 0 voix » d'abord (s'il y en a), puis les classes des
// valeurs positives, puis les états, chacun à part ; les entités hors carte ne sont pas dessinées
function elementsLegendeZero(entites, seuils, couleurs) {
  const dessinees = entites.filter((e) => e.etat !== "hors_carte");
  const zero = dessinees.filter((e) => e.etat === "zero_voix").length;
  const comptes = new Array(seuils.length + 1).fill(0);
  const etats = new Map();
  for (const e of dessinees) {
    if (e.etat === "zero_voix") continue;
    const classe = e.etat === "valeur" ? classer(e.valeur, seuils) : null;
    if (classe != null) comptes[classe] += 1;
    else {
      const etat = e.etat === "valeur" ? "non_calculable" : e.etat;
      etats.set(etat, (etats.get(etat) ?? 0) + 1);
    }
  }
  return [
    ...(zero ? [{ classe: "zero", libelle: "0 voix", entites: zero, couleur: couleurZeroVoix() }] : []),
    ...comptes.map((entites, classe) => ({ classe, couleur: couleurs[classe], entites })),
    ...[...etats].map(([etat, entites]) => ({ etat, couleur: null, entites })),
  ];
}

const dateLongue = (iso) => `${dateCourte(iso)} ${iso.slice(0, 4)}`;

// Annonce d'un changement d'élection : l'élection, ses tours, la mesure et sa base
function annonceChangementElection(entree, vue) {
  const tours = entree.tours.filter((t) => t !== "dernier");
  const date = (t) => (entree.dates?.[t] ? ` le ${dateLongue(entree.dates[t])}` : "");
  const quand = tours.length === 1 ? `un seul tour${date(tours[0])}` : tours.map((t) => `${NOM_TOUR[t]}${date(t)}`).join(", ");
  const base = vue.indicateur === "part_candidat" ? "exprimés" : "inscrits";
  return `${entree.libelle} : ${quand}. ${resumeCarte(entree, vue)} Base : ${base}.`;
}

// Phrase des limites, calculée sur les communes « aucun votant publié » ([{code, nom}])
// Les circonscriptions consulaires (codes ZZ), hors carte, sont nommées à part
// « Aucun votant publié » au tour : appariement {t1, t2}, ou à plat (législatives, municipales)
const sansVotantDuTour = (a, tour) => (a.t1 ? a[tour]?.aucun_votant_publie : a[tour === "t1" ? "aucun_votant_publie" : "aucun_votant_publie_t2"])?.liste ?? [];

function phraseAucunVotant(aucunVotant) {
  const noms = (liste) => liste.map((x) => x.nom).join(", ");
  const communes = (aucunVotant ?? []).filter((x) => !x.code.startsWith("ZZ"));
  const consulaires = (aucunVotant ?? []).filter((x) => x.code.startsWith("ZZ"));
  const n = communes.length;
  return [
    n ? `Dans ${n} commune${n > 1 ? "s" : ""}, aucun votant n'est publié (${noms(communes)}) : la cause n'est pas établie par les fichiers, et la carte ne les colore pas comme une abstention.` : "",
    consulaires.length ? `Aucun votant n'est publié non plus dans ${consulaires.length} circonscription${consulaires.length > 1 ? "s" : ""} consulaire${consulaires.length > 1 ? "s" : ""}, hors carte (${noms(consulaires)}).` : "",
  ].filter(Boolean).join(" ");
}

if (typeof module !== "undefined") {
  module.exports = {
    SEUILS_PART_LISTE,
    intensiteTete,
    teinteIntensite,
    rampeTeinte,
    candidatEnTete,
    comparaisonDe,
    listeTourVisible,
    libelleMesure,
    nomSelecteurCandidat,
    elementsSelecteurListe,
    voixSurExprimes,
    etatCommuneEuropeennes,
    couleurZeroVoix,
    elementsLegendeZero,
    annonceChangementElection,
    phraseAucunVotant,
    sansVotantDuTour,
    ECHELLES,
    choixPourEchelle,
    reglagesApresEchelle,
    valeurEntite,
    etatEntite,
    elementsLegendeEchelle,
    bandeauEchelle,
    descriptionMesureEchelle,
    contenuPanneauEntite,
    structureTableauEntites,
    passerEchelle,
    zoneApresChangement,
    empriseRegion,
    texteLimitesEchelles,
    PETITE_BASE,
    ZOOM_DETAIL,
    participation,
    partCandidat,
    ecartDeuxTours,
    valeurMesure,
    petiteBase,
    classer,
    elementsLegende,
    palette,
    couleursClasses,
    NEUTRE,
    couleurValeur,
    elementsLegendeMesure,
    genererMotifManquant,
    genererMotifPoints,
    genererMotifEgalite,
    paletteCategories,
    dernierTour,
    categorieTete,
    etatCommune,
    elementsLegendeMunicipales,
    elementsSelecteurElection,
    datesElection,
    communeApresChangement,
    reglagesApresChangement,
    modeHistorique,
    filAriane,
    cibleRetourFocus,
    deplacerCentre,
    titresPage,
    dateCourte,
    resumeCarte,
    texteMillesimeContours,
    contenuPanneauMunicipales,
    texteInfobulleMunicipales,
    lignesTableauMunicipales,
    structureDecompteNational,
    formaterPourcentage,
    formaterPoints,
    descriptionMesure,
    enteteTableau,
    contenuCommune,
    lienTousResultats,
    contenuPanneau,
    construireBandeau,
    choisirDepartements,
    departementCourant,
    listerRaccourcis,
    annonceZone,
    communeSousPointeur,
    lignesTableau,
    trierLignes,
    deplierCatalogue,
    etatInitial,
    serialiserAdresse,
    lireAdresse,
    selectionner,
    deselectionner,
    changerTour,
    changerTourAvecCandidat,
  };
}
