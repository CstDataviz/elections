// F5 : écarts entre deux élections ou deux sélections (spec 0010, 0014, 0015 ; ADR 0007), testés
// sous Node. Non calculable : null, jamais 0.
"use strict";

const calculF5 = typeof module !== "undefined" ? require("./carte_calcul.js?v=a98af946ce") : globalThis;
const MESURE_ECART = "ecart_elections";
const nombreF5 = new Intl.NumberFormat("fr-FR");
const finiF5 = (v) => typeof v === "number" && Number.isFinite(v);

function ecartParticipation({ recente, ancienne }) {
  if (!recente?.[0] || !ancienne?.[0]) return null;
  return (recente[1] * 100) / recente[0] - (ancienne[1] * 100) / ancienne[0];
}

// Une décimale, signe écrit en texte (« + », « − ») : le sens ne dépend jamais de la couleur
function formaterEcart(v) {
  if (!finiF5(v)) return "—";
  const arrondi = Math.abs(v).toFixed(1).replace(".", ",");
  const signe = arrondi === "0,0" ? "" : v > 0 ? "+" : "−";
  return `${signe}${arrondi} points`;
}

const formaterTaux = (inscrits, votants) => (inscrits ? `${((votants * 100) / inscrits).toFixed(1).replace(".", ",")} %` : "—");

function texteInfobulleEcart({ recente: r, ancienne: a }) {
  const ecart = ecartParticipation({ recente: [r.inscrits, r.votants], ancienne: [a.inscrits, a.votants] });
  return (
    `Écart de participation ${r.libelle} − ${a.libelle} : ${formaterEcart(ecart)} ` +
    `(${formaterTaux(r.inscrits, r.votants)} des inscrits en ${r.libelle}, ${nombreF5.format(r.inscrits)} inscrits ; ` +
    `${formaterTaux(a.inscrits, a.votants)} en ${a.libelle}, ${nombreF5.format(a.inscrits)} inscrits)`
  );
}

// Rapport des inscrits hors de [0,8 ; 1,25] (spec 0010, question 6)
function baseInscritsTresDifferente(inscritsRecente, inscritsAncienne) {
  if (!inscritsRecente || !inscritsAncienne) return false;
  const rapport = inscritsRecente / inscritsAncienne;
  return rapport < 0.8 || rapport > 1.25;
}

const listeComparerVisible = (indicateur) => indicateur === MESURE_ECART;
const limitesVisibles = listeComparerVisible;

function libelleTour(catalogue, election, tour) {
  const entree = catalogue.elections.find((e) => e.id === election);
  const libelle = entree?.libelle ?? election;
  return (entree?.tours ?? []).length > 1 ? `${libelle}, ${tour === "t2" ? "2nd" : "1er"} tour` : libelle;
}

// Élections et tours offerts par les paires du catalogue, sans l'élection affichée
function choixComparer(catalogue, electionAffichee) {
  const vus = new Set();
  const choix = [];
  for (const c of catalogue.comparaisons ?? []) {
    const autre = c.recente === electionAffichee ? [c.ancienne, c.tour_ancienne] : c.ancienne === electionAffichee ? [c.recente, c.tour_recente] : null;
    if (!autre || vus.has(autre.join())) continue;
    vus.add(autre.join());
    choix.push({ election: autre[0], tour: autre[1], libelle: c.meme ? "La même élection : sélection A face à B" : libelleTour(catalogue, ...autre) });
  }
  return choix;
}

const trouverComparaison = (catalogue, election, tour, comparer, tourComparer) => calculF5.comparaisonDe(catalogue.comparaisons, election, tour, comparer, tourComparer);

// États de la décision 7 : hors classes, un motif et un libellé
const ETATS_ECART = [
  { etat: "valeur", libelle: "écart calculé", motif: null },
  { etat: "groupe", libelle: "écart calculé sur un groupe de communes de même territoire", motif: "contour" },
  { etat: "absente", libelle: "absente de l'une des élections (aucun résultat)", motif: "hachures" },
  { etat: "non_traitee", libelle: "non traitée par le site dans l'une des élections", motif: "points" },
  { etat: "aucun_votant_publie", libelle: "aucun votant publié dans l'une des élections", motif: "lignes" },
  { etat: "chiffres_incoherents", libelle: "chiffres incohérents dans l'une des élections", motif: "croix" },
  { etat: "hors_carte", libelle: "hors carte (Français de l'étranger), non comparés", motif: "hors_carte" },
  { etat: "sans_resultat", libelle: "contour sans résultat", motif: "pointilles" },
];
const listeEtatsEcart = () => ETATS_ECART.map((x) => ({ ...x }));
// Comparer deux sélections (spec 0014) : états propres à la sélection, hors des huit de F5
const ETATS_SELECTION = [
  { etat: "sans_selection", libelle: "sélection incomplète, cochez au moins une candidature de chaque côté", motif: "hachures" },
  { etat: "sans_nuance", libelle: "liste sans nuance : sélection par nuance non comparable", motif: "hachures" },
  { etat: "sans_voix", libelle: "aucune voix pour l'une ni pour l'autre sélection : rien à comparer", motif: "hachures" },
  { etat: "sans_exprime", libelle: "aucun suffrage exprimé : part non calculable", motif: "hachures" },
  { etat: "non_traitee_seule", libelle: "non traitée par le site (Polynésie française)", motif: "points" },
  { etat: "pas_de_2nd_tour", libelle: "pas de 2nd tour : sièges attribués dès le 1er tour", motif: "points" },
];
const AVEC_CLASSE = new Set(["valeur", "groupe"]);

