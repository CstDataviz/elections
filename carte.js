// F3 : page de la carte des résultats (spec 0004, ADR 0003 et 0005). Calculs : carte_calcul.js
// (fonctions pures testées) ; fonctions communes : commun.js.
import { Map as Carte, Popup } from "./vendor/maplibre/maplibre-gl.mjs";

// Catalogue des élections (elections/export_f3.py) : identifiant, libellé, millésime des contours,
// tours, mesures, réglages par défaut et emplacement des fichiers départementaux de chacune.
const CATALOGUE = "data/f3/elections.json";
const dossierValeurs = () => `data/f3/${etatPage.entree.id}/`;
const dossierContours = (entree = etatPage.entree) => `data/f3/contours/${entree.millesime}/`;
const municipales = (entree = etatPage.entree) => entree.mesures.includes("tete");
const ZOOM_MIN = 3;
const ZOOM_MAX = 14;
const CACHE_DEPARTEMENTS = 30; // départements détaillés gardés en mémoire au plus
// Préchargement : contours détaillés demandés (et coloriés) dès ce zoom, avant d'être visibles au
// zoom 8, et sur une emprise élargie autour de la vue ; ils sont prêts quand on y arrive
const ZOOM_PRECHARGEMENT = 6.5;
const MARGE_PRECHARGEMENT = 0.35; // part de la largeur et de la hauteur ajoutée de chaque côté
// Contours simplifiés : au-delà de ces zooms, la carte agrandit les tuiles au lieu d'en recalculer
const ZOOM_TUILES_FRANCE = ZOOM_DETAIL;
const ZOOM_TUILES_DETAIL = 12;
const METROPOLE = [[-5.2, 41.3], [9.6, 51.1]];

// Téléphone (style.css)
const TELEPHONE = window.matchMedia("(max-width: 899.98px) and (min-height: 480px)");

const etatPage = {
  etat: etatInitial(),
  catalogue: null, // elections.json
  entree: null, // entrée du catalogue de l'élection affichée
  candidats: null, // candidats.json (présidentielle)
  nuances: null, // nuances.json (municipales)
  tetes: null, // {t1, t2} : tete.json de chaque tour (municipales)
  participations: null, // {t1, t2} : participation.json brut de chaque tour (municipales)
  classes: null,
  appariement: null,
  departements: null, // {code: libellé}
  index: null, // emprises des départements (contours)
  indexCommunes: null, // index national des communes, une fois chargé (libellés du fil d'Ariane)
  origineSelection: "carte", // d'où vient la commune choisie : carte, tableau ou recherche (focus)
  adresseLue: false, // l'état vient de l'adresse : elle peut désormais être réécrite
  codesContours: [], // communes dessinées : avec résultat au 1er tour, ou contour sans résultat
  sansContour: new Set(), // communes avec résultat mais sans contour : Français de l'étranger, 98601…
  valeurs: { t1: null, t2: null }, // {code: {inscrits, votants, exprimes, voix}} pour toute la France
  candidatsCharges: { t1: new Set(), t2: new Set() },
  cacheDepartements: new Map(), // "t1/33" -> résultats du département 33 au 1er tour, ou null si aucun
  contoursDepartement: new Map(), // dernier dep-XX.geojson lu, pour centrer la carte sur une commune
  charges: [], // départements dont les contours détaillés sont sur la carte, du plus ancien au plus récent
  colorees: new Set(), // sources déjà coloriées pour la mesure affichée
  departementChoisi: null,
  departementTableau: null,
  tri: { cle: "nom", sens: "asc" },
  // Échelles département et région (spec 0008), chargées au premier passage pour l'élection
  // affichée : appariement_echelles.json, puis {t1, t2} de chaque échelle
  echelles: { appariement: null },
  carteChargee: false, // la carte accepte des sources et des couches à partir de son événement « load »
  dernierSurvol: null,
};
let carte = null;
let infobulle = null;
let signalerDonnees;
const donneesPretes = new Promise((resoudre) => {
  signalerDonnees = resoudre; // true quand les données de la carte sont prêtes, false après une panne
});
// La fiche d'une commune de l'adresse attend la première carte rendue (spec 0007, critère 19) ;
// sans WebGL ou après une panne de la carte, rien n'attend.
let signalerColoration;
const premiereColoration = new Promise((resoudre) => {
  signalerColoration = resoudre;
});

// --- Données --------------------------------------------------------------------------------

// Une demande en cours sert aussi aux appels simultanés (décompte d'une entité, chargement après
// le premier affichage) : le fichier n'est téléchargé qu'une fois
const participationsEnCours = new Map();
async function chargerParticipation(tour) {
  if (etatPage.valeurs[tour]) return;
  const election = etatPage.entree.id;
  const adresse = `${dossierValeurs()}${tour}/participation.json`;
  if (!participationsEnCours.has(adresse)) {
    const promesse = chargerJson(adresse);
    participationsEnCours.set(adresse, promesse);
    promesse.finally(() => participationsEnCours.delete(adresse)).catch(() => {});
  }
  const brut = await participationsEnCours.get(adresse);
  if (etatPage.valeurs[tour]) return; // déjà rempli par un appel simultané
  if (election !== etatPage.entree.id) return; // l'élection a changé pendant le chargement
  if (etatPage.participations) etatPage.participations[tour] = brut; // municipales : inscrits de la légende
  const valeurs = {};
  for (const [code, [inscrits, votants, exprimes]] of Object.entries(brut)) valeurs[code] = { inscrits, votants, exprimes, voix: {} };
  etatPage.valeurs[tour] = valeurs;
}

async function chargerCandidat(tour, panneau) {
  if (etatPage.candidatsCharges[tour].has(panneau)) return;
  const voix = await chargerJson(`${dossierValeurs()}${tour}/candidat-${panneau}.json`);
  for (const [code, n] of Object.entries(voix)) etatPage.valeurs[tour][code].voix[panneau] = n;
  etatPage.candidatsCharges[tour].add(panneau);
}

// Résultats des communes d'un département pour un tour ({code: {nom, inscrits, votants, exprimes,
// voix}}, fichier du catalogue ou de la fiche F4 en 2026). Seul un 404 signifie « aucun résultat
// dans ce département » ; toute autre erreur est une panne, jamais mise en cache.
// Téléchargements en cours, par adresse : des demandes simultanées n'en font qu'un
const telechargements = new Map();
function lireFichierDepartement(adresse) {
  if (!telechargements.has(adresse)) {
    const promesse = fetch(adresse).then((reponse) => {
      if (!reponse.ok && reponse.status !== 404) throw new Error(`${adresse} : ${reponse.status}`);
      return reponse.status === 404 ? null : reponse.json();
    });
    telechargements.set(adresse, promesse);
    promesse.finally(() => telechargements.delete(adresse)).catch(() => {});
  }
  return telechargements.get(adresse);
}

async function resultatsDepartement(tour, dep) {
  const cle = `${tour}/${dep}`;
  if (!etatPage.cacheDepartements.has(cle)) {
    const modele = etatPage.entree.departements;
    const adresse = `data/f3/${modele.replace("{tour}", tour).replace("{dep}", dep)}`;
    const contenu = await lireFichierDepartement(adresse);
    if (modele.includes("{tour}")) etatPage.cacheDepartements.set(cle, contenu);
    else {
      etatPage.cacheDepartements.set(`f4/${dep}`, new Map((contenu ?? []).map((c) => [c.code, c])));
      for (const t of ["t1", "t2"]) {
        const communes = {};
        for (const c of contenu ?? []) {
          if (c[t]) communes[c.code] = { nom: c.nom, inscrits: c[t].inscrits, votants: c[t].votants, exprimes: c[t].exprimes, voix: {} };
        }
        etatPage.cacheDepartements.set(`${t}/${dep}`, contenu ? communes : null);
      }
    }
  }
  return etatPage.cacheDepartements.get(cle);
}

// --- Échelles département et région (spec 0008) ---------------------------------------------

const FICHIERS_ECHELLE = { departement: "departements", region: "regions", circonscription: "circonscriptions" };
const agregee = (etat = etatPage.etat) => (etat.echelle ?? "commune") !== "commune";
const sourceEchelle = (echelle) => `echelle-${echelle}`;

// Légende, panneau et tableau des entités : module chargé avec le premier appariement
let echellesCharge = null;
let echelles = null;
async function chargerAppariement() {
  echelles ??= import("./carte_echelles_page.js?v=a98af946ce").then((m) => (echellesCharge = m.installer({ etatPage, assurerCommunes, boutonCommune, celluleValeur, codesEchelle, construireEntetes, couleursMesure, ecrireValeur, europeennes, libelleMesure, majuscule, marquerTri, mesure, municipales, nomEntite, nomTour, obtenirIndex, pastille, seuilsMesure, sourceEchelle, texteClasse, valeurZone, chargerParticipation, departementDe, nomCandidat, teinteCandidat })));
  echelles.catch(() => (echelles = null));
  if (etatPage.echelles.appariement) return echelles;
  const election = etatPage.entree.id;
  const [appariement] = await Promise.all([chargerJson(`${dossierValeurs()}appariement_echelles.json`), echelles]);
  if (election === etatPage.entree.id) etatPage.echelles.appariement = appariement;
}

// Valeurs d'une échelle pour les tours qu'elle permet (le 1er seulement aux municipales)
async function chargerEchelle(echelle) {
  const election = etatPage.entree.id;
  // Évolution : le 2nd tour aussi, même là où l'échelle n'offre que le 1er (audit global D4)
  const tours = etatPage.etat.indicateur === "ecart_participation" ? ["t1", "t2"] : choixPourEchelle(etatPage.entree, echelle).tours;
  const deja = etatPage.echelles[echelle] ?? {};
  const manquants = tours.filter((t) => !deja[t]);
  const [, ...contenus] = await Promise.all([chargerAppariement(), ...manquants.map((t) => chargerJson(`${dossierValeurs()}${t}/${FICHIERS_ECHELLE[echelle]}.json`))]);
  if (election !== etatPage.entree.id) return;
  etatPage.echelles[echelle] = { ...deja, ...Object.fromEntries(manquants.map((t, i) => [t, contenus[i]])) };
}

// Entités avec une valeur, par élection et par échelle : celles que l'adresse peut choisir
function zonesPage() {
  const a = etatPage.echelles.appariement;
  if (!a) return {};
  const codes = (e) => [...Object.keys(a[e].avec_valeur), ...Object.keys(a[e].hors_carte)];
  return { [etatPage.entree.id]: Object.fromEntries(["departement", "region", "circonscription"].filter((e) => a[e]).map((e) => [e, codes(e)])) };
}

// Entités dessinées de l'échelle : toutes celles de l'appariement, sauf les hors carte
const codesEchelle = (appariement) => ["avec_valeur", "non_traitees", "sans_election", "sans_resultat"].flatMap((cle) => Object.keys(appariement[cle]));

const valeurZone = (code) =>
  ecartNonCalcule(mesure(), code, etatPage.echelles.appariement?.[etatPage.etat.echelle]) ? null : valeurEntite(etatPage.echelles[etatPage.etat.echelle], code, mesure());

function nomEntite(code, echelle = etatPage.etat.echelle) {
  const region = echelle === "region" ? Object.values(etatPage.index ?? {}).find((d) => d.region?.code === code)?.region : null;
  return region?.libelle ?? etatPage.echelles.appariement?.noms?.[code] ?? etatPage.departements[code] ?? NOMS_TERRITOIRES[code] ?? code;
}

// Préparation en cours : l'état est déjà le nouveau, ses modules et ses données pas encore ; le
// survol attend et le geste de la carte est rejoué ensuite, même après une panne, une fois la
// nouvelle mesure dessinée (tâche suivante) (audit global du 05/11, A1 à A4)
let enPreparation = 0;
let gesteEnAttente = false;
async function preparerSansGeste() {
  enPreparation += 1;
  try {
    await preparerMesure();
  } finally {
    enPreparation -= 1;
    if (!enPreparation && gesteEnAttente) {
      gesteEnAttente = false;
      setTimeout(finDeGeste);
    }
  }
}

async function preparerMesure() {
  const { etat } = etatPage;
  if (ecartElections(etat)) return (await chargerF5()).preparer(etat);
  if (agregee(etat)) return Promise.all([chargerEchelle(etat.echelle), parBureaux(etat) && chargerBureaux()]).then(preparerCumul); // part de nuances : cases du module des bureaux (spec 0021)
  await assurerCommunes();
  if (parBureaux(etat)) await (await chargerBureaux()).preparer();
  // Municipales : les deux tours sont chargés avec l'élection (le dernier tour en a besoin)
  const tours = etat.indicateur === "ecart_participation" ? ["t1", "t2"] : [etat.tour].filter((t) => t !== "dernier");
  await Promise.all(tours.map(chargerParticipation));
  if (etat.indicateur === "part_candidat") await Promise.all(panneaux(etat).map((p) => chargerCandidat(etat.tour, p)));
  await preparerCumul();
  // Candidat en tête : voix de tous les candidats
  if (etat.indicateur === "candidat_tete" && europeennes()) etatPage.listesEnTete ??= await chargerJson(`${dossierValeurs()}t1/tete.json`);
  else if (etat.indicateur === "candidat_tete") await Promise.all(etatPage.candidats[etat.tour].map((c) => chargerCandidat(etat.tour, c.no_panneau)));
}

// Paliers de la part cumulée, propres à l'échelle ; couleur de la famille politique des listes
async function preparerCumul() {
  const m = mesure();
  etatPage.teintePart = null;
  if (m.indicateur !== "part_candidat") return;
  const cumul = await import("./carte_cumul.js?v=a98af946ce");
  if (m.ajouts) etatPage.seuilsCumul = cumul.seuilsEchelle(etatPage, m, agregee() && etatPage.etat.echelle, europeennes());
  etatPage.teintePart = cumul.teintePart(etatPage, m);
}

// Candidat en tête : une teinte par candidat, lue dans candidats.json (elections.f3_carte), la même
// pour une personne ou un parti d'une élection à l'autre ; européennes : catalogue (export_f3)
function teinteCandidat(tour, panneau) {
  if (europeennes()) return etatPage.entree.teintes[panneau] ?? "#c9c7c1";
  return etatPage.candidats[tour].find((x) => x.no_panneau === panneau)?.teinte ?? "#c9c7c1";
}
const candidatTete = () => etatPage.etat.indicateur === "candidat_tete";
// Européennes : listes en tête seules (t1/tete.json)
const enTete = (code) =>
  europeennes()
    ? candidatEnTete(etatPage.listesEnTete?.[code] ? { exprimes: etatPage.valeurs.t1?.[code]?.exprimes, voix: etatPage.listesEnTete[code] } : null)
    : candidatEnTete(etatPage.valeurs[etatPage.etat.tour]?.[code] ?? null);
const texteEnTete = (r, tour) => (r.etat === "valeur" ? `${nomCandidat(tour, r.panneau)}, ${formaterPourcentage(r.part)} des exprimés` : r.etat === "egalite" ? `égalité : ${r.panneaux.map((p) => nomCandidat(tour, p)).join(", ")}` : "non calculable");

const mesureDe = ({ tour, indicateur, candidat, ajouts }) =>
  indicateur === "tete" || indicateur === "candidat_tete" ? { indicateur, tour } : indicateur === "part_candidat" || indicateur === "part_liste" ? { indicateur, tour, candidat, ...(ajouts?.length && { ajouts }) } : indicateur === "ecart_participation" ? { indicateur } : { indicateur, tour };
const mesure = () => mesureDe(etatPage.etat);

// Paliers déplacés à la molette sur la légende (demande du propriétaire du 04/11/2026), par élection,
// échelle et mesure, pour la visite ; les paliers calculés restent la référence (carte_outils.js)
const paliersPerso = new Map();
const clePaliers = () => JSON.stringify([etatPage.etat.election, etatPage.etat.echelle ?? "commune", mesure()]);
const seuilsMesure = () => paliersPerso.get(clePaliers()) ?? seuilsCalcules();
const paliersCarte = {
  modifiables: () => ["participation", "ecart_participation", "part_candidat"].includes(etatPage.etat.indicateur) && !parBureaux() && !ecartElections(),
  seuils: seuilsMesure,
  calcules: seuilsCalcules,
  appliquer: (s) => (s ? paliersPerso.set(clePaliers(), s) : paliersPerso.delete(clePaliers())),
};
const sourcePaliers = () => (ecartElections() ? f5Charge?.paliers : bureauxCharge?.paliers()) ?? paliersCarte;
function seuilsCalcules() {
  // Chaque échelle a ses propres seuils (spec 0008, décision 5)
  const classes = agregee() ? etatPage.classes[etatPage.etat.echelle] : etatPage.classes;
  const m = mesure();
  if (m.indicateur === "tete" || m.indicateur === "candidat_tete") return [];
  if (m.indicateur === "part_liste") return SEUILS_PART_LISTE;
  if (m.indicateur === "participation") return classes.participation[m.tour];
  if (m.indicateur === "ecart_participation") return classes.ecart_participation;
  if (m.ajouts) return etatPage.seuilsCumul ?? [];
  if (m.indicateur !== "part_candidat") return []; // comparaison de deux élections, mesures des bureaux : paliers de leur module
  return classes.part_candidat[m.tour][String(m.candidat)];
}

function couleursMesure() {
  const m = mesure();
  // Européennes : couleur de la famille politique des listes cochées (carte_cumul.js) ; présidentielle,
  // part d'un candidat : sa teinte, du clair au soutenu ; part cumulée : teinte commune, sinon neutre
  const teintes = m.indicateur === "part_candidat" ? new Set(panneaux(m).map((p) => teinteCandidat(m.tour, p))) : null;
  if (teintes && etatPage.teintePart) return rampeTeinte(etatPage.teintePart, seuilsMesure().length + 1);
  if (teintes && (m.ajouts ? teintes.size === 1 && !teintes.has("#c9c7c1") : !europeennes())) return rampeTeinte([...teintes][0], seuilsMesure().length + 1);
  return couleursClasses(m.indicateur === "ecart_participation" ? "divergente" : "sequentielle", seuilsMesure());
}

// Données des fonctions des municipales (carte_calcul.js)
const donneesMunicipales = () => ({ tetes: etatPage.tetes, participations: etatPage.participations, nuances: etatPage.nuances, appariement: etatPage.appariement });
const PALETTE = paletteCategories();

const valeurCommune = (code) => parBureaux() ? bureauxCharge.valeurCommune(code).valeur : valeurMesure(mesure(), etatPage.valeurs.t1?.[code] ?? null, etatPage.valeurs.t2?.[code] ?? null);

function nomCandidat(tour, panneau) {
  const c = etatPage.candidats[tour].find((x) => x.no_panneau === panneau);
  return c ? (c.libelle_abrege ?? `${c.prenom} ${c.nom}`) : "";
}

