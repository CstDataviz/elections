// F2 : alliances entre deux tours, municipales 2026 (spec 0003), présidentielles 2007 à 2017
// (spec 0019, décision 3 : candidats à la place des listes) et législatives 2012 et 2017 (spec
// 0023, décision 9 B : candidats d'une circonscription, dans la partie de la commune qui y vote). Aucune dépendance externe ;
// outils partagés dans commun.js, calcul dans calcul_alliances.js, chargés avant ce script.
"use strict";

// Élection choisie par l'adresse (?election=), municipales 2026 par défaut
const ELECTIONS_F2 = {
  "2026_muni": { libelle: "Municipales 2026", dates: "1er tour le 15 mars, 2nd tour le 22 mars" },
  "2017_pres": { libelle: "Présidentielle 2017", dates: "1er tour le 23 avril, 2nd tour le 7 mai", candidats: true },
  "2012_pres": { libelle: "Présidentielle 2012", dates: "1er tour le 22 avril, 2nd tour le 6 mai", candidats: true },
  "2007_pres": { libelle: "Présidentielle 2007", dates: "1er tour le 22 avril, 2nd tour le 6 mai", candidats: true },
  "2017_legi": { libelle: "Législatives 2017", dates: "1er tour le 11 juin, 2nd tour le 18 juin", candidats: true, circonscriptions: true },
  "2012_legi": { libelle: "Législatives 2012", dates: "1er tour le 10 juin, 2nd tour le 17 juin", candidats: true, circonscriptions: true },
};
const electionDemandee = new URLSearchParams(location.search).get("election");
const SCRUTIN = Object.hasOwn(ELECTIONS_F2, electionDemandee) ? electionDemandee : "2026_muni";
const ELECTION = ELECTIONS_F2[SCRUTIN];
const DONNEES = `data/f2/${SCRUTIN}`;
const TITRE_PAGE = `Alliances entre deux tours – ${ELECTION.libelle}`;
// Adresse d'une sélection : l'élection y figure, sauf les municipales (adresses déjà publiées) ;
// législatives : la circonscription choisie suit la commune
function adresseSelection(s) {
  if (!ELECTION.candidats) return serialiserSelection(s);
  const adresse = serialiserSelection(s).replace("?", `?election=${SCRUTIN}&`);
  return s.circ ? adresse.replace(/(commune=[^&]*)/, `$1&circ=${encodeURIComponent(s.circ)}`) : adresse;
}
// Présidentielles : les textes de la page parlent de listes ; ils deviennent des candidats, dans
// la page et dans tout ce que le script y écrit ensuite (remplacements sans retour possible)
const MOTS_CANDIDATS = [
  ["une ou plusieurs listes", "un ou plusieurs candidats"], ["Aucune liste", "Aucun candidat"], ["aucune liste", "aucun candidat"],
  ["toutes les listes", "tous les candidats"], ["Confirmez la liste", "Choisissez la liste"], ["censée", "censé"], ["cochées", "cochés"], ["cochée", "coché"],
  ["la plus forte", "le plus fort"], ["celles présentes", "ceux présents"], ["de la liste", "du candidat"], ["la liste", "le candidat"], ["une liste", "un candidat"], ["cette liste", "ce candidat"],
  ["Une liste", "Un candidat"], ["La liste", "Le candidat"], ["listes", "candidats"], ["Listes", "Candidats"], ["liste", "candidat"], ["Liste", "Candidat"],
];
const motsCandidats = (texte) => MOTS_CANDIDATS.reduce((t, [a, b]) => t.split(a).join(b), texte);
function parlerDeCandidats(racine) {
  if (!racine?.isConnected) return; // nœud déjà retiré de la page (titre réécrit)
  const parcours = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
  for (let n = parcours.nextNode(); n; n = parcours.nextNode()) {
    const remplace = motsCandidats(n.nodeValue);
    if (remplace !== n.nodeValue) n.nodeValue = remplace;
  }
}
if (ELECTION.candidats) {
  document.title = TITRE_PAGE;
  document.querySelector(".sous-titre").textContent = `${ELECTION.libelle} (${ELECTION.dates})`;
  // Méthode : paragraphes de l'élection affichée seulement
  for (const x of document.querySelectorAll("[data-pour]")) x.hidden = !(x.dataset.pour === "candidats" || (x.dataset.pour === "legislatives" && ELECTION.circonscriptions));
  el("election-donnees").textContent = ELECTION.libelle.toLowerCase();
  el("blancs-nuls").hidden = !["2007", "2012"].includes(SCRUTIN.slice(0, 4));
  // Aide propre aux listes municipales (nuances, exemple de Bordeaux) : sans objet ici
  for (const x of document.querySelectorAll("#listes-t1 .aide, #listes-t1 details.legende")) x.hidden = true;
  el("aide-recherche").textContent = "Des suggestions apparaissent à partir de 2 lettres (flèches pour les parcourir, Entrée pour choisir, Échap pour fermer) ; les accents sont facultatifs.";
  parlerDeCandidats(document.body);
  new MutationObserver((changements) => {
    for (const c of changements) {
      if (c.type === "characterData") parlerDeCandidats(c.target.parentNode ?? c.target);
      for (const n of c.addedNodes) parlerDeCandidats(n.nodeType === Node.TEXT_NODE ? n.parentNode : n);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
}
const MOTIFS_EXCLUSION_BUREAU = {
  absent_t1: "absent au 1er tour",
  absent_t2: "absent au 2nd tour",
  absent_deux_tours: "absent des deux tours",
  sans_voix_t1: "aucune voix pour les listes cochées au 1er tour, taux non calculable",
  liste_absente: "une des listes choisies n'apparaît pas dans les résultats de ce bureau",
};

// Index national des communes (F4, ADR 0004) ; les communes à 2nd tour sortent en premier
const obtenirIndex = () => chargerIndex("data/communes/index.json");
const OPTIONS_RECHERCHE = { scrutinPrioritaire: SCRUTIN };
const cacheDepartements = new Map();
let demandeEnCours = null; // dernière commune demandée : ignore les réponses arrivées en retard
// Commune affichée et sélection : panneaux cochés au 1er tour, panneau confirmé au 2nd tour
let courante = null;
let circChoisie = null; // législatives : circonscription de la partie affichée
let coches = [];
let confirme = null;

const signePoints = (v) => (v == null ? "—" : `${fmt(v, signeDecimal)} points`);
const fmtPctSigne = (v) => (v == null ? "—" : `${fmt(v, signeDecimal)} %`);
const listesT1 = () => courante.listes.t1.map(([no_panneau, libelle, nuance, voix]) => ({ no_panneau, libelle, nuance, voix }));
const listesT2 = () => courante.listes.t2.map(([no_panneau, libelle, nuance, tete, voix]) => ({ no_panneau, libelle, nuance, tete, voix }));
// Présidentielles : le nom seul (avant 2017, le ministère ne publie pas de numéro de panneau) ;
// législatives : le nom et la nuance attribuée par le ministère
const nomListe = (l) => (ELECTION.candidats ? `${l.libelle}${l.nuance ? ` (${l.nuance})` : ""}` : `Panneau ${l.no_panneau} – ${l.libelle}${l.nuance ? ` (${l.nuance})` : ""}`);

// Présidentielles : candidats (une fois), voix de la commune et de ses bureaux (F2), participation
// des bureaux (export F1) ; rendus dans la forme des municipales que lit le reste de la page.
// Commune formée de plusieurs communes de l'époque : le numéro de bureau suit le nom de sa commune.
let candidatsF2 = null;
// Territoires publiés seulement en bloc (2007) : aucun fichier par commune, ce n'est pas une panne
const EN_BLOC = { "2007_pres": ["975", "986", "987", "988"] };
async function chargerDepartement(dep) {
  if (!ELECTION.candidats) return chargerJson(`${DONNEES}/dep-${dep}.json`);
  if (ELECTION.circonscriptions) return chargerJson(`${DONNEES}/dep-${dep}.json`); // partieCirconscription
  candidatsF2 ??= await chargerJson(`${DONNEES}/candidats.json`);
  const [voix, participation] = await Promise.all([chargerJson(`${DONNEES}/dep-${dep}.json`), chargerJson(`data/f1/${SCRUTIN}/dep-${dep}.json`)]);
  const f1 = new Map(participation.map((c) => [c.code, c]));
  const enDict = (valeurs, tour) => (valeurs ? Object.fromEntries(candidatsF2[tour].map(([p], i) => [String(p), valeurs[i]])) : null);
  return voix.map((c) => {
    const parties = f1.get(c.code)?.communes_epoque ?? [f1.get(c.code)].filter(Boolean);
    const bureaux = parties.flatMap((x) => {
      const voixBv = new Map((c.voix_bureaux[x.code] ?? []).map(([bv, ...v]) => [bv, v]));
      return x.bureaux.map((b) => [
        parties.length > 1 ? `${x.nom} ${b.bv}` : b.bv,
        ...["t1", "t2"].map((t, i) => (b[t] ? { votants: b[t].votants, exprimes: b[t].exprimes, voix: enDict(voixBv.get(b.bv)?.[i], t) } : null)),
      ]);
    });
    // Commune formée de plusieurs communes de l'époque, ou valeur partagée : dit sur la page
    const noms = parties.map((x) => x.nom).join(", ");
    const note = c.partagee
      ? `Valeur partagée : chiffres de ${noms} en ${SCRUTIN.slice(0, 4)}, communes redécoupées depuis ; la même valeur est donnée à chaque commune d'aujourd'hui issue d'elles.`
      : parties.length > 1
        ? `Somme des ${parties.length} communes de ${SCRUTIN.slice(0, 4)} qui forment aujourd'hui cette commune : ${noms}. Leurs bureaux sont tous dans le tableau.`
        : null;
    return {
      note,
      code: c.code,
      nom: c.nom,
      t1: c.t1,
      t2: c.t2,
      listes: {
        t1: candidatsF2.t1.map(([p, nom], i) => [p, nom, null, c.voix.t1[i]]),
        t2: c.voix.t2 ? candidatsF2.t2.map(([p, nom], i) => [p, nom, null, null, c.voix.t2[i]]) : [],
      },
      anomalies: c.anomalies,
      bureaux,
    };
  });
}

// Législatives : la partie de la commune qui vote dans la circonscription `circ`, rendue dans la
// forme des municipales. Chiffres du ministère (lignes commune × circonscription) ; bureaux du jeu
// agrégé, avec leur participation (pas de données F1 pour ces élections).
const ANNEE = SCRUTIN.slice(0, 4);
function partieCirconscription(donnees, commune, circ) {
  const partie = commune.parties[circ];
  const candidats = donnees.circonscriptions[circ];
  const enDict = (valeurs, tour) => Object.fromEntries(candidats[tour].map(([p], i) => [String(p), valeurs[i]]));
  const tour = (t) => (partie[t] && candidats[t] ? { votants: partie[t][0], exprimes: partie[t][1] } : null);
  const bureauTour = (b, t) => (b && candidats[t] ? { votants: b[0], exprimes: b[1], voix: enDict(b[2], t) } : null);
  const notes = [];
  if (Object.keys(commune.parties).length > 1) notes.push(`Commune partagée entre ${Object.keys(commune.parties).length} circonscriptions : chiffres et bureaux de la seule partie qui vote dans la ${candidats.nom.replace(/^.*?, /, "")}.`);
  if (commune.partagee) notes.push(`Valeur partagée : chiffres de ${commune.epoque?.join(", ") ?? commune.nom} en ${ANNEE}, communes redécoupées depuis ; la même valeur est donnée à chaque commune d'aujourd'hui issue d'elles.`);
  else if (commune.epoque?.length > 1) notes.push(`Somme des ${commune.epoque.length} communes de ${ANNEE} qui forment aujourd'hui cette commune : ${commune.epoque.join(", ")}. Leurs bureaux de cette circonscription sont tous dans le tableau.`);
  return {
    note: notes.length ? notes.join(" ") : null,
    circonscription: candidats.nom,
    code: commune.code,
    nom: commune.nom,
    t1: tour("t1"),
    t2: tour("t2"),
    listes: {
      t1: candidats.t1.map(([p, nom, nuance], i) => [p, nom, nuance, partie.t1[2][i]]),
      t2: partie.t2 && candidats.t2 ? candidats.t2.map(([p, nom, nuance], i) => [p, nom, nuance, null, partie.t2[2][i]]) : [],
    },
    anomalies: partie.anomalies,
    bureaux: partie.bureaux.map(([bv, b1, b2]) => [bv, bureauTour(b1, "t1"), bureauTour(b2, "t2")]),
  };
}
const nomCirconscription = (donnees, circ) => donnees.circonscriptions[circ]?.nom ?? circ;

async function initialiser() {
  await obtenirIndex();
  await depuisAdresse();
}

// Morceaux de l'adresse que lireSelection a dû ignorer (« abc », « -7 ») : la sélection lue
// n'est alors pas celle du lien, ce qu'il faut dire plutôt que calculer en silence.
function morceauxIllisibles(adresse) {
  const parametres = new URLSearchParams(adresse);
  const lisible = (texte) => /^[0-9]{1,4}$/.test(texte);
  const t1 = (parametres.get("t1") ?? "").split(",").map((m) => m.trim()).filter((m) => m && !lisible(m));
  const t2 = parametres.get("t2");
  return t2 && !lisible(t2) ? [...t1, t2] : t1;
}

async function depuisAdresse() {
  const selection = lireSelection(location.search);
  selection.circ = new URLSearchParams(location.search).get("circ");
  selection.illisibles = morceauxIllisibles(location.search);
  if (selection.commune) {
    await afficher(selection.commune, { selection, depuisUtilisateur: false, historique: false });
  } else {
    masquerFiche();
    el("choix").hidden = true;
  }
}

function masquerFiche() {
  demandeEnCours = null;
  courante = null;
  el("fiche").hidden = true;
  // L'adresse ne désigne plus une fiche masquée ; l'élection choisie y reste
  const sansFiche = ELECTION.candidats ? `${location.pathname}?election=${SCRUTIN}` : location.pathname;
  if (location.search && `${location.pathname}${location.search}` !== sansFiche) history.replaceState(null, "", sansFiche);
  document.title = TITRE_PAGE;
}

function majAdresse(remplacer) {
  const adresse = adresseSelection({ commune: courante.code, circ: circChoisie, t1: coches, t2: confirme });
  if (adresse === location.search) return;
  if (remplacer) history.replaceState(null, "", adresse);
  else history.pushState(null, "", adresse);
}

async function afficher(code, { selection = null, depuisUtilisateur = true, historique = true } = {}) {
  el("choix").hidden = true;
  const entree = (await obtenirIndex()).parCode.get(code);
  if (!entree) {
    masquerFiche();
    annoncer(`Aucune commune n'a le code ${code}. Cherchez-la par son nom ci-dessus.`);
    return;
  }
  demandeEnCours = code;
  // Code absent des municipales 2026 : pas de résultat, jamais des zéros ; la cause, quand elle
  // est établie, est donnée par la fiche de la commune (fiche_calcul.js)
  // Présidentielles : deux tours partout ; une commune sans entrée est dite introuvable plus bas
  const motif = ELECTION.candidats
    ? null
    : entree.presence[SCRUTIN] === "absent"
      ? "Aucun résultat aux municipales 2026 sous ce code dans les fichiers du ministère. La fiche de la commune (lien ci-dessus) en donne la raison quand elle est connue."
      : motifExclusion({ code_commune: code, aSecondTour: entree.presence[SCRUTIN] === "t1_t2" });
  if (motif) {
    courante = null;
    ouvrirFiche(entree);
    el("exclusion").textContent = motif;
    el("exclusion").hidden = false;
    if (historique) history.pushState(null, "", adresseSelection({ commune: code, t1: [], t2: null }));
    annoncer(`${titreCommune(entree)} : pas d'analyse possible. ${motif}`);
    if (depuisUtilisateur) el("titre-commune").focus();
    return;
  }
  const dep = entree.dep;
  try {
    if (!cacheDepartements.has(dep)) {
      annoncer(`Chargement des données (${entree.departement})…`);
      cacheDepartements.set(dep, await chargerDepartement(dep));
    }
  } catch (erreur) {
    console.error(erreur);
    if (demandeEnCours === code) {
      masquerFiche();
      annoncer(EN_BLOC[SCRUTIN]?.includes(dep) ? "En 2007, le ministère ne publie ce territoire que dans son ensemble (une seule ligne), pas par commune ni par bureau : ses chiffres sont sur la carte, à l'échelle du département." : `Les données du département « ${entree.departement} » n'ont pas pu être chargées. Vérifiez votre connexion puis réessayez.`);
    }
    return;
  }
  if (demandeEnCours !== code) return; // une autre commune a été demandée entre-temps
  const donnees = cacheDepartements.get(dep);
  if (ELECTION.circonscriptions) {
    afficherCirconscriptions(entree, donnees, { selection, depuisUtilisateur, historique });
    return;
  }
  const commune = donnees.find((c) => c.code === code);
  if (!commune) {
    masquerFiche();
    annoncer(`Les données de la commune ${titreCommune(entree)} sont introuvables. Essayez une autre commune ou rechargez la page.`);
    return;
  }
  ouvrirFiche(entree);
  // Copie : la note ajoutée ne doit pas rester dans les données gardées en cache
  courante = { ...commune, note: noteAutreLieu(entree, commune, commune.note) };
  montrerSelection(entree, { selection, depuisUtilisateur, historique });
}

// Même code, autre lieu : en 2012 (présidentielle et législatives), les codes des Français de
// l'étranger désignaient de grandes zones (« Amérique du Nord »), pas les consulats de l'index
// d'aujourd'hui (« Abidjan »). Seulement eux : ailleurs, un nom écrit autrement (« Paimbœuf »,
// « Oissel-sur-Seine ») est la même commune. Renomme la fiche (après ouvrirFiche) et renvoie la note
// complétée de l'avertissement.
function noteAutreLieu(entree, commune, note) {
  if (!(ANNEE === "2012" && commune.code.startsWith("ZZ") && commune.nom !== entree.libelle)) return note;
  el("titre-commune").textContent = `${commune.nom} en ${ANNEE} (code ${commune.code}, aujourd'hui ${entree.libelle})`;
  el("lien-tous-resultats").textContent = `Fiche actuelle du code ${commune.code} (${entree.libelle})`;
  document.title = `${commune.nom} en ${ANNEE} (${commune.code}) – ${TITRE_PAGE}`;
  return [`Sous ce code en ${ANNEE}, les résultats sont ceux de « ${commune.nom} », pas ceux de « ${entree.libelle} » : le code a changé de sens depuis.`, note].filter(Boolean).join(" ");
}

// Législatives : la commune a une partie par circonscription ; une seule est analysée à la fois.
// Plusieurs : l'adresse (?circ=) ou le visiteur la choisit ; aucune n'est prise d'office.
function afficherCirconscriptions(entree, donnees, { selection, depuisUtilisateur, historique }) {
  const commune = donnees.communes.find((c) => c.code === entree.code);
  if (!commune) {
    masquerFiche();
    annoncer(`${titreCommune(entree)} : aucun résultat aux ${ELECTION.libelle.toLowerCase()} sous ce code. La commune a pu être créée, fusionnée ou recodée depuis ; la fiche de la commune en dit plus.`);
    return;
  }
  const circs = Object.keys(commune.parties);
  const demandee = selection?.circ ?? null;
  circChoisie = circs.length === 1 ? circs[0] : circs.includes(demandee) ? demandee : null;
  courante = { code: commune.code, nom: commune.nom };
  ouvrirFiche(entree);
  const fieldset = el("choix-circ");
  fieldset.hidden = circs.length === 1;
  // Boutons reconstruits seulement pour une autre commune : en changer pendant le choix au clavier
  // (flèches) ferait perdre le focus et la position du lecteur d'écran
  const conteneur = el("boutons-circ");
  if (conteneur.dataset.commune !== `${SCRUTIN}:${commune.code}`) {
    conteneur.dataset.commune = `${SCRUTIN}:${commune.code}`;
    conteneur.replaceChildren();
    for (const circ of circs) {
      const partie = commune.parties[circ];
      const t2 = partie.t2 ? "" : ", député élu dès le 1er tour, pas d'analyse";
      const n = partie.bureaux.length;
      const taille = n ? ` (${n} bureau${n > 1 ? "x" : ""}, ${fmt(partie.t1[0])} votants au 1er tour)` : "";
      conteneur.appendChild(option("radio", "circ", circ, `${nomCirconscription(donnees, circ)}${taille}${t2}`, circ === circChoisie));
    }
  }
  for (const r of conteneur.querySelectorAll("input")) r.checked = r.value === circChoisie;
  el("aide-circ").textContent = `${commune.nom} vote dans ${circs.length} circonscriptions : chacune est une élection distincte, avec ses propres candidats, et leurs voix ne s'additionnent pas. Choisissez celle à analyser ; viendront ensuite le choix des candidats du 1er tour, puis celui du 2nd tour.`;
  if (circs.length === 1) el("circ-unique").textContent = `Circonscription : ${nomCirconscription(donnees, circs[0])}.`;
  el("circ-unique").hidden = circs.length > 1;
  if (circChoisie == null) {
    if (historique || demandee) history[historique ? "pushState" : "replaceState"](null, "", adresseSelection({ commune: commune.code, t1: [], t2: null }));
    annoncer(`${entree.libelle} : ${circs.length} circonscriptions. ${demandee ? `La circonscription « ${demandee} » du lien n'est pas celle de cette commune. ` : ""}Choisissez la circonscription à analyser.`);
    if (depuisUtilisateur) el("titre-commune").focus();
    return;
  }
  courante = partieCirconscription(donnees, commune, circChoisie);
  courante.note = noteAutreLieu(entree, commune, courante.note);
  if (!courante.t2) {
    el("exclusion").textContent = `Pas de 2nd tour dans la ${nomCirconscription(donnees, circChoisie).replace(/^.*?, /, "")} : député élu dès le 1er tour. Rien à comparer entre deux tours.`;
    el("exclusion").hidden = false;
    if (historique) history.pushState(null, "", adresseSelection({ commune: commune.code, circ: circChoisie, t1: [], t2: null }));
    annoncer(`${titreCommune(entree)} : ${el("exclusion").textContent}`);
    if (depuisUtilisateur) el("titre-commune").focus();
    return;
  }
  montrerSelection(entree, { selection: selection?.circ === circChoisie || circs.length === 1 ? selection : null, depuisUtilisateur, historique });
}

function surChoixCirconscription() {
  const choisie = document.querySelector('#boutons-circ input:checked')?.value;
  if (!choisie || choisie === circChoisie) return;
  const entree = { ...entreeCourante };
  afficherCirconscriptions(entree, cacheDepartements.get(entree.dep), { selection: { circ: choisie, t1: [], t2: null }, depuisUtilisateur: false, historique: true });
}

// Choix des listes (ou candidats) de la commune affichée, `courante`
function montrerSelection(entree, { selection, depuisUtilisateur, historique }) {
  const commune = courante;
  if (commune.note) {
    el("exclusion").textContent = commune.note;
    el("exclusion").hidden = false;
  }
  // Sélection venue de l'adresse : un panneau qui n'existe pas est écarté et, dans ce cas,
  // rien n'est calculé : le résultat ne porterait pas sur la sélection désignée par le lien.
  const panneauxT1 = new Set(listesT1().map((l) => l.no_panneau));
  const demandes = selection?.t1 ?? [];
  coches = demandes.filter((p) => panneauxT1.has(p));
  const ecartes = [...demandes.filter((p) => !panneauxT1.has(p)), ...(selection?.illisibles ?? [])];
  const t2Demande = selection?.t2 ?? null;
  const t2Valide = listesT2().some((l) => l.no_panneau === t2Demande);
  if (t2Demande != null && !t2Valide) ecartes.push(t2Demande);
  confirme = coches.length && t2Valide && !ecartes.length ? t2Demande : null;
  remplirListesT1();
  remplirListesT2(t2Valide ? t2Demande : null);
  el("selection").hidden = false;
  if (historique || ecartes.length) majAdresse(!historique);
  if (confirme != null) {
    calculer(depuisUtilisateur);
  } else if (ecartes.length) {
    annoncer(`Le lien désignait le(s) ${ELECTION.candidats ? "numéro(s) de candidat" : "panneau(x)"} ${ecartes.map((e) => `« ${e} »`).join(", ")}, qui n'existe(nt) pas pour ${entree.libelle}. Rien n'a été calculé : vérifiez la sélection puis confirmez.`);
  } else {
    const alerte = el("alerte-t1").hidden ? "" : ` ${el("alerte-t1").textContent}`;
    // Législatives : la circonscription et la note (commune partagée, code au sens changé) d'abord
    const avant = [commune.circonscription, commune.note].filter(Boolean).join(". ");
    annoncer(`${avant ? `${avant} ` : ""}${commune.nom ?? entree.libelle} : ${commune.listes.t1.length} listes au 1er tour, ${commune.listes.t2.length} au 2nd tour. Cochez une ou plusieurs listes du 1er tour.${alerte}`);
    if (depuisUtilisateur) el("titre-commune").focus();
  }
}

let entreeCourante = null; // entrée de l'index de la commune affichée
function ouvrirFiche(entree) {
  entreeCourante = entree;
  el("fiche").hidden = false;
  el("titre-commune").textContent = titreCommune(entree);
  document.title = `${entree.libelle} (${entree.code}) – ${TITRE_PAGE}`;
  // Renvoi à la fiche de la commune, tous scrutins (F4)
  Object.assign(el("lien-tous-resultats"), { href: lienCommune(entree.code), textContent: `Tous les résultats de ${entree.libelle}` });
  el("exclusion").hidden = true;
  el("selection").hidden = true;
  if (!ELECTION.circonscriptions) el("choix-circ").hidden = true;
  el("erreur-t2").textContent = "";
  el("resultats").hidden = true;
}

// Case à cocher ou bouton radio libellé, pour le choix des listes
function option(type, nom, valeur, texte, coche) {
  const label = document.createElement("label");
  const champ = document.createElement("input");
  champ.type = type;
  champ.name = nom;
  champ.value = String(valeur);
  champ.checked = coche;
  label.append(champ, ` ${texte}`);
  return label;
}

function remplirListesT1() {
  const conteneur = el("cases-t1");
  conteneur.replaceChildren();
  const exprimes = courante.t1?.exprimes;
  for (const l of listesT1()) {
    const part = exprimes ? (l.voix * 100) / exprimes : null;
    conteneur.appendChild(
      option("checkbox", "t1", l.no_panneau, `${nomListe(l)} : ${fmt(l.voix)} voix, ${fmtPct(part)} des exprimés`, coches.includes(l.no_panneau)),
    );
  }
  // Anomalie de la source visible dès le choix : les parts ci-dessus en dépendent
  const ecarts = ecartsVoixExprimes([["t1", somme(listesT1().map((l) => l.voix)), exprimes]]);
  el("alerte-t1").textContent = ecarts.length
    ? `Anomalie de la source : la somme des voix des listes ne correspond pas aux exprimés (${ecarts[0]}). Les parts des exprimés sont à lire avec prudence.`
    : "";
  el("alerte-t1").hidden = ecarts.length === 0;
}

// Liste du 2nd tour : proposée d'après les listes cochées, utilisée seulement après confirmation
function remplirListesT2(selectionnee) {
  const fieldset = el("listes-t2");
  fieldset.hidden = coches.length === 0;
  if (fieldset.hidden) return;
  const t2 = listesT2();
  const cochees = listesT1().filter((l) => coches.includes(l.no_panneau));
  // Présidentielles : aucune proposition (spec 0019, décision 3) ; en 2017, les numéros du 2nd tour
  // ne sont pas ceux du 1er, un même numéro ne dirait rien d'une alliance
  const proposee = ELECTION.candidats ? null : proposerListeT2(cochees, t2);
  const choisie = selectionnee ?? proposee;
  const nbPresentes = cochees.filter((l) => t2.some((x) => x.no_panneau === l.no_panneau)).length;
  el("proposition").textContent = ELECTION.candidats
    ? "Choisissez le candidat du 2nd tour : la page n'en propose aucun."
    : proposee == null
      ? "Aucune liste cochée n'a de liste au même numéro de panneau au 2nd tour. Choisissez la liste du 2nd tour :"
      : `Proposition : la liste du panneau ${proposee}, qui porte le numéro d'une liste cochée${nbPresentes > 1 ? " (la plus forte au 1er tour parmi celles présentes au 2nd tour)" : ""}. Confirmez-la ou choisissez-en une autre :`;
  const conteneur = el("boutons-t2");
  conteneur.replaceChildren();
  for (const l of t2) {
    const tete = l.tete ? `, tête de liste ${l.tete}` : "";
    conteneur.appendChild(option("radio", "t2", l.no_panneau, `${nomListe(l)}${tete} : ${fmt(l.voix)} voix au 2nd tour`, l.no_panneau === choisie));
  }
  afficherLibelles();
}

// Libellés des deux tours côte à côte, pour la liste du 2nd tour sélectionnée
function afficherLibelles() {
  const choisie = Number(document.querySelector('#boutons-t2 input:checked')?.value);
  const t2 = listesT2().find((l) => l.no_panneau === choisie);
  const libellesT1 = listesT1().filter((l) => coches.includes(l.no_panneau)).map((l) => `« ${l.libelle} »`);
  el("libelles").textContent = t2
    ? `Libellés au 1er tour : ${libellesT1.join(", ")} ; 2nd tour : « ${t2.libelle} ».`
    : "";
}

function surChangementT1() {
  coches = [...document.querySelectorAll('#cases-t1 input:checked')].map((c) => Number(c.value));
  const avaitResultat = confirme != null;
  confirme = null; // toute modification de la sélection demande une nouvelle confirmation
  el("resultats").hidden = true;
  el("erreur-t2").textContent = "";
  remplirListesT2(null);
  majAdresse(true);
  const retire = avaitResultat ? " Le résultat précédent est retiré : confirmez pour recalculer." : "";
  annoncer(
    coches.length
      ? `${coches.length} liste(s) cochée(s). Étape 2 ci-dessous : ${el("proposition").textContent.replace(/ :$/, ".")}${retire}`
      : `Aucune liste cochée.${retire}`,
  );
}

function surConfirmation() {
  const choisie = document.querySelector('#boutons-t2 input:checked');
  if (!choisie) {
    el("erreur-t2").textContent = "Choisissez d'abord la liste du 2nd tour ci-dessus.";
    document.querySelector("#boutons-t2 input")?.focus();
    return;
  }
  el("erreur-t2").textContent = "";
  confirme = Number(choisie.value);
  majAdresse(false);
  calculer(true);
}

function voixBureau(tour) {
  if (tour == null) return null;
  const voix = coches.map((p) => tour.voix?.[p]);
  return voix.includes(undefined) ? undefined : voix;
}

const somme = (valeurs) => valeurs.reduce((total, v) => total + v, 0);
const nomTour = (tour) => (tour === "t1" ? "1er" : "2nd");

// Anomalie de la source : la somme des voix de toutes les listes diffère des exprimés.
// Signalée telle quelle, jamais corrigée (docs/donnees/inventaire.md).
function ecartsVoixExprimes(parTour) {
  const ecarts = [];
  for (const [tour, voix, exprimes] of parTour) {
    if (voix == null || exprimes == null || voix === exprimes) continue;
    ecarts.push(`${fmt(voix)} voix pour ${fmt(exprimes)} exprimés au ${nomTour(tour)} tour`);
  }
  return ecarts;
}

// Cellule de valeur : « — » est complété pour les lecteurs d'écran
function celluleValeur(ligne, texte) {
  const td = cellule(ligne, texte);
  if (texte === "—") {
    const precision = document.createElement("span");
    precision.className = "visuellement-cache";
    precision.textContent = " non calculable";
    td.appendChild(precision);
  }
  return td;
}

function calculer(depuisUtilisateur) {
  const t1 = listesT1().filter((l) => coches.includes(l.no_panneau));
  const t2 = listesT2().find((l) => l.no_panneau === confirme);
  const r = calculerIndicateurs({
    voixT1: t1.map((l) => l.voix),
    voixT2: t2.voix,
    exprimesT1: courante.t1?.exprimes,
    exprimesT2: courante.t2?.exprimes,
  });

  const textes = [];
  if (r.petiteBase) textes.push(`Petite base : ${fmt(r.voixCumuleesT1)} voix cumulées au 1er tour (moins de ${PETITE_BASE_VOIX}) ; quelques électeurs suffisent à faire varier fortement les pourcentages.`);
  if (libelleDiffere(t1.map((l) => l.libelle), t2.libelle)) {
    textes.push(`Le libellé de la liste du 2nd tour (« ${t2.libelle} ») diffère de celui des listes cochées : fusion ou changement de nom probable, à vérifier.`);
  }
  // Rare : 41 listes sur 4 200 changent de nuance à panneau égal entre les deux tours
  const nuance = (l) => l.nuance || "sans nuance";
  if (!t1.some((l) => nuance(l) === nuance(t2))) {
    const nuancesT1 = [...new Set(t1.map(nuance))].join(", ");
    textes.push(`La nuance de la liste du 2nd tour (${nuance(t2)}) diffère de celle des listes cochées (${nuancesT1}) : fusion, ralliement ou nouveau classement par le ministère, à vérifier.`);
  }
  for (const [tour, panneau, ministere, bureaux, diff, type] of courante.anomalies) {
    const concernee = tour === "t1" ? coches.includes(panneau) : panneau === confirme;
    if (!concernee) continue;
    const detail = ministere != null && bureaux != null ? ` : ${fmt(ministere)} voix (commune) contre ${fmt(bureaux)} (somme des bureaux), écart commune − bureaux ${fmt(diff, signe)}` : "";
    textes.push(`Anomalie de cohérence, panneau ${panneau} au ${nomTour(tour)} tour : ${LIBELLES_ANOMALIE[type] ?? type}${detail}.`);
  }
  const ecartsCommune = ecartsVoixExprimes(
    ["t1", "t2"].map((tour) => [tour, somme(courante.listes[tour].map((l) => l.at(-1))), courante[tour]?.exprimes]),
  );
  if (ecartsCommune.length) {
    textes.push(`Anomalie de la source pour la commune : la somme des voix des listes ne correspond pas aux exprimés (${ecartsCommune.join(" ; ")}). Les parts des exprimés sont à lire avec prudence.`);
  }

  // Législatives : la circonscription dans le titre, les tableaux ne portent que sur elle
  el("titre-resultats").textContent = courante.circonscription ? `Résultat – ${courante.circonscription}` : "Résultat";
  remplirTableCommune(r);
  const { classement, petiteBase, exclus, incoherents } = remplirBureaux();
  if (incoherents) textes.push(`Anomalie de la source dans ${incoherents} bureau${incoherents > 1 ? "x" : ""} : la somme des voix des listes ne correspond pas aux exprimés ; ces bureaux sont signalés dans le tableau.`);
  if (exclus.length) textes.push(`${exclus.length} bureau${exclus.length > 1 ? "x exclus" : " exclu"} du classement : voir la liste sous le tableau.`);

  const avertissements = el("avertissements");
  avertissements.replaceChildren(...textes.map((texte) => Object.assign(document.createElement("p"), { textContent: texte })));
  avertissements.hidden = textes.length === 0;
  el("resultats").hidden = false;
  const nbAvertissements = textes.length ? ` ${textes.length} avertissement(s) à lire sous le titre.` : "";
  annoncer(`Résultat pour ${courante.nom} : taux de maintien apparent de la commune ${fmtPct(r.tauxMaintien)}, report de voix probable ${fmt(r.solde, signe)} voix ; ${classement.length} bureau${classement.length > 1 ? "x classés" : " classé"}, ${petiteBase.length} non classé${petiteBase.length > 1 ? "s" : ""} pour petite base, ${exclus.length} exclu${exclus.length > 1 ? "s" : ""}.${nbAvertissements}`);
  if (depuisUtilisateur) el("titre-resultats").focus();
}

function remplirTableCommune(r) {
  const corps = document.querySelector("#table-commune tbody");
  corps.replaceChildren();
  const v1 = courante.t1?.votants, v2 = courante.t2?.votants;
  const lignes = [
    ["Voix cumulées des listes cochées au 1er tour", fmt(r.voixCumuleesT1), "sans objet"],
    ["Voix de la liste du 2nd tour", fmt(r.voixT2), "sans objet"],
    ["Report de voix probable (2nd − 1er, en voix)", fmt(r.solde, signe), "sans objet"],
    ["Report de voix probable en %", fmtPctSigne(r.soldePct), "voix cumulées du 1er tour"],
    ["Taux de maintien apparent", fmtPct(r.tauxMaintien), "voix cumulées du 1er tour"],
    ["Part des exprimés au 1er tour", fmtPct(r.partT1), "exprimés du 1er tour"],
    ["Part des exprimés au 2nd tour", fmtPct(r.partT2), "exprimés du 2nd tour"],
    ["Écart de part (2nd − 1er)", signePoints(r.ecartPart), "points de pourcentage"],
    ["Votants au 1er tour", fmt(v1), "sans objet"],
    ["Votants au 2nd tour", fmt(v2), "sans objet"],
    ["Écart de votants (2nd − 1er)", fmt(ecart(v1, v2), signe), "sans objet"],
  ];
  for (const [libelle, valeur, base] of lignes) {
    const ligne = document.createElement("tr");
    cellule(ligne, libelle, true);
    celluleValeur(ligne, valeur);
    cellule(ligne, base);
    corps.appendChild(ligne);
  }
}

function remplirBureaux() {
  const contexte = new Map(); // bureau -> votants des deux tours, écarts voix/exprimés de la source
  const entrees = [];
  const incomplets = [];
  for (const [bv, t1, t2] of courante.bureaux) {
    const parTour = [["t1", t1], ["t2", t2]].map(([tour, t]) => [tour, t?.voix ? somme(Object.values(t.voix)) : null, t?.exprimes]);
    contexte.set(bv, { votants: [t1?.votants, t2?.votants], ecarts: ecartsVoixExprimes(parTour) });
    const voixT1 = voixBureau(t1);
    const voixT2 = t2 == null ? null : t2.voix?.[confirme];
    // Bureau présent aux deux tours mais sans ligne pour une liste choisie : donnée manquante,
    // jamais un zéro. Un bureau absent d'un tour garde ce motif-là (classerBureaux).
    if (t1 != null && t2 != null && (voixT1 === undefined || voixT2 === undefined)) {
      incomplets.push({ code_bv: bv, motif: "liste_absente" });
      continue;
    }
    entrees.push({ code_bv: bv, voixT1: voixT1 ?? null, voixT2: voixT2 ?? null, exprimesT1: t1?.exprimes, exprimesT2: t2?.exprimes });
  }
  const { classement: tous, exclus } = classerBureaux(entrees);
  exclus.push(...incomplets);
  // Petite base : quelques électeurs font varier le taux du tout au tout. Ces bureaux restent
  // dans le tableau, à la suite, sans rang : un rang leur prêterait une précision qu'ils n'ont pas.
  const classement = tous.filter((b) => !b.petiteBase);
  const petiteBase = tous.filter((b) => b.petiteBase);

  const corps = document.querySelector("#table-bureaux tbody");
  corps.replaceChildren();
  let incoherents = 0;
  [...classement, ...petiteBase].forEach((b, position) => {
    const ligne = document.createElement("tr");
    ligne.dataset.bureau = b.code_bv; // pour le filtre, indépendamment des notes de l'en-tête
    const entete = cellule(ligne, b.code_bv, true);
    const { votants: [v1, v2], ecarts } = contexte.get(b.code_bv);
    const notes = [];
    if (b.petiteBase) notes.push(`petite base : moins de ${PETITE_BASE_VOIX} voix au 1er tour`);
    if (ecarts.length) {
      incoherents += 1;
      notes.push(`anomalie de la source : ${ecarts.join(", ")}`);
    }
    if (notes.length) {
      const note = document.createElement("span");
      note.className = "note";
      note.textContent = ` (${notes.join(" ; ")})`;
      entete.appendChild(note);
      ligne.classList.add("signale");
    }
    cellule(ligne, b.petiteBase ? "non classé" : String(position + 1)); // classés d'abord
    celluleValeur(ligne, fmt(b.voixCumuleesT1));
    celluleValeur(ligne, fmt(b.voixT2));
    celluleValeur(ligne, fmt(b.solde, signe));
    celluleValeur(ligne, fmtPctSigne(b.soldePct));
    celluleValeur(ligne, fmtPct(b.tauxMaintien));
    celluleValeur(ligne, fmtPct(b.partT1));
    celluleValeur(ligne, fmtPct(b.partT2));
    celluleValeur(ligne, signePoints(b.ecartPart));
    celluleValeur(ligne, fmt(v1));
    celluleValeur(ligne, fmt(v2));
    celluleValeur(ligne, fmt(ecart(v1, v2), signe));
    corps.appendChild(ligne);
  });

  const liste = el("bureaux-exclus-liste");
  liste.replaceChildren(
    ...exclus.map((b) => {
      const voix = [];
      if (b.voixCumuleesT1 != null) voix.push(`${fmt(b.voixCumuleesT1)} voix cumulées au 1er tour`);
      if (b.voixT2 != null) voix.push(`${fmt(b.voixT2)} voix au 2nd tour`);
      const ecarts = contexte.get(b.code_bv)?.ecarts ?? [];
      if (ecarts.length) voix.push(`anomalie de la source : ${ecarts.join(", ")}`);
      const detail = voix.length ? ` (${voix.join(" ; ")})` : "";
      return Object.assign(document.createElement("li"), { textContent: `Bureau ${b.code_bv} : ${MOTIFS_EXCLUSION_BUREAU[b.motif] ?? b.motif}${detail}.` });
    }),
  );
  el("bureaux-exclus").hidden = exclus.length === 0;
  el("filtre-bureau").value = "";
  el("filtre-etat").textContent = ""; // nouveau tableau : pas d'annonce « filtre vidé »
  filtrerBureaux();
  return { classement, petiteBase, exclus, incoherents };
}

// Repère un bureau dans un grand tableau (285 bureaux à Toulouse) : filtre sur le début du
// numéro, zéros de tête ignorés (« 12 » trouve « 0012 »)
const sansZeros = (texte) => texte.trim().toLowerCase().replace(/^0+(?=.)/, "");
function filtrerBureaux() {
  const saisie = sansZeros(el("filtre-bureau").value);
  const lignes = [...document.querySelectorAll("#table-bureaux tbody tr")];
  let affichees = 0;
  for (const ligne of lignes) {
    const visible = !saisie || sansZeros(ligne.dataset.bureau).startsWith(saisie);
    ligne.hidden = !visible;
    if (visible) affichees += 1;
    ligne.classList.toggle("paire", visible && affichees % 2 === 0);
  }
  const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "x" : ""}`;
  let etat = "";
  if (saisie && affichees === 0) etat = `Aucun bureau du tableau ne commence par « ${el("filtre-bureau").value.trim()} » : vérifiez le numéro (les bureaux exclus sont listés sous le tableau).`;
  else if (saisie) etat = `${pluriel(affichees, "bureau")} affiché${affichees > 1 ? "s" : ""} sur ${lignes.length}.`;
  else if (el("filtre-etat").textContent) etat = "Filtre vidé : tous les bureaux sont affichés.";
  el("filtre-etat").textContent = etat;
  // Zébrage CSS par défaut ; recalculé sur les seules lignes visibles quand un filtre en masque
  el("table-bureaux").classList.toggle("filtre-actif", Boolean(saisie));
}

el("filtre-bureau").addEventListener("input", filtrerBureaux);
el("cases-t1").addEventListener("change", surChangementT1);
el("boutons-t2").addEventListener("change", () => {
  el("erreur-t2").textContent = "";
  if (confirme != null) {
    confirme = null; // un autre choix doit être confirmé à son tour
    el("resultats").hidden = true;
    majAdresse(true);
    annoncer("Liste du 2nd tour modifiée : le résultat précédent est retiré, confirmez pour recalculer.");
  }
  afficherLibelles();
});
el("confirmer").addEventListener("click", surConfirmation);
el("boutons-circ").addEventListener("change", surChoixCirconscription);

brancherRecherche({
  obtenirIndex,
  choisir: (code) => {
    demandeEnCours = null;
    afficher(code, { depuisUtilisateur: true });
  },
  masquer: masquerFiche,
  options: OPTIONS_RECHERCHE,
});

window.addEventListener("popstate", () => {
  el("message").textContent = "";
  depuisAdresse().catch((erreur) => {
    console.error(erreur);
    annoncer("Les données n'ont pas pu être chargées. Vérifiez la connexion puis rechargez la page, ou relancez la recherche.");
  });
});

initialiser().catch((erreur) => {
  console.error("Échec du chargement initial (données du site générées ? serveur lancé ?)", erreur);
  annoncer("Les données n'ont pas pu être chargées. Vérifiez la connexion puis rechargez la page, ou relancez la recherche.");
});
