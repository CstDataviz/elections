// Échelle du bureau de vote (spec 0011, ADR 0008) : participation, écart entre les deux tours,
// report de voix probable et taux de maintien apparent d'un bureau. Chargé à la demande, au premier zoom
// sur les bureaux. Fonctions pures, testées sous Node, chargées telles quelles par le navigateur.
// Une valeur non calculable vaut null, jamais 0. Définitions du report de voix probable : celles de F2
// (spec 0003) ; les chiffres d'un bureau sont ceux du jeu agrégé, jamais ceux de la commune.
"use strict";

const PETITE_BASE_BV = 50; // S < 50 voix (solde) ; moins de 50 inscrits (participation), décision 6
const fmtB = (v, d = 1) => v.toFixed(d).replace(".", ",").replace("-", "−");
const nombreB = new Intl.NumberFormat("fr-FR");

const MESURES_SOLDE_BV = new Set(["solde_apparent", "taux_maintien"]);
const BASES_BV = {
  participation: "% des inscrits",
  ecart_participation: "points de % des inscrits, 2nd tour moins 1er tour",
  solde_apparent: "% des voix de la sélection au 1er tour",
  taux_maintien: "% des voix de la sélection au 1er tour",
};

function resultatBureau(valeur, etat, base, texte, extra = {}) {
  return { valeur, etat, base, texte: valeur == null ? "—" : texte, ...extra };
}

const tauxBureau = (t) => (t && t.inscrits ? (t.votants * 100) / t.inscrits : null);

// {mesure, bureau: {t1, t2}, tour, selection: {t1: [panneaux], t2: panneau}}
function valeurBureau({ mesure, bureau, tour, selection }) {
  const base = BASES_BV[mesure];
  if (mesure === "participation") {
    const t = bureau[tour];
    if (!t) return resultatBureau(null, "absent_tour", base);
    const v = tauxBureau(t);
    if (v == null) return resultatBureau(null, "non_calculable", base);
    return resultatBureau(v, t.inscrits < PETITE_BASE_BV ? "petite_base" : "ok", base, `${fmtB(v)} %`);
  }
  if (!bureau.t1 || !bureau.t2) return resultatBureau(null, "absent_tour", base);
  if (mesure === "ecart_participation") {
    const [p1, p2] = [tauxBureau(bureau.t1), tauxBureau(bureau.t2)];
    if (p1 == null || p2 == null) return resultatBureau(null, "non_calculable", base);
    const v = p2 - p1;
    const petite = Math.min(bureau.t1.inscrits, bureau.t2.inscrits) < PETITE_BASE_BV;
    return resultatBureau(v, petite ? "petite_base" : "ok", base, `${v > 0 ? "+" : ""}${fmtB(v, 2)} points`);
  }
  if (!MESURES_SOLDE_BV.has(mesure)) return resultatBureau(null, "non_disponible", base);
  if (!selection?.t1?.length || selection.t2 == null) return resultatBureau(null, "sans_selection", base);
  // Voix absentes du bureau, ou candidature absente du tour : non calculable, jamais un zéro
  const [voix1, voix2] = [bureau.t1.voix, bureau.t2.voix];
  if (!voix1 || !voix2 || voix2[selection.t2] == null || selection.t1.some((p) => voix1[p] == null)) return resultatBureau(null, "non_calculable", base);
  const s = selection.t1.reduce((n, p) => n + voix1[p], 0);
  const v2 = voix2[selection.t2];
  const solde = v2 - s;
  if (!s) return resultatBureau(null, "non_calculable", base, "", { solde: null, s });
  const valeur = mesure === "solde_apparent" ? (solde * 100) / s : (v2 * 100) / s;
  const texte = mesure === "solde_apparent" ? `${solde > 0 ? "+" : ""}${nombreB.format(solde).replace("-", "−")} voix (${solde > 0 ? "+" : ""}${fmtB(valeur, 2)} %)` : `${fmtB(valeur, 2)} %`;
  return resultatBureau(valeur, s < PETITE_BASE_BV ? "petite_base" : "ok", base, texte, { solde, s });
}

