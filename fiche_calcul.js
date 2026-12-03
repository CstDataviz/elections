// F4 : fiche d'une commune, fonctions pures (spec 0005). Testées sous Node
// (tests/js/fiche.test.js) ; commune.js les relie à la page.
// Les blocs juxtaposent les scrutins : aucune valeur n'est calculée d'un scrutin à l'autre.
// structureFiche rend tout le texte de la fiche, pour commune.html comme pour le panneau de la
// carte (spec 0007) ; fiche_affichage.js le met dans la page.
"use strict";

// Outils de commun.js : globales dans les pages (chargé avant ce fichier), require sous Node
const communFiche = typeof module !== "undefined" ? require("./commun.js?v=a98af946ce") : { LIBELLES_ANOMALIE, fmt, fmtPct };

const PETITE_BASE_FICHE = 50; // inscrits : en dessous, quelques électeurs font varier les pourcentages
const MESSAGE_ABSENT = "Aucun résultat sous ce code dans les fichiers du ministère pour ce scrutin.";
const CHANGEMENT_POSSIBLE = "La commune a pu être créée, fusionnée ou recodée entre les deux scrutins.";
// Code de 2022 sans résultat en 2026 : plusieurs causes possibles, aucune établie par la source
// (revue de F4 : des communes encore existantes n'ont aucune ligne en 2026)
const ABSENCE_2026_POSSIBLE = "La commune a pu fusionner ou changer de code depuis 2022, ou n'avoir aucune liste candidate en 2026.";
const INTROUVABLE = "Les chiffres de cette commune sont introuvables dans les fichiers du site : rechargez la page.";
const BASE_INSCRITS = "% des inscrits";
const BASE_EXPRIMES = "% des exprimés";
// Paris, Lyon, Marseille en 2026 : la ligne « ville » du ministère est l'élection du conseil
// municipal (colonne « Sièges au CM » : 163, 73 et 111 sièges attribués au 2nd tour) ; les secteurs, publiés
// à part, élisent les conseils d'arrondissement. Deux scrutins, jamais additionnés.
const VILLES_PLM = new Set(["75056", "69123", "13055"]);
const DEUX_ELECTIONS_PLM = "En 2026, deux élections ont eu lieu en même temps : le conseil municipal, élu sur toute la ville (résultats ci-dessous), et les conseils d'arrondissement, élus par secteur (non affichés ; au 2nd tour, pas dans tous les secteurs). L'analyse des alliances n'est pas proposée pour cette ville.";
const INDICATEURS_2026 = ["inscrits", "abstentions", "votants", "blancs", "nuls", "exprimes"];
const entier = (n) => new Intl.NumberFormat("fr-FR").format(n).replace("-", "−");

// Explications d'une absence aux municipales 2026, seulement quand elles sont établies (spec 0005,
// « Code absent d'un scrutin ») ; par code département. Confirmées par le validateur-donnees le
// 18/10/2026 (statuts de 2007 pour Saint-Barthélemy et Saint-Martin, de 1961 pour Wallis-et-Futuna).
const ABSENCES_2026 = {
  ZZ: "Il n'y a pas d'élection municipale pour les Français établis hors de France : une circonscription consulaire n'est pas une commune.",
  977: "Saint-Barthélemy n'a pas de commune depuis 2007 : la collectivité d'outre-mer élit un conseil territorial, pas de conseil municipal.",
  978: "Saint-Martin n'a pas de commune depuis 2007 : la collectivité d'outre-mer élit un conseil territorial, pas de conseil municipal.",
  986: "Wallis-et-Futuna n'est pas divisé en communes : il n'y a pas d'élection municipale dans ce territoire.",
};

// Chiffres d'un tour incohérents entre eux dans la source (votants au-delà des inscrits, exprimés
// au-delà des votants, et en 2026 blancs + nuls + exprimés ≠ votants) : la participation calculée
// n'aurait pas de sens. Rien n'est corrigé ; le tour est signalé (revue de F4, validateur-donnees).
function incoherent(t) {
  if (t.votants > t.inscrits || t.exprimes > t.votants) return true;
  return t.blancs != null && t.nuls != null && t.blancs + t.nuls + t.exprimes !== t.votants;
}

// « Aucun votant publié » : des inscrits, 0 votant, 0 exprimé (spec 0009, toutes les élections) ;
// la cause n'est pas établie par les fichiers : ce n'est pas une participation de 0 %
const sansVotant = (t) => t.inscrits > 0 && t.votants === 0 && t.exprimes === 0;
const AUCUN_VOTANT = "Aucun votant publié : la cause n'est pas établie par les fichiers ; les chiffres sont affichés tels que publiés, sans participation calculée.";

function participationTour(t) {
  return { valeur: incoherent(t) || sansVotant(t) ? null : pourcentage(t.votants, t.inscrits), base: BASE_INSCRITS, incoherente: incoherent(t) };
}