const classeEcart = (valeur, seuils) => calculF5.classer(valeur, seuils);

// Sous 0 en orange, au-dessus en bleu, blanc près de 0 ; le signe se lit aussi en texte
const BAISSES = ["#e8742a", "#ee8f4b", "#f2ad7a", "#f4caa8", "#f6e3d2"];
const HAUSSES = ["#dfe9f8", "#b6cff3", "#86b0ee", "#5590e8", "#2f72de"];
// rampes : orange et bleu, ou celles des sélections (couleurs_selection.js)
function couleursEcart(seuils, rampes = { baisses: BAISSES, hausses: HAUSSES }) {
  // Une classe est une baisse si sa borne basse est négative (la première : si son seuil est ≤ 0)
  const baisses = [true, ...seuils].filter((_, i) => (i === 0 ? seuils[0] <= 0 : seuils[i - 1] < 0)).length;
  return [...rampes.baisses.slice(rampes.baisses.length - baisses), ...rampes.hausses.slice(0, seuils.length + 1 - baisses)];
}


function libelleClasse(classe, seuils) {
  const s = (v) => formaterEcart(v).replace(" points", "").replace(/,0$/, ""); // seuils entiers
  const points = (v) => `point${Math.abs(v) >= 2 ? "s" : ""}`; // « 1 point », « 2 points »
  if (!seuils.length) return "toutes les valeurs";
  if (classe === 0) return `moins de ${s(seuils[0])} ${points(seuils[0])}`;
  if (classe === seuils.length) return `${s(seuils[classe - 1])} ${points(seuils[classe - 1])} et plus`;
  return `de ${s(seuils[classe - 1])} à moins de ${s(seuils[classe])} ${points(seuils[classe])}`;
}

// entites = [{code, valeur, etat}] ; une classe par seuil, puis un élément par état présent
function elementsLegendeEcart(entites, seuils, couleurs) {
  const classes = couleurs.slice(0, seuils.length + 1).map((couleur, classe) => ({ classe, couleur, libelle: libelleClasse(classe, seuils), entites: [] }));
  const etats = new Map();
  for (const e of entites) {
    if (AVEC_CLASSE.has(e.etat) && finiF5(e.valeur)) classes[classeEcart(e.valeur, seuils)].entites.push(e.code);
    else {
      const etat = AVEC_CLASSE.has(e.etat) ? "absente" : e.etat;
      if (!etats.has(etat)) etats.set(etat, []);
      etats.get(etat).push(e.code);
    }
  }
  return [...classes, ...[...ETATS_ECART, ...ETATS_SELECTION].filter((x) => etats.has(x.etat)).map((x) => ({ etat: x.etat, motif: x.motif, libelle: x.libelle, entites: etats.get(x.etat) }))];
}

function enteteTableauEcart({ recente, ancienne }) {
  return [
    "Commune ou groupe (codes)",
    `Participation ${recente} (% des inscrits)`,
    `Inscrits ${recente}`,
    `Participation ${ancienne} (% des inscrits)`,
    `Inscrits ${ancienne}`,
    `Écart ${recente} − ${ancienne} (en points)`,
  ];
}

function compositionGroupe(codes) {
  if (codes.recente.length === 1 && codes.ancienne.length === 1 && codes.recente[0] === codes.ancienne[0]) return codes.recente[0];
  return `${codes.recente.join(", ") || "aucun code"} ; avant : ${codes.ancienne.join(", ") || "aucun code"}`;
}

// Une ligne par groupe ; un groupe non comparable porte son état, jamais un écart
function lignesTableauEcart({ groupes }) {
  return groupes.map((g) => {
    const compare = AVEC_CLASSE.has(g.etat);
    const ecart = compare ? ecartParticipation(g) : null;
    return {
      id: g.id,
      etat: g.etat,
      valeur: ecart,
      groupe: compositionGroupe(g.codes),
      participationRecente: compare ? formaterTaux(...g.recente) : "—",
      inscritsRecente: g.recente ? nombreF5.format(g.recente[0]) : "—",
      participationAncienne: compare ? formaterTaux(...g.ancienne) : "—",
      inscritsAncienne: g.ancienne ? nombreF5.format(g.ancienne[0]) : "—",
      ecart: compare ? formaterEcart(ecart) : ETATS_ECART.find((x) => x.etat === g.etat)?.libelle ?? "—",
    };
  });
}