// Liste en tête d'un bureau (municipales 2026) : voix du bureau (jeu par bureau), nuance de la
// liste d'après les listes de la commune (F2). Égalité entre catégories différentes, ou avec une
// liste sans nuance : aucune catégorie. Sans exprimé ou sans voix : non calculable, jamais 0.
// listes : [[numéro, nom, nuance, ...]] ; nuances : {code: {libelle, categorie}}
function teteBureau(tour, listes, nuances) {
  if (!tour?.voix || !tour.exprimes || !listes?.length) return { etat: "non_calculable", categorie: null };
  const lignes = Object.entries(tour.voix).map(([n, voix]) => ({ n: Number(n), voix }));
  const max = Math.max(...lignes.map((l) => l.voix));
  if (!(max > 0)) return { etat: "non_calculable", categorie: null };
  const enTete = lignes.filter((l) => l.voix === max).map((l) => listes.find((x) => x[0] === l.n) ?? [l.n, `Liste ${l.n}`, null]);
  const categories = new Set(enTete.map((l) => (l[2] ? nuances?.[l[2]]?.categorie ?? null : null)));
  const [n, nom, nuance] = enTete[0];
  const commun = { numero: n, nom, nuance, voix: max, part: (max * 100) / tour.exprimes, listes: lignes.length };
  if (enTete.length > 1 && categories.size > 1) return { ...commun, etat: "egalite", categorie: null, ex_aequo: enTete.map((l) => l[1]) };
  if (enTete.every((l) => !l[2])) return { ...commun, etat: "sans_nuance", categorie: null };
  const categorie = [...categories][0];
  return categorie ? { ...commun, etat: "categorie", categorie } : { ...commun, etat: "sans_nuance", categorie: null };
}

const mesuresBureau = (entree) => [...(entree?.echelles?.bureau?.mesures ?? [])];
// Deux élections différentes se comparent par commune, jamais par bureau (ADR 0007)
const bureauxPermis = (indicateur) => indicateur !== "ecart_elections";

// Exception par bureau dans une commune (ADR 0012) : deux bureaux sont le même s'ils ont le même
// contour de référence (`id_bv` : contour de juin 2022, secteur de Bordeaux Métropole, ADR 0015, ou plan d'une ville, ADR 0018 ; qui suit aussi les renumérotations établies, comme
// Paris Centre), avec des inscrits proches : rapport de leurs inscrits, divisé par celui de toute
// la commune (somme de ses bureaux), à moins de 10 % près dans un sens ou dans l'autre (entre
// 1/1,1 et 1,1 : le même résultat quel que soit le sens de la comparaison). Motif sinon :
// « sans_contour » (non dessiné), « absent », « inscrits », « autre_source » (le bureau existe
// aux deux élections, mais sur des contours de sources différentes : 2022, Bordeaux Métropole,
// ADR 0015, ou deux plans de ville différents, ADR 0018). Jamais un zéro.
const ECART_INSCRITS = 1.1;
// Source d'un contour : ce qui suit « @ » (« bm », plan d'une ville), rien pour 2022
const sourceContour = (id) => id.split("@")[1] ?? "";
function bureauxComparables(courants, compares, tourCourant, tourCompare) {
  const autres = new Map(compares.filter((b) => b.id_bv).map((b) => [b.id_bv, b]));
  const inscrits = (liste, tour) => liste.reduce((n, b) => n + (b[tour]?.inscrits ?? 0), 0);
  const commune = inscrits(courants, tourCourant) / inscrits(compares, tourCompare);
  return courants.map((b) => {
    if (!b.id_bv) return { b, a: null, motif: "sans_contour" };
    const a = autres.get(b.id_bv) ?? null;
    if (!a && compares.some((x) => x.code_bv === b.code_bv && x.id_bv && sourceContour(x.id_bv) !== sourceContour(b.id_bv))) return { b, a: null, motif: "autre_source" };
    if (!a || !b[tourCourant] || !a[tourCompare] || !Number.isFinite(commune)) return { b, a, motif: "absent" };
    const rapport = b[tourCourant].inscrits / a[tourCompare].inscrits / commune;
    return { b, a, rapport, motif: rapport >= 1 / ECART_INSCRITS && rapport <= ECART_INSCRITS ? null : "inscrits" };
  });
}