// Européennes (spec 0009) : reconnues à leurs libellés de mesure propres, jamais à leur identifiant
const europeennes = () => Boolean(etatPage.entree.libelles_mesures);
// Aucun votant publié : au tour affiché, aux deux pour l'écart ; sansVotant() : [{code, nom}] de la vue
const listeSansVotant = (tour) => sansVotantDuTour(etatPage.appariement, tour);
const sansVotantAu = (code) => (etatPage.etat.indicateur === "ecart_participation" ? ["t1", "t2"] : [tourAffiche(code)]).some((t) => listeSansVotant(t).some((x) => x.code === code));
const sansVotant = () => [...new Map([...listeSansVotant("t2"), ...listeSansVotant("t1")].filter((x) => sansVotantAu(x.code)).map((x) => [x.code, x])).values()];
function etatEuro(code) {
  const c = etatPage.valeurs.t1?.[code];
  return etatCommuneEuropeennes({ code, mesure: mesure(), participation: c && [c.inscrits, c.votants, c.exprimes], voix: c && panneaux(mesure()).reduce((s, p) => s + c.voix[p], 0), appariement: etatPage.appariement.t1 }).etat;
}

const departementDe = (code) => (/^9[78]/.test(code) ? code.slice(0, 3) : code.slice(0, 2));

// --- États visibles : chargement et pannes ---------------------------------------------------

function etatCarte(texte) {
  const zone = el("etat-carte");
  zone.textContent = texte;
  zone.hidden = !texte;
}

// Une panne n'est jamais présentée comme une absence de résultat : elle est dite, avec une issue.
let panneCarte = false; // contours manquants : la carte reste lacunaire jusqu'au rechargement

function signalerPanne(erreur) {
  console.error(erreur); // le détail technique (fichier, code HTTP) reste dans la console
  const dejaAffichee = !el("panne").hidden;
  el("panne-texte").textContent =
    "Une partie des chiffres ou des contours n'a pas pu être chargée : le serveur ne répond pas ou un fichier manque. Rien n'est affiché à leur place. Vérifiez la connexion puis réessayez.";
  el("panne").hidden = false;
  if (el("tableau").hidden && el("tableau-aide").textContent.startsWith("Chargement")) {
    el("tableau-aide").textContent = "Les chiffres de ce département n'ont pas pu être chargés.";
  }
  if (!dejaAffichee) annoncer("Erreur de chargement des chiffres.", "annonce"); // une annonce par panne
}

const sansPanne = (promesse) =>
  promesse.then(
    () => {
      // Une panne de données passée s'efface après un succès ; une panne de contours, non
      if (!panneCarte) el("panne").hidden = true;
    },
    signalerPanne,
  );

// --- Carte ------------------------------------------------------------------------------------

const selectionnee = ["boolean", ["feature-state", "selection"], false];
const epaisseur = (base) => ["case", selectionnee, 3, base];

function ajouterCouches(source, { minzoom, maxzoom }) {
  const zooms = { ...(minzoom != null && { minzoom }), ...(maxzoom != null && { maxzoom }) };
  // Les communes restent sous les bureaux de vote, même ajoutées après eux (changement d'élection,
  // donc de millésime des contours) : sinon les bureaux, coloriés, seraient cachés
  const sousLesBureaux = (couche) => carte.addLayer(couche, carte.getLayer("bureaux-motif") ? "bureaux-motif" : undefined);
  // Motifs des communes sans couleur (spec 0006, décision 2) : hachures (aucune donnée), points
  // (pas de 2nd tour), traits (égalité entre catégories). Un seul est visible par commune.
  for (const motif of MOTIFS) {
    sousLesBureaux({
      id: `${source}-${motif}`,
      type: "fill",
      source,
      ...zooms,
      paint: { "fill-pattern": motif, "fill-opacity": ["case", ["==", ["feature-state", "motif"], motif], 1, 0] },
    });
  }
  sousLesBureaux({
    id: `${source}-couleur`,
    type: "fill",
    source,
    ...zooms,
    paint: {
      "fill-color": ["coalesce", ["feature-state", "couleur"], "#000000"],
      // Sans valeur : couche transparente, les hachures dessous restent visibles
      "fill-opacity": ["case", ["==", ["feature-state", "couleur"], null], 0, opaciteCouleurs()],
    },
  });
  // Halo blanc sous le contour noir de la commune choisie : visible sur les classes claires et sombres
  sousLesBureaux({
    id: `${source}-halo`,
    type: "line",
    source,
    ...zooms,
    paint: { "line-color": "#ffffff", "line-width": ["case", selectionnee, 7, ["boolean", ["feature-state", "survol"], false], 2.5, 0] },
  });
  sousLesBureaux({
    id: `${source}-limites`,
    type: "line",
    source,
    ...zooms,
    paint: {
      "line-color": ["case", selectionnee, "#000000", "#8a8a8a"],
      // Le zoom doit être au premier niveau de l'expression : la sélection est dans chaque palier
      "line-width": ["interpolate", ["linear"], ["zoom"], 5, epaisseur(0.1), 8, epaisseur(0.4), 12, epaisseur(1)],
      // Communes vues de loin : limites estompées pour laisser voir les couleurs (maquette, écran 1) ;
      // départements et régions gardent les leurs
      "line-opacity": source.startsWith("echelle-") ? 1 : ["interpolate", ["linear"], ["zoom"], 4, ["case", selectionnee, 1, 0.18], 7, ["case", selectionnee, 1, 0.55], 9, 1],
    },
  });
}

const MOTIFS = ["hachures", "points", "egalite"];
const COUCHES = [...MOTIFS, "couleur", "halo", "limites"];

// Sources de l'échelle affichée, ajoutées au premier passage ; les autres sont masquées, jamais
// retéléchargées (spec 0008, décision 10)
function afficherSourcesEchelle() {
  if (!carte || !etatPage.carteChargee) return;
  const echelle = etatPage.etat.echelle ?? "commune";
  if (echelle === "commune" && !carte.getSource("france")) {
    carte.addSource("france", { type: "geojson", data: `${dossierContours()}france.geojson`, promoteId: "code", maxzoom: ZOOM_TUILES_FRANCE });
  }
  if (echelle === "commune" && !carte.getLayer("france-couleur")) ajouterCouches("france", { maxzoom: ZOOM_DETAIL });
  if (echelle !== "commune" && !carte.getSource(sourceEchelle(echelle))) {
    // Les circonscriptions ont leurs contours avec les valeurs de l'élection (ADR 0011)
    const dossier = echelle === "circonscription" ? dossierValeurs() : dossierContours();
    carte.addSource(sourceEchelle(echelle), { type: "geojson", data: `${dossier}${FICHIERS_ECHELLE[echelle]}.geojson`, promoteId: "code", maxzoom: ZOOM_TUILES_DETAIL });
    ajouterCouches(sourceEchelle(echelle), {});
  }
  const visible = (source) => (source.startsWith("echelle-") ? source === sourceEchelle(echelle) : echelle === "commune");
  for (const source of toutesSources()) {
    for (const suffixe of COUCHES) {
      if (carte.getLayer(`${source}-${suffixe}`)) carte.setLayoutProperty(`${source}-${suffixe}`, "visibility", visible(source) ? "visible" : "none");
    }
  }
}

const toutesSources = () => ["france", ...etatPage.charges.map((d) => `dep-${d}`), ...Object.keys(FICHIERS_ECHELLE).map(sourceEchelle)].filter((s) => carte.getSource(s));

// Couleur de chaque entité de l'échelle : la classe de sa valeur, ou des hachures pour un état
function colorerEntites() {
  if (ecartElections()) return f5Charge.colorer(sourceEchelle(etatPage.etat.echelle));
  const echelle = etatPage.etat.echelle;
  const source = sourceEchelle(echelle);
  const appariement = etatPage.echelles.appariement?.[echelle];
  if (!carte.getSource(source) || !appariement) return;
  const seuils = seuilsMesure();
  const couleurs = couleursMesure();
  const m = mesure();
  for (const code of codesEchelle(appariement)) {
    const valeur = etatEntite(code, appariement).etat === "valeur" ? valeurZone(code) : null;
    // En tête et part de nuances (spec 0021) : couleur donnée par le module des échelles
    const couleur = ["tete", "candidat_tete", "part_liste"].includes(m.indicateur) ? echellesCharge.couleurTete(code) : valeur === 0 && europeennes() && m.indicateur === "part_candidat" ? couleurZeroVoix() : couleurValeur(m, valeur, seuils, couleurs);
    carte.setFeatureState({ source, id: code }, { couleur, motif: couleur ? null : "hachures", valeur });
  }
  etatPage.colorees.add(source);
}

function marquerZone(code, actif) {
  const source = sourceEchelle(etatPage.etat.echelle);
  if (carte?.getSource(source) && code && code !== "ZZ") carte.setFeatureState({ source, id: code }, { selection: actif });
}

function codesContours(dep) {
  return dep == null ? etatPage.codesContours : etatPage.codesContours.filter((c) => departementDe(c) === dep);
}

// Couleur de chaque commune d'une source : la classe de sa valeur, la catégorie de la liste en
// tête (municipales), ou rien (hachures)
function colorerSource(source, codes) {
  if (ecartElections()) return f5Charge.colorer(source, codes);
  if (parBureaux()) return bureauxCharge.colorer(source, codes);
  const seuils = seuilsMesure();
  const couleurs = couleursMesure();
  const m = mesure();
  const muni = municipales() ? donneesMunicipales() : null;
  const etatDe = (code) => {
    if (candidatTete()) {
      const r = enTete(code);
      if (r.etat !== "valeur") return { couleur: null, motif: r.etat === "egalite" ? "egalite" : "hachures" };
      return { couleur: teinteIntensite(teinteCandidat(etatPage.etat.tour, r.panneau), intensiteTete(r.part, r.candidats).classe), motif: null };
    }
    const e = muni ? etatCommune(code, etatPage.etat, muni) : null;
    if (e?.etat === "categorie") return { couleur: PALETTE[e.categorie], motif: null };
    if (e?.etat === "sans_nuance") return { couleur: PALETTE.sans_nuance, motif: null };
    if (e?.etat === "pas_de_2nd_tour") return { couleur: null, motif: "points" };
    if (e?.etat === "egalite") return { couleur: null, motif: "egalite" };
    // Européennes : « 0 voix » a sa teinte ; aucun votant, 0 exprimé, sans résultat : hachures
    const euro = europeennes() && etatEuro(code);
    if (euro === "zero_voix") return { couleur: couleurZeroVoix(), motif: null, valeur: 0 };
    if (euro && euro !== "valeur") return { couleur: null, motif: "hachures" };
    const valeur = e && e.etat !== "valeur" ? null : valeurCommune(code);
    const couleur = couleurValeur(m, valeur, seuils, couleurs);
    return { couleur, motif: couleur ? null : "hachures", valeur };
  };
  for (const code of codes) carte.setFeatureState({ source, id: code }, { valeur: null, ...etatDe(code) });
  etatPage.colorees.add(source);
}

// Seules les sources affichées au zoom courant sont coloriées ; les autres le seront quand un
// geste les fera apparaître (environ moitié moins d'appels à chaque changement de mesure).
function colorerVisibles() {
  if (!carte || !etatPage.carteChargee) return;
  if (agregee()) {
    if (!etatPage.colorees.has(sourceEchelle(etatPage.etat.echelle))) colorerEntites();
    return;
  }
  const zoom = carte.getZoom();
  if (zoom < ZOOM_DETAIL && !etatPage.colorees.has("france")) colorerSource("france", codesContours(null));
  // Départements préchargés : coloriés avant d'apparaître au zoom 8
  if (zoom < ZOOM_PRECHARGEMENT) return;
  for (const dep of etatPage.charges) {
    if (!etatPage.colorees.has(`dep-${dep}`)) colorerSource(`dep-${dep}`, codesContours(dep));
  }
}

function colorerCarte() {
  etatPage.colorees.clear();
  colorerVisibles();
}

function chargerDetails() {
  const bornes = carte.getBounds();
  const zoom = carte.getZoom();
  if (zoom < ZOOM_PRECHARGEMENT) return;
  // Emprise élargie : les départements voisins sont prêts avant qu'un déplacement ne les montre
  const dx = (bornes.getEast() - bornes.getWest()) * MARGE_PRECHARGEMENT;
  const dy = (bornes.getNorth() - bornes.getSouth()) * MARGE_PRECHARGEMENT;
  const vue = { zoom: Math.max(zoom, ZOOM_DETAIL), ouest: bornes.getWest() - dx, sud: bornes.getSouth() - dy, est: bornes.getEast() + dx, nord: bornes.getNorth() + dy };
  const nouveaux = choisirDepartements(vue, etatPage.index, etatPage.charges);
  // Avant le zoom 8, préchargement discret et borné : une vue régionale, pas la moitié de la France
  if (zoom < ZOOM_DETAIL && nouveaux.length > 8) return;
  if (nouveaux.length && zoom >= ZOOM_DETAIL) etatCarte("Chargement des contours détaillés…");
  for (const dep of nouveaux) {
    const source = `dep-${dep}`;
    carte.addSource(source, { type: "geojson", data: `${dossierContours()}dep-${dep}.geojson`, promoteId: "code", maxzoom: ZOOM_TUILES_DETAIL });
    ajouterCouches(source, { minzoom: ZOOM_DETAIL });
    etatPage.charges.push(dep);
    if (etatPage.etat.commune && departementDe(etatPage.etat.commune) === dep) {
      carte.setFeatureState({ source, id: etatPage.etat.commune }, { selection: true });
    }
  }
  // Cache borné : on retire les plus anciens départements qui ne sont plus visibles
  const visibles = new Set(choisirDepartements(vue, etatPage.index, []));
  while (etatPage.charges.length > CACHE_DEPARTEMENTS) {
    const ancien = etatPage.charges.find((d) => !visibles.has(d));
    if (!ancien) break;
    for (const suffixe of COUCHES) carte.removeLayer(`dep-${ancien}-${suffixe}`);
    carte.removeSource(`dep-${ancien}`);
    etatPage.colorees.delete(`dep-${ancien}`);
    etatPage.charges.splice(etatPage.charges.indexOf(ancien), 1);
  }
}

// La vue de départ vient de l'adresse si elle en donne une, sinon la métropole entière.
// La carte et ses contours se chargent en même temps que les autres données (premier affichage).
function creerCarte(vueAdresse, donneesPretes) {
  const { centre, zoom } = vueAdresse;
  const vueDonnee = centre && zoom != null;
  const vue = vueDonnee ? { center: [centre.lon, centre.lat], zoom } : { bounds: METROPOLE };
  try {
    carte = new Carte({
      container: "carte",
      style: { version: 8, sources: {}, layers: [{ id: "fond", type: "background", paint: { "background-color": "#111214" } }] },
      ...vue,
      minZoom: ZOOM_MIN,
      maxZoom: 14,
      maxPitch: 0,
      pitchWithRotate: false,
      dragRotate: false,
      touchPitch: false,
      // Tactile : un doigt fait défiler la page, deux déplacent la carte (spec 0012, décision 3)
      // Deux doigts seulement dans la mise en page dans le flux (page qui défile) ; plein écran au
      // téléphone (spec 0017) : un doigt déplace la carte
      cooperativeGestures: GESTES_DEUX_DOIGTS.matches,
      locale: {
        "Map.Title": "Carte des communes",
        "CooperativeGesturesHandler.WindowsHelpText": "Ctrl + molette pour zoomer la carte",
        "CooperativeGesturesHandler.MacHelpText": "⌘ + molette pour zoomer la carte",
        "CooperativeGesturesHandler.MobileHelpText": "Deux doigts pour déplacer la carte",
      },
      attributionControl: { compact: false, customAttribution: "Contours : Etalab, IGN, OpenStreetMap (ODbL)" },
    });
  } catch (erreur) {
    console.warn("Carte indisponible (WebGL) :", erreur);
    carte = null;
    etatCarte("");
    el("sans-webgl").hidden = false;
    return false;
  }
  // Le canvas est l'élément que le clavier atteint : il porte le résumé de la vue
  carte.getCanvas().setAttribute("aria-describedby", "resume-carte");
  carte.touchZoomRotate.disableRotation();
  carte.keyboard.disableRotation();
  // Infobulle à côté du pointeur, jamais dessous (maquette, écran 1) : elle ne capte pas la souris
  infobulle = new Popup({ closeButton: false, closeOnClick: false, maxWidth: "19rem", offset: 18, className: "infobulle" });
  carte.on("load", () => {
    ajusterMarges(true);
    if (!vueDonnee) carte.fitBounds(METROPOLE, { animate: false }); // vue de départ, à côté des panneaux
    carte.addImage("hachures", genererMotifManquant());
    carte.addImage("points", genererMotifPoints());
    carte.addImage("egalite", genererMotifEgalite());
    // Contours demandés tout de suite, couches ajoutées avec les données (sinon toute la France
    // serait hachurée) ; aux échelles agrégées, pas de contours de communes (spec 0008)
    if (!agregee(vueAdresse)) carte.addSource("france", { type: "geojson", data: `${dossierContours()}france.geojson`, promoteId: "code", maxzoom: ZOOM_TUILES_FRANCE });
    donneesPretes.then(async (ok) => {
      if (!ok) return;
      etatPage.carteChargee = true;
      // Infobulles (carte_infobulles.js, spec 0021) : chargées juste après la carte
      import("./carte_infobulles.js?v=a98af946ce").then((m) => (infobulles = m.installer({ etatPage, nomCommune, municipales, donneesMunicipales, departementDe, mots, tourAffiche, nomTour, mesure, nomCandidat, nomEntite, majuscule, libelleMesure, sansVotantAu, candidatTete, enTete, texteEnTete, echelles: () => echellesCharge, bureaux: () => bureauxCharge }))).catch((e) => console.error("Infobulles indisponibles :", e));
      afficherSourcesEchelle();
      colorerCarte();
      marquerZone(etatPage.etat.zone, true);
      if (etatPage.etat.commune) {
        marquerSelection(etatPage.etat.commune, true);
        // Adresse sans vue (lien d'une autre page, index.html?commune=…) : la carte se recentre
        if (!vueDonnee) await sansPanne(centrerSurCommune(etatPage.etat.commune));
      }
      finDeGeste();
      // Noms des lieux, chargés une fois la carte coloriée (hors première vue)
      chargerScript("carte_reperes.js?v=a98af946ce")
        .then(() => {
          reperesCharges = installerReperes({ carte, dossierContours: () => dossierContours(), departementsVisibles });
        })
        .catch((erreur) => console.warn("Noms des lieux indisponibles :", erreur));
      // Fond de l'IGN et pont vers l'export en image (hors première vue)
      import("./carte_outils.js?v=a98af946ce")
        .then((m) =>
          m.installer({
            carte: () => carte, etatPage, agregee, colorerSource, codesContours, codesEchelle, sourceEchelle, METROPOLE,
            reperes: () => reperesCharges, bureaux: () => bureauxCharge, titre: () => majuscule(libelleMesure()),
            definirOpacite: (o) => (opaciteFond = o),
            toast: (texte) => toast(texte), // interface.js
            // Paliers de la légende affichée : ceux du module qui la dessine (comparaison, bureaux),
            // sinon ceux de la carte (décision du propriétaire du 06/11/2026, audit global D1)
            paliers: {
              modifiables: () => sourcePaliers().modifiables(),
              seuils: () => sourcePaliers().seuils(),
              calcules: () => sourcePaliers().calcules(),
              unite: () => sourcePaliers().unite?.(),
              decalage: () => sourcePaliers().decalage?.(),
              appliquer: (s) => {
                sourcePaliers().appliquer(s);
                colorerCarte();
                afficherLegende();
                return bureauxCharge && sansPanne(bureauxCharge.actualiser()); // l'export attend les bureaux
              },
            },
          }),
        )
        .catch((erreur) => console.warn("Fond de carte et export indisponibles :", erreur));
    });
  });
  carte.on("idle", () => {
    if (!etatPage.carteChargee) return;
    etatCarte("");
    signalerColoration(); // premier rendu terminé, contours nationaux compris
  });
  carte.on("error", (e) => {
    if (!e.sourceId && !e.error?.status) return console.warn(e.error ?? e); // rendu, pas chargement
    signalerColoration();
    panneCarte = true;
    etatCarte("");
    signalerPanne(e.error ?? new Error("erreur de la carte"));
  });
  carte.on("moveend", () => finDeGeste());
  carte.on("mousemove", survoler);
  carte.on("mouseout", fermerInfobulle);
  carte.on("click", async (e) => {
    const code = codeSousPointeur(e.point);
    if (code && agregee()) await sansPanne(selectionnerZone(code));
    else if (code) await sansPanne(selectionnerCommune(code, { depuisTableau: false }));
    // Téléphone : la fiche raccourcit la carte, le lieu touché reste en vue
    if (code && TELEPHONE.matches) {
      carte.resize();
      const p = carte.project(e.lngLat);
      if (p.y > carte.getContainer().clientHeight - 40 || p.y < 0) carte.easeTo({ center: e.lngLat, duration: animationsReduites() ? 0 : 300 });
    }
  });
  return true;
}