// Pourcentage de `base`, ou null si la base est nulle ou manque : jamais NaN, Infinity ni 0 inventé
function pourcentage(valeur, base) {
  if (valeur == null || base == null || base === 0) return null;
  return (valeur * 100) / base;
}

const parVoix = (a, b) => (b.voix ?? -Infinity) - (a.voix ?? -Infinity) || (a.no_panneau ?? Infinity) - (b.no_panneau ?? Infinity);
const annee = (scrutin) => scrutin.tours[0].slice(0, 4);

function mentionIncoherence(t) {
  const detail = ["inscrits", "abstentions", "votants", "blancs", "nuls", "exprimes"]
    .filter((x) => t[x] != null)
    .map((x) => `${entier(t[x])} ${x === "exprimes" ? "exprimés" : x}`)
    .join(", ");
  return `${t.tour === "t1" ? "1er" : "2nd"} tour : chiffres publiés par le ministère incohérents entre eux (${detail}) ; affichés tels quels, participation non calculée.`;
}

function mentionPetiteBase(inscrits) {
  return `Petite commune (${entier(inscrits)} inscrits) : quelques électeurs suffisent à faire varier fortement les pourcentages.`;
}

// --- En-tête ---------------------------------------------------------------------------------

function enteteFiche(entree, scrutins) {
  const titre =
    entree.dep === "ZZ"
      ? `${entree.libelle} – circonscription consulaire des Français établis hors de France (${entree.code})`
      : `${entree.libelle} – ${entree.departement} (${entree.code})`;
  const notes = [];
  if (entree.dep === "ZZ") {
    notes.push("Français établis hors de France : cette ligne regroupe une circonscription consulaire, pas une commune, et son unique « bureau » n'est pas comparable à un bureau de vote ordinaire.");
  }
  if (entree.code === "98601") {
    notes.push("Wallis-et-Futuna est publié en une seule ligne pour tout le territoire, sous le code 98601, qui est celui du jeu agrégé et non un code INSEE officiel.");
  }
  const anciens = Object.entries(entree.anciens ?? {});
  for (const [id, libelle] of anciens) {
    const scrutin = scrutins.find((s) => s.id === id);
    if (scrutin) notes.push(`Appelée ${libelle} en ${annee(scrutin)} (${scrutin.libelle}).`);
  }
  if (anciens.length) {
    notes.push("Un même code peut correspondre à des territoires différents d'un scrutin à l'autre (communes nouvelles) : chaque bloc porte le libellé de son scrutin.");
  }
  return { titre, titreOnglet: `${entree.libelle} (${entree.code}) – Résultats de la commune`, notes };
}

// --- Présidentielles (fichiers de F3) ------------------------------------------------------------

// 2007, 2012 et 2017 (spec 0019) : absentes de l'index (son format est validé), lues comme les
// législatives dans les fichiers de la carte, par commune d'aujourd'hui
const SCRUTINS_PRESIDENTIELLES = [
  { id: "2017_pres", libelle: "Présidentielle 2017", tours: ["2017-04-23", "2017-05-07"] },
  { id: "2012_pres", libelle: "Présidentielle 2012", tours: ["2012-04-22", "2012-05-06"] },
  { id: "2007_pres", libelle: "Présidentielle 2007", tours: ["2007-04-22", "2007-05-06"] },
];
// Page de participation et d'alliances : 2022 par défaut (adresse sans élection), alliances entre
// candidats ouvertes aux présidentielles de la spec 0019
const F1_PAR_DEFAUT = "2022_pres";
// Territoires publiés seulement en bloc (2007) : pas de résultat par commune, pour cette raison
const EN_BLOC_FICHE = { "2007_pres": ["975", "986", "987", "988"] };
const AVEC_ALLIANCES = new Set(SCRUTINS_PRESIDENTIELLES.map((s) => s.id));
const ALLIANCES_LEGISLATIVES = new Set(["2017_legi", "2012_legi"]);
const lienF1 = (id, code) => (id === F1_PAR_DEFAUT ? `participation.html?commune=${encodeURIComponent(code)}` : `participation.html?election=${id}&commune=${encodeURIComponent(code)}`);
const lienAlliances = (id, code) => `alliances.html?election=${id}&commune=${encodeURIComponent(code)}`;
// Mentions propres à une commune et une élection : le bureau JUS1 de Paris n'existe qu'en 2022
const MENTIONS_PRESIDENTIELLES = {
  "2022_pres": { 75056: "Le bureau JUS1, sans contour géographique, est probablement le vote par correspondance des personnes détenues de toute la France, rattaché à Paris : il est inclus dans les totaux de la commune." },
};