// Voix d'une sélection de panneaux dans un bureau, en % de ses exprimés ; null sans exprimé ou
// sans voix publiées
function partBureauSelection(resultat, panneaux) {
  if (!resultat?.exprimes || !resultat.voix) return null;
  return (panneaux.reduce((n, p) => n + (resultat.voix[p] ?? 0), 0) * 100) / resultat.exprimes;
}

const ANNEE_BV = { "2024_euro": "2024", "2026_muni": "2026", "2024_legi": "2024", "2017_pres": "2017", "2017_legi": "2017", "2012_pres": "2012", "2012_legi": "2012", "2007_pres": "2007" };
// Plans publiés par les villes (spec 0020, ADR 0018) : seuls contours de 2007 et 2012
const villesDessinees = (villes, part, page = "Participation par bureau") => `Pour cette élection, les bureaux de vote ne sont dessinés que dans les villes qui ont publié le plan de leurs bureaux de l'époque : ${villes}, soit ${part} des inscrits de France (hors Français de l'étranger). Ces plans sont ceux en vigueur le jour du vote, tracés par chaque ville. Ailleurs, la carte reste à l'échelle de la commune ; les résultats de chaque bureau sont dans la page « ${page} ».`;
const PLANS_SEULS = {
  "2007_pres": villesDessinees("Nantes", "0,4 %"),
  "2012_pres": villesDessinees("Paris, Toulouse, Tours et Nantes", "3,9 %"),
  // Législatives 2012 (spec 0023, décision 6) : mêmes bureaux et mêmes plans que la présidentielle
  "2012_legi": villesDessinees("Paris, Toulouse, Tours et Nantes", "3,9 %", "Tester une alliance"),
};
// Présidentielle 2017 (spec 0019, décision 7 ; spec 0020) : contours de 2022 sous garde-fou
// d'inscrits, plans de la ville là où ils ne suffisent pas ; avertissement permanent dès qu'un
// bureau est dessiné
const AVERTISSEMENTS_MILLESIME = {
  ...PLANS_SEULS,
  "2017_legi": "Les bureaux sont dessinés sur les contours de juin 2022 quand leur numéro et leur part des inscrits de la commune n'ont presque pas changé depuis 2017. À Paris, Toulouse, Nantes et Tours, ils sont dessinés avec le plan de 2017 publié par la ville. Environ 14 % des inscrits votent dans un bureau sans contour sûr, et moins de la moitié des inscrits sont dessinés par bureau : Lyon et Bordeaux restent à l'échelle de la commune, comme Rennes. Les chiffres sont ceux publiés pour le bureau ; sur un contour de 2022, sa place sur la carte peut ne pas être la bonne.",
  "2017_pres": "Les bureaux sont dessinés sur les contours de juin 2022 quand leur numéro et leur part des inscrits de la commune n'ont presque pas changé depuis 2017. À Toulouse, Nantes et Tours, qui ont redécoupé leurs bureaux depuis, ils sont dessinés avec le plan de 2017 publié par la ville (pour Tours, publié sous le titre 2014, en vigueur en avril 2017). Environ 14 % des inscrits votent dans un bureau sans contour sûr, et moins de la moitié des inscrits sont dessinés par bureau : Lyon et Bordeaux restent à l'échelle de la commune, comme Rennes. Les chiffres sont ceux publiés pour le bureau ; sur un contour de 2022, sa place sur la carte peut ne pas être la bonne.",
};
// Provenance d'un contour, écrite dans l'infobulle, la fiche et le tableau (spec 0020, critère 24) ;
// plans : {plan: « Ville de Paris, bureaux de vote de 2012 (ODbL) »} (catalogue)
function texteContour(id, plans = {}) {
  const source = sourceContour(id ?? "");
  if (source === "bm") return "Contour du bureau : secteur officiel publié par Bordeaux Métropole (état du 8 novembre 2026).";
  if (source) return `Plan du bureau : ${plans[source] ?? source}.`;
  return "Contour du bureau approximatif (Etalab, 2022).";
}
// Le site sait seulement qu'il n'a pas de plan utilisable : une ville peut en avoir publié un qu'il
// a écarté (numéros non reliés, licence non précisée), audit UX du 23/11/2026
const texteSansPlan = (annee) => `Le site n'a pas de plan des bureaux de ${annee} pour cette commune : soit elle n'en a pas publié, soit son plan n'a pas pu servir. La carte la montre à l'échelle de la commune ; les résultats de chaque bureau sont dans la page « Participation par bureau ».`;
// Secteurs de Bordeaux Métropole (ADR 0015) : périmètres officiels récents, pour les communes de la
// métropole que les contours de 2022 ne couvrent plus
const TEXTE_METROPOLE = "Dans certaines communes de Bordeaux Métropole, les bureaux suivent les secteurs officiels publiés par la métropole (état du 8 novembre 2026), seulement quand ces secteurs n'ont pas changé depuis l'élection.";
// metropole : vrai si une commune dessinée suit ces secteurs
function texteMillesime(election, bureauxDessines, metropole = false) {
  if (!ANNEE_BV[election] || !bureauxDessines) return null;
  if (AVERTISSEMENTS_MILLESIME[election]) return AVERTISSEMENTS_MILLESIME[election];
  const texte = `Ces contours datent de juin 2022. Une commune a pu redécouper ses bureaux depuis : un bureau de ${ANNEE_BV[election]} porte peut-être le même numéro qu'en 2022 sur un autre périmètre. Les chiffres sont ceux publiés pour le bureau ; sa place sur la carte peut ne pas être la bonne.`;
  return metropole ? `${texte} ${TEXTE_METROPOLE}` : texte;
}