const couchesSensibles = () =>
  (agregee() ? [sourceEchelle(etatPage.etat.echelle)] : ["france", ...etatPage.charges.map((d) => `dep-${d}`)]).flatMap((s) => [`${s}-couleur`, ...MOTIFS.map((m) => `${s}-${m}`)]).filter((id) => carte.getLayer(id));

function fermerInfobulle() {
  infobulle?.remove();
  marquerSurvol(null);
  etatPage.dernierSurvol = null;
}

// Contour clair autour de l'entité survolée (décor ; l'infobulle donne les chiffres)
let survolMarque = null;
function marquerSurvol(code) {
  if (!carte) return;
  if (survolMarque) for (const [source, id] of survolMarque) if (carte.getSource(source)) carte.setFeatureState({ source, id }, { survol: false });
  survolMarque = null;
  if (!code) return;
  const sources = agregee() ? [sourceEchelle(etatPage.etat.echelle)] : ["france", `dep-${departementDe(code)}`];
  survolMarque = sources.filter((s) => carte.getSource(s)).map((s) => [s, code]);
  for (const [source, id] of survolMarque) carte.setFeatureState({ source, id }, { survol: true });
}

// Commune, ou entité de l'échelle affichée, sous le pointeur
function codeSousPointeur(point) {
  const entites = carte.queryRenderedFeatures(point, { layers: couchesSensibles() });
  if (!agregee()) return communeSousPointeur(entites);
  const code = entites[0]?.properties?.code;
  return typeof code === "string" ? code : null;
}

// Côté de l'infobulle : à droite et sous le pointeur, sauf près d'un bord (elle ne saute pas
// d'un côté à l'autre à chaque mouvement)
function placerInfobulle(e) {
  const conteneur = carte.getContainer();
  infobulle.options.anchor = `${e.point.y > conteneur.clientHeight - 260 ? "bottom" : "top"}-${e.point.x > conteneur.clientWidth - 320 ? "right" : "left"}`;
  return infobulle.setLngLat(e.lngLat).addTo(carte);
}

let infobulles = null;
function survoler(e) {
  if (!infobulles || enPreparation || matchMedia("(hover: none)").matches) return; // au doigt : la fiche suffit
  const blocBureau = bureauxCharge?.bloc(e.point);
  if (blocBureau) {
    etatPage.dernierSurvol = null;
    infobulle.setDOMContent(blocBureau);
    return placerInfobulle(e);
  }
  const code = codeSousPointeur(e.point);
  if (!code) {
    fermerInfobulle();
    carte.getCanvas().style.cursor = "";
    return;
  }
  carte.getCanvas().style.cursor = "pointer";
  if (code !== etatPage.dernierSurvol) {
    marquerSurvol(code);
    // Le contenu ne change qu'avec la commune survolée : on ne le reconstruit pas à chaque mouvement.
    // Le nom est celui des résultats (fichier du département), jamais celui du contour.
    etatPage.dernierSurvol = code;
    if (ecartElections()) {
      infobulle.setDOMContent(f5Charge.bloc(code));
      return placerInfobulle(e);
    }
    if (agregee()) {
      infobulle.setDOMContent(infobulles.blocEntite(code));
      return placerInfobulle(e);
    }
    infobulle.setDOMContent(infobulles.blocCommune(code));
    sansPanne(
      resultatsDepartement(tourAffiche(code), departementDe(code)).then(() => {
        if (etatPage.dernierSurvol === code) infobulle.setDOMContent(infobulles.blocCommune(code));
      }),
    );
  }
  placerInfobulle(e);
}

// Tour affiché d'une commune ; « dernier » sans tete.json : 2nd tour s'il a eu lieu
const dernierTourCommune = (code) => (etatPage.tetes ? dernierTour(code, etatPage.tetes) : etatPage.valeurs.t2?.[code] != null ? "t2" : null);
const tourAffiche = (code) =>
  etatPage.etat.tour === "dernier" ? (dernierTourCommune(code) ?? "t1") : etatPage.etat.indicateur === "ecart_participation" ? "t2" : etatPage.etat.tour;

function marquerSelection(code, actif) {
  if (!carte || !carte.getSource("france")) return;
  carte.setFeatureState({ source: "france", id: code }, { selection: actif });
  const dep = departementDe(code);
  if (etatPage.charges.includes(dep)) carte.setFeatureState({ source: `dep-${dep}`, id: code }, { selection: actif });
}

// --- Fin de geste : adresse, détails, tableau, résumé -------------------------------------------

function finDeGeste() {
  if (enPreparation) return void (gesteEnAttente = true);
  if (carte && etatPage.carteChargee) {
    const centre = carte.getCenter();
    etatPage.etat = { ...etatPage.etat, centre: { lat: centre.lat, lon: centre.lng }, zoom: carte.getZoom() };
    if (!agregee()) chargerDetails(); // aux échelles agrégées, aucun contour détaillé
    colorerVisibles();
    // Dès 10,5 : module et données des bureaux préparés avant le zoom 12 où ils apparaissent
    if (bureauxCharge || carte.getZoom() >= 10.5) avecBureaux((b) => b.actualiser());
    majEchelleBureaux();
  }
  // Tant que l'adresse n'est pas lue, la réécrire perdrait ce qu'elle demande (la commune) : un
  // premier mouvement de la carte peut précéder les données de l'élection
  if (etatPage.adresseLue) mettreAJourAdresse();
  if (agregee()) {
    // Le tableau des entités ne suit pas la vue : il n'est refait qu'après un changement
    // d'élection ou d'échelle (departementTableau remis à undefined)
    if (etatPage.departementTableau === undefined) {
      etatPage.departementTableau = null;
      sansPanne(afficherTableau());
    }
    return mettreAJourResume();
  }
  const dep = departementCourant({
    departementSelection: etatPage.etat.commune ? departementDe(etatPage.etat.commune) : null,
    departementChoisi: etatPage.departementChoisi,
    zoom: etatPage.etat.zoom,
    centre: etatPage.etat.centre,
    index: etatPage.index,
  });
  if (dep !== etatPage.departementTableau) {
    etatPage.departementTableau = dep;
    sansPanne(afficherTableau());
    if (dep) annoncer(`Tableau : ${libelleDepartement(dep)}.`, "annonce");
  }
  mettreAJourResume();
}

// Historique (critère 22) : le choix ou l'abandon d'une commune et le changement d'élection
// ajoutent une entrée d'historique, tout le reste remplace l'entrée courante.
let etatEcrit = null; // état de l'entrée d'historique courante
function mettreAJourAdresse() {
  const mode = etatEcrit ? modeHistorique(etatEcrit, etatPage.etat) : "replace";
  history[mode === "push" ? "pushState" : "replaceState"](null, "", serialiserAdresse(etatPage.etat));
  etatEcrit = etatPage.etat;
}

const libelleDepartement = (dep) => (etatPage.departements[dep] ? `${etatPage.departements[dep]} (${dep})` : dep);
const nomTour = (tour) => ({ t1: "1er tour", t2: "2nd tour", dernier: "dernier tour" })[tour];

// Législatives (spec 0013) : textes des municipales, mots remplacés selon le catalogue
const mots = (t) => (etatPage.entree.mots ?? []).reduce((s, [a, b]) => s.replaceAll(a, b), t);
function traduire(racine) {
  for (const w = document.createTreeWalker(racine, 4); etatPage.entree.mots && w.nextNode(); ) w.currentNode.data = mots(w.currentNode.data);
}

function libelleMesure() {
  if (ecartElections()) return f5Charge.libelle();
  if (parBureaux()) return bureauxCharge.libelle();
  const m = mesure();
  const auTour = etatPage.entree.tours.length > 1 ? ` au ${nomTour(m.tour)}` : ""; // un seul tour : rien
  // Circonscription, 2nd tour : nuance de l'élu
  if (m.indicateur === "tete") return etatPage.etat.echelle === "circonscription" && m.tour === "t2" ? "nuance de l'élu" : mots(`liste en tête${auTour}`);
  if (m.indicateur === "candidat_tete") return `${europeennes() ? "liste" : "candidat"} en tête${auTour}`;
  if (m.indicateur === "participation") return `participation${auTour}`;
  if (m.indicateur === "ecart_participation") return "écart de participation entre les deux tours";
  const noms = panneaux(m).map((p) => nomCandidat(m.tour, p));
  return `part ${m.ajouts ? "cumulée " : ""}de ${noms.length > 1 ? `${noms.slice(0, -1).join(", ")} et ` : ""}${noms.at(-1)}${auTour}`;
}

const majuscule = (texte) => `${texte[0].toUpperCase()}${texte.slice(1)}`;

function mettreAJourResume() {
  const { etat, departementTableau } = etatPage;
  const zone = agregee() ? `tous les ${NOM_ECHELLE_PLURIEL[etat.echelle]}` : departementTableau ? libelleDepartement(departementTableau) : "toute la France";
  const selection = etat.commune
    ? ` Commune sélectionnée : ${nomCommune(etat.commune) ?? etat.commune}.`
    : etat.zone
      ? ` ${majuscule(NOM_ECHELLE[etat.echelle])} sélectionné${etat.echelle === "departement" ? "" : "e"} : ${nomEntite(etat.zone)}.`
      : "";
  const { entree } = etatPage;
  // Bureaux dessinés (segment « Bureau de vote » choisi par le zoom) : le résumé le dit
  const vue = el("choix-echelle").value === "bureau" ? { ...etat, echelle: "bureau" } : etat;
  const { titreDocument, sousTitre } = titresPage(entree, vue);
  document.title = mots(titreDocument);
  document.getElementById("sous-titre").textContent = mots(sousTitre);
  const nomCarte = agregee() ? `Carte des ${NOM_ECHELLE_PLURIEL[etat.echelle]}` : "Carte des communes";
  el("carte").setAttribute("aria-label", nomCarte);
  carte?.getCanvas().setAttribute("aria-label", nomCarte);
  el("resume-carte").textContent =
    `${resumeCarte(entree, vue)} Mesure affichée : ${libelleMesure()}. Zone du tableau : ${zone}.${selection} Flèches pour se déplacer, + et − pour zoomer. Les mêmes chiffres sont dans le tableau sous la carte.`;
  afficherFilAriane();
}

// Nom de la commune dans les résultats de l'élection affichée (jamais le nom du contour)
function nomCommune(code) {
  const dep = departementDe(code);
  const municipale = etatPage.cacheDepartements.get(`f4/${dep}`)?.get?.(code);
  if (municipale) return municipale.nom;
  for (const tour of ["t1", "t2"]) {
    const r = etatPage.cacheDepartements.get(`${tour}/${dep}`);
    if (r && r[code]) return r[code].nom;
  }
  return null;
}

// --- Fil d'Ariane (spec 0007) -----------------------------------------------------------------

// Reconstruit le fil d'après l'état de la carte (filAriane, testée) ; les niveaux actifs sont des
// boutons qui passent par les mêmes fonctions que « France entière » et la liste « Département »
function afficherFilAriane() {
  // Le focus sur un bouton du fil survit à sa reconstruction (même libellé, sinon premier bouton)
  const focus = el("fil-ariane").contains(document.activeElement) ? document.activeElement.textContent : null;
  const code = etatPage.etat.commune;
  const niveaux = filAriane({
    commune: code ? { code, libelleResultats: nomCommune(code), libelleIndex: etatPage.indexCommunes?.parCode.get(code)?.libelle ?? null } : null,
    departement: agregee() ? null : (etatPage.departementTableau ?? (code ? departementDe(code) : null)),
    contours: etatPage.index,
    departements: etatPage.departements,
    echelle: etatPage.etat.echelle,
    zone: etatPage.etat.zone,
    nomZone: etatPage.etat.zone && nomEntite(etatPage.etat.zone),
  });
  el("fil-ariane").replaceChildren(
    ...niveaux.map((n) => {
      const item = document.createElement("li");
      const texte = n.precision ? `${n.libelle} (${n.precision})` : n.libelle;
      // Niveau abrégé faute de place (grand écran) : le libellé entier au survol (audit I5)
      if (n.action) {
        const bouton = Object.assign(document.createElement("button"), { type: "button", textContent: texte, title: texte });
        bouton.addEventListener("click", () => sansPanne(agirFilAriane(n.action)));
        item.appendChild(bouton);
      } else {
        const span = Object.assign(document.createElement("span"), { textContent: texte, title: texte });
        if (n.courant) span.setAttribute("aria-current", "location");
        item.appendChild(span);
      }
      return item;
    }),
  );
  if (focus != null) {
    const boutons = [...el("fil-ariane").querySelectorAll("button")];
    (boutons.find((b) => b.textContent === focus) ?? boutons[0] ?? el("titre-tableau")).focus();
  }
}

// « France » et un département referment la commune choisie, puis agissent comme le bouton
// « France entière » ou la liste « Département ». Le focus ne reste jamais sur un bouton retiré.
async function agirFilAriane(action) {
  const cible = cibleRetourFocus({ origine: null, cause: "fil", ligneExiste: false, focusDansPanneau: el("fil-ariane").contains(document.activeElement) || el("selection").contains(document.activeElement) });
  if (action.type === "france") {
    if (etatPage.etat.commune || etatPage.etat.zone) await deselectionnerCommune({ cause: "fil" });
    allerFrance();
  } else if (action.type === "region") {
    // La région passe à l'échelle de la région, avec elle choisie (spec 0008, décision 8)
    await changerEchelle("region", { zone: action.region });
  } else {
    el("choix-departement").value = action.departement;
    choisirDepartement(action.departement);
  }
  // Le niveau activé devient courant (sans bouton) : le focus va au dernier bouton du fil, le plus
  // proche de lui, sinon au titre du tableau
  if (cible === "fil") ([...el("fil-ariane").querySelectorAll("button")].at(-1) ?? el("titre-tableau")).focus();
}

// --- Légende et bandeau -----------------------------------------------------------------------

// Seuils au dixième de point (parts d'un candidat) ou entiers (participation et son évolution,
// paliers ronds) : un seuil entier s'écrit sans virgule
const formaterSeuil = (s) => {
  const ronds = ["participation", "ecart_participation"].includes(mesure().indicateur);
  const texte = moins(ronds && Number.isInteger(s) ? String(s) : s.toFixed(1).replace(".", ","));
  return mesure().indicateur === "ecart_participation" ? `${s > 0 ? "+" : ""}${texte} point${Math.abs(s) >= 2 ? "s" : ""}` : `${texte} %`;
};

// Liste en tête (municipales) : une entrée par catégorie et par état, communes et inscrits du
// tour retenu, jamais de voix (spec 0006, critères 7 et 13)
const LIBELLES_ETATS = {
  sans_nuance: "Communes sans nuance attribuée : le ministère n'attribue pas de nuance dans ces communes",
  egalite: "Listes à égalité de voix en tête, de catégories différentes (traits)",
  pas_de_2nd_tour: "Pas de 2nd tour : sièges attribués dès le 1er tour, selon le ministère de l'Intérieur (points)",
  non_traitee: "Polynésie française : résultats non traités par le site (hachures ; inscrits du 1er tour)",
  sans_resultat: "Aucun résultat sous ce code dans les fichiers du ministère (hachures)",
};
const PASTILLES = { egalite: "egalite", pas_de_2nd_tour: "points", non_traitee: "hachures", sans_resultat: "hachures" };

function pastille(couleur, motif) {
  const p = document.createElement("span");
  p.className = motif ? `pastille ${motif}` : "pastille";
  if (couleur) p.style.backgroundColor = couleur;
  p.setAttribute("aria-hidden", "true");
  return p;
}

const nombreCommunes = (n) => `${fmt(n)} commune${n > 1 ? "s" : ""}`;

function afficherLegendeTete() {
  const elements = elementsLegendeMunicipales(donneesMunicipales(), etatPage.etat);
  el("legende-formule").textContent =
    `${majuscule(libelleMesure())} : catégorie de la nuance attribuée par le ministère à la liste qui a le plus de voix dans la commune. Entre parenthèses : communes, dont celles à liste unique, et inscrits de ces communes, pas des voix.`;
  el("legende-classes").replaceChildren(
    ...elements.map((e) => {
      const li = document.createElement("li");
      const couleur = e.couleur ?? (e.cle === "sans_nuance" ? PALETTE.sans_nuance : null);
      const dont = e.dontListeUnique ? `, dont ${fmt(e.dontListeUnique)} à liste unique` : "";
      const inscrits = e.inscrits == null ? "" : ` ; ${fmt(e.inscrits)} inscrits`;
      li.append(pastille(couleur, PASTILLES[e.cle]), ` ${e.libelle ?? LIBELLES_ETATS[e.cle]} (${nombreCommunes(e.communes)}${dont}${inscrits})`);
      if (e.nuances) {
        const detail = document.createElement("span");
        detail.className = "aide nuances-legende";
        const origine = e.origine === "site" ? "regroupement du site" : "bloc du ministère";
        detail.textContent = ` ${e.nuances.map((n) => `${n.libelle} (${n.code})`).join(", ")} (${origine}).`;
        li.appendChild(detail);
      }
      return li;
    }),
  );
  // Accueil (audit M16) : le gris couvre presque toute la carte, pas les électeurs
  const gris = elements.find((e) => e.cle === "sans_nuance");
  const inscrits = elements.reduce((s, e) => s + (e.inscrits ?? 0), 0);
  const part = gris?.inscrits && inscrits ? (gris.inscrits * 100) / inscrits : null;
  const accueil = municipales() && part != null ? `Les ${nombreCommunes(gris.communes)} où le ministère n'attribue pas de nuance (en gris) réunissent ${part < 1 ? "moins de 1" : Math.round(part)} % des inscrits de la carte. ` : "";
  // Légende compacte (spec 0017, critère 12) : aucune phrase sous les couleurs ; le sens de la
  // couleur, la part des communes grises, l'origine des regroupements et le millésime des
  // contours vont dans « En savoir plus »
  el("legende-sens").textContent = "";
  el("legende-aide").textContent =
    `${accueil}La couleur dit la catégorie de la liste en tête, pas l'écart de voix ni la population. Regroupement des nuances : blocs de la circulaire du ministère de l'Intérieur du 2 février 2026, sauf La France insoumise, classée à gauche par ce site (la circulaire la place en extrême gauche). ${texteMillesimeContours(etatPage.entree)}.`;
  traduire(el("legende"));
}