function tour2022(tour, resultat, candidats) {
  return {
    tour,
    inscrits: resultat.inscrits,
    votants: resultat.votants,
    exprimes: resultat.exprimes,
    participation: participationTour(resultat),
    candidats: candidats
      .map((c) => {
        const voix = resultat.voix?.[String(c.no_panneau)] ?? null;
        return { no_panneau: c.no_panneau, nom: c.nom, prenom: c.prenom, voix, part: pourcentage(voix, resultat.exprimes), base: BASE_EXPRIMES };
      })
      .sort(parVoix),
  };
}

function blocPresidentielle(id, entree, donnees) {
  const ancienne = AVEC_ALLIANCES.has(id);
  // 2022 : la présence vient de l'index ; avant, une commune d'aujourd'hui sans valeur n'en a pas
  if (entree.presence[id] === "absent" || (ancienne && !donnees?.t1)) {
    const message = EN_BLOC_FICHE[id]?.includes(entree.dep) ? "En 2007, le ministère ne publie ce territoire que dans son ensemble (une seule ligne), pas par commune ni par bureau : ses chiffres sont sur la carte, à l'échelle du département." : `${MESSAGE_ABSENT} ${CHANGEMENT_POSSIBLE}`;
    return { statut: "absent", message, mentions: [], liens: { f1: null, carte: null }, tours: [] };
  }
  const tours = ["t1", "t2"].filter((t) => donnees[t]).map((t) => tour2022(t, donnees[t], donnees.candidats?.[t] ?? []));
  const mentions = [];
  const propre = MENTIONS_PRESIDENTIELLES[id]?.[entree.code];
  if (propre) mentions.push(propre);
  // Commune formée de plusieurs communes de l'époque (ADR 0017) : la somme et ses parties
  const r = donnees.t1;
  const annee = id.slice(0, 4);
  const parties = Object.entries(r?.epoque ?? {});
  if (r?.partagee) mentions.push(`Valeur partagée : somme de ${parties.map(([code, e]) => `${e.nom} (${code}, ${communFiche.fmt(e.inscrits)} inscrits au 1er tour)`).join(", ")} en ${annee}. Ces communes ont fusionné ou changé de territoire, puis ont été redécoupées : la même valeur est donnée à chaque commune d'aujourd'hui issue d'elles.`);
  else if (parties.length > 1) mentions.push(`Somme des ${parties.length} communes de ${annee} qui forment aujourd'hui cette commune : ${parties.map(([code, e]) => `${e.nom} (${code}, ${communFiche.fmt(e.inscrits)} inscrits au 1er tour)`).join(", ")}.`);
  const inscrits = Math.min(...tours.map((t) => t.inscrits));
  if (tours.length && inscrits < PETITE_BASE_FICHE) mentions.push(mentionPetiteBase(inscrits));
  if (tours.some(sansVotant)) mentions.push(AUCUN_VOTANT);
  for (const t of tours) {
    if (t.participation.incoherente) mentions.push(mentionIncoherence(t));
    if (t.exprimes === 0) mentions.push(`Aucun suffrage exprimé au ${t.tour === "t1" ? "1er" : "2nd"} tour : les parts des candidats ne sont pas calculables.`);
  }
  return {
    statut: "present",
    // L'index garantit les deux tours d'une commune présente en 2022 : un tour manquant est une
    // panne des fichiers du site, dite comme telle, jamais un tour qui n'a pas eu lieu
    message: tours.length === 0 ? INTROUVABLE : tours.length === 1 ? `Les chiffres du ${tours[0].tour === "t1" ? "2nd" : "1er"} tour sont introuvables dans les fichiers du site : rechargez la page.` : null,
    mentions,
    liens: { f1: lienF1(id, entree.code), f2: ancienne ? lienAlliances(id, entree.code) : null, carte: `index.html?election=${id}&commune=${encodeURIComponent(entree.code)}` },
    tours,
  };
}
const blocPresidentielle2022 = (entree, donnees) => blocPresidentielle("2022_pres", entree, donnees);

// --- Européennes 2024 (fichiers de F3, spec 0009) ------------------------------------------------

const SOURCE_2024 = "Source : ministère de l'Intérieur, résultats définitifs par commune du tour unique (9 juin 2024) ; 38 listes nationales, libellés tels que publiés.";