function textesLimites({ election, mesure }) {
  const textes = PLANS_SEULS[election]
    ? []
    : ["Les contours des bureaux sont une approximation reconstruite par Etalab à partir des adresses des électeurs (répertoire électoral unique, juin 2022). Ce ne sont pas des limites officielles."];
  const millesime = texteMillesime(election, 1, true);
  if (millesime) textes.push(millesime);
  if (MESURES_SOLDE_BV.has(mesure)) {
    textes.push(
      "Ces chiffres comparent des totaux de voix par bureau entre les deux tours : ils ne disent pas ce qu'a fait chaque électeur. Un maintien apparent peut cacher des départs compensés par des arrivées ; on parle donc de report de voix probable : une estimation, pas un flux mesuré.",
      "Un taux de maintien supérieur à 100 % signifie que la candidature a plus de voix au 2nd tour que S, sans dire d'où elles viennent.",
    );
  }
  textes.push("Bureaux affichés seulement dans les communes dont au moins 90 % des inscrits votent dans un bureau doté d'un contour ; les autres restent à l'échelle de la commune.");
  if (PLANS_SEULS[election]) textes.push("En 2007 et 2012, les classes de la part d'un candidat par bureau sont calculées sur les seuls bureaux dessinés, dans quelques grandes villes : elles ne valent pas pour la France entière.");
  if (PLANS_SEULS[election] || election === "2017_pres" || election === "2017_legi") textes.push("Deux élections dessinées sur des plans différents ne se comparent pas par bureau.");
  return textes;
}

const annonceBureaux = (n) => `Bureaux de vote affichés pour ${n} commune${n > 1 ? "s" : ""} de la vue.`;