// Aide de la légende des communes : le texte de la page, gardé pour le retour à cette échelle
const AIDE_LEGENDE_COMMUNES = el("legende-aide").textContent;

// Texte d'une classe de la légende (bornes au dixième ; écart : la classe qui commence à 0 ne
// contient que des hausses, l'écart nul ayant sa propre entrée)
function texteClasse(e, seuils, m) {
  if (!seuils.length) return "toutes les valeurs positives (une seule classe)";
  const ecartDepuisZero = (s) => m.indicateur === "ecart_participation" && s === 0;
  if (e.classe === 0) return `moins de ${formaterSeuil(seuils[0])}`;
  if (e.classe === seuils.length) {
    const s = seuils[e.classe - 1];
    return ecartDepuisZero(s) ? `plus de ${formaterSeuil(s)}` : `${formaterSeuil(s)} ou plus`;
  }
  return `${ecartDepuisZero(seuils[e.classe - 1]) ? "plus de" : "de"} ${formaterSeuil(seuils[e.classe - 1])} à moins de ${formaterSeuil(seuils[e.classe])}`;
}

const LIBELLES_ETATS_EURO = {
  zero_exprime: "Hachures : non calculable, 0 exprimé",
  aucun_votant: "Hachures : aucun votant publié",
  sans_resultat: "Hachures : aucun résultat dans la source",
};

// Légende du candidat en tête : un candidat par ligne (ceux qui sont en tête quelque part), puis
// égalités et hachures ; nombre de communes dessinées entre parenthèses, jamais des voix
function afficherLegendeCandidatTete() {
  const tour = etatPage.etat.tour;
  const comptes = new Map();
  let egalites = 0;
  let manquantes = 0;
  for (const code of etatPage.codesContours) {
    const r = enTete(code);
    if (r.etat === "valeur") comptes.set(r.panneau, (comptes.get(r.panneau) ?? 0) + 1);
    else if (r.etat === "egalite") egalites += 1;
    else manquantes += 1;
  }
  const seuils = intensiteTete(0, etatPage.candidats[tour].length).seuils;
  const paliers = `moins de ${seuils[0]} %, ${seuils[0]} à ${seuils[1]} %, ${seuils[1]} à ${seuils[2]} %, ${seuils[2]} % et plus`;
  const qui = europeennes() ? "la liste" : "le candidat";
  el("legende-formule").textContent = `${majuscule(libelleMesure())} : ${qui} qui a le plus de voix dans la commune ; l'intensité de sa couleur dit sa part des exprimés (${paliers}). Base du pourcentage : exprimés. Entre parenthèses : nombre de communes, pas des voix.`;
  // Rapport de force : chaque candidat avec ses quatre intensités, de la plus faible à la plus nette
  const lignes = [...comptes].sort((a, b) => b[1] - a[1]).map(([panneau, n]) => {
    const li = document.createElement("li");
    const nuances = Object.assign(document.createElement("span"), { className: "pastilles" });
    nuances.setAttribute("aria-hidden", "true");
    for (let classe = 0; classe < 4; classe++) nuances.append(pastille(teinteIntensite(teinteCandidat(tour, panneau), classe)));
    li.append(nuances, ` ${nomCandidat(tour, panneau)} (${nombreCommunes(n)})`);
    return li;
  });
  if (egalites) lignes.push(Object.assign(document.createElement("li"), {}));
  if (egalites) lignes.at(-1).append(pastille(null, "egalite"), ` Égalité de voix en tête (traits) (${nombreCommunes(egalites)})`);
  const li = document.createElement("li");
  li.append(pastille(null, "hachures"), ` Hachures : aucune valeur calculable (${nombreCommunes(manquantes)})`);
  lignes.push(li);
  el("legende-classes").replaceChildren(...lignes);
  const teintes = europeennes() ? " Teinte : celle du candidat 2022 du même parti, sinon libre ou grise." : "";
  el("legende-sens").textContent = `Couleur : ${qui} en tête. Plus elle est soutenue, plus sa part est forte (${paliers} des exprimés). Elle ne dit pas la population de la commune.${teintes}`;
}

// Titre de la légende en clair (revue novice du 30/10/2026) : ce que montre la carte et sur quelle
// base ; la formule complète est dans « En savoir plus »
function afficherLegende() {
  // Au zoom des bureaux (part, candidat ou liste en tête) : légende des bureaux (module des bureaux)
  const desBureaux = Boolean(bureauxCharge?.legendeDesBureaux());
  if (desBureaux) bureauxCharge.legende();
  else afficherLegendeMesure();
  const base = el("legende-formule").textContent.match(/Base(?: du pourcentage)? : ([^.]+)/)?.[1];
  const titre = `${majuscule(libelleMesure())}${agregee() ? `, par ${NOM_ECHELLE[etatPage.etat.echelle]}` : desBureaux ? ", par bureau de vote" : ""}`;
  el("legende-titre").replaceChildren(
    Object.assign(document.createElement("strong"), { textContent: titre }),
    ...(base ? [Object.assign(document.createElement("span"), { className: "legende-base", textContent: `Base : ${base}` })] : []),
  );
}

function afficherLegendeMesure() {
  if (ecartElections()) {
    f5Charge.legende();
    // Bureaux de la commune choisie (ADR 0012) : leurs motifs à eux, après ceux des communes
    for (const [couleur, motif, texte] of bureauxCharge?.legendeEcartBureaux() ?? []) {
      const li = el("legende-classes").appendChild(document.createElement("li"));
      li.append(pastille(couleur, motif), ` ${texte}`);
    }
    return;
  }
  if (agregee()) return echellesCharge?.legende(); // sans module (premier chargement en cours) : refaite après
  if (parBureaux()) return bureauxCharge.legende();
  el("legende-aide").textContent = AIDE_LEGENDE_COMMUNES;
  if (mesure().indicateur === "tete") return afficherLegendeTete();
  if (candidatTete()) return afficherLegendeCandidatTete();
  const m = mesure();
  const seuils = seuilsMesure();
  const couleurs = couleursMesure();
  // Municipales : les communes sans 2nd tour ont leur motif (points), hors des classes
  const muni = municipales() ? donneesMunicipales() : null;
  const sans2nd = muni ? etatPage.codesContours.filter((c) => etatCommune(c, etatPage.etat, muni).etat === "pas_de_2nd_tour") : [];
  const exclues = new Set(sans2nd);
  const elements = europeennes()
    ? elementsLegendeZero(
        etatPage.codesContours.map((code) => ({ code, etat: etatEuro(code), valeur: valeurCommune(code) })),
        seuils,
        couleurs,
      ).map((e) => ({ ...e, communes: e.entites, manquant: Boolean(e.etat) }))
    : elementsLegendeMesure(m, etatPage.codesContours.filter((c) => !exclues.has(c)).map(valeurCommune), seuils, couleurs);
  if (sans2nd.length) elements.push({ points: true, communes: sans2nd.length });
  const description = descriptionMesure(m);
  el("legende-formule").textContent = `${majuscule(libelleMesure())} : ${description.formule}. Base du pourcentage : ${description.base}.`;
  const liste = el("legende-classes");
  liste.replaceChildren();
  for (const e of elements) {
    const li = document.createElement("li");
    const pastille = document.createElement("span");
    pastille.className = e.manquant ? "pastille hachures" : e.points ? "pastille points" : "pastille";
    if (!e.manquant && !e.points) pastille.style.backgroundColor = e.couleur;
    pastille.setAttribute("aria-hidden", "true");
    li.appendChild(pastille);
    let texte;
    if (e.points) texte = LIBELLES_ETATS.pas_de_2nd_tour;
    else if (e.manquant) texte = LIBELLES_ETATS_EURO[e.etat] ?? "Hachures : aucune valeur calculable (aucun inscrit, aucun exprimé, ou aucun résultat dans la source)";
    else if (e.libelle) texte = e.libelle; // « 0 voix »
    else if (e.neutre) texte = "aucun changement : même participation aux deux tours (écart nul)";
    else texte = texteClasse(e, seuils, m);
    li.append(` ${texte} (${fmt(e.communes)} commune${e.communes > 1 ? "s" : ""})`);
    liste.appendChild(li);
  }
  el("legende-sens").textContent =
    m.indicateur === "ecart_participation"
      ? "Orange : la participation a baissé entre les deux tours ; bleu : elle a augmenté ; gris clair : elle est restée la même."
      : europeennes() && m.indicateur === "part_candidat"
        ? `${etatPage.teintePart ? "Couleur de la famille politique des listes, d'après leur nuance (ministère) : rose pour la gauche au sens large, bleu pour la droite au sens large. " : ""}Plus la couleur est soutenue, plus la valeur est élevée ; presque blanc : valeur faible ; violet : 0 voix pour ${m.ajouts ? "ces listes" : "cette liste"} ; hachures : aucune valeur calculable.`
        : "Plus la couleur est soutenue, plus la valeur est élevée ; presque blanc : valeur faible.";
}

function decrireSansResultat(liste) {
  const groupes = { 984: "Terres australes", 986: "Wallis-et-Futuna (résultats publiés en une seule ligne, dans le tableau du département 986)", 989: "Clipperton" };
  const parGroupe = new Map();
  for (const code of liste) {
    const nom = groupes[departementDe(code)] ?? "autres communes";
    parGroupe.set(nom, (parGroupe.get(nom) ?? 0) + 1);
  }
  return [...parGroupe].map(([nom, n]) => `${nom} : ${fmt(n)}`).join(" ; ");
}

function afficherBandeau() {
  el("titre-bandeau").textContent = { departement: "Départements comptés", region: "Régions comptées", circonscription: "Circonscriptions comptées" }[etatPage.etat.echelle] ?? "Communes comptées";
  if (agregee()) {
    const { texte } = bandeauEchelle(etatPage.echelles.appariement[etatPage.etat.echelle], etatPage.etat.echelle);
    el("bandeau-liste").replaceChildren(Object.assign(document.createElement("li"), { textContent: texte }));
    return;
  }
  if (municipales()) {
    const a = etatPage.appariement;
    const lignes = [
      `${fmt(a.cartographiees.communes)} communes avec résultat sur la carte (${fmt(a.cartographiees.inscrits)} inscrits au 1er tour).`,
      `${fmt(a.non_traitees.communes)} communes de Polynésie française (${fmt(a.non_traitees.inscrits)} inscrits au 1er tour) : résultats non traités par le site, hachurées.`,
      `${fmt(a.contours_sans_resultat.communes)} contours sans ligne de résultat dans les fichiers du ministère, hachurés.`,
    ];
    el("bandeau-liste").replaceChildren(...lignes.map((texte) => Object.assign(document.createElement("li"), { textContent: texte })));
    return;
  }
  const tour = mesure().tour ?? "t2";
  const b = construireBandeau(etatPage.appariement, etatPage.valeurs, mesure());
  const a = etatPage.appariement[tour];
  const pluriel = (n, mot) => `${fmt(n)} ${mot}${n > 1 ? "s" : ""}`;
  const lignes = [
    `${pluriel(b.cartographiees.communes, "commune")} avec résultat sur la carte (${fmt(b.cartographiees.inscrits)} inscrits).`,
    `${pluriel(b.sansContour.communes, "commune")} sans contour (${fmt(b.sansContour.inscrits)} inscrits), dans le tableau de leur département.`,
    `${fmt(b.horsCarte.communes)} hors de la carte (${fmt(b.horsCarte.inscrits)} inscrits) : Français de l'étranger (${fmt(a.hors_carte.categories.francais_etranger.communes)}) et Wallis-et-Futuna (${fmt(a.hors_carte.categories.wallis_futuna.communes)}), dans le tableau de leur département.`,
    ecartElections() ? f5Charge.manquantes() : parBureaux() ? bureauxCharge.manquantes() : `${pluriel(b.donneesManquantes.communes, "commune")} de la carte sans valeur calculable, hachurée${b.donneesManquantes.communes > 1 ? "s" : ""} (${fmt(b.donneesManquantes.inscrits)} inscrits).`,
    `${pluriel(b.contoursSansResultat.communes, "contour")} sans ligne de résultat dans la source, hachurés (${decrireSansResultat(a.contours_sans_resultat.liste)}).`,
    `${pluriel(b.petitesBases.communes, "commune")} de la carte à petite base (moins de 50 ${mesure().indicateur === "part_candidat" ? "exprimés" : "inscrits"}) : leur pourcentage varie fortement pour quelques électeurs.`,
  ];
  el("bandeau-liste").replaceChildren(...lignes.map((texte) => Object.assign(document.createElement("li"), { textContent: texte })));
}

// --- Panneau de la commune sélectionnée ---------------------------------------------------------

// Panneau d'un département ou d'une région (contenuPanneauEntite, testée), à la place de la fiche
// Valeur de la mesure dans le panneau : étiquette, valeur en grand (maquette, écran 2), base et
// effectifs ; la phrase reste entière pour un lecteur d'écran
function ecrireValeur(debut, valeur, suite) {
  const fort = Object.assign(document.createElement("strong"), { className: "valeur-grande", textContent: valeur });
  el("selection-indicateur").classList.remove("bloc-resultat");
  el("selection-indicateur").style.removeProperty("--teinte");
  el("selection-indicateur").replaceChildren(Object.assign(document.createElement("span"), { textContent: debut }), fort, suite);
}

// Fiche du panneau (spec 0025) : une seule présentation, celle de presentation_resultats.js, à
// toutes les échelles ; fiche d'une commune composée par presentation_commune.js, chargé au
// premier choix (hors première vue)
const moduleFiche = () => import("./presentation_commune.js?v=a98af946ce");
// couleurCumul : la plus soutenue de la carte, comme la part cumulée d'un bureau
const contexteFiche = () => ({ etatPage, el, fmt, mots, majuscule, nomTour, nomCandidat, teinteCandidat, mesure, couleurCumul: couleursMesure().at(-1) });
function viderFichePanneau() {
  el("titre-resultats").textContent = "Sur la carte";
  el("fiche-participation").replaceChildren();
  el("fiche-lignes").replaceChildren();
}
const ficheCommuneCandidats = (...a) => moduleFiche().then((m) => m.ficheCommuneCandidats(contexteFiche(), ...a));
const ficheCommuneListes = (...a) => moduleFiche().then((m) => m.ficheCommuneListes(contexteFiche(), ...a));

async function afficherSelection() {
  const { etat } = etatPage;
  const zone = el("selection");
  el("selection-surtitre").textContent = ""; // écrit plus bas selon la commune ou l'entité
  // La teinte du bloc de résultat ne survit jamais à un autre contenu (message, autre mesure)
  el("selection-synthese").replaceChildren();
  el("selection-indicateur").classList.remove("bloc-resultat");
  el("selection-indicateur").style.removeProperty("--teinte");
  viderFichePanneau();
  if (ecartElections() || agregee()) el("selection-bureaux").hidden = el("bureaux-message").hidden = true;
  if (ecartElections() && (etat.commune || etat.zone)) return f5Charge.selection();
  if (agregee()) {
    ficheDemandee = null; // une fiche de commune encore en chargement ne s'affiche pas
    return chargerAppariement().then(() => echellesCharge.selection());
  }
  if (etat.commune) avecBureaux((b) => Promise.all([b.tableau(), b.choix(), b.actualiser(), b.limites()]));
  if (!etat.commune) {
    zone.hidden = true;
    ficheDemandee = null;
    return;
  }
  sansPanne(afficherFicheDansPanneau(etat.commune));
  if (municipales()) return afficherSelectionMunicipales();
  // Présidentielle
  const dep = departementDe(etat.commune);
  const { tour } = etat;
  const autreTour = tour === "t1" ? "t2" : "t1";
  // Un seul tour aux européennes : aucun fichier de l'autre tour n'est demandé
  const [resultats, autre] = await Promise.all([resultatsDepartement(tour, dep), etatPage.entree.tours.includes(autreTour) && resultatsDepartement(autreTour, dep)]);
  if (etatPage.etat.commune !== etat.commune) return; // une autre commune a été choisie entre-temps
  const nom = resultats?.[etat.commune]?.nom ?? autre?.[etat.commune]?.nom ?? etat.commune;
  const unTour = etatPage.entree.tours.length === 1; // européennes : pas de numéro de tour
  el("titre-selection").textContent = unTour || soldeBureaux() ? nom : `${nom} : ${nomTour(tour)}`; // le solde compare les deux tours
  // La valeur de l'indicateur affiché sur la carte, écart compris, avec sa base et ses effectifs
  const indicateur = contenuCommune({ code: etat.commune, nom, t1: etatPage.valeurs.t1?.[etat.commune] ?? null, t2: etatPage.valeurs.t2?.[etat.commune] ?? null }, mesure());
  const s = soldeBureaux() && bureauxCharge.valeurCommune(etat.commune);
  if (candidatTete()) {
    const e = enTete(etat.commune);
    ecrireValeur(`${majuscule(libelleMesure())} : `, e.etat === "valeur" ? nomCandidat(tour, e.panneau) : e.etat === "egalite" ? "égalité" : "non calculable", e.etat === "valeur" ? `${formaterPourcentage(e.part)} des exprimés (${fmt(e.voix)} voix).` : texteEnTete(e, tour));
    el("selection-surtitre").textContent = `${etat.commune}, ${libelleDepartement(dep)}`;
  }
  const valeurTexte = s ? s.texte : indicateur.valeur == null ? "non calculable" : indicateur.valeurTexte;
  if (!candidatTete()) ecrireValeur(`${majuscule(libelleMesure())} : `, valeurTexte, s ? "Chiffres de la commune (ministère), sélection du panneau de gauche." : `${indicateur.valeur == null ? "" : `(base : ${indicateur.base}), `}${indicateur.effectifs}.`);
  if (s) avecBureaux((b) => b.soldeCommune(etat.commune));
  el("selection-surtitre").textContent = `${etat.commune}, ${libelleDepartement(dep)}`;
  const mentions = el("selection-mentions");
  mentions.replaceChildren();
  const resultat = resultats?.[etat.commune];
  const enBloc = (etatPage.appariement[tour]?.hors_carte?.categories?.ensemble_du_territoire?.liste ?? []).some((x) => x.code === dep);
  if (!resultat && enBloc) {
    el("selection-participation").textContent = `Résultat publié seulement pour l'ensemble du territoire : voir l'échelle du département.`;
  } else if (!resultat && dep === "986") {
    el("selection-participation").textContent =
      "Wallis-et-Futuna : le ministère publie une seule ligne de résultats pour les trois circonscriptions (code 98601), dans le tableau du département 986.";
  } else if (!resultat) {
    el("selection-participation").textContent = `La source ne donne aucun résultat au ${nomTour(tour)} pour cette commune.`;
  } else {
    const p = contenuPanneau({ code: etat.commune, nom, resultat, annee: etatPage.entree.dates.t1.slice(0, 4) });
    // Participation et résultats : la fiche commune à toutes les échelles (spec 0025)
    el("selection-participation").textContent = ""; // aucun votant publié : dit par le bloc de participation
    for (const m of p.mentions) mentions.appendChild(Object.assign(document.createElement("li"), { textContent: m }));
    sansPanne(ficheCommuneCandidats(etat.commune, resultat, tour, dep));
  }
  zone.hidden = false;
}

