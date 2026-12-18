// F2 : calcul du report de voix probable (identifiants : solde) et du taux de maintien apparent (spec 0003).
// Fonctions pures, sans accès à la page : testées sous Node (tests/js/), chargées telles
// quelles par le navigateur. « Non calculable » vaut toujours null, jamais 0.
"use strict";

const PETITE_BASE_VOIX = 50; // voix cumulées au 1er tour : en dessous, les pourcentages sont fragiles
const PLM = new Set(["75056", "69123", "13055"]);

const division = (a, b) => (a == null || b == null || b === 0 ? null : (a * 100) / b);

// voixT1 : voix des listes cochées (tableau) ou null si le tour manque ; voixT2 : voix de la
// liste confirmée ou null. Bases : S pour le solde et le maintien, exprimés de chaque tour pour les parts.
function calculerIndicateurs({ voixT1, voixT2, exprimesT1, exprimesT2 }) {
  const s = voixT1 == null ? null : voixT1.reduce((somme, v) => somme + v, 0);
  const v = voixT2 ?? null;
  const solde = s == null || v == null ? null : v - s;
  const partT1 = s == null ? null : division(s, exprimesT1);
  const partT2 = v == null ? null : division(v, exprimesT2);
  return {
    voixCumuleesT1: s,
    voixT2: v,
    solde,
    soldePct: division(solde, s),
    tauxMaintien: s == null ? null : division(v, s),
    partT1,
    partT2,
    ecartPart: partT1 == null || partT2 == null ? null : partT2 - partT1,
    petiteBase: s != null && s < PETITE_BASE_VOIX,
  };
}

// Classement des bureaux du plus faible au plus fort taux de maintien apparent. Un bureau
// absent d'un tour, ou sans voix cumulées au 1er tour (taux non calculable), en est exclu
// et renvoyé dans `exclus` avec son motif.
function classerBureaux(bureaux) {
  const classement = [];
  const exclus = [];
  for (const bureau of bureaux) {
    const indicateurs = calculerIndicateurs(bureau);
    let motif = null;
    if (bureau.voixT1 == null && bureau.voixT2 == null) motif = "absent_deux_tours";
    else if (bureau.voixT1 == null) motif = "absent_t1";
    else if (bureau.voixT2 == null) motif = "absent_t2";
    else if (indicateurs.tauxMaintien == null) motif = "sans_voix_t1";
    const ligne = { code_bv: bureau.code_bv, ...indicateurs };
    if (motif) exclus.push({ ...ligne, motif });
    else classement.push(ligne);
  }
  classement.sort((a, b) => a.tauxMaintien - b.tauxMaintien || a.code_bv.localeCompare(b.code_bv));
  return { classement, exclus };
}

// Liste du 2nd tour proposée : celle qui porte le panneau d'une liste cochée, la plus forte au
// 1er tour s'il y en a plusieurs ; null si aucune. Ce n'est qu'une proposition, à confirmer.
function proposerListeT2(coches, listesT2) {
  const panneauxT2 = new Set(listesT2.map((l) => l.no_panneau));
  const candidates = coches
    .filter((l) => panneauxT2.has(l.no_panneau))
    .sort((a, b) => b.voix - a.voix || a.no_panneau - b.no_panneau);
  return candidates.length ? candidates[0].no_panneau : null;
}

const simplifier = (texte) =>
  texte.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

// Vrai si le libellé du 2nd tour ne correspond à aucun libellé des listes cochées
// (casse, accents et espaces ignorés) : fusion ou changement de nom probable, à signaler.
function libelleDiffere(libellesCoches, libelleT2) {
  const cible = simplifier(libelleT2);
  return !libellesCoches.some((l) => simplifier(l) === cible);
}

// Explication affichée à la place de tout calcul, ou null si la commune est analysable.
function motifExclusion({ code_commune, aSecondTour }) {
  if (code_commune.startsWith("987")) {
    return "En Polynésie française, une partie des communes vote par panachage : les voix vont à des candidats et non à des listes, et leur somme dépasse le nombre de votants. Comparer des listes entre deux tours n'y a pas de sens.";
  }
  if (PLM.has(code_commune)) {
    return "En 2026, Paris, Lyon et Marseille ont tenu deux élections en même temps : celle du conseil municipal, sur toute la ville, et celle des conseils d'arrondissement, par secteur. L'analyse des alliances n'est pas proposée pour ces trois villes ; les résultats de l'élection du conseil municipal sont sur la fiche de la commune.";
  }
  if (!aSecondTour) {
    return "Il n'y a pas eu de 2nd tour dans cette commune : sièges attribués dès le 1er tour, selon le ministère de l'Intérieur, il n'y a donc rien à comparer.";
  }
  return null;
}

// Adresse de la sélection : ?commune=33063&t1=2,7&t2=2 (t2 absent tant que rien n'est confirmé)
function serialiserSelection({ commune, t1, t2 }) {
  const parties = [`commune=${encodeURIComponent(commune)}`];
  if (t1?.length) parties.push(`t1=${t1.join(",")}`);
  if (t2 != null) parties.push(`t2=${t2}`);
  return `?${parties.join("&")}`;
}

const entier = (texte) => (/^[0-9]{1,4}$/.test(texte) ? Number(texte) : null);

// Lecture tolérante : une valeur illisible est ignorée, jamais transformée en NaN ou en 0
function lireSelection(adresse) {
  const parametres = new URLSearchParams(adresse);
  const t1 = [];
  for (const morceau of (parametres.get("t1") ?? "").split(",")) {
    const n = entier(morceau.trim());
    if (n != null && !t1.includes(n)) t1.push(n);
  }
  return { commune: parametres.get("commune"), t1, t2: entier(parametres.get("t2") ?? "") };
}

if (typeof module !== "undefined") {
  module.exports = {
    PETITE_BASE_VOIX,
    calculerIndicateurs,
    classerBureaux,
    proposerListeT2,
    libelleDiffere,
    motifExclusion,
    serialiserSelection,
    lireSelection,
  };
}