// Un seul tour ; les 38 listes par voix décroissantes, celles à 0 voix comprises (0 %, jamais une
// donnée manquante) ; sans exprimé, aucune part n'est calculée
function blocEuropeennes2024(entree, donnees) {
  const r = donnees?.t1;
  if (entree.presence["2024_euro"] === "absent" || !r) {
    const message = entree.presence["2024_euro"] === "absent" ? `${MESSAGE_ABSENT} ${CHANGEMENT_POSSIBLE}` : INTROUVABLE;
    return { statut: "absent", message, source: SOURCE_2024, mentions: [], liens: { carte: null }, tours: [] };
  }
  const listes = (donnees.candidats?.t1 ?? [])
    .map((c) => {
      const voix = r.voix?.[String(c.no_panneau)] ?? null;
      return { no_panneau: c.no_panneau, libelle_abrege: c.libelle_abrege, libelle: c.libelle, voix, part: pourcentage(voix, r.exprimes), base: BASE_EXPRIMES };
    })
    .sort(parVoix);
  const tour = { tour: "t1", inscrits: r.inscrits, votants: r.votants, exprimes: r.exprimes, blancs: r.blancs, nuls: r.nuls, participation: participationTour(r), listes };
  const mentions = [];
  if (sansVotant(r)) mentions.push(AUCUN_VOTANT);
  else if (r.exprimes === 0) mentions.push("0 exprimé : les parts des listes ne sont pas calculables.");
  if (r.inscrits < PETITE_BASE_FICHE) mentions.push(mentionPetiteBase(r.inscrits));
  if (tour.participation.incoherente) mentions.push(mentionIncoherence(tour));
  return { statut: "present", message: null, source: SOURCE_2024, mentions, liens: { carte: lienCarte("2024_euro", entree.code) }, tours: [tour] };
}

function arbre2024(bloc) {
  const { fmt } = communFiche;
  return {
    messages: bloc.message ? [bloc.message] : [],
    mentions: bloc.mentions,
    anomalies: [],
    tours: bloc.tours.map((tour) =>
      arbreTour(
        tour,
        ["Liste", "Voix", "Part (% des exprimés)"],
        tour.listes.map((l) => [{ texte: l.libelle, entete: true }, { texte: fmt(l.voix) }, cellulePart(l.part)]),
      ),
    ),
    liens: [{ href: bloc.liens.carte, texte: "Voir sur la carte", carte: true }],
  };
}

// --- Municipales 2026 (fichiers de F4) -------------------------------------------------------------

// Enregistrement de site/data/f4 (listes et anomalies en tableaux, voir elections/export_f4.py)
// remis sous forme d'objets ; un enregistrement déjà sous cette forme est rendu tel quel.
function communeF4(brut) {
  if (!brut) return null;
  const liste = (x, tour) => {
    if (!Array.isArray(x)) return x;
    if (tour === "t1") return { no_panneau: x[0], libelle: x[1], nuance: x[2], tete_liste: null, voix: x[3] };
    return { no_panneau: x[0], libelle: x[1], nuance: x[2], tete_liste: x[3], voix: x[4] };
  };
  return {
    ...brut,
    listes: { t1: (brut.listes?.t1 ?? []).map((x) => liste(x, "t1")), t2: (brut.listes?.t2 ?? []).map((x) => liste(x, "t2")) },
    anomalies: (brut.anomalies ?? []).map((a) => (Array.isArray(a) ? { tour: a[0], type: a[1], no_panneau: a[2] } : a)),
  };
}

function tour2026(tour, participation, listes) {
  return {
    tour,
    ...Object.fromEntries(INDICATEURS_2026.map((x) => [x, participation[x]])),
    participation: participationTour(participation),
    listes: listes
      .map((l) => ({
        no_panneau: l.no_panneau,
        panneauTexte: l.no_panneau == null ? "—" : String(l.no_panneau),
        libelle: l.libelle,
        nuance: l.nuance || null,
        tete_liste: l.tete_liste ?? null,
        voix: l.voix,
        part: pourcentage(l.voix, participation.exprimes),
        base: BASE_EXPRIMES,
      }))
      .sort(parVoix),
  };
}

const lienCarte = (election, code) => `index.html?election=${election}&commune=${encodeURIComponent(code)}`;

function sansChiffre(statut, messages, code) {
  return { statut, messages, lienF2: null, lienCarte: lienCarte("2026_muni", code), anomalies: [], mentions: [], tours: [] };
}