// Commune des municipales : tour retenu, liste en tête (nuance, catégorie, voix, part),
// participation et mentions (contenuPanneauMunicipales, testée)
async function afficherSelectionMunicipales() {
  const { etat } = etatPage;
  const code = etat.commune;
  const dep = departementDe(code);
  const entree = etatPage.entree;
  await Promise.all([resultatsDepartement("t1", dep), assurerCommunes()]);
  if (etatPage.etat.commune !== code || etatPage.entree !== entree) return; // changées entre-temps
  const commune = etatPage.cacheDepartements.get(`f4/${dep}`)?.get(code) ?? null;
  const zone = el("selection");
  el("selection-mentions").replaceChildren();
  const etatSurCarte = etatCommune(code, etat, donneesMunicipales());
  if (!commune) {
    el("titre-selection").textContent = code;
    el("selection-indicateur").textContent = texteInfobulleMunicipales({ code, nom: null, etat: etatSurCarte.etat, vue: etat, commune: null, nuances: etatPage.nuances, dates: etatPage.entree.dates });
    el("selection-participation").textContent = "";
    zone.hidden = false;
    return;
  }
  const p = contenuPanneauMunicipales(commune, etat, etatPage.nuances, etatPage.entree.dates);
  // Titre : le nom seul ; l'élection et le tour au-dessus, avec le département (spec 0017, critère 17)
  el("selection-surtitre").textContent = p.tete ? `${etatPage.entree.libelle}, ${p.tourTexte} (${libelleDepartement(dep)})` : `${code}, ${libelleDepartement(dep)}`;
  el("titre-selection").textContent = mots(p.titre);
  // Aucune voix exprimée à ce tour : personne n'est en tête, la mention le dit (pas de bloc à 0 voix)
  const exprimes = commune[p.tour]?.exprimes;
  const t = exprimes > 0 ? p.tete : null;
  if (p.tete && soldeBureaux()) {
    // Report de voix probable : étapes et résultat dans l'exploration, pas la liste en tête d'un
    // seul tour qui contredirait la carte
    el("selection-indicateur").textContent = mots(`Report de voix probable entre les deux tours à ${p.titre} : ses étapes et son résultat sont dans l'exploration.`);
    avecBureaux((b) => b.soldeCommune(code));
  } else if (p.tete) {
    // Bloc coloré et synthèse : module chargé au premier choix d'une commune (hors première vue)
    const fiche = await import("./resultat_carte.js?v=a98af946ce").catch((erreur) => (console.error(erreur), null));
    if (etatPage.etat.commune !== code || etatPage.entree !== entree) return; // choix changé entre-temps
    const ctx = { etatPage, el, fmt, mots, majuscule, PALETTE, formaterPourcentage, contenuPanneauMunicipales };
    if (!t) el("selection-indicateur").textContent = mots("Aucune liste en tête : aucune voix exprimée à ce tour.");
    else if (fiche) fiche.afficherBlocResultat(ctx, p);
    // Module indisponible (réseau) : la phrase simple, jamais une fiche vide
    else el("selection-indicateur").textContent = mots(`Liste en tête : ${t.libelle}, ${t.partTexte} des exprimés, ${fmt(t.voix)} voix.`);
    fiche?.afficherSynthese(ctx, commune, p);
  } else el("selection-indicateur").textContent = mots(p.message);
  el("selection-participation").textContent = ""; // participation : bloc de la fiche (spec 0025)
  // Participation et son évolution : la valeur de la carte, comme pour les autres élections ; la
  // liste en tête passe à la ligne suivante. Valeur absente : le texte qui en dit la cause reste
  const v = ["participation", "ecart_participation"].includes(mesure().indicateur) && contenuCommune({ code, nom: p.titre, t1: etatPage.valeurs.t1?.[code] ?? null, t2: etatPage.valeurs.t2?.[code] ?? null }, mesure());
  if (v && v.valeur != null) {
    if (t) el("selection-participation").textContent = mots(`Liste en tête : ${t.libelle} (${t.nuance ? t.nuanceLibelle ?? t.nuance : "sans nuance attribuée"}), ${t.partTexte} des exprimés.`);
    ecrireValeur(`${majuscule(libelleMesure())} : `, v.valeurTexte, `(base : ${v.base}), ${v.effectifs}.`);
  }
  // Part d'une liste : la valeur de la carte pour la commune choisie (chiffres du ministère)
  if (partListe() && bureauxCharge) {
    const v = await bureauxCharge.valeurPanneau(code);
    if (etatPage.etat.commune !== code || etatPage.entree !== entree) return; // choix changé entre-temps
    ecrireValeur(`${majuscule(libelleMesure())} : `, v.texte, v.note);
  }
  for (const m of p.mentions) el("selection-mentions").appendChild(Object.assign(document.createElement("li"), { textContent: mots(m) }));
  zone.hidden = false;
  await ficheCommuneListes(code, commune, p, dep);
}

// --- Fiche de la commune dans le panneau (spec 0007) ---------------------------------------------

// Scripts de la fiche (scripts classiques, comme dans commune.html), insérés au premier choix d'une
// commune ; un échec n'est pas gardé en mémoire : le choix suivant réessaie ce script seul
const scriptsFiche = new Map(); // adresse -> promesse de chargement
function chargerScript(src) {
  if (!scriptsFiche.has(src)) {
    const promesse = new Promise((resoudre, rejeter) => {
      const script = Object.assign(document.createElement("script"), { src });
      script.addEventListener("load", resoudre);
      script.addEventListener("error", () => {
        script.remove();
        scriptsFiche.delete(src);
        rejeter(new Error(`${src} n'a pas pu être chargé`));
      });
      document.head.appendChild(script);
    });
    scriptsFiche.set(src, promesse);
  }
  return scriptsFiche.get(src);
}

// F5 (spec 0010) : écart avec une autre élection, code chargé au premier choix de la mesure
const ecartElections = (etat = etatPage.etat) => etat.indicateur === "ecart_elections";
let f5 = null;
let f5Charge = null; // module de la page F5, une fois chargé
function chargerF5() {
  const ctx = { carte: () => carte, etatPage, pastille, boutonCommune, construireEntetes, celluleValeur, nomCommune, nomEntite, codesContours, codesEchelle, sourceEchelle, assurerCommunes, resultatsDepartement, obtenirIndex, chargerAppariement, majuscule, changerMesure };
  f5 ??= chargerScript("carte_f5.js?v=a98af946ce").then(() => import("./carte_f5_page.js?v=a98af946ce")).then((m) => (f5Charge = m.installer(ctx)));
  f5.catch(() => (f5 = null));
  return f5;
}

// Bureaux de vote (spec 0011) : code chargé au premier zoom sur les bureaux ou au premier solde
const soldeBureaux = (etat = etatPage.etat) => ["solde_apparent", "taux_maintien"].includes(etat.indicateur);
// Mesures calculées par le module des bureaux, communes comprises : solde et part d'une liste
const partListe = (etat = etatPage.etat) => etat.indicateur === "part_liste";
const parBureaux = (etat = etatPage.etat) => soldeBureaux(etat) || partListe(etat);
let bureaux = null;
let bureauxCharge = null;
function chargerBureaux() {
  const ctx = { carte: () => carte, etatPage, pastille, nomCommune, resultatsDepartement, departementDe, codesContours, chargerParticipation, chargerCandidat, mesure, seuilsMesure, couleursMesure, libelleMesure, teinteCandidat, nomCandidat, afficherLegende, opaciteCouleurs, chargerF5, changerMesure };
  bureaux ??= chargerScript("carte_bureaux.js?v=a98af946ce").then(() => import("./carte_bureaux_page.js?v=a98af946ce")).then((m) => (bureauxCharge = m.installer(ctx)));
  bureaux.catch(() => (bureaux = null));
  return bureaux;
}
const avecBureaux = (f) => etatPage.entree.echelles?.bureau && sansPanne(chargerBureaux().then(f));

const chargerModuleFiche = () => chargerScript("fiche_calcul.js?v=a98af946ce").then(() => chargerScript("fiche_affichage.js?v=a98af946ce"));

let ficheDemandee = null; // dernière commune demandée : une réponse arrivée en retard est ignorée
let ficheEnMemoire = null; // {code, entree, donnees} : changer d'élection ne retélécharge rien

// Fiche de la commune choisie, sous le résumé : mêmes fonctions que commune.html (structureFiche,
// afficherFiche). Un contour dont le code n'est pas dans l'index national n'a pas de fiche.
async function afficherFicheDansPanneau(code) {
  const zone = el("fiche-panneau");
  const etatFiche = el("fiche-etat");
  ficheDemandee = code;
  if (ficheEnMemoire?.code !== code) {
    // « Tous les résultats de … » (commune.html?code=…, lienTousResultats) n'est écrit qu'ici,
    // d'après l'index national : seul un code qu'il connaît a une page complète
    el("selection-tous").hidden = true;
    zone.replaceChildren();
    // Région « status » toujours présente : seul son texte change, pour être annoncé
    etatFiche.textContent = "Chargement de la fiche de la commune…";
  }
  try {
    await premiereColoration;
    const [index] = await Promise.all([obtenirIndex(), chargerModuleFiche()]);
    if (ficheDemandee !== code) return;
    afficherFilAriane(); // le libellé de l'index national peut maintenant servir
    const entree = index.parCode.get(code);
    if (!entree) {
      ficheEnMemoire = null;
      zone.replaceChildren();
      etatFiche.textContent = "";
      el("selection-tous").hidden = true;
      return;
    }
    // La page complète existe pour tout code de l'index, même sans résultat à cette élection
    const tous = lienTousResultats(code, entree.libelle);
    if (tous) Object.assign(el("selection-tous"), { href: tous.href, textContent: tous.texte, hidden: false });
    if (ficheEnMemoire?.code !== code) ficheEnMemoire = { code, entree, scrutins: index.scrutins, donnees: await donneesFiche(entree) };
    if (ficheDemandee !== code) return;
    const { scrutins, donnees } = ficheEnMemoire;
    // Panneau de la carte : l'élection affichée seulement ; les autres sont dans la fiche complète
    // (« Tous les résultats de … », commune.html), demande du propriétaire du 30/10/2026
    const arbre = structureFiche(entree, scrutins, donnees, { page: "carte", election: etatPage.entree.id });
    afficherFiche(zone, { ...arbre, blocs: arbre.blocs.filter((b) => b.id === etatPage.entree.id) }, "panneau-fiche", { sansTours: true });
    // Un seul titre de la commune dans le panneau (audit M10) : celui du panneau nomme la fiche
    zone.querySelector(".titre-fiche")?.remove();
    zone.querySelector("article")?.setAttribute("aria-labelledby", "titre-selection");
    etatFiche.textContent = "";
  } catch (erreur) {
    if (ficheDemandee !== code) return;
    console.error(erreur);
    ficheEnMemoire = null;
    zone.replaceChildren(); // aucun bloc partiel montré comme complet
    etatFiche.textContent = "La fiche de la commune n'a pas pu être chargée. Choisissez de nouveau la commune pour réessayer.";
  }
}

// « — » seul est lu de façon peu fiable : le sens est donné aux lecteurs d'écran
function celluleValeur(ligne, texte, valeur) {
  const td = cellule(ligne, texte);
  if (valeur == null) {
    const sens = document.createElement("span");
    sens.className = "visuellement-cache";
    sens.textContent = " non calculable";
    td.appendChild(sens);
  }
  return td;
}

// `depuisTableau` ou `depuisRecherche` : la carte se recentre et le focus va au panneau ; un clic
// sur la carte la laisse en place et garde le focus sur la carte.
async function selectionnerCommune(code, { depuisTableau = false, depuisRecherche = false } = {}) {
  const demandee = depuisTableau || depuisRecherche;
  etatPage.origineSelection = depuisTableau ? "tableau" : depuisRecherche ? "recherche" : "carte";
  const precedente = etatPage.etat.commune;
  if (precedente) marquerSelection(precedente, false);
  etatPage.etat = selectionner(etatPage.etat, code);
  // Municipales : les numéros de listes sont propres à chaque commune, la sélection repart à zéro
  // Législatives : candidat gardé (spec 0024)
  const garder = partListe() && etatPage.entree.id.endsWith("_legi");
  if (municipales() && parBureaux() && code !== precedente) etatPage.etat = { ...etatPage.etat, t1: null, t2: null, circonscription: garder ? etatPage.etat.circonscription : null, candidat: partListe() && !garder ? null : etatPage.etat.candidat };
  marquerSelection(code, true);
  if (municipales() && parBureaux()) bureauxCharge?.choix();
  await afficherSelection();
  if (demandee && carte) await centrerSurCommune(code);
  finDeGeste();
  await afficherTableau(); // la ligne choisie change, même si le département reste le même
  const nom = nomCommune(code) ?? code;
  const detail = `Détail dans le panneau « ${el("titre-selection").textContent} ».`;
  annoncer(
    depuisRecherche && etatPage.sansContour.has(code)
      ? `${nom} n'a pas de contour sur la carte, qui ne bouge pas : ses chiffres sont dans le tableau « ${libelleDepartement(departementDe(code))} », ligne en évidence. ${detail}`
      : `Commune sélectionnée : ${nom}. ${detail}`,
    "annonce",
  );
  if (demandee) el("titre-selection").focus({ preventScroll: true });
}

// Choix d'un département ou d'une région : mêmes règles de focus que pour une commune (spec 0008,
// décision 7) ; l'entité choisie ajoute une entrée d'historique (modeHistorique)
async function selectionnerZone(code, { depuisTableau = false } = {}) {
  etatPage.origineSelection = depuisTableau ? "tableau" : "carte";
  marquerZone(etatPage.etat.zone, false);
  etatPage.etat = { ...etatPage.etat, zone: code };
  marquerZone(code, true);
  await afficherSelection();
  finDeGeste();
  await afficherTableau(); // la ligne choisie change
  annoncer(`${majuscule(NOM_ECHELLE[etatPage.etat.echelle])} sélectionné${etatPage.etat.echelle === "departement" ? "" : "e"} : ${nomEntite(code)}. Détail dans le panneau « ${el("titre-selection").textContent} ».`, "annonce");
  if (depuisTableau) el("titre-selection").focus({ preventScroll: true });
}

// Un centrage dépassé par une demande plus récente (zoom vers les bureaux pendant le chargement
// des contours d'une grande ville) ne recadre pas la carte après coup (audit global du 06/11)
let demandeCentrage = 0;
async function centrerSurCommune(code) {
  const numero = ++demandeCentrage;
  const dep = departementDe(code);
  if (!etatPage.index[dep]) return; // commune sans contour : rien à montrer sur la carte
  if (!etatPage.contoursDepartement.has(dep)) {
    // Un seul département gardé : la mémoire reste bornée quel que soit le parcours du tableau
    const contours = await chargerJson(`${dossierContours()}dep-${dep}.geojson`);
    etatPage.contoursDepartement.clear();
    etatPage.contoursDepartement.set(dep, contours);
  }
  if (numero !== demandeCentrage) return;
  const entite = etatPage.contoursDepartement.get(dep).features.find((f) => f.properties.code === code);
  if (!entite) return;
  const polygones = entite.geometry.type === "Polygon" ? [entite.geometry.coordinates] : entite.geometry.coordinates;
  let [ouest, sud, est, nord] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of polygones.flatMap((p) => p[0])) {
    ouest = Math.min(ouest, lon);
    est = Math.max(est, lon);
    sud = Math.min(sud, lat);
    nord = Math.max(nord, lat);
  }
  // La fiche vient de s'ouvrir : la commune est cadrée dans la place qu'elle laisse (audit I2)
  if (TELEPHONE.matches) carte.resize(); // fiche sous la carte
  carte.setPadding(margesPanneaux());
  carte.fitBounds([[ouest, sud], [est, nord]], { padding: 40, maxZoom: 12, animate: false });
}

// `cause` : « fermer » (bouton ou Échap) rend le focus d'où le choix a été fait ; « fil » ou
// « departement » (liste) le laissent à l'appelant, sauf s'il était dans le panneau qui disparaît
async function deselectionnerCommune({ cause = "fermer" } = {}) {
  const code = etatPage.etat.commune ?? etatPage.etat.zone;
  if (!code) return;
  const zone = el("selection");
  if (etatPage.etat.commune) {
    marquerSelection(code, false);
    etatPage.etat = deselectionner(etatPage.etat);
  } else {
    marquerZone(code, false);
    etatPage.etat = { ...etatPage.etat, zone: null };
  }
  // Le focus revient à un point logique avant que le panneau ne disparaisse
  rendreFocus(cause === "departement" ? "precedent" : cause, code);
  zone.hidden = true;
  annoncer("Sélection fermée.", "annonce");
  // Le tableau est reconstruit : le focus rendu à une ligne passe à la ligne reconstruite
  const ligne = el("tableau").contains(document.activeElement) ? document.activeElement.dataset.code : null;
  finDeGeste();
  await afficherTableau();
  if (ligne) el("tableau").querySelector(`button[data-code="${CSS.escape(ligne)}"]`)?.focus();
}

// Retour du focus à la fermeture du panneau (cibleRetourFocus, testée) ; jamais sur un élément
// masqué : une cible absente (carte sans WebGL, ligne disparue) devient le titre du tableau
function rendreFocus(cause, code) {
  const ligne = el("tableau").querySelector(`button[data-code="${CSS.escape(code)}"]`);
  const cible = cibleRetourFocus({
    origine: etatPage.origineSelection,
    cause,
    ligneExiste: Boolean(ligne) && !el("tableau").hidden,
    focusDansPanneau: el("selection").contains(document.activeElement),
  });
  const elements = { ligne, recherche: el("champ-commune"), carte: carte?.getCanvas(), "titre-tableau": el("titre-tableau") };
  if (cible === "fil") return; // l'appelant place le focus dans le fil d'Ariane
  if (cible) (elements[cible] ?? el("titre-tableau")).focus({ preventScroll: cible === "carte" });
}

// --- Tableau ----------------------------------------------------------------------------------

const AIDE_TABLEAU = "Choisissez un département, une commune sur la carte, ou zoomez sur une région : le tableau donne alors les chiffres de chaque commune du département.";