const AVERTISSEMENTS_BV = {
  petite_base: "petite base : valeur peu significative",
  partiel: "commune partiellement cartographiée (bureaux sans contour exclus)",
  contours_2022: "contours de juin 2022, périmètre du bureau peut-être différent",
};
const MOTIFS_BV = {
  sans_contour: "pas de contour en 2022",
  absent_t1: "absent du 1er tour",
  absent_t2: "absent du 2nd tour",
  pas_de_2nd_tour: "pas de 2nd tour : député élu dès le 1er tour",
  territoire_change: "commune fusionnée ou changée depuis 2017 : bureaux de cette commune trop peu sûrs pour 2017",
};
// Cause écrite par les données (garde-fou de 2017, ADR 0017) : « inscrits trop différents de 2022
// (périmètre probablement redécoupé) » ou « pas de contour en 2022 pour ce numéro de bureau »

// plans : {plan: provenance} du catalogue ; un bureau dessiné par le plan d'une ville le dit (spec 0020)
function contenuInfobulleBureau({ bureau, commune, valeur, mesure, avertissements = [], plans = {} }) {
  const lignes = [`Bureau ${bureau.code_bv}, ${commune}`];
  lignes.push(`${valeur.texte}${valeur.valeur == null ? "" : ` (${BASES_BV[mesure]})`}`);
  if (MESURES_SOLDE_BV.has(mesure) && valeur.s != null) lignes.push(`sélection : ${nombreB.format(valeur.s)} voix au 1er tour`);
  for (const a of avertissements) if (AVERTISSEMENTS_BV[a]) lignes.push(AVERTISSEMENTS_BV[a]);
  const texte = lignes.join(". ");
  return bureau.id_bv && sourceContour(bureau.id_bv) && sourceContour(bureau.id_bv) !== "bm" ? `${texte}. ${texteContour(bureau.id_bv, plans)}` : texte;
}

// Une ligne par bureau de la commune, exclus compris, avec leur motif
function lignesTableauBureaux({ bureaux, mesure, selection, tour }) {
  return bureaux.map((b) => {
    const v = valeurBureau({ mesure, bureau: b, tour, selection });
    return { code_bv: b.code_bv, texte: v.texte, valeur: v.valeur, etat: v.etat, motif: b.motif ? b.cause ?? MOTIFS_BV[b.motif] ?? b.motif : null };
  });
}

// Législatives : panneaux des candidats des nuances choisies dans une circonscription
// (`<tour>/circonscriptions.json`) ; aucun si elle n'en a pas (0 voix, résultat publié)
function panneauxDesNuances(circonscriptions, circ, nuances) {
  return (circonscriptions[circ]?.candidats ?? []).filter((l) => nuances.includes(l[2])).map((l) => l[0]);
}

// Part d'un candidat dans toute sa circonscription (fichier publié), en % des exprimés ; null si
// le candidat ou les exprimés manquent
function partCirconscription(circonscription, panneau) {
  const l = circonscription?.candidats.find((c) => c[0] === panneau);
  if (!l || !circonscription.exprimes) return null;
  return { valeur: (l[3] * 100) / circonscription.exprimes, voix: l[3], exprimes: circonscription.exprimes };
}

// Paliers d'une liste ou d'un candidat dans les bureaux d'une commune ou d'une circonscription
// (demande du propriétaire du 03/11/2026) : ronds, au plus trois seuils sous sa part la plus
// forte, pour qu'une petite liste ait une petite échelle ; demi-point seulement sous 2 %
function paliersPart(maximum) {
  if (!(maximum > 0)) return [];
  const pas = [0.5, 1, 2, 5, 10, 20].find((p) => (p >= 1 || maximum < 2) && Math.ceil(maximum / p) <= 4) ?? 25;
  const seuils = [];
  for (let s = pas; s < maximum; s += pas) seuils.push(Math.round(s * 10) / 10);
  return seuils;
}

if (typeof module !== "undefined") {
  module.exports = {
    valeurBureau,
    teteBureau,
    mesuresBureau,
    bureauxPermis,
    texteMillesime,
    textesLimites,
    texteContour,
    texteSansPlan,
    sourceContour,
    annonceBureaux,
    contenuInfobulleBureau,
    lignesTableauBureaux,
    bureauxComparables,
    partBureauSelection,
    panneauxDesNuances,
    partCirconscription,
    paliersPart,
  };
}