function blocMunicipales2026(entree, commune) {
  const presence = entree.presence["2026_muni"];
  if (presence === "non_traite" || entree.dep === "987") {
    return sansChiffre("polynesie", ["Les résultats communaux de Polynésie française ne sont pas encore traités par le site."], entree.code);
  }
  if (presence === "absent") {
    return { ...sansChiffre("absent", [MESSAGE_ABSENT, ABSENCES_2026[entree.dep] ?? ABSENCE_2026_POSSIBLE]), lienCarte: null };
  }
  if (!commune) return sansChiffre("introuvable", [INTROUVABLE], entree.code);

  const tours = [tour2026("t1", commune.t1, commune.listes.t1)];
  if (commune.t2) tours.push(tour2026("t2", commune.t2, commune.listes.t2));
  const deuxTours = tours.length === 2;
  const estPLM = VILLES_PLM.has(entree.code);
  const lienF2 = deuxTours && !estPLM ? `alliances.html?commune=${encodeURIComponent(entree.code)}` : null;
  const messages = deuxTours ? [] : ["Pas de 2nd tour : sièges attribués dès le 1er tour, selon le ministère de l'Intérieur."];
  if (estPLM) messages.push(DEUX_ELECTIONS_PLM);
  const mentions = [];
  const nomTour = (t) => (t === "t1" ? "1er" : "2nd");
  if (tours.some((t) => t.listes.some((l) => l.no_panneau == null))) {
    mentions.push("La source ne donne pas de numéro de panneau pour les listes de cette commune (colonne « — »).");
  }
  for (const t of tours) {
    if (t.participation.incoherente) mentions.push(mentionIncoherence(t));
    const negatifs = INDICATEURS_2026.filter((x) => t[x] < 0);
    if (negatifs.length) {
      mentions.push(`${nomTour(t.tour)} tour : ${negatifs.join(", ")} négatif(s), valeur publiée par le ministère, affichée telle quelle.`);
    }
    const voix = t.listes.reduce((s, l) => s + l.voix, 0);
    if (voix !== t.exprimes) {
      mentions.push(`${nomTour(t.tour)} tour : la somme des voix des listes (${entier(voix)}) diffère du nombre d'exprimés (${entier(t.exprimes)}) dans le fichier du ministère ; anomalie de la source, affichée sans correction.`);
    }
  }
  const inscrits = Math.min(...tours.map((t) => t.inscrits));
  if (inscrits < PETITE_BASE_FICHE) mentions.push(mentionPetiteBase(inscrits));
  const anomalies = commune.anomalies.map((a) => ({ type: a.type, tour: a.tour, no_panneau: a.no_panneau ?? null, lien: lienF2 }));
  return { statut: deuxTours ? "deux_tours" : "un_tour", messages, lienF2, lienCarte: lienCarte("2026_muni", entree.code), anomalies, mentions, tours };
}

// --- Législatives 2012 à 2024 (fichiers de F3, specs 0013 et 0023) --------------------------------------

// Absentes de l'index (sa présence par scrutin est un format validé) : la fiche les lit dans les
// fichiers par commune des législatives ; un code absent du fichier n'y a pas de résultat
const SCRUTINS_LEGISLATIVES = [
  { id: "2024_legi", libelle: "Législatives 2024", tours: ["2024-06-30", "2024-07-07"] },
  { id: "2022_legi", libelle: "Législatives 2022", tours: ["2022-06-12", "2022-06-19"] },
  { id: "2017_legi", libelle: "Législatives 2017", tours: ["2017-06-11", "2017-06-18"] },
  { id: "2012_legi", libelle: "Législatives 2012", tours: ["2012-06-10", "2012-06-17"] },
];

// commune : enregistrement de f3/<scrutin>/communes/dep-<dep>.json, une ligne par nuance
// ([null, « Prénom NOM ; … », nuance, voix]) ; nuances : nuances.json du scrutin
// Couleur de la catégorie politique d'une nuance (nuances.json du scrutin) ; sans nuance ou
// inconnue : le gris « sans nuance attribuée » de la carte (PALETTE.sans_nuance)
const couleurNuanceFiche = (nuances, code) => nuances?.categories?.[nuances.nuances?.[code]?.categorie]?.couleur ?? "#5F6168";