// Colonnes du tableau ; `cle` : colonne triable (trierLignes). Les en-têtes de la présidentielle
// gardent leurs identifiants (texte de la mesure et du tour).
const COLONNES = {
  presidentielle: [
    { cle: "nom", texte: "Commune" },
    { cle: "inscrits", texte: "Inscrits", id: "entete-inscrits" },
    { cle: "valeur", texte: "Valeur", id: "entete-valeur" },
    { texte: "Remarque" },
  ],
  municipales: [
    { cle: "nom", texte: "Commune" },
    { cle: "inscrits", texte: "Inscrits (tour retenu)" },
    { texte: "Liste en tête" },
    { texte: "Nuance" },
    { cle: "categorieLibelle", texte: "Catégorie" },
    { cle: "voix", texte: "Voix" },
    { cle: "part", texte: "Part (% des exprimés)" },
    { cle: "listes", texte: "Listes" },
    { texte: "Tour" },
    { texte: "Remarque" },
  ],
};

function construireEntetes(colonnes) {
  const ligne = el("tableau").tHead.rows[0];
  ligne.replaceChildren(
    ...colonnes.map((c) => {
      const th = document.createElement("th");
      th.setAttribute("scope", "col");
      if (!c.cle) {
        th.textContent = c.texte;
        return th;
      }
      th.dataset.cle = c.cle;
      const bouton = document.createElement("button");
      bouton.type = "button";
      bouton.textContent = c.texte;
      if (c.id) bouton.id = c.id;
      th.appendChild(bouton);
      return th;
    }),
  );
}

function marquerTri() {
  for (const th of el("tableau").tHead.rows[0].cells) {
    if (th.dataset.cle) th.setAttribute("aria-sort", th.dataset.cle === etatPage.tri.cle ? (etatPage.tri.sens === "asc" ? "ascending" : "descending") : "none");
  }
}

function boutonCommune(ligne, code, nom, choisie) {
  const entete = cellule(ligne, "", true);
  const bouton = document.createElement("button");
  bouton.type = "button";
  bouton.className = "lien";
  bouton.textContent = nom;
  bouton.dataset.code = code;
  if (choisie) {
    ligne.className = "choisie";
    bouton.setAttribute("aria-current", "true");
  }
  entete.appendChild(bouton);
}

async function afficherTableau() {
  if (ecartElections()) return f5Charge.tableau();
  if (agregee()) {
    const e = etatPage.etat.echelle;
    await chargerEchelle(e); // ses chiffres d'abord (retour arrière)
    if (etatPage.etat.echelle === e && etatPage.echelles[e]) await echellesCharge.tableau();
    return;
  }
  const dep = etatPage.departementTableau;
  const table = el("tableau");
  const tete = mesure().indicateur === "tete";
  el("decompte-zone").hidden = true;
  if (!dep) {
    table.hidden = true;
    delete table.dataset.departement;
    el("titre-tableau").textContent = tete ? "Décompte national et tableau du département" : "Tableau du département";
    el("tableau-aide").textContent = AIDE_TABLEAU;
    el("tableau-aide").hidden = false;
    if (tete) {
      afficherDecompteNational();
      traduire(el("decompte-zone"));
    }
    return;
  }
  if (table.dataset.departement !== dep) {
    // Nouveau département : l'ancien tableau n'est plus affiché, même en panne
    table.hidden = true;
    el("titre-tableau").textContent = `Tableau : ${libelleDepartement(dep)}`;
    el("tableau-aide").textContent = "Chargement des chiffres du département…";
    el("tableau-aide").hidden = false;
  }
  // Élection à un tour (européennes) : pas de fichier du 2nd tour à demander
  const [r1, r2] = await Promise.all([resultatsDepartement("t1", dep), etatPage.entree.tours.includes("t2") ? resultatsDepartement("t2", dep) : null]);
  if (etatPage.departementTableau !== dep) return; // un autre geste a changé le département entre-temps
  if (tete) await remplirTableauMunicipales(dep).then(() => traduire(table));
  else remplirTableauValeurs(dep, r1, r2);
  if (etatPage.departementTableau !== dep) return;
  table.dataset.departement = dep;
  // La liste « Département » dit le département du tableau (critère 26), s'il y figure
  if ([...el("choix-departement").options].some((o) => o.value === dep)) el("choix-departement").value = dep;
  el("titre-tableau").textContent = `Tableau : ${libelleDepartement(dep)}`;
  marquerTri();
  table.hidden = false;
  el("tableau-aide").hidden = true;
}

// Présidentielle, et participation ou écart des municipales : une valeur numérique par commune
function remplirTableauValeurs(dep, r1, r2) {
  construireEntetes(COLONNES.presidentielle);
  const communes = { t1: {}, t2: {} };
  for (const [tour, r] of [["t1", r1], ["t2", r2]]) {
    for (const [code, c] of Object.entries(r ?? {})) communes[tour][code] = { ...c, dep };
  }
  const lignes = trierLignes(lignesTableau({ departement: dep, communes, mesure: mesure(), sansContour: [...etatPage.sansContour], aucunVotant: sansVotant().map((x) => x.code) }), etatPage.tri.cle, etatPage.tri.sens);
  // Candidat en tête : nom et part, d'après les voix du fichier du département
  if (candidatTete()) {
    for (const l of lignes) {
      const e = candidatEnTete(communes[etatPage.etat.tour][l.code]);
      l.valeurTexte = texteEnTete(e, etatPage.etat.tour);
      l.valeur = e.part ?? null;
    }
  }
  el("tableau-titre").textContent = `${majuscule(libelleMesure())}, par commune : ${libelleDepartement(dep)} (${lignes.length} communes)`;
  el("entete-valeur").textContent = parBureaux() ? majuscule(libelleMesure()) : enteteTableau(mesure(), mesure().candidat ? nomCandidat(mesure().tour, mesure().candidat) : null);
  el("entete-inscrits").textContent = `Inscrits (${nomTour(["t1", "t2"].includes(mesure().tour) ? mesure().tour : "t2")})`;
  const corps = el("tableau").tBodies[0];
  corps.replaceChildren();
  for (const l of lignes) {
    const ligne = corps.insertRow();
    const choisie = l.code === etatPage.etat.commune;
    boutonCommune(ligne, l.code, l.nom, choisie);
    cellule(ligne, fmt(l.inscrits));
    const s = parBureaux() && bureauxCharge.valeurCommune(l.code);
    celluleValeur(ligne, s ? s.texte : l.valeurTexte, s ? s.valeur : l.valeur);
    const remarques = [choisie ? "commune sélectionnée" : "", l.sansContour ? "sans contour sur la carte" : "", l.petiteBase ? "petite base" : ""].filter(Boolean);
    cellule(ligne, remarques.join(", "));
  }
}

// Municipales, liste en tête : colonnes de la spec 0006 (critère 25), fichiers de la fiche (f4)
async function remplirTableauMunicipales(dep) {
  construireEntetes(COLONNES.municipales);
  const communes = [...(etatPage.cacheDepartements.get(`f4/${dep}`)?.values() ?? [])];
  const polynesie = etatPage.appariement.non_traitees.liste.filter((c) => departementDe(c) === dep);
  // Noms des communes de Polynésie : index national des communes (le site ne lit pas leurs résultats)
  const index = polynesie.length ? await obtenirIndex() : null;
  const nonTraitees = polynesie.map((code) => ({ code, nom: index?.parCode.get(code)?.libelle ?? code }));
  const lignes = trierLignes(
    lignesTableauMunicipales({ communes, vue: etatPage.etat, nuances: etatPage.nuances, dates: etatPage.entree.dates, nonTraitees: nonTraitees }),
    etatPage.tri.cle,
    etatPage.tri.sens,
  );
  el("tableau-titre").textContent = `${majuscule(libelleMesure())}, par commune : ${libelleDepartement(dep)} (${lignes.length} communes)`;
  const corps = el("tableau").tBodies[0];
  corps.replaceChildren();
  for (const l of lignes) {
    const ligne = corps.insertRow();
    const choisie = l.code === etatPage.etat.commune;
    boutonCommune(ligne, l.code, l.nom, choisie);
    if (l.etat === "non_traitee" || l.etat === "pas_de_2nd_tour") {
      const td = cellule(ligne, l.etat === "non_traitee" ? "Résultats non traités par le site (Polynésie française)" : "Pas de 2nd tour : sièges attribués dès le 1er tour, selon le ministère de l'Intérieur");
      td.colSpan = 8;
      cellule(ligne, choisie ? "commune sélectionnée" : "");
      continue;
    }
    cellule(ligne, fmt(l.inscrits));
    cellule(ligne, l.libelleListe);
    cellule(ligne, l.nuance ? `${l.nuance} (${l.nuanceLibelle ?? "libellé inconnu"})` : "sans nuance attribuée");
    cellule(ligne, l.categorieLibelle ?? (l.etat === "egalite" ? "aucune (égalité)" : "—"));
    cellule(ligne, fmt(l.voix));
    celluleValeur(ligne, l.partTexte, l.part);
    cellule(ligne, fmt(l.listes));
    cellule(ligne, nomTour(l.tour));
    const remarques = [choisie ? "commune sélectionnée" : "", l.listes === 1 ? "liste unique" : "", l.egalite ? "égalité" : "", l.part > 100 ? "anomalie de la source" : "", l.petiteBase ? "petite base" : ""].filter(Boolean);
    cellule(ligne, remarques.join(", "));
  }
}

// Vue nationale des municipales : la légende en tableau (critère 25)
function afficherDecompteNational() {
  const t = structureDecompteNational(elementsLegendeMunicipales(donneesMunicipales(), etatPage.etat));
  const table = document.createElement("table");
  const legende = document.createElement("caption");
  legende.textContent = `${t.legende} (${nomTour(etatPage.etat.tour)})`;
  const entete = document.createElement("thead");
  const ligneEntete = entete.insertRow();
  for (const texte of t.entetesColonnes) {
    const th = document.createElement("th");
    th.setAttribute("scope", "col");
    th.textContent = texte;
    ligneEntete.appendChild(th);
  }
  const corps = document.createElement("tbody");
  for (const l of t.lignes) {
    const ligne = corps.insertRow();
    const th = document.createElement("th");
    th.setAttribute("scope", "row");
    th.textContent = l.entete;
    ligne.appendChild(th);
    for (const c of l.cellules) cellule(ligne, c);
  }
  table.append(legende, entete, corps);
  el("decompte-zone").replaceChildren(table);
  el("decompte-zone").hidden = false;
}

// Limites propres aux municipales (spec 0006, « Limites affichées ») : les chiffres sont calculés
// sur les fichiers chargés, jamais écrits à la main.
function afficherLimites() {
  const muni = municipales();
  // Échelles agrégées : méthode, millésime et, aux municipales, nombre de communes du 2nd tour,
  // calculés depuis les fichiers chargés (spec 0008, « Limites affichées »)
  el("limites-echelles").hidden = !agregee();
  el("limites-echelles-texte").textContent = texteLimitesEchelles(etatPage.entree);
  el("limites-echelles-municipales").hidden = !muni || Boolean(etatPage.entree.limites);
  // Législatives : leurs limites, lues dans le catalogue, à la place de celles des municipales
  const propres = etatPage.entree.limites;
  el("limites-municipales").hidden = !muni || Boolean(propres);
  el("limites-legislatives").hidden = !propres;
  el("limites-legislatives").replaceChildren(...(propres ?? []).map((t) => Object.assign(document.createElement("li"), { textContent: t })));
  el("limites-presidentielle").hidden = muni || europeennes() || Boolean(propres);
  el("limites-europeennes").hidden = !europeennes();
  el("limites-aucun-votant").textContent = phraseAucunVotant(sansVotant());
  el("limites-euro-annee").textContent = etatPage.entree.millesime;
  el("limites-ecart").hidden = !ecartElections();
  el("limites-bureaux").hidden = true;
  bureauxCharge?.limites();
  if (ecartElections()) f5Charge.limites();
  // Chiffres des municipales calculés sur les têtes de liste, une fois chargées
  if (!muni || !etatPage.tetes) return;
  el("limites-communes-t2").textContent = fmt(Object.keys(etatPage.tetes.t2).length);
  const legende = elementsLegendeMunicipales(donneesMunicipales(), { tour: "dernier", indicateur: "tete" });
  const sansNuance = legende.find((e) => e.cle === "sans_nuance");
  // Inscrits des communes du fichier principal au tour retenu (la Polynésie n'est pas traitée)
  const inscritsTotal = legende.filter((e) => e.cle !== "non_traitee").reduce((total, e) => total + (e.inscrits ?? 0), 0);
  const tetes = Object.values(etatPage.tetes.t1);
  const pourcent = (a, b) => `${Math.round((a * 100) / b)} %`;
  const uniques = tetes.filter((t) => t[3] === 1).length;
  const part = sansNuance.inscrits && inscritsTotal ? `, ${pourcent(sansNuance.inscrits, inscritsTotal)} des inscrits du tour retenu` : "";
  el("limites-nuances").textContent =
    `Le ministère n'attribue pas de nuance dans la plupart des communes (${fmt(sansNuance.communes)} sur ${fmt(tetes.length)}${part}) : elles sont en gris, ce n'est pas une absence de résultat.`;
  el("limites-uniques").textContent = `Dans ${pourcent(uniques, tetes.length)} des communes, une seule liste se présentait au 1er tour.`;
  el("limites-contours").textContent =
    `Contours au 1er janvier ${etatPage.entree.millesime}, alors que le scrutin a eu lieu en mars : le code officiel géographique de l'année du scrutin ne compte aucune commune nouvelle depuis cette date. ${texteMillesimeContours(etatPage.entree)}.`;
}

// --- Choix ------------------------------------------------------------------------------------

const NOMS_MESURES = {
  tete: "Liste en tête (nuance)",
  participation: "Participation (% des inscrits)",
  part_candidat: "Part d'un candidat (% des exprimés)",
  candidat_tete: "Candidat en tête (voix)",
  part_liste: "Part d'une liste (% des exprimés)",
  ecart_participation: "Évolution de la participation (1er → 2nd)",
  ecart_elections: "Comparer deux élections (écart)",
  solde_apparent: "Report de voix probable (voix)",
  taux_maintien: "Taux de maintien apparent (%)",
};
// Ordre des mesures pour un novice (revue du 30/10/2026). Le taux de maintien, même carte que le
// solde, n'est pas proposé à part (infobulle et résumé du solde ; une adresse peut le demander).
const ORDRE_MESURES = ["tete", "part_liste", "candidat_tete", "part_candidat", "participation", "ecart_participation", "ecart_elections", "solde_apparent", "taux_maintien"];

// Échelles, tours et mesures proposés : ceux de l'élection et de l'échelle affichées, dans l'ordre
// du catalogue (aucun contrôle sans effet, ADR 0005)
function remplirChoixElection() {
  const { entree } = etatPage;
  const echelle = etatPage.etat.echelle ?? "commune";
  const choix = choixPourEchelle(entree, echelle);
  const libelleTour = (t) => (t === "dernier" ? "Dernier tour (2nd s'il a eu lieu, sinon 1er)" : `${nomTour(t)} (${dateCourte(entree.dates[t])})`);
  el("choix-election").value = entree.id;
  // Du plus grand au plus fin, puis les bureaux de vote (maquette, écran 1) : « Bureau » amène la
  // carte au zoom où leurs contours existent
  const echelles = ["region", "departement", "circonscription", "commune"].filter((e) => ECHELLES.includes(e) && choixPourEchelle(entree, e).mesures.length);
  const bureau = entree.echelles?.bureau ? [new Option("Bureau de vote", "bureau")] : [];
  el("choix-echelle").replaceChildren(...echelles.map((e) => new Option(majuscule(NOM_ECHELLE[e]), e)), ...bureau);
  el("choix-tour").replaceChildren(...choix.tours.map((t) => new Option(libelleTour(t), t)));
  const solde = echelle === "commune" ? (entree.echelles?.bureau?.mesures ?? []).filter((m) => soldeBureaux({ indicateur: m })) : [];
  const mesures = [...choix.mesures, ...solde].filter((m) => m !== "taux_maintien" || etatPage.etat.indicateur === "taux_maintien");
  mesures.sort((a, b) => ORDRE_MESURES.indexOf(a) - ORDRE_MESURES.indexOf(b));
  el("choix-indicateur").replaceChildren(...mesures.map((m) => new Option(entree.libelles_mesures?.[m] ?? mots(NOMS_MESURES[m]), m)));
  // Un seul tour : pas de liste « Tour » ; « Liste » ou « Candidat » selon l'élection
  el("choix-tour").hidden = el("etiquette-tour").hidden = !listeTourVisible(entree, echelle);
  el("etiquette-candidat").textContent = nomSelecteurCandidat(entree);
}

function remplirCandidats() {
  if (partListe()) return; // listes de la commune choisie : module des bureaux
  el("aide-candidat").textContent = "";
  const choix = el("choix-candidat");
  if (!etatPage.candidats) return choix.replaceChildren();
  const candidats = etatPage.candidats[etatPage.etat.tour];
  choix.replaceChildren(
    ...(candidats[0]?.libelle_abrege
      ? elementsSelecteurListe(candidats).map((o) => new Option(o.libelle, String(o.valeur)))
      : candidats.map((c) => new Option(`${c.prenom} ${c.nom}`, String(c.no_panneau)))),
  );
  if (etatPage.etat.candidat != null) choix.value = String(etatPage.etat.candidat);
  sansPanne(remplirCumul());
}

// Part d'une ou plusieurs candidatures : cases à cocher (carte_cumul.js)
async function remplirCumul() {
  const { tour } = etatPage.etat;
  if (etatPage.etat.indicateur === "part_candidat") (await import("./carte_cumul.js?v=a98af946ce")).remplirCases(etatPage, etatPage.candidats[tour].map((c) => ({ numero: c.no_panneau, nom: nomCandidat(tour, c.no_panneau), couleur: (europeennes() && PALETTE_CATEGORIES[c.categorie]) || teinteCandidat(tour, c.no_panneau), categorie: c.categorie })), changerMesure, nomSelecteurCandidat(etatPage.entree) === "Liste" ? "Listes (une ou plusieurs)" : "Candidats (un ou plusieurs)");
}

// Noms des lieux (carte_reperes.js) : départements dont la vue touche l'emprise
let reperesCharges = null;
function departementsVisibles() {
  const b = carte.getBounds();
  return choisirDepartements({ zoom: ZOOM_DETAIL, ouest: b.getWest(), sud: b.getSouth(), est: b.getEast(), nord: b.getNorth() }, etatPage.index, []);
}

// Téléphone : résultats avant participation, sauf si la carte la montre (spec 0025)
function ordonnerFiche() {
  const [participation, indicateur, synthese, phrase] = ["fiche-participation", "selection-indicateur", "selection-synthese", "selection-participation"].map(el);
  if ((TELEPHONE.matches || soldeBureaux()) && !etatPage.etat.indicateur.endsWith("participation")) return el("fiche-lignes").after(participation, synthese, phrase);
  indicateur.before(participation);
  indicateur.after(synthese, phrase);
}
TELEPHONE.addEventListener("change", () => etatPage.etat && ordonnerFiche());