function contenuPanneauGroupe({ codes, libelles, elections }) {
  const liste = (cote) => codes[cote].map((c) => (libelles[cote]?.[c] ? `${libelles[cote][c]} (${c})` : c)).join(", ");
  return (
    `Territoire de ${elections.recente} : ${liste("recente") || "aucune commune"}, ` +
    `comparée avec ${codes.ancienne.length} commune${codes.ancienne.length > 1 ? "s" : ""} de ${elections.ancienne} sur le même territoire : ${liste("ancienne")}.`
  );
}

function phraseLimitesEcart({ groupes, sansResultat, paris }) {
  const phrases = [
    "Écart de participation entre deux élections différentes, en points de pourcentage des inscrits (élection la plus récente moins la plus ancienne).",
    "Les deux élections n'ont ni le même enjeu ni exactement les mêmes listes électorales : l'écart reflète d'abord la nature des scrutins.",
    "Les données sont agrégées par commune : un écart ne dit pas si ce sont les mêmes personnes qui ont voté, et un écart nul peut cacher des changements dans les deux sens.",
    `Les communes qui ont fusionné ou changé de code entre les deux élections sont comparées ensemble, sur le même territoire (${nombreF5.format(groupes)} groupes).`,
  ];
  if (sansResultat) phrases.push(`${nombreF5.format(sansResultat)} communes ou groupes sans résultat comparable dans l'une des élections (absents, non traités, aucun votant publié, chiffres incohérents) ne sont pas comparés.`);
  phrases.push("Départements et régions : somme des communes comparables des deux côtés.");
  if (paris) phrases.push(`Paris : en 2022, le vote par correspondance des détenus de toute la France (13 673 inscrits) est compté à Paris.`);
  phrases.push("Communes de moins de 50 inscrits : écart peu significatif.");
  return phrases.join(" ");
}

// Paramètres de comparaison de l'adresse ignorés : une annonce, comme pour les autres réglages
function annoncesAdresseEcart(texte, contexte) {
  const p = new URLSearchParams(texte);
  if (p.get("indicateur") !== MESURE_ECART) return [];
  if (calculF5.lireAdresse(texte, contexte).comparer != null) return [];
  return ["La comparaison demandée par l'adresse n'existe pas : la carte montre la participation."];
}

// communes = {id: [inscrits_r, votants_r, inscrits_a, votants_a]}
function valeursEcart(communes) {
  const valeurs = {};
  for (const [id, v] of Object.entries(communes)) valeurs[id] = ecartParticipation({ recente: [v[0], v[1]], ancienne: [v[2], v[3]] });
  return valeurs;
}

// Classes de l'écart de part d'une sélection, fixes (la sélection est libre) : communes et bureaux
const SEUILS_SELECTION = [-20, -10, -5, 0, 5, 10, 20];

// Part d'une sélection sur un groupe de communes : somme des voix ÷ somme des exprimés × 100 ;
// commune absente d'un fichier de voix : 0 voix (résultat publié). null : aucun exprimé.
function partSelection(cote, codes) {
  let voix = 0;
  let exprimes = 0;
  for (const code of codes) {
    if (!cote.participation[code]) return { voix: null, exprimes: null, part: null }; // base absente
    exprimes += cote.participation[code][2];
    for (const fichier of cote.voix) voix += fichier[code] ?? 0;
  }
  return { voix, exprimes, part: exprimes ? (voix * 100) / exprimes : null };
}

// Écart en points (récente − ancienne) entre les parts d'une sélection de chaque côté
function ecartSelection(recente, ancienne) {
  // Arrondi au milliardième : un écart exactement sur un seuil va dans la classe supérieure,
  // comme le dit la légende (−20 et non −20,000000000000004)
  return recente.part == null || ancienne.part == null ? null : Math.round((recente.part - ancienne.part) * 1e9) / 1e9;
}

if (typeof module !== "undefined") {
  module.exports = {
    ecartParticipation,
    formaterEcart,
    texteInfobulleEcart,
    baseInscritsTresDifferente,
    listeComparerVisible,
    limitesVisibles,
    choixComparer,
    trouverComparaison,
    listeEtatsEcart,
    classeEcart,
    couleursEcart,
    elementsLegendeEcart,
    enteteTableauEcart,
    lignesTableauEcart,
    contenuPanneauGroupe,
    phraseLimitesEcart,
    annoncesAdresseEcart,
    valeursEcart,
    partSelection,
    ecartSelection,
  };
}