function blocLegislatives(id, entree, commune, nuances) {
  if (!commune) return { statut: "absent", messages: [`${MESSAGE_ABSENT} La commune a pu être créée, fusionnée ou recodée depuis ou avant ces législatives.`], mentions: [], lienCarte: null, tours: [] };
  const tours = ["t1", "t2"].filter((t) => commune[t]).map((t) => ({
    tour: t,
    ...Object.fromEntries(INDICATEURS_2026.map((x) => [x, commune[t][x]])),
    participation: participationTour(commune[t]),
    nuances: commune.listes[t]
      .map(([, candidats, nuance, voix]) => ({ candidats, nuance: nuance || null, couleur: couleurNuanceFiche(nuances, nuance), libelle: nuance ? `${nuances?.nuances[nuance]?.libelle ?? nuance} (${nuance})` : "non affichée (aucune voix exprimée)", voix, part: pourcentage(voix, commune[t].exprimes) }))
      .sort(parVoix),
  }));
  const messages = [];
  const circs = commune.circonscriptions ?? [];
  if (circs.length > 1) messages.push(`Commune partagée entre ${circs.length} circonscriptions (${circs.join(" ; ")}) : des scrutins distincts, dont les voix des candidats de même nuance sont additionnées ici ; la nuance en tête n'est pas forcément celle du candidat arrivé premier.`);
  else if (circs.length) messages.push(`Circonscription : ${circs[0]}. Les voix des candidats de même nuance sont additionnées : la nuance en tête n'est pas forcément celle du candidat arrivé premier.`);
  // Commune d'aujourd'hui formée de plusieurs communes de l'époque (ADR 0017, spec 0023) : chacune
  // avec ses circonscriptions et ses chiffres ; les tableaux donnent leur somme
  const parties = Object.entries(commune.epoque ?? {});
  // Valeur partagée : dite même quand elle vient d'une seule commune de l'époque (Bihorel 2012 :
  // les chiffres de Bois-Guillaume-Bihorel), sinon la commune afficherait ceux d'une autre comme siens
  if (parties.length > 1 || (commune.partagee && parties.length)) {
    const annee = id.slice(0, 4);
    const detail = parties.map(([code, e]) => `${e.nom} (${code}, ${e.circonscriptions.join(" ; ")} : ${communFiche.fmt(e.t1.inscrits)} inscrits, ${communFiche.fmt(e.t1.votants)} votants au 1er tour)`).join(", ");
    messages.push(commune.partagee ? `Valeur partagée : ${parties.length > 1 ? "somme de " : "chiffres de "}${detail} en ${annee}. Ces communes ont fusionné ou changé de territoire, puis ont été redécoupées : la même valeur est donnée à chaque commune d'aujourd'hui issue d'elles.` : `Somme des ${parties.length} communes de ${annee} qui forment aujourd'hui cette commune : ${detail}.`);
  }
  if (commune.t2_partiel) messages.push("2nd tour dans une partie seulement de ses circonscriptions : il n'est pas affiché à l'échelle de la commune, il se lit par circonscription ou par bureau sur la carte.");
  else if (!commune.t2) messages.push(`Pas de 2nd tour : député élu dès le 1er tour dans ${circs.length > 1 ? "chacune de ses circonscriptions" : "la circonscription"}.`);
  const mentions = ["Être en tête dans la commune ne veut pas dire être élu : l'élection se joue dans la circonscription entière (carte, échelle de la circonscription)."];
  const inscrits = Math.min(...tours.map((t) => t.inscrits));
  if (tours.length && inscrits < PETITE_BASE_FICHE) mentions.push(mentionPetiteBase(inscrits));
  for (const t of tours) {
    if (t.participation.incoherente) mentions.push(mentionIncoherence(t));
    const voix = t.nuances.reduce((s, n) => s + n.voix, 0);
    if (voix !== t.exprimes) mentions.push(`${t.tour === "t1" ? "1er" : "2nd"} tour : la somme des voix des candidats (${entier(voix)}) diffère du nombre d'exprimés (${entier(t.exprimes)}) dans le fichier du ministère ; anomalie de la source, affichée sans correction.`);
  }
  // Législatives 2012 et 2017 : alliances entre candidats d'une circonscription (spec 0023, décision 9 B)
  const lienF2 = ALLIANCES_LEGISLATIVES.has(id) && (commune.t2 || commune.t2_partiel) ? lienAlliances(id, entree.code) : null;
  return { statut: "present", messages, mentions, lienCarte: lienCarte(id, entree.code), lienF2, tours };
}

function arbreLegislatives(bloc) {
  const { fmt } = communFiche;
  return {
    messages: bloc.messages,
    mentions: bloc.mentions,
    anomalies: [],
    tours: bloc.tours.map((tour) =>
      arbreTour(
        tour,
        ["Nuance", "Candidats", "Voix", "Part (% des exprimés)"],
        tour.nuances.map((n) => [{ texte: n.libelle, entete: true, carre: { couleur: n.couleur } }, { texte: n.candidats }, { texte: fmt(n.voix) }, cellulePart(n.part)]),
      ),
    ),
    liens: [
      { href: bloc.lienCarte, texte: "Voir sur la carte", carte: true },
      ...(bloc.lienF2 ? [{ href: bloc.lienF2, texte: "Tester une alliance entre candidats du 1er tour" }] : []),
    ],
  };
}

// --- Arbre de la fiche (spec 0007) -------------------------------------------------------------