function synchroniserChoix() {
  const { etat } = etatPage;
  const ecart = etat.indicateur === "ecart_participation";
  remplirChoixElection();
  el("choix-echelle").value = etat.echelle ?? "commune";
  // La liste « Département » choisit un département (échelles commune et département)
  el("groupe-departement").hidden = ["region", "circonscription"].includes(etat.echelle);
  el("choix-election").value = etat.election;
  el("choix-tour").value = etat.tour;
  el("choix-indicateur").value = etat.indicateur;
  document.querySelector(".scene").dataset.indicateur = etat.indicateur; // fiche épurée (style.css)
  ordonnerFiche();
  el("choix-tour").disabled = ecart || soldeBureaux();
  el("aide-tour").hidden = !(ecart || soldeBureaux());
  el("groupe-candidat").hidden = !["part_candidat", "part_liste"].includes(etat.indicateur);
  // Cases des candidatures (carte_cumul.js) : part d'un candidat ; part d'une liste : module des bureaux
  if (!["part_candidat", "part_liste"].includes(etat.indicateur)) {
    el("cumul").hidden = true;
    el("choix-candidat").hidden = el("etiquette-candidat").hidden = false;
  }
  el("groupe-comparer").hidden = !ecartElections();
  if (ecartElections()) f5Charge.choix(tourPermis);
  el("groupe-solde").hidden = !soldeBureaux();
  majEchelleBureaux();
  reperesCharges?.actualiser(); // millésime des contours de l'élection affichée
  if (parBureaux()) bureauxCharge.choix();
  remplirCandidats();
}

// L'état ne change qu'une fois les données de la nouvelle mesure chargées : une panne laisse la
// carte, les choix et la légende cohérents entre eux, et un choix plus récent l'emporte.
let demandeMesure = 0;
async function changerMesure(nouvelEtat, annonce) {
  const numero = ++demandeMesure;
  const precedent = etatPage.etat;
  etatPage.etat = nouvelEtat;
  try {
    await preparerSansGeste();
  } catch (erreur) {
    if (numero === demandeMesure) {
      etatPage.etat = precedent;
      synchroniserChoix();
    }
    throw erreur;
  }
  if (numero !== demandeMesure) return;
  fermerInfobulle(); // son contenu décrivait l'ancienne mesure
  synchroniserChoix();
  afficherSourcesEchelle();
  colorerCarte();
  if (bureauxCharge) sansPanne(bureauxCharge.actualiser());
  afficherLegende();
  afficherBandeau();
  afficherLimites();
  mettreAJourAdresse();
  mettreAJourResume();
  // Comparaison remplacée par le module F5 : annoncée avec le reste, une seule annonce
  annoncer([etatPage.annonceF5, (typeof annonce === "function" ? annonce() : annonce) ?? `Carte : ${libelleMesure()}.`].filter(Boolean).join(" "), "annonce");
  etatPage.annonceF5 = null;
  await afficherSelection();
  await afficherTableau();
}

// Changement d'échelle (spec 0008, décisions 3 et 8) : la sélection suit (passerEchelle), les
// réglages impossibles sont remplacés et annoncés (reglagesApresEchelle), une seule annonce.
// `zone` : entité à choisir d'emblée (niveau « région » du fil d'Ariane).
async function changerEchelle(echelle, { zone } = {}) {
  const avant = etatPage.etat;
  const passage = passerEchelle(avant, echelle, { contours: etatPage.index, zones: zonesPage() });
  const reglages = reglagesApresEchelle(passage.etat, echelle, etatPage.entree);
  const { departementChoisi, ...suivant } = reglages.etat;
  if (zone !== undefined) suivant.zone = zone;
  if (avant.commune) marquerSelection(avant.commune, false);
  marquerZone(avant.zone, false);
  if (echelle !== avant.echelle) etatPage.tri = { cle: "nom", sens: "asc" };
  etatPage.departementTableau = undefined;
  const nom = echelle === "commune" ? "commune" : NOM_ECHELLE[echelle];
  await changerMesure(tourPermis(suivant), () =>
    [`Échelle : ${nom}.`, ...reglages.annonces, ...passage.annonces, `Carte : ${libelleMesure()}${echelle === "commune" ? "" : ", somme des communes"}.`].join(" "),
  );
  marquerZone(etatPage.etat.zone, true);
  if (etatPage.etat.commune) marquerSelection(etatPage.etat.commune, true);
  // Un département choisi devient celui du tableau des communes, avec la vue sur son emprise
  el("choix-departement").value = (echelle === "commune" && departementChoisi) || "";
  if (echelle === "commune" && departementChoisi) choisirDepartement(departementChoisi);
  else finDeGeste();
}

// « Dernier tour » ne vaut que pour la liste en tête (spec 0006, parcours 2) : avec une autre
// mesure, le tour devient le 1er, dont les seuils de couleur valent pour toute la France.
// Dernier tour : nuance en tête, et part de nuances des législatives (spec 0021)
const tourPermis = (etat) => (etat.tour === "dernier" && etat.indicateur !== "tete" && !(etat.indicateur === "part_liste" && etat.election.endsWith("_legi")) ? { ...etat, tour: "t1" } : etat);

const dansZoneDeSelection = (cible) => ["carte", "selection"].some((id) => el(id).contains(cible));

function brancherChoix() {
  el("choix-tour").addEventListener("change", (e) => {
    const tour = e.target.value;
    // Listes additionnées d'une commune : un numéro désigne une autre liste à l'autre tour
    if (tour === "dernier" || !etatPage.candidats) return sansPanne(changerMesure(tourPermis({ ...etatPage.etat, tour, ajouts: null })));
    const r = changerTourAvecCandidat({ ...etatPage.etat, ajouts: null }, tour, etatPage.candidats);
    sansPanne(changerMesure(r.etat, r.annonce ?? (etatPage.etat.ajouts?.length && "Candidatures additionnées retirées : elles changent avec le tour.")));
  });
  el("choix-indicateur").addEventListener("change", async (e) => {
    const indicateur = e.target.value;
    const { tour } = etatPage.etat; // en tête en France, sinon le premier panneau
    // (la part d'un candidat : présidentielle et européennes seules, voix nationales)
    const candidat = indicateur === "part_candidat" ? await import("./presentation_resultats.js?v=a98af946ce").then((m) => m.premier(etatPage.entree.id, tour)).catch(() => etatPage.candidats[tour][0].no_panneau) : null;
    sansPanne(changerMesure(tourPermis({ ...etatPage.etat, indicateur, candidat, ajouts: null, t1: null, t2: null })));
  });
  // Solde apparent : la carte se recolore dès que la sélection est complète (maquette, écran 7)
  el("groupe-solde").addEventListener("change", (e) => {
    // Législatives : une autre circonscription, d'autres candidats
    if (e.target.name === "solde-circ") return sansPanne(changerMesure({ ...etatPage.etat, circonscription: e.target.value, t1: null, t2: null }));
    if (e.target.name === "solde-t2") bureauxCharge.proposer();
    const choix = bureauxCharge.lireChoix();
    if (choix) sansPanne(changerMesure({ ...etatPage.etat, ...choix }, `Carte : ${libelleMesure()}, sélection mise à jour.`));
    else bureauxCharge.resume();
  });
  el("choix-election").addEventListener("change", (e) => sansPanne(changerElection(e.target.value)));
  el("choix-echelle").addEventListener("change", (e) => {
    const valeur = e.target.value;
    if (valeur === "bureau") return sansPanne(allerBureaux());
    // « Commune » depuis les bureaux : la carte revient au zoom des communes
    if (valeur === "commune" && (etatPage.etat.echelle ?? "commune") === "commune" && carte?.getZoom() >= 12) return carte.easeTo({ zoom: 10.5, duration: animationsReduites() ? 0 : 600 });
    sansPanne(changerEchelle(valeur));
  });
  el("choix-comparer").addEventListener("change", (e) => {
    const [comparer, tour_comparer] = e.target.value.split(" ");
    sansPanne(changerMesure({ ...etatPage.etat, comparer, tour_comparer, ...(etatPage.etat.selection && { selection_comparer: [] }) }));
  });
  el("choix-candidat").addEventListener("change", (e) => {
    // Législatives : « circonscription/panneau » (part d'un candidat dans sa circonscription)
    const [a, b] = e.target.value.split("/");
    // « Aucun » (législatives, spec 0024) : part des nuances
    if (!a) return void (etatPage.entree.id.endsWith("_legi") && sansPanne(changerMesure({ ...etatPage.etat, candidat: null, circonscription: null })));
    sansPanne(changerMesure({ ...etatPage.etat, ...(b ? { circonscription: a, candidat: Number(b), ajouts: null } : { candidat: Number(a), ajouts: etatPage.etat.ajouts?.filter((x) => x !== Number(a)) }) }));
  });
  el("choix-departement").addEventListener("change", (e) => {
    const dep = e.target.value || null;
    libelleAllerA(dep ? etatPage.departements?.[dep] ?? dep : "Métropole"); // ferme le menu
    // À l'échelle du département, la liste choisit l'entité
    if (etatPage.etat.echelle === "departement") return sansPanne(dep ? selectionnerZone(dep, { depuisTableau: true }) : deselectionnerCommune({ cause: "departement" }));
    choisirDepartement(dep);
  });
  el("choix").addEventListener("submit", (e) => e.preventDefault());
  el("zoom-avant").addEventListener("click", () => carte?.zoomIn());
  el("zoom-arriere").addEventListener("click", () => carte?.zoomOut());
  for (const bouton of document.querySelectorAll("button.direction")) {
    bouton.addEventListener("click", () => {
      if (!carte) return;
      const b = carte.getBounds();
      const c = carte.getCenter();
      const emprise = { ouest: b.getWest(), sud: b.getSouth(), est: b.getEast(), nord: b.getNorth() };
      const centre = deplacerCentre({ lat: c.lat, lon: c.lng }, bouton.dataset.direction, emprise);
      carte.easeTo({ center: [centre.lon, centre.lat] }); // l'adresse suit à la fin du geste (replaceState)
    });
  }
  el("france-entiere").addEventListener("click", allerFrance);
  el("fermer-selection").addEventListener("click", () => sansPanne(deselectionnerCommune()));
  // « Voir sur la carte » de l'autre élection, dans la fiche du panneau : l'élection change sur
  // place (vue et commune gardées, une entrée d'historique). Un nouvel onglet suit l'adresse.
  el("fiche-panneau").addEventListener("click", (e) => {
    // « Voir les communes du département » : échelle de la commune, ce département choisi
    const bouton = e.target.closest("button[data-departement]");
    if (bouton) {
      sansPanne(changerEchelle("commune").then(() => el("titre-tableau").focus()));
      return;
    }
    const lien = e.target.closest("a[href^='index.html?']");
    if (!lien || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const election = new URLSearchParams(lien.search).get("election");
    if (!election || election === etatPage.entree.id) return;
    e.preventDefault();
    sansPanne(
      changerElection(election).then(() => {
        // Le lien activé disparaît avec le nouveau rendu de la fiche : le focus va au titre du
        // panneau, ou au titre du tableau si la commune n'a pas de résultat dans cette élection
        el(el("selection").hidden ? "titre-tableau" : "titre-selection").focus({ preventScroll: true });
      }),
    );
  });
  // Échap ferme l'infobulle, puis la sélection, seulement depuis la carte ou le panneau
  // (jamais depuis une liste déroulante, où Échap sert à la refermer)
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.target.tagName === "SELECT") return;
    fermerInfobulle();
    if (dansZoneDeSelection(e.target)) sansPanne(deselectionnerCommune());
  });
  // Un seul écouteur pour toutes les lignes du tableau
  el("tableau").tBodies[0].addEventListener("click", (e) => {
    const bouton = e.target.closest("button[data-code]");
    if (bouton && agregee()) sansPanne(selectionnerZone(bouton.dataset.code, { depuisTableau: true }));
    else if (bouton) sansPanne(selectionnerCommune(bouton.dataset.code, { depuisTableau: true }));
  });
  // En-têtes reconstruits selon l'élection : un seul écouteur sur l'en-tête du tableau
  el("tableau").tHead.addEventListener("click", (e) => {
    const th = e.target.closest("th[data-cle]");
    if (!th || !e.target.closest("button")) return;
    const cle = th.dataset.cle;
    etatPage.tri = { cle, sens: etatPage.tri.cle === cle && etatPage.tri.sens === "asc" ? "desc" : "asc" };
    sansPanne(afficherTableau().then(() => el("tableau").tHead.querySelector(`th[data-cle="${cle}"] button`)?.focus()));
  });
}

// Liste « Département » et fil d'Ariane : vue sur l'emprise du département et son tableau
function choisirDepartement(dep) {
  etatPage.departementChoisi = dep;
  libelleAllerA(dep ? etatPage.departements?.[dep] ?? dep : "Métropole", { fermer: false });
  if (etatPage.etat.commune) sansPanne(deselectionnerCommune({ cause: "departement" }));
  if (carte && dep && etatPage.index[dep]) {
    const [ouest, sud, est, nord] = etatPage.index[dep].emprise;
    carte.fitBounds([[ouest, sud], [est, nord]], { padding: 20, animate: false });
  } else if (carte && !dep) {
    carte.fitBounds(METROPOLE, { animate: false });
  }
  etatPage.departementTableau = undefined;
  finDeGeste();
}

// Bouton « France entière » et fil d'Ariane : vue de la métropole
// Bureaux de vote (30/10/2026) : contours au zoom 12 seulement ; le bouton y amène la carte (commune
// choisie ou centre de la vue) et en revient, quand la mesure existe par bureau.
const ZOOM_BUREAUX = 12.3;
const mesureParBureau = () =>
  Boolean(etatPage.entree?.echelles?.bureau?.mesures.includes(etatPage.etat.indicateur)) ||
  (municipales() && ["tete", "part_liste"].includes(etatPage.etat.indicateur)) ||
  ["candidat_tete", "part_candidat"].includes(etatPage.etat.indicateur) || // européennes comprises (voix par bureau)
  (ecartElections() && Array.isArray(etatPage.etat.selection)); // sélections, ADR 0012
const bureauxPossibles = () => Boolean(carte) && (etatPage.etat.echelle ?? "commune") === "commune" && mesureParBureau();
const AIDES_ECHELLE = {
  region: "Chaque chiffre est la somme des communes de la région.",
  departement: "Chaque chiffre est la somme des communes du département.",
  circonscription: "Chiffres du fichier publié par circonscription ; cliquez une circonscription pour ses candidats.",
  commune: "Cliquez une commune pour voir sa fiche (au clavier : recherche ou tableau).",
  bureau: "Contours des bureaux reconstruits par Etalab (2022) : approximatifs. Cliquez un bureau pour ses résultats.",
};
// Le segment « Bureau de vote » suit le zoom : choisi dès que les bureaux sont dessinés, grisé
// quand la mesure n'existe pas par bureau ; l'aide sous l'échelle dit quoi faire
function majEchelleBureaux() {
  const select = el("choix-echelle");
  const option = [...select.options].find((o) => o.value === "bureau");
  const enBureaux = Boolean(option) && bureauxPossibles() && carte.getZoom() >= 12;
  if (option) {
    option.disabled = !mesureParBureau() || !carte; // sans carte (WebGL absent), aucun contour à montrer
    option.textContent = mesureParBureau() ? "Bureau de vote" : "Bureau de vote (non disponible pour cette mesure)";
  }
  const valeur = enBureaux ? "bureau" : (etatPage.etat.echelle ?? "commune");
  if (select.value !== valeur) select.value = valeur;
  const tactile = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
  el("aide-echelle").textContent = valeur === "commune" && tactile ? "Touchez une commune pour ouvrir sa fiche." : AIDES_ECHELLE[valeur];
}
const ZOOM_SANS_COMMUNE = 8;
async function allerBureaux() {
  if (!carte) return;
  if ((etatPage.etat.echelle ?? "commune") !== "commune") await changerEchelle("commune");
  const code = etatPage.etat.commune;
  if (code) await centrerSurCommune(code);
  // Vue de la France ou d'une région sans commune choisie (avant le zoom des départements) : pas de
  // zoom au hasard, une consigne annoncée, le focus laissé sur la liste (audit M13) ;
  // majEchelleBureaux remet la liste sur « Commune »
  else if (carte.getZoom() < ZOOM_SANS_COMMUNE) {
    majEchelleBureaux();
    return annoncer((el("aide-echelle").textContent = "Bureaux de vote : choisissez d'abord une commune, dans la recherche, le tableau ou sur la carte."), "annonce");
  }
  carte.easeTo({ zoom: Math.max(ZOOM_BUREAUX, carte.getZoom()), duration: animationsReduites() ? 0 : 700 });
}
const animationsReduites = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Opacité des couleurs : 1 sans fond, moins sur le fond de l'IGN (carte_outils.js, ADR 0010)
let opaciteFond = 1;
const opaciteCouleurs = () => opaciteFond;

// Libellé du bouton « Aller à » : le territoire ou le département affiché (spec 0017, critère 14)
function libelleAllerA(texte, { fermer = true } = {}) {
  el("aller-a-libelle").textContent = texte;
  if (!fermer || !el("aller-a").open) return;
  // Le focus était dans le menu : il revient au bouton (critère 14), jamais sur la page
  const dedans = el("aller-a").contains(document.activeElement);
  el("aller-a").open = false;
  if (dedans) el("aller-a").querySelector("summary").focus();
}

function allerFrance() {
  libelleAllerA("Métropole");
  etatPage.departementChoisi = null;
  el("choix-departement").value = "";
  carte?.fitBounds(METROPOLE, { animate: false });
  if (!carte) {
    // Sans WebGL, aucune fin de geste : le tableau et le fil suivent ici
    etatPage.departementTableau = undefined;
    finDeGeste();
  }
  annoncer(annonceZone("la France métropolitaine"), "annonce");
}

function afficherRaccourcis() {
  const zone = el("raccourcis");
  // Après « France métropolitaine et Corse » (#france-entiere), par ordre alphabétique (sans numéro
  // de département) ; TAAF et Clipperton, sans commune, retirées ; Polynésie : dit non traitée
  for (const r of listerRaccourcis(etatPage.index).filter((x) => !["metropole", "984", "989"].includes(x.code)).sort((a, b) => a.nom.localeCompare(b.nom, "fr"))) {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "article-menu";
    bouton.textContent = r.code === "987" ? `${r.nom} (résultats non traités)` : r.nom;
    bouton.addEventListener("click", () => {
      libelleAllerA(r.nom);
      etatPage.departementChoisi = null; // le tableau suit désormais la zone affichée
      el("choix-departement").value = "";
      carte?.jumpTo({ center: [r.vue.centre.lon, r.vue.centre.lat], zoom: r.vue.zoom });
      annoncer(annonceZone(r.nom), "annonce");
    });
    zone.appendChild(bouton);
  }
}

// Deux doigts pour déplacer la carte seulement quand la page défile autour d'elle (mise en page dans
// le flux : moins de 900 px de large et moins de 480 px de haut) ; suit les rotations de l'écran
const GESTES_DEUX_DOIGTS = window.matchMedia("(pointer: coarse) and (max-width: 899.98px) and (max-height: 479.98px)");
GESTES_DEUX_DOIGTS.addEventListener("change", (e) => carte?.cooperativeGestures?.[e.matches ? "enable" : "disable"]());