const NOMS_TOURS_FICHE = { t1: "1er tour", t2: "2nd tour" };
const SOURCES_FICHE = {
  "2026_muni": "Source : ministère de l'Intérieur, résultats définitifs par commune du 1er tour (15 mars 2026) et du 2nd tour (22 mars 2026). Nuance : attribuée à chaque liste par le ministère de l'Intérieur (son libellé suit le code, d'après la grille de la circulaire du 2 février 2026) ; « aucune » si le ministère n'en donne pas.",
  "2024_euro": SOURCE_2024,
  "2022_pres": "Source : ministère de l'Intérieur, résultats définitifs par commune du 1er tour (10 avril 2022) et du 2nd tour (24 avril 2022).",
  "2017_pres": "Source : ministère de l'Intérieur, résultats définitifs par commune du 1er tour (23 avril 2017) et du 2nd tour (7 mai 2017), sur les communes d'aujourd'hui.",
  "2012_pres": "Source : ministère de l'Intérieur, résultats par commune du 1er tour (22 avril 2012) et du 2nd tour (6 mai 2012), sur les communes d'aujourd'hui ; blancs et nuls publiés ensemble.",
  "2007_pres": "Source : ministère de l'Intérieur, résultats par commune du 1er tour (22 avril 2007) et du 2nd tour (6 mai 2007), sur les communes d'aujourd'hui ; blancs et nuls publiés ensemble.",
  "2024_legi": "Source : ministère de l'Intérieur, résultats définitifs par commune du 1er tour (30 juin 2024) et du 2nd tour (7 juillet 2024) ; la circonscription de chaque candidat est retrouvée par le site (fichier par circonscription). Nuance : attribuée à chaque candidat par le ministère, pas l'étiquette qu'il déclare.",
  "2022_legi": "Source : ministère de l'Intérieur, résultats définitifs par commune et circonscription du 1er tour (12 juin 2022) et du 2nd tour (19 juin 2022). Nuance : attribuée à chaque candidat par le ministère, pas l'étiquette qu'il déclare.",
  "2017_legi": "Source : ministère de l'Intérieur, résultats définitifs par commune et circonscription du 1er tour (11 juin 2017) et du 2nd tour (18 juin 2017), sur les communes d'aujourd'hui. Nuance : attribuée à chaque candidat par le ministère, pas l'étiquette qu'il déclare.",
  "2012_legi": "Source : ministère de l'Intérieur, résultats par commune et circonscription du 1er tour (10 juin 2012) et du 2nd tour (17 juin 2012), sur les communes d'aujourd'hui ; blancs et nuls publiés ensemble. Nuance : attribuée à chaque candidat par le ministère, pas l'étiquette qu'il déclare.",
};
const LIMITES_FICHE = [
  "Les chiffres viennent des résultats officiels par commune publiés par le ministère de l'Intérieur, scrutin par scrutin. Les communes changent : fusions, créations et changements de nom. Un même code peut donc désigner des territoires différents d'un scrutin à l'autre, et une même commune peut avoir changé de code. Les scrutins sont présentés côte à côte, sans comparaison : comparer deux élections demande de vérifier que le territoire est le même.",
  "Participation = votants ÷ inscrits du même tour ; part d'un candidat = ses voix ÷ exprimés du même tour. Un tour ou un scrutin sans résultat est signalé comme tel, jamais compté pour zéro.",
];

// Une part non calculable est dite aux lecteurs d'écran (`cache`), pas seulement montrée par « — »
const cellulePart = (part) => ({ texte: communFiche.fmtPct(part), ...(part == null ? { cache: " non calculable" } : {}) });

// Un tour : effectifs et participation (la base suit la valeur : « 78,31 % des inscrits »), puis
// le tableau des voix, en texte
function arbreTour(tour, colonnes, lignes) {
  const { fmt, fmtPct } = communFiche;
  const p = tour.participation;
  const taux = p.incoherente ? "non calculée (chiffres publiés incohérents, voir la mention)" : p.valeur == null ? "non calculable" : `${fmtPct(p.valeur)} ${p.base.replace(/^% /, "")}`;
  return {
    tour: tour.tour,
    titre: NOMS_TOURS_FICHE[tour.tour],
    participation: `${fmt(tour.inscrits)} inscrits, ${fmt(tour.votants)} votants : participation ${taux} ; ${fmt(tour.exprimes)} exprimés.`,
    legende: `${NOMS_TOURS_FICHE[tour.tour]} : voix et part des exprimés`,
    colonnes,
    lignes,
  };
}

// nuances : nuances.json du scrutin (libellé de chaque code), ou null : le code seul
function arbre2026(bloc, nuances) {
  const { fmt, LIBELLES_ANOMALIE } = communFiche;
  return {
    messages: bloc.messages,
    mentions: bloc.mentions,
    anomalies: bloc.anomalies.map((a) => ({
      texte: `Anomalie de cohérence au ${NOMS_TOURS_FICHE[a.tour]} (${a.no_panneau == null ? "participation" : `liste ${a.no_panneau}`}) : ${LIBELLES_ANOMALIE[a.type] ?? a.type}. Les chiffres affichés sont ceux du ministère. `,
      lien: a.lien ? { href: a.lien, texte: "Détail sur la page des alliances" } : null,
    })),
    tours: bloc.tours.map((tour) => {
      const second = tour.tour === "t2";
      // La liste nomme la ligne (en-tête de ligne lu par les lecteurs d'écran), le panneau la suit
      const colonnes = ["Liste", "Panneau", "Nuance", ...(second ? ["Tête de liste"] : []), "Voix", "Part (% des exprimés)"];
      const lignes = tour.listes.map((l) => [
        // Numéro de panneau dans un carré de la couleur de la catégorie (comme les bureaux)
        { texte: l.libelle, entete: true, carre: { couleur: couleurNuanceFiche(nuances, l.nuance), numero: l.no_panneau } },
        { texte: l.panneauTexte },
        { texte: l.nuance ? (nuances?.nuances?.[l.nuance]?.libelle ? `${nuances.nuances[l.nuance].libelle} (${l.nuance})` : l.nuance) : "aucune" },
        ...(second ? [{ texte: l.tete_liste ?? "—" }] : []),
        { texte: fmt(l.voix) },
        cellulePart(l.part),
      ]);
      return arbreTour(tour, colonnes, lignes);
    }),
    liens: [
      { href: bloc.lienF2, texte: "Tester une alliance entre listes du 1er tour" },
      { href: bloc.lienCarte, texte: "Voir sur la carte", carte: true },
    ],
  };
}

function arbre2022(bloc) {
  const { fmt } = communFiche;
  return {
    messages: bloc.message ? [bloc.message] : [],
    mentions: bloc.mentions,
    anomalies: [],
    tours: bloc.tours.map((tour) =>
      arbreTour(
        tour,
        ["Candidat", "Voix", "Part (% des exprimés)"],
        tour.candidats.map((c) => [{ texte: `${c.prenom} ${c.nom}`, entete: true }, { texte: fmt(c.voix) }, cellulePart(c.part)]),
      ),
    ),
    liens: [
      { href: bloc.liens.f1, texte: "Participation par bureau" },
      ...(bloc.liens.f2 ? [{ href: bloc.liens.f2, texte: "Tester une alliance entre candidats du 1er tour" }] : []),
      { href: bloc.liens.carte, texte: "Voir sur la carte", carte: true },
    ],
  };
}

const BLOCS_FICHE = {
  "2026_muni": (entree, donnees) => arbre2026(blocMunicipales2026(entree, donnees.municipales), donnees.nuancesMunicipales),
  "2024_euro": (entree, donnees) => arbre2024(blocEuropeennes2024(entree, donnees.europeennes)),
  "2022_pres": (entree, donnees) => arbre2022(blocPresidentielle2022(entree, donnees.presidentielle)),
  ...Object.fromEntries(SCRUTINS_PRESIDENTIELLES.map(({ id }) => [id, (entree, donnees) => arbre2022(blocPresidentielle(id, entree, donnees.presidentielles?.[id]))])),
  ...Object.fromEntries(SCRUTINS_LEGISLATIVES.map(({ id }) => [id, (entree, donnees) => arbreLegislatives(blocLegislatives(id, entree, donnees.legislatives[id]?.commune, donnees.legislatives[id]?.nuances))])),
};

// Tout le texte de la fiche : en-tête, un bloc par scrutin de l'index (le plus récent d'abord),
// limites ; un scrutin que la fiche ne sait pas montrer est omis. `contexte` : { page: "fiche" } (commune.html) ou { page: "carte", election } (panneau
// de la carte) ; il ne change que les liens « Voir sur la carte » : dans le panneau, le bloc de
// l'élection affichée n'en a pas, puisqu'il désignerait la carte elle-même.
function structureFiche(entree, scrutins, donnees, contexte) {
  const entete = enteteFiche(entree, scrutins);
  // Législatives : seulement quand leurs chiffres ont été chargés (fiche_affichage.js)
  const legislatives = donnees.legislatives ? SCRUTINS_LEGISLATIVES.filter((s) => !scrutins.some((x) => x.id === s.id)) : [];
  const presidentielles = donnees.presidentielles ? SCRUTINS_PRESIDENTIELLES.filter((s) => donnees.presidentielles[s.id] && !scrutins.some((x) => x.id === s.id)) : [];
  const blocs = [...scrutins, ...legislatives, ...presidentielles]
    .filter((scrutin) => BLOCS_FICHE[scrutin.id])
    .sort((a, b) => b.tours[0].localeCompare(a.tours[0]))
    .map((scrutin) => {
      const bloc = BLOCS_FICHE[scrutin.id](entree, donnees);
      const affichee = contexte.page === "carte" && contexte.election === scrutin.id;
      return {
        id: scrutin.id,
        titre: scrutin.libelle,
        source: SOURCES_FICHE[scrutin.id],
        ...bloc,
        liens: bloc.liens.filter((l) => l.href && !(l.carte && affichee)).map(({ href, texte }) => ({ href, texte })),
      };
    });
  return { ...entete, blocs, limites: { titre: "Limites", paragraphes: LIMITES_FICHE } };
}

if (typeof module !== "undefined") {
  module.exports = { pourcentage, enteteFiche, blocPresidentielle, blocPresidentielle2022, blocEuropeennes2024, communeF4, blocMunicipales2026, blocLegislatives, structureFiche };
}