// --- Démarrage --------------------------------------------------------------------------------

// Toutes les données d'une élection, sans toucher à la page : une panne laisse l'élection affichée
// intacte.
async function chargerElection(entree, { communes = true } = {}) {
  const dossier = `data/f3/${entree.id}/`;
  const lire = (nom) => chargerJson(`${dossier}${nom}`);
  const muni = municipales(entree);
  const [classes, appariement, departements, index, propres] = await Promise.all([
    lire("classes.json"),
    lire("appariement.json"),
    lire("departements.json"),
    chargerJson(`${dossierContours(entree)}index.json`),
    lire(muni ? "nuances.json" : "candidats.json"),
  ]);
  const d = { entree, classes, appariement, departements, index, valeurs: { t1: null, t2: null }, candidats: muni ? null : propres, nuances: muni ? propres : null };
  // Données des communes vides tant qu'elles ne sont pas chargées : celles d'une autre élection
  // ne restent jamais en place
  Object.assign(d, { tetes: null, participations: muni ? { t1: null, t2: null } : null, sansContour: new Set(), codesContours: [], communesChargees: false });
  if (communes) {
    const c = await donneesCommunes(entree, appariement);
    Object.assign(d, c.donnees, { valeurs: { t1: c.valeursT1, t2: null } });
  }
  return d;
}

// Données par commune d'une élection (têtes de liste aux municipales, participation du 1er tour à
// la présidentielle) et communes dessinées. Aux échelles agrégées, elles ne sont chargées qu'après
// le premier affichage ou au besoin (spec 0008, décision 10).
async function donneesCommunes(entree, appariement) {
  const lire = (nom) => chargerJson(`data/f3/${entree.id}/${nom}`);
  if (municipales(entree)) {
    // La liste en tête n'a pas besoin de la participation, chargée après le premier affichage
    const [t1, t2] = await Promise.all([lire("t1/tete.json"), lire("t2/tete.json")]);
    const codesContours = [...Object.keys(t1), ...appariement.non_traitees.liste, ...appariement.contours_sans_resultat.liste.map((e) => e.code)];
    return { valeursT1: null, donnees: { tetes: { t1, t2 }, codesContours, communesChargees: true } };
  }
  const brut = await lire("t1/participation.json");
  const valeursT1 = {};
  for (const [code, [inscrits, votants, exprimes]] of Object.entries(brut)) valeursT1[code] = { inscrits, votants, exprimes, voix: {} };
  const a = appariement.t1;
  const sansContour = new Set([a.sans_contour, ...Object.values(a.hors_carte.categories)].flatMap((x) => x.liste.map((e) => e.code)));
  // Toute commune du 2nd tour l'est aussi du 1er : elections/f3_carte.py le vérifie.
  const codesContours = [...Object.keys(valeursT1).filter((c) => !sansContour.has(c)), ...a.contours_sans_resultat.liste];
  return { valeursT1, donnees: { sansContour, codesContours, communesChargees: true } };
}

// Charge une fois les données par commune de l'élection affichée, si elles manquent
let communesEnCours = null;
function assurerCommunes() {
  if (etatPage.communesChargees) return Promise.resolve();
  const { entree } = etatPage;
  if (communesEnCours?.entree !== entree) {
    const promesse = donneesCommunes(entree, etatPage.appariement).then((c) => {
      if (etatPage.entree !== entree) return;
      Object.assign(etatPage, c.donnees);
      if (c.valeursT1) etatPage.valeurs.t1 = c.valeursT1;
    });
    promesse.catch(() => (communesEnCours = null));
    communesEnCours = { entree, promesse };
  }
  return communesEnCours.promesse;
}

// Les caches des départements (résultats, contours détaillés) appartiennent à l'élection affichée
function appliquerElection(d) {
  Object.assign(etatPage, d);
  etatPage.candidatsCharges = { t1: new Set(), t2: new Set() };
  etatPage.listesEnTete = null;
  etatPage.echelles = { appariement: null };
  etatPage.cacheDepartements.clear();
  etatPage.contoursDepartement.clear();
  const choixDep = el("choix-departement");
  choixDep.replaceChildren(new Option("France entière", ""));
  for (const [code, nom] of Object.entries(etatPage.departements)) choixDep.add(new Option(`${nom} (${code})`, code));
  remplirChoixElection();
}

// Contours du millésime de l'élection affichée
function remplacerContours() {
  if (!carte || !etatPage.carteChargee) return;
  for (const source of toutesSources()) {
    for (const suffixe of COUCHES) if (carte.getLayer(`${source}-${suffixe}`)) carte.removeLayer(`${source}-${suffixe}`);
    carte.removeSource(source);
  }
  etatPage.charges = [];
  etatPage.colorees.clear();
  afficherSourcesEchelle(); // les contours de l'échelle affichée, au millésime de l'élection
}

const trouverEntree = (id) => etatPage.catalogue.elections.find((e) => e.id === id) ?? etatPage.catalogue.elections.find((e) => e.id === etatPage.catalogue.defaut);

function contexteAdresse() {
  // Panneaux de chaque tour de l'élection (un seul aux européennes)
  const candidats = Object.fromEntries(Object.entries(etatPage.candidats ?? {}).map(([tour, liste]) => [tour, liste.map((c) => c.no_panneau)]));
  return {
    communes: [...Object.keys(etatPage.valeurs.t1 ?? {}), ...etatPage.codesContours],
    candidats,
    zoomMin: ZOOM_MIN,
    zoomMax: ZOOM_MAX,
    catalogue: etatPage.catalogue,
    zones: zonesPage(),
  };
}

// Changement d'élection (critères 18 à 20) : centre et zoom gardés, contours et valeurs
// remplacés, commune gardée si son code existe, réglages forcés annoncés, une seule annonce.
let demandeElection = 0;
async function changerElection(id, { depuisHistorique = false } = {}) {
  const numero = ++demandeElection;
  const cible = trouverEntree(id);
  let d;
  try {
    d = await chargerElection(cible, { communes: !agregee(etatPage.etat) });
  } catch (erreur) {
    if (numero === demandeElection) el("choix-election").value = etatPage.entree.id;
    throw erreur;
  }
  if (numero !== demandeElection) return;
  // Lus après le chargement : un geste fait entre-temps est gardé
  const avant = etatPage.etat;
  const vue = carte ? { centre: { lat: carte.getCenter().lat, lon: carte.getCenter().lng }, zoom: carte.getZoom() } : {};
  const reglages = reglagesApresChangement(avant, cible, etatPage.catalogue.comparaisons);
  // Ce qui est remplacé est gardé : une panne plus loin rend l'élection précédente intacte
  const precedente = Object.fromEntries(Object.keys(d).map((cle) => [cle, etatPage[cle]]));
  if (avant.commune) marquerSelection(avant.commune, false);
  fermerInfobulle();
  const echellesAvant = etatPage.echelles; // données des échelles, rendues avec l'élection en cas de panne
  appliquerElection(d);
  etatPage.etat = { ...avant, echelle: reglages.etat.echelle };
  remplacerContours();
  const codes = [...Object.keys(etatPage.valeurs.t1 ?? {}), ...etatPage.codesContours];
  const commune = communeApresChangement(avant.commune, cible, codes);
  // À une échelle agrégée, l'échelle est gardée et l'entité aussi si elle a une valeur dans
  // l'élection cible (zoneApresChangement, testée) ; aucun écart entre élections n'est calculé
  let zone = { zone: null, annonce: null };
  try {
    if (agregee(avant)) {
      await chargerAppariement();
      zone = zoneApresChangement(avant.zone, avant.echelle, cible, zonesPage()[cible.id]);
    }
    etatPage.etat = tourPermis({ ...reglages.etat, ...vue, commune: commune.commune, zone: zone.zone });
    if (depuisHistorique) return;
    await preparerSansGeste();
  } catch (erreur) {
    appliquerElection(precedente);
    etatPage.echelles = echellesAvant;
    remplacerContours();
    etatPage.etat = avant;
    synchroniserChoix();
    colorerCarte();
    if (avant.commune) marquerSelection(avant.commune, true);
    throw erreur;
  }
  synchroniserChoix();
  colorerCarte();
  afficherLegende();
  afficherBandeau();
  afficherLimites();
  if (commune.commune) marquerSelection(commune.commune, true);
  marquerZone(zone.zone, true);
  chargerParticipationsEnSuite();
  etatPage.departementTableau = undefined;
  finDeGeste(); // nouvelle entrée d'historique : l'élection a changé
  annoncer(
    [`${annonceChangementElection(cible, etatPage.etat)} ${texteMillesimeContours(cible)}.`, ...reglages.annonces, commune.annonce, commune.rappel, zone.annonce].filter(Boolean).join(" "),
    "annonce",
  );
  await afficherSelection();
}

// Municipales : participation des deux tours chargée après le premier affichage ; la légende,
// les limites et le décompte national gagnent alors les inscrits.
// Aux échelles agrégées, les données par commune (têtes de liste) suivent aussi le premier affichage.
function chargerParticipationsEnSuite() {
  if (!municipales()) return;
  sansPanne(
    Promise.all([assurerCommunes(), ...["t1", "t2"].map(chargerParticipation)]).then(() => {
      if (mesure().indicateur === "tete") afficherLegende();
      afficherLimites();
      if (!etatPage.departementTableau) return afficherTableau();
    }),
  );
}

// « Précédent » et « Suivant » : l'état de l'adresse est restauré, sans nouvelle entrée
async function restaurerAdresse() {
  const id = new URLSearchParams(location.search).get("election");
  if (trouverEntree(id).id !== etatPage.entree.id) {
    await changerElection(id, { depuisHistorique: true });
    afficherLimites();
    chargerParticipationsEnSuite();
  }
  // Zones lisibles (échelle agrégée) ou communes connues (échelle de la commune)
  await (agregee(lireAdresse(location.search, contexteAdresse())) ? chargerAppariement() : assurerCommunes());
  const lu = lireAdresse(location.search, contexteAdresse());
  const avant = etatPage.etat;
  if (avant.commune && avant.commune !== lu.commune) {
    marquerSelection(avant.commune, false);
    if (!lu.commune && !lu.zone) rendreFocus("precedent", avant.commune); // « Précédent » referme la fiche
  }
  if (avant.zone && (avant.zone !== lu.zone || avant.echelle !== lu.echelle)) {
    marquerZone(avant.zone, false);
    if (!lu.zone && !lu.commune) rendreFocus("precedent", avant.zone);
  }
  etatEcrit = lu;
  await changerMesure(tourPermis({ ...lu, centre: etatPage.etat.centre, zoom: etatPage.etat.zoom }));
  if (lu.commune) marquerSelection(lu.commune, true);
  marquerZone(lu.zone, true);
  if (carte && lu.centre && lu.zoom != null) carte.jumpTo({ center: [lu.centre.lon, lu.centre.lat], zoom: lu.zoom });
  etatPage.departementTableau = undefined;
  finDeGeste();
}

// --- Recherche d'une commune (F4, spec 0005) ------------------------------------------------------

// Index national chargé au premier focus du champ, jamais à l'ouverture : la première vue de la
// carte n'en porte pas le poids (spec 0005, critère 15). Un échec permet un nouvel essai.
function obtenirIndex() {
  return chargerIndex("data/communes/index.json").then((index) => (etatPage.indexCommunes = index));
}

async function choisirDepuisRecherche(code) {
  if (!(await donneesPretes)) {
    annoncer("Les chiffres de la carte n'ont pas pu être chargés : la commune ne peut pas être affichée.", "message-recherche");
    return;
  }
  // Une commune se montre à l'échelle de la commune
  if (agregee()) await changerEchelle("commune");
  const entree = (await obtenirIndex()).parCode.get(code);
  if (entree?.presence[etatPage.entree.id] === "absent" || !(etatPage.tetes?.t1[code] ?? etatPage.valeurs.t1?.[code])) {
    // Code d'un autre scrutin seulement : rien à montrer, jamais des zéros
    annoncer(`${entree ? titreCommune(entree) : code} : aucun résultat sous ce code pour l'élection affichée, ${etatPage.entree.libelle} (la commune a pu être créée, fusionnée ou recodée, ou ses résultats ne sont pas traités par le site).`, "message-recherche");
    return;
  }
  el("message-recherche").textContent = "";
  await sansPanne(selectionnerCommune(code, { depuisRecherche: true }));
}

function brancherRechercheCarte() {
  el("champ-commune").addEventListener("focus", () => obtenirIndex().catch(() => {}), { once: true });
  brancherRecherche({
    obtenirIndex,
    choisir: choisirDepuisRecherche,
    masquer: () => {}, // une saisie sans commune ne change pas la sélection en cours
    options: { get scrutinPrioritaire() { return etatPage.entree?.id; } },
    message: "message-recherche",
    zoneChoix: "choix-communes",
  });
}

// Panneaux repliables, jamais modaux : le focus reste sur le bouton (ADR 0005, décision 6)
function brancherPanneaux() {
  for (const bouton of document.querySelectorAll("button.replier")) {
    bouton.addEventListener("click", () => {
      const ouvert = bouton.getAttribute("aria-expanded") === "true";
      bouton.setAttribute("aria-expanded", String(!ouvert));
      el(bouton.getAttribute("aria-controls")).hidden = ouvert;
      ajusterMarges();
    });
  }
  window.addEventListener("resize", () => ajusterMarges());
  // Jusqu'à 1 024 px : exploration repliée au départ (spec 0017, critère 9) ; téléphone : légende aussi
  if (window.matchMedia("(max-width: 1024px)").matches) document.querySelector(".panneau-reglages button.replier")?.click();
  if (TELEPHONE.matches) document.querySelector(".panneau-legende button.replier")?.click();
}

// Focus non masqué (ADR 0005, décision 6.4) : la marge intérieure de la carte est la place des
// panneaux (grand écran) ; une commune recentrée tombe à côté d'eux.
function margesPanneaux() {
  const marges = { top: 0, right: 0, bottom: 0, left: 0 };
  const zone = carte.getContainer().getBoundingClientRect();
  if (window.matchMedia("(min-width: 900px)").matches) {
    const gauche = document.querySelector(".panneau-reglages").getBoundingClientRect().right;
    const analyse = document.querySelector(".panneau-analyse").getBoundingClientRect();
    const droite = analyse.width ? analyse.left : zone.right; // fiche fermée : rien à droite
    const haut = document.querySelector(".scene .barre").getBoundingClientRect().bottom;
    marges.left = Math.max(0, gauche - zone.left + 8);
    marges.right = Math.max(0, zone.right - droite + 8);
    marges.top = Math.max(0, haut - zone.top + 8);
    const legende = document.querySelector(".panneau-legende").getBoundingClientRect();
    marges.bottom = Math.max(24, zone.bottom - legende.top + 8);
  } else if (TELEPHONE.matches) {
    const legende = document.querySelector(".panneau-legende").getBoundingClientRect();
    if (legende.height) marges.bottom = Math.max(0, zone.bottom - legende.top + 8);
    marges.top = Math.max(0, document.querySelector(".scene .barre").getBoundingClientRect().bottom - zone.top + 8);
  }
  return marges;
}

function ajusterMarges(auDemarrage) {
  if (!carte) return;
  const marges = margesPanneaux();
  const zone = carte.getContainer().getBoundingClientRect();
  // Ensuite, ouvrir ou fermer un panneau ne fait pas bouger la carte
  if (auDemarrage) return carte.setPadding(marges);
  carte.jumpTo({ center: carte.unproject([(zone.width + marges.left - marges.right) / 2, (zone.height + marges.top - marges.bottom) / 2]), padding: marges });
}

async function demarrer() {
  brancherPanneaux();
  el("recharger").addEventListener("click", () => location.reload()); // utile même si le démarrage échoue
  el("fermer-panne").addEventListener("click", () => (el("panne").hidden = true)); // la carte reste utilisable
  brancherRechercheCarte(); // le choix d'une commune attend les données de la carte
  etatCarte("Chargement de la carte…");
  let vueAdresse;
  try {
    // Le catalogue (compacté, déplié ici) dit l'élection de l'adresse et le millésime de ses contours
    etatPage.catalogue = deplierCatalogue(await chargerJson(CATALOGUE));
    // Deux sélections d'une même élection (spec 0015) : des comparaisons comme les autres
    etatPage.catalogue.comparaisons = [...(etatPage.catalogue.comparaisons ?? []), ...(etatPage.catalogue.memes_elections ?? [])];
    etatPage.entree = trouverEntree(new URLSearchParams(location.search).get("election"));
    // Centre et zoom de l'adresse ne dépendent pas des données : la carte démarre tout de suite
    vueAdresse = lireAdresse(location.search, { communes: [], candidats: { t1: [], t2: [] }, zoomMin: ZOOM_MIN, zoomMax: ZOOM_MAX, catalogue: etatPage.catalogue });
  } catch (erreur) {
    signalerDonnees(false);
    etatCarte("");
    signalerPanne(erreur);
    for (const choix of el("choix").elements) choix.disabled = true;
    return;
  }
  const carteOk = creerCarte(vueAdresse, donneesPretes);
  try {
    el("choix-election").replaceChildren(
      ...elementsSelecteurElection(etatPage.catalogue).map((e) => {
        const option = new Option(e.libelle, e.id);
        Object.assign(option.dataset, { annee: e.annee, dates: e.dates });
        return option;
      }),
    );
    appliquerElection(await chargerElection(etatPage.entree, { communes: !agregee(vueAdresse) }));
    // Adresse d'une échelle agrégée : l'appariement dit quelles entités peuvent être choisies
    if (agregee(vueAdresse)) await chargerAppariement();
    etatPage.etat = tourPermis(lireAdresse(location.search, contexteAdresse()));
    etatPage.adresseLue = true;
    // Comparaison de l'adresse ignorée : annoncée par le module F5, chargé pour ce seul cas
    if (/indicateur=ecart_elections/.test(location.search) && !ecartElections()) sansPanne(chargerScript("carte_f5.js?v=a98af946ce").then(() => annoncesAdresseEcart(location.search, contexteAdresse()).forEach((a) => annoncer(a, "annonce"))));
    await preparerSansGeste();
  } catch (erreur) {
    signalerDonnees(false);
    etatCarte("");
    signalerPanne(erreur);
    for (const choix of el("choix").elements) choix.disabled = true; // sans données, les choix ne feraient rien
    return;
  }
  afficherRaccourcis();
  brancherChoix();
  synchroniserChoix();
  afficherLegende();
  afficherBandeau();
  afficherLimites();
  sansPanne(afficherTableau()); // vue nationale des municipales : décompte par catégorie
  chargerParticipationsEnSuite();
  signalerDonnees(true);
  window.addEventListener("popstate", () => {
    sansPanne(restaurerAdresse());
  });
  if (!carteOk) signalerColoration();
  if (etatPage.etat.commune || etatPage.etat.zone) await sansPanne(afficherSelection());
  if (!carteOk) finDeGeste();
  mettreAJourResume();
}

demarrer();
