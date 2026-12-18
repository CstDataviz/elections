// Échelle du bureau de vote sur la carte (spec 0011, ADR 0008) : couche des bureaux à partir du
// zoom 12, tableau des bureaux de la commune choisie, mesures « report de voix probable » et « taux de
// maintien apparent ». Chargé à la demande (premier zoom sur les bureaux ou premier choix d'une
// mesure de solde) ; les calculs sont dans carte_bureaux.js (fonctions pures testées). Une
// commune n'est dessinée par bureau que si son appariement le permet à chaque tour de la mesure.

const COUCHE = "repertoire-unique-electoral-polygons"; // couche des tuiles du PMTiles d'Etalab
const SOURCE = "bureaux";
const TUILES = "bureaux/2022/12/{x}/{y}.pbf";
// Plans publiés par les villes (spec 0020, ADR 0018) : tuiles propres à chaque élection, seconde
// source au-dessus des contours de 2022 ; identifiants `<INSEE>_<bureau>@<plan>`
const SOURCE_VILLES = "bureaux-villes";
const sourceDe = (id) => (/@(?!bm$)/.test(id) ? SOURCE_VILLES : SOURCE);
const PREFIXE = { [SOURCE]: "bureaux", [SOURCE_VILLES]: "bureaux-villes" };
const CHOISI = { [SOURCE]: "bureau-choisi", [SOURCE_VILLES]: "bureau-villes-choisi" };
const couchesDe = (suffixes) => [SOURCE, SOURCE_VILLES].flatMap((s) => suffixes.map((x) => `${PREFIXE[s]}-${x}`));
// Solde apparent en % de S ; taux de maintien = 100 + solde (mêmes classes, décalées de 100)
const SEUILS_SOLDE = [-20, -10, 0, 10, 20];
const SOLDE = new Set(["solde_apparent", "taux_maintien"]);
// Base de la valeur du tableau des bureaux (en-tête, spec 0012 critère 23) ; autres mesures :
// voix et part des exprimés
const BASES = { participation: "% des inscrits", ecart_participation: "points de % des inscrits", solde_apparent: "voix ; % des voix de la sélection au 1er tour", taux_maintien: "% des voix de la sélection au 1er tour" };

import { carreCouleur } from "./resultat_carte.js?v=19eeb3ff99";
import { couleurCandidat, couleurFamille } from "./couleurs_selection.js?v=19eeb3ff99";
import { afficherCases, remplirCases, remplirCasesNuances, seuilsPositifs, textesClassesPositives } from "./carte_cumul.js?v=19eeb3ff99";
import { LEGENDE_DERNIER, casesNuances, couleurPartNuances, partNuances } from "./carte_en_tete.js?v=19eeb3ff99";
import { baseEcart, couleursCotes, resumeSelections } from "./resume_selections.js?v=19eeb3ff99";
import { infobulleResultats } from "./presentation_resultats.js?v=19eeb3ff99";

export function installer(ctx) {
  const { etatPage } = ctx;
  // Styles du choix des candidatures et du résumé du solde, chargés avec le module
  if (!document.querySelector('link[href="bureaux.css?v=19eeb3ff99"]')) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "bureaux.css?v=19eeb3ff99" }));
  const appariements = new Map(); // élection -> appariement_bureaux.json
  const anomalies = new Map(); // élection -> {"commune/bureau/tour": texte} (somme des voix ≠ exprimés)
  const valeurs = new Map(); // "élection/dep" -> entrées du département (null : aucun bureau)
  const f2 = new Map(); // dep -> communes F2 de 2026 (solde : listes et bureaux)
  const listes = new Map(); // dep -> listes du ministère des communes de plusieurs bureaux (2026)
  let dessines = 0; // communes dessinées par bureau dans la vue
  let dessinesMetropole = false; // une d'elles suit les secteurs de Bordeaux Métropole (ADR 0015)
  let actifAvant = false;

  const carte = () => ctx.carte();
  // Aide sous l'échelle (écrite par carte.js, première vue inchangée) : l'élection dont les bureaux
  // viennent des plans des villes le dit au lieu de « Etalab (2022) » (spec 0020)
  const AIDE_ETALAB = "Contours des bureaux reconstruits par Etalab (2022) : approximatifs.";
  const aide = el("aide-echelle");
  const corrigerAide = () => {
    const plans = bloc()?.tuiles_villes ? Object.values(bloc().plans ?? {}).map((p) => p.split(",")[0]) : [];
    if (!plans.length || !aide.textContent.startsWith(AIDE_ETALAB)) return;
    const villes = `plans publiés par les villes (${[...new Set(plans)].join(", ")})`;
    aide.textContent = aide.textContent.replace(AIDE_ETALAB, PLANS_SEULS[entree().id] ? `Bureaux dessinés avec les ${villes} ; les autres villes restent à l'échelle de la commune.` : `Contours des bureaux : Etalab (2022, approximatifs) et ${villes}.`);
  };
  new MutationObserver(corrigerAide).observe(aide, { childList: true, characterData: true, subtree: true });
  const entree = () => etatPage.entree;
  const bloc = () => entree().echelles?.bureau ?? null;
  const etat = () => etatPage.etat;
  // Couleur de la catégorie politique d'une nuance (sans nuance : gris)
  const couleurNuance = (nuance) => {
    const palette = paletteCategories();
    return palette[etatPage.nuances?.nuances[nuance]?.categorie] ?? palette.sans_nuance;
  };
  const solde = () => SOLDE.has(etat().indicateur);
  const toursMesure = () => (etat().indicateur === "participation" ? [etat().tour === "dernier" ? "t1" : etat().tour] : ["t1", "t2"]);
  const muni = () => entree().id === "2026_muni";
  // Liste en tête par bureau (municipales 2026, demande du propriétaire du 30/10/2026)
  // Législatives (spec 0013) : chaque bureau a les candidats de sa circonscription
  const legi = () => entree().id.endsWith("_legi");
  const tete = () => (muni() || legi()) && etat().indicateur === "tete";
  // Candidat en tête par bureau (présidentielle) : voix du bureau, mêmes teintes que les communes
  // Européennes comprises depuis le 04/11/2026 (voix par bureau)
  const candidat = () => !muni() && !legi() && etat().indicateur === "candidat_tete";
  // Part d'un candidat par bureau (présidentielle) : mêmes classes et couleurs que les communes
  const partCandidat = () => !muni() && !legi() && etat().indicateur === "part_candidat";
  // Part d'une liste (municipales) : bureaux de la commune choisie seulement, listes de la commune ;
  // part d'un candidat (législatives) : bureaux de la circonscription choisie, ses candidats
  const listePart = () => (muni() || legi()) && etat().indicateur === "part_liste";
  const tourPart = () => (etat().tour === "dernier" ? "t1" : etat().tour);
  const nomChoix = (tour, n) =>
    legi() ? (circonscriptions.get(entree().id)?.[tour][circCourante]?.candidats.find((l) => l[0] === n)?.[1] ?? null) // null : absent de ce tour
    : muni() ? (listesDe(etat().commune ?? "")?.listes[tour]?.find((l) => l[0] === n)?.[1] ?? `Liste ${n}`)
    : ctx.nomCandidat(tour, n);
  // Classes des bureaux pour la part d'un candidat : quantiles de ses parts dans les bureaux de
  // France (f3_bureaux), propres à chaque candidat ; des classes fixes laissaient d'une seule
  // couleur toute une ville pour un petit candidat (demande du 31/10/2026)
  let classesPart = null;
  const chargerClassesPart = async () => (classesPart ??= await chargerJson(`data/f3/${bloc().classes}`));
  // Part d'une liste (municipales) ou d'un candidat (législatives) : paliers ronds jusqu'à sa part
  // la plus forte dans les bureaux de la commune ou de la circonscription, couleur de la catégorie
  // de sa nuance en quatre intensités (demande du propriétaire du 03/11/2026)
  let liste = { seuils: [], teinte: null }; // teinte nulle : aucune liste choisie, rien à colorier
  // Part d'une ou plusieurs nuances aux législatives (spec 0021) : voix des nuances cochées par
  // commune ({nuance: {commune: voix}}), paliers et couleur (ADR 0016). Tant qu'aucun candidat
  // n'est choisi, même avec une commune choisie (spec 0024, décision 1)
  const modeNuances = () => legi() && listePart() && etat().candidat == null;
  // Part d'un candidat (spec 0024, décision 5) : ses voix dans chaque commune de sa circonscription
  const candidatLegi = () => legi() && listePart() && etat().candidat != null;
  const fichiersNuances = new Map(); // `${élection}/${tour}/${nuance}` -> {commune: voix}
  let nuances = { voix: {}, seuils: [], teinte: null, cle: null };
  function preparerListe(contenus) {
    const candidats = legi() ? circonscriptions.get(entree().id)?.[tourPart()][circCourante]?.candidats : listesDe(etat().commune ?? "")?.listes[tourPart()];
    // Une ou plusieurs listes (demande du propriétaire du 10/11/2026) : couleur de leur famille
    // politique, gris si elles en mêlent plusieurs
    const choisies = panneaux(ctx.mesure()).map((n) => candidats?.find((l) => l[0] === n)).filter(Boolean);
    const palette = paletteCategories();
    // Bureaux à petite base exclus : un bureau de quelques exprimés n'étire pas l'échelle de la ville
    const parts = contenus.flat().filter((b) => b && (legi() ? b.circonscription === circCourante : b.code_commune === etat().commune)).map(partBureau).filter((p) => p.valeur != null && p.etat === "ok").map((p) => p.valeur);
    // Législatives : communes de la circonscription aussi (spec 0024), petites bases exclues
    if (legi()) for (const code of partiesCirc.communes.keys()) {
      const p = partCandidatCommune(code);
      if (p.valeur != null && p.exprimes >= 50) parts.push(p.valeur);
    }
    const avant = JSON.stringify(liste);
    // Liste ou candidat absent du tour : aucune teinte, rien à colorier ni à mettre en légende
    const teinte = choisies.length ? (couleurFamille(choisies.map((l) => ({ nuance: l[2], categorie: etatPage.nuances?.nuances[l[2]]?.categorie }))) ?? palette.sans_nuance) : null;
    liste = { seuils: teinte ? paliersPart(Math.max(0, ...parts)) : [], teinte };
    return JSON.stringify(liste) !== avant;
  }
  function couleursListe() {
    const n = seuilsPart().length + 1; // au plus quatre classes : les quatre intensités
    // Une seule classe (part toujours sous 0,5 %) : intensité claire, jamais lue comme une part forte
    return Array.from({ length: n }, (_, i) => teinteIntensite(liste.teinte, n === 1 ? 0 : Math.round((i * 3) / (n - 1))));
  }
  // Part cumulée (candidatures additionnées) : pas de classes des bureaux de France, celles des communes
  const cumul = () => partCandidat() && Boolean(ctx.mesure().ajouts);
  const plusieurs = () => Boolean(ctx.mesure().ajouts); // part de plusieurs candidatures
  const seuilsPartCalcules = () => (partCandidat() && !cumul() ? classesPart.part_candidat[tourPart()][String(etat().candidat)] : listePart() ? liste.seuils : ctx.seuilsMesure());
  // Paliers déplacés à la molette (décision du propriétaire du 06/11/2026, audit global D1) : part
  // d'une liste ou d'un candidat par bureau, report de voix probable ; par élection, mesure, tour,
  // candidature et commune ou circonscription, pour la visite. Report de voix probable : dans une
  // commune, les mêmes paliers quelle que soit la sélection (des points de pourcentage). Les paliers
  // des bureaux et ceux des communes sont distincts, comme leurs classes
  const persos = new Map();
  const cle = () => JSON.stringify([entree().id, etat().indicateur, tourPart(), panneaux(ctx.mesure()), etat().commune, circCourante]);
  const seuilsPart = () => (paliersBureaux() && persos.get(cle())) || seuilsPartCalcules();
  const seuilsSolde = () => persos.get(cle()) ?? SEUILS_SOLDE;
  const paliersBureaux = () => (listePart() && liste.teinte) || (solde() && etat().t1?.length && etat().t2 != null) || (partCandidat() && !cumul() && legendeDesBureaux);
  const paliers = () =>
    paliersBureaux()
      ? {
          modifiables: () => Array.isArray(solde() ? seuilsSolde() : seuilsPartCalcules()), // candidat absent du tour : aucun
          seuils: () => (solde() ? seuilsSolde() : seuilsPart()),
          calcules: () => (solde() ? SEUILS_SOLDE : seuilsPartCalcules()),
          unite: () => "%",
          decalage: () => (etat().indicateur === "taux_maintien" ? 100 : 0),
          appliquer: (s) => (s ? persos.set(cle(), s) : persos.delete(cle())),
        }
      : null;
  // Part d'un candidat (présidentielle) : sa teinte, comme aux communes
  const couleursPart = () => (listePart() ? (liste.teinte ? couleursListe() : [null]) : cumul() ? ctx.couleursMesure() : partCandidat() && !entree().libelles_mesures ? rampeTeinte(ctx.teinteCandidat(tourPart(), etat().candidat), seuilsPart().length + 1) : couleursClasses("sequentielle", seuilsPart()));
  const couleurPart = (v) => couleursPart()[classer(v, seuilsPart())];
  let legendeDesBureaux = false; // la légende décrit les bureaux (zoom 12) plutôt que les communes
  let legendeEcart = false; // comparaison par bureau dessinée : lignes des bureaux dans la légende
  // Mesures dont la légende passe aux bureaux : classes propres (part) ou comptes en bureaux (en tête)
  const legendePropre = () => partCandidat() || tete() || candidat();
  let comptes = new Map(); // en tête par bureau : catégorie ou candidat -> bureaux dessinés
  const communeDuBureau = new Map(); // id_bv du contour -> commune du bureau (annonce des communes vues)
  function partBureau(b) {
    // Législatives : un numéro de panneau désigne un autre candidat dans une autre circonscription
    if (legi() && b.circonscription !== circCourante) return { valeur: null, etat: "autre_circonscription" };
    const c = b[tourPart()];
    const voix = c?.voix && panneaux(ctx.mesure()).reduce((s, n) => s + (c.voix[n] ?? NaN), 0);
    if (!c?.exprimes || !Number.isFinite(voix)) return { valeur: null, etat: "non_calculable" };
    return { valeur: (voix * 100) / c.exprimes, voix, etat: c.exprimes < 50 ? "petite_base" : "ok" };
  }
  // Comparer deux sélections par bureau dans la commune choisie (ADR 0012, spec 0014 étape 2)
  const ecartSel = () => etat().indicateur === "ecart_elections" && Array.isArray(etat().selection) && Boolean(etat().commune) && (etat().echelle ?? "commune") === "commune";
  const mesureOfferte = () => ecartSel() || ((Boolean(bloc()?.mesures.includes(etat().indicateur)) || tete() || candidat() || partCandidat() || listePart()) && bureauxPermis(etat().indicateur) && (etat().echelle ?? "commune") === "commune");

  async function appariement() {
    const id = entree().id;
    if (!appariements.has(id)) appariements.set(id, (await chargerJson(`data/f3/${bloc().appariement}`)).communes);
    return appariements.get(id);
  }

  // Écarts de la source entre voix et exprimés d'un bureau : affichés, jamais corrigés
  async function anomaliesElection() {
    const id = entree().id;
    if (!anomalies.has(id)) {
      const liste = await chargerJson(`data/f3/${bloc().coherence}`);
      anomalies.set(id, Object.fromEntries(liste.filter((a) => a.code_bv).map((a) => [`${a.code_commune}/${a.code_bv}/${a.tour}`, `anomalie de la source au ${a.tour === "t1" ? "1er" : "2nd"} tour : ${fmt(a.voix)} voix pour ${fmt(a.exprimes)} exprimés`])));
    }
    return anomalies.get(id);
  }

  async function departement(dep) {
    const cle = `${entree().id}/${dep}`;
    if (!valeurs.has(cle)) {
      const reponse = await fetch(`data/f3/${bloc().valeurs.replace("{dep}", dep)}`);
      if (!reponse.ok && reponse.status !== 404) throw new Error(`bureaux ${cle} : ${reponse.status}`);
      valeurs.set(cle, reponse.status === 404 ? null : await reponse.json());
    }
    return valeurs.get(cle);
  }

  async function departementF2(dep) {
    if (!f2.has(dep)) {
      const reponse = await fetch(`data/f2/2026_muni/dep-${dep}.json`);
      if (!reponse.ok && reponse.status !== 404) throw new Error(`F2 ${dep} : ${reponse.status}`);
      f2.set(dep, new Map((reponse.status === 404 ? [] : await reponse.json()).map((c) => [c.code, c])));
    }
    return f2.get(dep);
  }

  // Listes de toutes les communes de plusieurs bureaux (f3_bureaux), Paris, Lyon, Marseille et
  // communes élues au 1er tour compris : liste en tête et part d'une liste. Le solde garde F2.
  async function departementListes(dep) {
    if (!listes.has(dep)) {
      const reponse = await fetch(`data/f3/${bloc().valeurs.replace("dep-{dep}", `listes-${dep}`)}`);
      if (!reponse.ok && reponse.status !== 404) throw new Error(`listes ${dep} : ${reponse.status}`);
      listes.set(dep, new Map(Object.entries(reponse.status === 404 ? {} : await reponse.json())));
    }
    return listes.get(dep);
  }
  const listesDe = (code) => listes.get(ctx.departementDe(code))?.get(code) ?? null;
  // Candidats d'un bureau : listes de sa commune (municipales) ou de sa circonscription
  // (législatives, <tour>/circonscriptions.json : {exprimes, candidats: [[panneau, « Prénom NOM »,
  // nuance, voix, élu]], …} par circonscription)
  const circonscriptions = new Map(); // élection -> {t1, t2}
  async function chargerCirconscriptions() {
    const id = entree().id;
    if (!circonscriptions.has(id)) {
      const [t1, t2] = await Promise.all(["t1", "t2"].map((t) => chargerJson(`data/f3/${id}/${t}/circonscriptions.json`)));
      circonscriptions.set(id, { t1, t2 });
    }
    return circonscriptions.get(id);
  }
  function listesBureau(b) {
    if (!legi()) return listesDe(b.code_commune);
    const c = circonscriptions.get(entree().id);
    return c ? { listes: { t1: c.t1[b.circonscription]?.candidats, t2: c.t2[b.circonscription]?.candidats } } : null;
  }
  const chargerListes = (deps) => (legi() ? [chargerCirconscriptions()] : deps.map(departementListes));
  // Législatives : une circonscription absente du 2nd tour a élu son député dès le 1er ; un bureau
  // absent du 2nd tour d'une circonscription qui en a eu un est absent, jamais « élu au 1er tour »
  const elueAuPremier = (b) => !circonscriptions.get(entree().id)?.t2[b.circonscription];
  const tourLegi = (b) => (etat().tour === "dernier" ? (elueAuPremier(b) ? "t1" : "t2") : etat().tour);
  // Report de voix probable et part d'un candidat des législatives : les candidats d'une
  // circonscription, celle de la commune choisie (parmi les siennes si elle est partagée,
  // `etat.circonscription`)
  async function circonscriptionsCommune(code) {
    const entrees = (await departement(ctx.departementDe(code))) ?? [];
    return [...new Set(entrees.filter((b) => b.code_commune === code).map((b) => b.circonscription))].sort();
  }
  // Voix de chaque candidat par commune et par circonscription (spec 0024, décision 6), fichier
  // communal du ministère : {commune: {circonscription: [exprimés de la partie, {panneau: voix}]}}
  const candidatsCommunes = new Map(); // `${élection}/${tour}/${dep}` -> contenu
  async function candidatsDep(tour, dep) {
    const cle = `${entree().id}/${tour}/${dep}`;
    if (!candidatsCommunes.has(cle)) {
      const reponse = await fetch(`data/f3/${entree().id}/${tour}/candidats/dep-${dep}.json`);
      if (!reponse.ok && reponse.status !== 404) throw new Error(`candidats ${cle} : ${reponse.status}`);
      candidatsCommunes.set(cle, reponse.status === 404 ? {} : await reponse.json());
    }
    return candidatsCommunes.get(cle);
  }
  const indexCandidats = new Map(); // `${élection}/${tour}` -> {circonscription: [départements]}
  async function departementsCirc(tour, circ) {
    const cle = `${entree().id}/${tour}`;
    if (!indexCandidats.has(cle)) indexCandidats.set(cle, await chargerJson(`data/f3/${entree().id}/${tour}/candidats/index.json`));
    return indexCandidats.get(cle)[circ] ?? [];
  }
  // Circonscriptions d'une commune : toutes ses parties du 1er tour, qu'elle ait un ou plusieurs
  // bureaux (spec 0024, critère 3)
  const circsDeCommune = async (code) => Object.keys((await candidatsDep("t1", ctx.departementDe(code)))[code] ?? {}).sort();
  // Parties des communes de la circonscription du candidat, au tour de la part : {commune: [exprimés, voix]}
  let partiesCirc = { cle: null, communes: new Map() };
  async function chargerPartiesCirc() {
    const circ = etat().circonscription;
    const tour = tourPart();
    const cleDe = () => JSON.stringify([entree().id, tourPart(), etat().circonscription]);
    const cle = cleDe();
    if (partiesCirc.cle === cle) return;
    const communes = new Map();
    for (const dep of circ ? await departementsCirc(tour, circ) : []) {
      for (const [code, parties] of Object.entries(await candidatsDep(tour, dep))) if (parties[circ]) communes.set(code, parties[circ]);
    }
    // Un choix plus récent (autre candidat, autre tour) l'emporte : sa réponse n'est pas écrasée
    if (cleDe() === cle) partiesCirc = { cle, communes };
  }
  // Part du candidat dans une commune : null hors de sa circonscription (aucune couleur ni motif)
  function partCandidatCommune(code) {
    const partie = partiesCirc.communes.get(code);
    if (!partie) return { valeur: null, etat: "hors_circonscription" };
    const [exprimes, voix] = partie;
    const v = panneaux(ctx.mesure()).reduce((s, n) => s + (voix[n] ?? NaN), 0);
    if (!exprimes || !Number.isFinite(v)) return { valeur: null, etat: "non_calculable", exprimes };
    return { valeur: (v * 100) / exprimes, voix: v, exprimes, etat: "ok" };
  }
  async function circonscriptionChoisie() {
    if (!etat().commune) return null;
    // Part d'un candidat : la circonscription du candidat choisi (spec 0024), sinon l'unique
    // circonscription de la commune ; report de voix probable : celles de ses bureaux
    const circs = legi() && listePart() ? await circsDeCommune(etat().commune) : await circonscriptionsCommune(etat().commune);
    return circs.includes(etat().circonscription) ? etat().circonscription : circs.length === 1 ? circs[0] : null;
  }
  const nomsCirconscriptions = new Map(); // élection -> {circonscription: nom}
  let circCourante = null; // circonscription des candidats affichés (choix, résumé, part)
  async function nomsCirc() {
    const id = entree().id;
    if (!nomsCirconscriptions.has(id)) nomsCirconscriptions.set(id, (await chargerJson(`data/f3/${id}/appariement_echelles.json`)).noms);
    return nomsCirconscriptions.get(id);
  }
  const communeListes = async (code) => (await departementListes(ctx.departementDe(code))).get(code) ?? null;

  async function communeF2(code) {
    return (await departementF2(ctx.departementDe(code))).get(code) ?? null;
  }

  // Tour d'une commune pour la liste en tête : le tour choisi, ou le dernier qui a eu lieu
  function tourTete(code) {
    if (etat().tour !== "dernier") return etat().tour;
    return listesDe(code)?.listes.t2 ? "t2" : "t1";
  }
  function resultatTete(b) {
    // Législatives : le 2nd tour si le bureau en a eu un (circonscription sans élu au 1er tour)
    const tour = legi() ? tourLegi(b) : tourTete(b.code_commune);
    const c = listesBureau(b);
    return { tour, ...teteBureau(b[tour], c?.listes[tour], etatPage.nuances?.nuances) };
  }
  function etatCarteTete(r) {
    const palette = paletteCategories();
    // Rapport de force : l'intensité de la catégorie dit la part de la liste en tête du bureau
    if (r.etat === "categorie") return { couleur: teinteIntensite(palette[r.categorie], intensiteTete(r.part, r.listes).classe), motif: null };
    if (r.etat === "sans_nuance") return { couleur: palette.sans_nuance, motif: null };
    if (r.etat === "egalite") return { couleur: null, motif: "egalite" };
    return { couleur: null, motif: "hachures" };
  }
  const texteTete = (r) => (r.etat === "non_calculable" ? "—" : r.etat === "egalite" ? `égalité : ${r.ex_aequo.join(" ; ")}` : `${r.nom}${r.nuance ? ` (${etatPage.nuances?.nuances[r.nuance]?.libelle ?? r.nuance})` : ", sans nuance attribuée"} : ${fmt(r.voix)} voix, ${r.part.toFixed(1).replace(".", ",")} % des exprimés`);

  // Statut de la commune pour la mesure : par_bureau à chaque tour exigé, sinon le premier autre
  function statut(app, code) {
    const a = app[code];
    if (!a) return "un_seul_bureau";
    const tours = tete() ? [tourTete(code)] : candidat() || partCandidat() || listePart() ? [tourPart()] : toursMesure();
    return tours.every((t) => a[t]?.statut === "par_bureau") ? "par_bureau" : (tours.map((t) => a[t]?.statut).find((s) => s && s !== "par_bureau") ?? "absent");
  }

  const selection = () => ({ t1: etat().t1 ?? [], t2: etat().t2 ?? null });
  function valeur(b) {
    return valeurBureau({ mesure: etat().indicateur, bureau: b, tour: toursMesure().length === 2 ? "t2" : toursMesure()[0], selection: selection() });
  }

  // Classes : celles de la commune pour la participation et l'écart, fixes pour le solde
  function couleurDe(v) {
    if (v.valeur == null) return null;
    if (modeNuances()) return v.valeur === 0 ? couleurZeroVoix() : couleursNuances()[classer(v.valeur, nuances.seuils)];
    // Législatives, candidat à 0 voix : classe « 0 voix » à part (spec 0021, règle A)
    if (listePart()) return !liste.teinte ? null : legi() && v.valeur === 0 ? couleurZeroVoix() : couleurPart(v.valeur); // mêmes paliers que ses bureaux
    if (!solde()) return couleurValeur(ctx.mesure(), v.valeur, ctx.seuilsMesure(), ctx.couleursMesure());
    const x = etat().indicateur === "taux_maintien" ? v.valeur - 100 : v.valeur;
    return couleursClasses("divergente", seuilsSolde())[classer(x, seuilsSolde())];
  }

  function couches(source) {
    const commun = { source, "source-layer": COUCHE, minzoom: 12 };
    const p = PREFIXE[source];
    carte().addLayer({ id: `${p}-motif`, type: "fill", ...commun, paint: { "fill-pattern": "points", "fill-opacity": ["case", ["==", ["feature-state", "motif"], "points"], 1, 0] } });
    carte().addLayer({ id: `${p}-hachures`, type: "fill", ...commun, paint: { "fill-pattern": "hachures", "fill-opacity": ["case", ["==", ["feature-state", "motif"], "hachures"], 1, 0] } });
    carte().addLayer({ id: `${p}-egalite`, type: "fill", ...commun, paint: { "fill-pattern": "egalite", "fill-opacity": ["case", ["==", ["feature-state", "motif"], "egalite"], 1, 0] } });
    carte().addLayer({ id: `${p}-couleur`, type: "fill", ...commun, paint: { "fill-color": ["coalesce", ["feature-state", "couleur"], "#000000"], "fill-opacity": ["case", ["==", ["feature-state", "couleur"], null], 0, ctx.opaciteCouleurs()] } });
    carte().addLayer({ id: `${p}-limites`, type: "line", ...commun, paint: { "line-color": "#111214", "line-width": ["case", ["boolean", ["feature-state", "dessine"], false], 0.8, 0] } });
    // Bureau survolé : contour clair, comme une commune survolée (carte.js)
    carte().addLayer({ id: `${p}-survol`, type: "line", ...commun, paint: { "line-color": "#ffffff", "line-width": ["case", ["boolean", ["feature-state", "survol"], false], 2.5, 0] } });
    // Bureau de la fiche : contour blanc et noir, comme la commune choisie (filtre posé par marquerBureau)
    const aucun = ["==", ["get", "id_bv"], ""];
    carte().addLayer({ id: `${CHOISI[source]}-halo`, type: "line", ...commun, filter: aucun, paint: { "line-color": "#ffffff", "line-width": 6 } });
    carte().addLayer({ id: CHOISI[source], type: "line", ...commun, filter: aucun, paint: { "line-color": "#000000", "line-width": 2.5 } });
  }
  let tuilesVilles = null; // tuiles des plans de l'élection affichée (une source par élection)
  function ajouterCouche() {
    const base = new URL("data/f3/", location.href).href;
    // 2007 et 2012 : plans des villes seuls, les tuiles de 2022 ne sont pas chargées (audit de
    // performance du 23/11/2026)
    if (!carte().getSource(SOURCE) && !PLANS_SEULS[entree().id]) {
      carte().addSource(SOURCE, { type: "vector", tiles: [`${base}${TUILES}`], minzoom: 12, maxzoom: 12, promoteId: "id_bv", attribution: "Bureaux : Etalab, REU juin 2022 ; Bordeaux Métropole, 2026 (Licence Ouverte)" });
      couches(SOURCE);
    }
    const voulues = bloc().tuiles_villes ?? null;
    if (voulues === tuilesVilles) return;
    if (carte().getSource(SOURCE_VILLES)) {
      for (const l of carte().getStyle().layers.filter((x) => x.source === SOURCE_VILLES)) carte().removeLayer(l.id);
      carte().removeSource(SOURCE_VILLES);
    }
    tuilesVilles = voulues;
    if (!voulues) return;
    const plans = Object.values(bloc().plans ?? {}).join(" ; ");
    carte().addSource(SOURCE_VILLES, { type: "vector", tiles: [`${base}${voulues}/{x}/{y}.pbf`], minzoom: 12, maxzoom: 12, promoteId: "id_bv", attribution: `Bureaux : ${plans}` });
    couches(SOURCE_VILLES);
  }
  // Bureau de la fiche (ou aucun) : contour sur la carte ; le résumé de la commune garde ses chiffres
  // sous le titre « Résultats de la commune » tant qu'un bureau est affiché
  function marquerBureau(b) {
    const filtre = ["==", ["get", "id_bv"], b?.id_bv ?? ""];
    for (const c of Object.values(CHOISI)) for (const id of [`${c}-halo`, c]) if (carte().getLayer(id)) carte().setFilter(id, filtre);
  }

  // États etatsPeints (id_bv -> {couleur, motif}) : relus par l'export en image
  const etatsPeints = new Map();
  let survole = null; // bureau sous le pointeur (contour clair, marquerSurvol)
  // Commune sous ses bureaux dessinés : sans couleur ni motif (demande du propriétaire du 11/11/2026).
  // Sa couleur passait sous les bureaux à petite base (motif seul) et débordait sur leurs bords, les
  // contours de la commune et des bureaux n'étant pas tout à fait les mêmes. Sa couleur lui est
  // rendue quand ses bureaux ne sont plus dessinés, sauf si la page l'a repeinte entre-temps
  const masquees = new Map(); // code commune -> {couleur, motif} d'avant le masque
  const sourceCommune = (code) => `dep-${ctx.departementDe(code)}`;
  // Paris, Lyon et Marseille : un seul contour pour la ville (75056, 69123, 13055), des bureaux aux
  // codes d'arrondissement ; masquer l'arrondissement laissait la couleur de la ville sous ses
  // bureaux, en liseré sur la carte et sur l'image exportée (signalé par le propriétaire le 22/11/2026)
  const contourDe = (code) => VILLES_A_ARRONDISSEMENTS.find((v) => +code >= v.premier && +code <= v.dernier)?.ville ?? code; // commun.js
  // Jamais de motif sur la commune masquée, plan d'une ville compris : posé sous les bureaux, il
  // paraissait à travers ceux qui sont transparents (petite base, sans couleur, couleurs
  // translucides), comme si le bureau était sans valeur (signalé par le propriétaire le 29/11/2026).
  // Les zones hors de tout bureau d'un plan (bois de Boulogne et de Vincennes) restent sans motif
  function masquer(arrondissement) {
    const code = contourDe(arrondissement);
    const source = sourceCommune(code);
    if (masquees.has(code) || !carte()?.getSource(source)) return;
    const avant = carte().getFeatureState({ source, id: code });
    masquees.set(code, { couleur: avant.couleur ?? null, motif: avant.motif ?? null, valeur: avant.valeur ?? null });
    carte().setFeatureState({ source, id: code }, { couleur: null, motif: null, valeur: null, masque: true });
  }
  function demasquer(codes = [...masquees.keys()]) {
    for (const code of new Set(codes.map(contourDe))) {
      const avant = masquees.get(code);
      if (!avant) continue;
      const source = sourceCommune(code);
      if (!carte()?.getSource(source)) continue;
      const etat = carte().getFeatureState({ source, id: code });
      // Repeinte depuis (autre mesure, autre tour) : sa nouvelle couleur reste
      const intacte = etat.masque && etat.couleur == null && etat.motif == null;
      carte().setFeatureState({ source, id: code }, intacte ? { ...avant, masque: false } : { masque: false });
      masquees.delete(code);
    }
  }
  function effacer() {
    etatsPeints.clear();
    orphelins.clear();
    demasquer();
    survole = null; // l'état « survol » part avec les autres : le prochain mouvement le repose
    for (const source of [SOURCE, SOURCE_VILLES]) if (carte()?.getSource(source)) carte().removeFeatureState({ source, sourceLayer: COUCHE });
  }
  // `valeur` : chiffre de la couleur, relu par l'export en relief (spec 0018) ; aucun sans couleur
  function peindre(id, etatBureau) {
    const valeur = etatBureau.couleur ? (etatBureau.valeur ?? null) : null;
    etatsPeints.set(id, { couleur: etatBureau.couleur ?? null, motif: etatBureau.motif ?? null, valeur });
    carte().setFeatureState({ source: sourceDe(id), sourceLayer: COUCHE, id }, { ...etatBureau, valeur, dessine: true });
    masquer(id.split("_")[0]);
  }
  // Contours de juin 2022 d'une commune masquée sans bureau à cette élection (renumérotés ou
  // redécoupés, Nantes en 2026) : hachurés, sinon le fond sombre de la carte y paraissait (11/11/2026)
  const orphelins = new Set();
  const communesPlan = new Set(); // communes dessinées par le plan de la ville : leurs contours de 2022 ne sont pas des orphelins
  // Les tuiles de 2022 portent deux découpages superposés à Bordeaux Métropole : Etalab 2022 et les
  // secteurs de 2026 (`@bm`). Seul le découpage dessiné dans la commune peut avoir des orphelins :
  // un contour de l'autre recouvre des bureaux dessinés, et ses hachures paraissaient à travers
  // ceux qui sont transparents (signalé par le propriétaire le 29/11/2026)
  const decoupage = (id) => (id.endsWith("@bm") ? "bm" : "2022");
  function hachurerOrphelins(numero, connus) {
    const dessines = new Map(); // commune -> découpages de ses bureaux dessinés
    for (const id of etatsPeints.keys()) {
      const code = contourDe(id.split("_")[0]);
      if (!dessines.has(code)) dessines.set(code, new Set());
      dessines.get(code).add(decoupage(id));
    }
    carte().once("idle", () => {
      if (numero !== generation || !masquees.size || !carte().getSource(SOURCE)) return;
      for (const f of carte().querySourceFeatures(SOURCE, { sourceLayer: COUCHE })) {
        const id = f.properties.id_bv;
        const code = contourDe(id.split("_")[0]);
        if (etatsPeints.has(id) || connus.has(id) || !masquees.has(code) || communesPlan.has(code) || !dessines.get(code)?.has(decoupage(id))) continue;
        orphelins.add(id);
        peindre(id, { couleur: null, motif: "hachures" });
      }
    });
  }
  // Pour l'export : tuiles des contours et état de chaque bureau dessiné dans la vue
  const etatsDessines = () => (etatsPeints.size ? { tuiles: `${new URL("data/f3/", location.href).href}${TUILES}`, tuilesVilles: tuilesVilles && `${new URL("data/f3/", location.href).href}${tuilesVilles}/{x}/{y}.pbf`, plans: tuilesVilles ? Object.values(bloc().plans ?? {}) : [], couche: COUCHE, etats: [...etatsPeints] } : null);

  // Bureaux des départements visibles, coloriés quand leur commune le permet
  let generation = 0; // un appel plus récent l'emporte sur un appel resté en attente du réseau
  // Résolu quand le dernier dessin demandé est fini, même si un appel plus récent a remplacé
  // celui-ci : l'export relit alors les bureaux repeints (paliers changés, 11/11/2026)
  let dernier = Promise.resolve();
  async function actualiser() {
    dernier = dessiner();
    let attendu;
    do {
      attendu = dernier;
      await attendu;
    } while (attendu !== dernier);
  }
  async function dessiner() {
    const numero = ++generation;
    // Fiche d'un bureau : refaite au nouveau tour ou à la nouvelle mesure, retirée hors de sa commune
    // (à une autre élection, le même contour : ses chiffres de cette élection, ou plus de fiche)
    if (bureauFiche && (etat().commune !== bureauFiche.code_commune || !mesureOfferte() || !bloc())) effacerFicheBureau();
    else if (bureauFiche && document.getElementById("fiche-bureau")) rafraichirFicheBureau().catch((erreur) => console.error(erreur));
    const c = carte();
    if (!c || !etatPage.carteChargee || !bloc()) return;
    if (partCandidat()) await chargerClassesPart();
    if (numero !== generation) return;
    const actif = mesureOfferte() && c.getZoom() >= bloc().zoom_min;
    // La légende passe aux bureaux au zoom des bureaux, et en revient
    if (legendePropre() && actif !== legendeDesBureaux) {
      legendeDesBureaux = actif;
      ctx.afficherLegende();
    } else if (!legendePropre()) legendeDesBureaux = false;
    if (legendeEcart && !(ecartSel() && actif)) {
      legendeEcart = false;
      ctx.afficherLegende();
    }
    // Juste avant le zoom des bureaux : leurs chiffres sont demandés d'avance, sans rien dessiner
    if (!actif && mesureOfferte() && c.getZoom() >= bloc().zoom_min - 1.5) {
      const b = c.getBounds();
      const deps = choisirDepartements({ zoom: 12, ouest: b.getWest(), sud: b.getSouth(), est: b.getEast(), nord: b.getNorth() }, etatPage.index, []);
      if (deps.length <= 4) Promise.all([appariement(), ...deps.map(departement), ...(tete() ? chargerListes(deps) : [])]).catch(() => {});
    }
    effacer();
    if (!actif) {
      dessines = 0;
      actifAvant = false;
      return afficherMillesime();
    }
    ajouterCouche();
    if (ecartSel()) return dessinerEcart(numero);
    const bornes = c.getBounds();
    const vue = { zoom: c.getZoom(), ouest: bornes.getWest(), sud: bornes.getSouth(), est: bornes.getEast(), nord: bornes.getNorth() };
    const deps = choisirDepartements(vue, etatPage.index, []);
    const [app, ...contenus] = await Promise.all([appariement(), ...deps.map(departement), ...(tete() || modeNuances() ? chargerListes(deps) : [])]);
    if (solde() && muni()) await preparerCommune2026();
    if (listePart() && etat().commune) await (legi() ? chargerCirconscriptions() : communeListes(etat().commune));
    const circ = legi() && (solde() || listePart()) ? (candidatLegi() ? etat().circonscription : await circonscriptionChoisie()) : null;
    if (numero !== generation) return;
    if (legi()) circCourante = circ;
    // Paliers d'après le département de la commune choisie, même s'il est hors de la vue
    const depChoisi = listePart() && etat().commune && !legi() ? await departement(ctx.departementDe(etat().commune)) : null;
    if (numero !== generation) return;
    if (depChoisi && preparerListe([depChoisi])) ctx.afficherLegende();
    effacer();
    comptes = new Map();
    communeDuBureau.clear();
    communesPlan.clear();
    const compter = (cle) => comptes.set(cle, (comptes.get(cle) ?? 0) + 1);
    const communes = new Set();
    const partielles = new Set();
    for (const entrees of contenus.slice(0, deps.length)) {
      for (const b of entrees ?? []) {
        if (!b.id_bv || statut(app, b.code_commune) !== "par_bureau") continue;
        communeDuBureau.set(b.id_bv, b.code_commune);
        if (sourceDe(b.id_bv) === SOURCE_VILLES) communesPlan.add(contourDe(b.code_commune));
        if ((solde() || listePart()) && muni() && b.code_commune !== etat().commune) continue; // listes propres à chaque commune
        // Législatives, part des nuances (spec 0024, décision 3) : chaque bureau, paliers des communes
        if (modeNuances()) {
          if (!etat().nuances?.length) continue;
          const p = partNuancesBureau(b);
          peindre(b.id_bv, p.valeur == null ? { couleur: null, motif: "hachures" } : { couleur: p.valeur === 0 ? couleurZeroVoix() : couleursNuances()[classer(p.valeur, nuances.seuils)], motif: null, valeur: p.valeur });
          communes.add(b.code_commune);
          continue;
        }
        // Candidat choisi : bureaux de sa circonscription ; la commune partagée reste masquée sous
        // ceux d'une autre circonscription (sa valeur est celle de sa seule partie)
        if (candidatLegi() && b.circonscription !== circ) continue;
        // Commune en partie coloriée : elle garde sa couleur sous ses autres bureaux
        if (legi() && (solde() || listePart()) && b.circonscription !== circ) { partielles.add(b.code_commune); continue; } // candidats propres à chaque circonscription
        if (legi() && listePart() && tourPart() === "t2" && elueAuPremier(b)) { partielles.add(b.code_commune); continue; } // pas de 2nd tour à colorier
        if (partCandidat() || listePart()) {
          const p = partBureau(b);
          const couleur = p.valeur == null ? null : legi() && p.valeur === 0 ? couleurZeroVoix() : couleurPart(p.valeur);
          peindre(b.id_bv, { couleur: p.etat === "petite_base" ? null : couleur, motif: p.valeur == null ? "hachures" : p.etat === "petite_base" ? "points" : null, valeur: p.valeur });
          communes.add(b.code_commune);
          continue;
        }
        if (candidat()) {
          const r = candidatEnTete(b[etat().tour]);
          compter(r.etat === "valeur" ? r.panneau : r.etat);
          peindre(b.id_bv, r.etat === "valeur" ? { couleur: teinteIntensite(ctx.teinteCandidat(etat().tour, r.panneau), intensiteTete(r.part, r.candidats).classe), motif: null } : { couleur: null, motif: r.etat === "egalite" ? "egalite" : "hachures" });
          communes.add(b.code_commune);
          continue;
        }
        if (tete()) {
          // Commune sans listes connues (scrutin sans liste en tête par bureau) : elle reste à son échelle
          if (!listesBureau(b)) continue;
          const r = resultatTete(b);
          // Législatives, 2nd tour : circonscription dont le député est élu dès le 1er tour
          if (legi() && r.tour === "t2" && elueAuPremier(b)) {
            compter("pas_de_2nd_tour");
            peindre(b.id_bv, { couleur: null, motif: "points" });
            communes.add(b.code_commune);
            continue;
          }
          compter(r.etat === "categorie" ? r.categorie : r.etat);
          peindre(b.id_bv, etatCarteTete(r));
          communes.add(b.code_commune);
          continue;
        }
        const v = valeur(b);
        const couleur = couleurDe(v);
        const motif = v.valeur == null ? "hachures" : v.etat === "petite_base" ? "points" : null;
        peindre(b.id_bv, { couleur: motif === "points" ? null : couleur, motif, valeur: v.valeur });
        communes.add(b.code_commune);
      }
    }
    demasquer([...partielles]);
    hachurerOrphelins(numero, communeDuBureau);
    dessines = communes.size;
    dessinesMetropole = [...communes].some((code) => Object.values(app[code] ?? {}).some((t) => t?.source === "bordeaux_metropole"));
    if (legendeDesBureaux && (tete() || candidat())) ctx.afficherLegende(); // comptes de la vue
    afficherMillesime();
    // Annonce unique à l'apparition des bureaux : communes dont un bureau est rendu dans la vue
    c.once("idle", () => {
      const vues = new Set(c.queryRenderedFeatures({ layers: couchesDe(["limites"]).filter((l) => c.getLayer(l)) }).filter((f) => f.state?.dessine).map((f) => communeDuBureau.get(f.properties.id_bv)));
      if (!actifAvant && vues.size) annoncer(annonceBureaux(vues.size), "annonce");
      actifAvant = vues.size > 0;
    });
  }

  function afficherMillesime() {
    corrigerAide();
    const texte = ecartSel() && carte()?.getZoom() >= bloc().zoom_min ? texteEcart() : texteMillesime(entree().id, dessines, dessinesMetropole);
    el("bureaux-millesime").hidden = !texte;
    el("bureaux-millesime").textContent = texte ?? "";
  }

  // Contour de bureau dessiné sous le pointeur, ou null
  function contourSous(point) {
    const c = carte();
    if (!couchesDe(["couleur"]).some((l) => c?.getLayer(l)) || c.getZoom() < bloc().zoom_min || !mesureOfferte()) return null;
    return c.queryRenderedFeatures(point, { layers: couchesDe(["couleur", "hachures", "motif", "egalite"]).filter((l) => c.getLayer(l)) }).find((x) => x.state?.dessine) ?? null;
  }
  // Bureau dessiné sous le pointeur, ou null (la commune dessous répond alors)
  function bureauSous(point) {
    const f = contourSous(point);
    if (!f) return null;
    const id = f.properties.id_bv;
    // Le contour donne le département ; la commune est celle du bureau (Paris, Lyon, Marseille :
    // contours codés par arrondissement, bureaux sous le code de la ville)
    return (valeurs.get(`${entree().id}/${ctx.departementDe(id.split("_")[0])}`) ?? []).find((x) => x.id_bv === id) ?? null;
  }
  function bloc_(point) {
    const id = contourSous(point)?.properties.id_bv;
    if (orphelins.has(id)) {
      const div = document.createElement("div");
      div.append(Object.assign(document.createElement("strong"), { textContent: ctx.nomCommune(id.split("_")[0]) ?? "Bureau" }), Object.assign(document.createElement("p"), { textContent: "Contour d'un bureau de juin 2022 sans bureau du même numéro à cette élection (bureaux renumérotés ou redécoupés depuis) : aucun chiffre." }));
      return div;
    }
    if (ecartSel()) {
      const f = contourSous(point);
      return f && ecart?.commune === etat().commune && ecart.parContour.has(f.properties.id_bv) ? blocEcart(ecart.parContour.get(f.properties.id_bv)) : null;
    }
    const b = bureauSous(point);
    if (!b) return null;
    const div = infobulleBureau(b, b.code_commune);
    // Plan publié par la ville (spec 0020, critère 19) : provenance dite dans l'infobulle
    if (sourceDe(b.id_bv) === SOURCE_VILLES) div.append(Object.assign(document.createElement("p"), { className: "mention-infobulle", textContent: texteContour(b.id_bv, bloc().plans) }));
    return div;
  }

  // Fiche d'un bureau cliqué (demande du 31/10/2026), en tête du panneau d'analyse : chaque
  // candidature sur une ligne, sa part dans le bureau en couleur et dans la ville en gris, sur la
  // même échelle ; puis la participation des deux. Chiffres du bureau : jeu agrégé ; de la ville :
  // ministère ; jamais déduits l'un de l'autre. La fiche de la commune reste dessous.
  let bureauFiche = null;
  let electionFiche = null; // élection des chiffres de bureauFiche
  function effacerFicheBureau() {
    document.getElementById("fiche-bureau")?.remove();
    bureauFiche = null;
    marquerBureau(null);
  }
  async function rafraichirFicheBureau() {
    const avant = bureauFiche;
    let b = avant;
    if (electionFiche !== entree().id) {
      const entrees = await departement(ctx.departementDe(avant.code_commune));
      const app = await appariement();
      b = statut(app, avant.code_commune) === "par_bureau" ? ((entrees ?? []).find((x) => x.id_bv && x.id_bv === avant.id_bv) ?? null) : null;
    }
    if (bureauFiche !== avant) return; // un autre clic entre-temps
    if (b) await ficheBureau(b);
    else effacerFicheBureau();
  }
  // Survol : seul un bureau dessiné est marqué ; hors des bureaux, la marque s'efface
  const marquerSurvol = (id) => {
    if (id === survole) return;
    if (survole != null && carte().getSource(sourceDe(survole))) carte().setFeatureState({ source: sourceDe(survole), sourceLayer: COUCHE, id: survole }, { survol: false });
    survole = id;
    if (id != null) carte().setFeatureState({ source: sourceDe(id), sourceLayer: COUCHE, id }, { survol: true });
  };
  carte().on("mousemove", (e) => marquerSurvol(contourSous(e.point)?.id ?? null));
  carte().on("mouseout", () => marquerSurvol(null));
  carte().on("click", (e) => {
    effacerFicheBureau();
    // Comparaison de deux sélections : la fiche du bureau reprend le résumé visuel de l'infobulle
    if (ecartSel()) {
      const f = contourSous(e.point);
      const x = f && ecart?.commune === etat().commune ? ecart.parContour.get(f.properties.id_bv) : null;
      if (x) ficheEcartBureau(x);
      return;
    }
    const b = bureauSous(e.point);
    if (b) ficheBureau(b).catch((erreur) => console.error(erreur));
  });
  el("fermer-selection").addEventListener("click", effacerFicheBureau);

  // Report de voix probable (spec 0026) : nom et couleur de chaque candidature choisie aux deux
  // tours ; voix(tour, n) : celles du bureau, ou de la commune (fichier communal du ministère)
  // listes : celles du fichier communal (F2) pour la fiche d'une commune, qui peut n'avoir qu'un
  // bureau et manquer aux listes des bureaux ; sinon celles des bureaux
  async function candidaturesSolde(code, b, voix, listes = null) {
    const { t1, t2 } = selection();
    const decrire = async (t) => {
      if (legi()) {
        const l = (await chargerCirconscriptions())[t]?.[b?.circonscription]?.candidats ?? [];
        return (n) => ({ nom: l.find((y) => y[0] === n)?.[1] ?? `Candidat ${n}`, couleur: couleurNuance(l.find((y) => y[0] === n)?.[2]) });
      }
      if (muni()) {
        const c = listes ?? (await communeListes(code));
        return (n) => ({ nom: c?.listes[t]?.find((l) => l[0] === n)?.[1] ?? `Liste ${n}`, couleur: couleurNuance(c?.listes[t]?.find((l) => l[0] === n)?.[2]) });
      }
      return (n) => {
        const x = etatPage.candidats?.[t]?.find((y) => y.no_panneau === n);
        return { nom: x ? (x.libelle_abrege ?? `${x.prenom} ${x.nom}`) : `Panneau ${n}`, couleur: ctx.teinteCandidat(t, n) };
      };
    };
    const [d1, d2] = await Promise.all([decrire("t1"), decrire("t2")]);
    return [t1.map((n) => ({ numero: n, ...d1(n), voix: voix("t1", n) })), t2 == null ? [] : [{ numero: t2, ...d2(t2), voix: voix("t2", t2) }]];
  }

  // Report de voix probable d'une commune, bloc de sa fiche (carte.js) ; null : rien à montrer
  async function noeudSoldeCommune(code) {
    if (!solde() || legi()) return null;
    const c = muni() ? await communeF2(code) : null; // chargé avant le calcul, qui le lit
    const v = valeurCommune(code);
    if (!v.s || v.solde == null) return null;
    const voix = (t, n) => (muni() ? c?.listes[t]?.find((l) => l[0] === n)?.at(-1) : etatPage.valeurs[t]?.[code]?.voix?.[n]) ?? null;
    const exprimes = ["t1", "t2"].map((t) => (muni() ? c?.[t]?.exprimes : etatPage.valeurs[t]?.[code]?.exprimes) ?? null);
    const [m, cotes] = await Promise.all([import("./presentation_resultats.js?v=19eeb3ff99"), candidaturesSolde(code, null, voix, c)]);
    if (etat().commune !== code) return null;
    const r = m.structureSolde({ lieu: `à ${ctx.nomCommune(code) ?? code}`, mesure: etat().indicateur, s: v.s, solde: v.solde, cotes, exprimes });
    return r && m.noeudMesure(r);
  }
  // Écrit dans la fiche de la commune, à la place de la phrase de carte.js (spec 0026)
  function soldeCommune(code) {
    noeudSoldeCommune(code).then((n) => {
      if (!n || etat().commune !== code) return;
      el("selection-indicateur").classList.remove("bloc-resultat");
      el("selection-indicateur").replaceChildren(n);
    }, console.error);
  }

  async function ficheBureau(b, { focus = false } = {}) {
    const code = b.code_commune;
    bureauFiche = b;
    electionFiche = entree().id;
    const dep = ctx.departementDe(code);
    let tour = tourPart();
    let lignes = []; // [nom, teinte, voix du bureau, voix de la ville, numéro de panneau, nuance]
    let exprimesVille = null;
    await ctx.chargerParticipation(tour);
    let circ = null; // législatives : la circonscription du bureau sert de référence
    if (legi()) {
      const c = await chargerCirconscriptions();
      tour = tourLegi(b);
      circ = c[tour][b.circonscription] ?? null;
      exprimesVille = circ?.exprimes ?? null;
      lignes = (circ?.candidats ?? []).map((l) => [l[1], couleurNuance(l[2]), b[tour]?.voix?.[l[0]], l[3], l[0], l[2]]);
    } else if (muni()) {
      const c = await communeListes(code);
      if (tete()) tour = tourTete(code);
      exprimesVille = c?.[tour]?.exprimes ?? null;
      lignes = (c?.listes[tour] ?? []).map((l) => [l[1], couleurNuance(l[2]), b[tour]?.voix?.[l[0]], l.at(-1), l[0]]); // voix : dernier champ (export_f4)
    } else if (b[tour]?.voix) {
      await Promise.all(etatPage.candidats[tour].map((x) => ctx.chargerCandidat(tour, x.no_panneau)));
      const ville = etatPage.valeurs[tour]?.[code];
      exprimesVille = ville?.exprimes ?? null;
      lignes = etatPage.candidats[tour].map((x) => [`${x.libelle_abrege ?? `${x.prenom} ${x.nom}`}`, ctx.teinteCandidat(tour, x.no_panneau), b[tour].voix[x.no_panneau], ville?.voix?.[x.no_panneau], x.no_panneau]);
    }
    // La commune choisie par le même clic (carte.js) : la fiche s'affiche une fois sa fiche ouverte
    for (let i = 0; i < 40 && etat().commune !== code; i++) await new Promise((ok) => setTimeout(ok, 50));
    if (bureauFiche !== b || etat().commune !== code) return;
    const t = b[tour];
    const notes = [];
    if (!t && legi() && tour === "t2" && elueAuPremier(b)) notes.push("Pas de 2nd tour dans la circonscription de ce bureau : député élu dès le 1er tour.");
    else if (!t) notes.push("Ce bureau n'a pas de résultat à ce tour (absent de la source) : il n'est pas compté pour zéro.");
    const ville = circ ?? etatPage.valeurs[tour]?.[code];
    notes.push(`Chiffres du bureau : jeu agrégé des résultats par bureau (data.gouv.fr) ; ${legi() ? `de la circonscription (${b.circonscription}) : fichier par circonscription` : "de la ville : fichier par commune"}. ${texteContour(b.id_bv, bloc().plans)}`);
    const m = await import("./presentation_resultats.js?v=19eeb3ff99");
    if (bureauFiche !== b) return;
    const numero = b.code_bv.replace(/^0+(?=\d)/, "");
    const reference = circ ? m.REFERENCES.circonscription : m.REFERENCES.ville;
    const libelleNuance = (n) => (n ? `${etatPage.nuances?.nuances?.[n]?.libelle ?? n} (${n})` : null);
    // Plusieurs candidatures cochées : leur part cumulée, bureau et ville (ou circonscription), barre
    // découpée par candidature, sa part au survol ; une voix absente : part non calculable, jamais 0
    const cochees = (partCandidat() || listePart()) && plusieurs() && t?.exprimes ? panneaux(etat()).map((n) => lignes.find((l) => l[4] === n)).filter(Boolean) : [];
    const details = (i) => cochees.map((l) => ({ numero: l[4], nom: l[0], couleur: l[1], voix: l[2 + i] }));
    const cumul = cochees.length > 1 ? m.structureCumul({ titre: `Part cumulée de ${cochees.map((l) => l[0]).join(", ")}`, couleur: couleursPart().at(-1) ?? "#8e8c86", cotes: [{ nom: `Bureau ${numero}`, exprimes: t.exprimes, details: details(0) }, { nom: circ ? "Circonscription entière" : "Ville entière", exprimes: exprimesVille, details: details(1) }] }) : null;
    // Part des nuances cochées dans le bureau, la valeur de la carte (spec 0024, critère 2)
    const nuances = modeNuances() && etat().nuances?.length ? Object.assign(document.createElement("p"), { className: "ligne-mesure", textContent: `${libelleNuancesCochees()} : ${texteNuancesBureau(b)} des exprimés du bureau` }) : null;
    // Report de voix probable : en tête de la fiche, comme la comparaison de deux sélections
    const vr = solde() ? valeur(b) : null;
    const blocSolde = vr?.s && vr.solde != null ? m.structureSolde({ lieu: `au bureau ${numero}`, mesure: etat().indicateur, s: vr.s, solde: vr.solde, exprimes: [b.t1?.exprimes ?? null, b.t2?.exprimes ?? null], cotes: await candidaturesSolde(code, b, (tr, n) => b[tr]?.voix?.[n] ?? null) }) : null;
    if (bureauFiche !== b) return;
    const section = m.ficheResultats({
      id: "fiche-bureau",
      titre: `Bureau ${numero}, ${tour === "t2" ? "2nd" : "1er"} tour`,
      choix: "bureau",
      participation: t ? m.structureParticipation({ echelon: "bureau", valeurs: t, reference: { nom: reference, valeurs: ville } }) : null,
      mesure: blocSolde ?? cumul ?? (nuances && m.mesureNoeud(nuances)),
      mesureEnTete: Boolean(blocSolde),
      lignes: t?.exprimes ? m.structureLignes({ choix: "bureau", reference, lignes: lignes.map(([nom, teinte, vb, vv, n, nuance]) => ({ nom, sousNom: legi() ? libelleNuance(nuance) : null, teinte, numero: n, mesure: (partCandidat() || listePart()) && panneaux(etat()).includes(n), choix: vb == null ? null : (vb * 100) / t.exprimes, reference: vv == null || !exprimesVille ? null : (vv * 100) / exprimesVille, voix: vb, voixReference: vv })) }) : null,
      notes,
    });
    document.getElementById("fiche-bureau")?.remove();
    el("titre-selection").after(section);
    marquerBureau(b);
    // Annoncée ; depuis le tableau (clavier), le focus va à son titre
    annoncer(`Fiche du bureau ${b.code_bv.replace(/^0+(?=\d)/, "")} affichée en tête du panneau.`, "annonce");
    if (focus) {
      const titre = section.querySelector("h3");
      titre.tabIndex = -1;
      titre.focus();
    }
  }

  // Infobulle d'un bureau (maquette, écran 6) : numéro, commune et tour ; premières candidatures en
  // barres (% des exprimés du bureau) ; valeur de la mesure en lignes ; présentation commune à toutes
  // les échelles (infobulleResultats, spec 0025). Les avertissements sur les contours restent dans
  // les limites et le tableau, pas dans l'infobulle (demande du 30/10/2026).
  function infobulleBureau(b, code) {
    const virgule = (v) => `${v.toFixed(1).replace(".", ",")} %`;
    const nomTour = (tour) => (tour === "t2" ? "2nd tour" : "1er tour");
    const r = tete() ? resultatTete(b) : null;
    const tour = r ? r.tour : modeNuances() ? (etat().tour === "dernier" ? tourLegi(b) : etat().tour) : candidat() || partCandidat() || listePart() ? tourPart() : etat().indicateur === "participation" ? toursMesure()[0] : "t2";
    const tours = r || candidat() || partCandidat() || listePart() || etat().indicateur === "participation" ? nomTour(tour) : "1er → 2nd tour";
    const mesures = [];
    const mentions = [];
    const base = (texte) => (mesures.at(-1).base = texte);
    const fin = () => infobulleResultats({ nom: `Bureau ${b.code_bv}`, tag: `${ctx.nomCommune(code) ?? code}, ${tours}`, ...barresBureau(b, code, tour), mesures, mentions });
    // Part des nuances cochées dans le bureau (spec 0024, décision 3)
    if (modeNuances()) {
      if (!etat().nuances?.length) mentions.push("Cochez une ou plusieurs nuances dans l'exploration.");
      else mesures.push({ libelle: libelleNuancesCochees(), valeur: texteNuancesBureau(b), base: "% des exprimés du bureau" });
      return fin();
    }
    if (candidatLegi() && b.circonscription !== circCourante) {
      mentions.push("Bureau hors de la circonscription du candidat choisi.");
      return fin();
    }
    if (partCandidat() || listePart()) {
      const p = partBureau(b);
      mesures.push({ libelle: plusieurs() ? "Part cumulée des candidatures cochées" : `Part de ${nomChoix(tour, etat().candidat) ?? `candidature numéro ${etat().candidat}`}`, valeur: p.valeur == null ? "—" : virgule(p.valeur), base: "% des exprimés du bureau" });
      if (p.etat === "petite_base") mentions.push("Petite base : valeur peu significative.");
      return fin();
    }
    if (candidat()) {
      const c = candidatEnTete(b[tour]);
      mesures.push({ libelle: "Candidat en tête", valeur: c.etat === "valeur" ? virgule(c.part) : c.etat === "egalite" ? "égalité" : "—" });
      if (c.etat !== "non_calculable") base(c.etat === "valeur" ? ctx.nomCandidat(tour, c.panneau) : `Ex aequo : ${c.panneaux.map((p) => ctx.nomCandidat(tour, p)).join(", ")}`);
      return fin();
    }
    if (r && legi() && r.tour === "t2" && elueAuPremier(b)) {
      mentions.push("Pas de 2nd tour : député élu dès le 1er tour dans la circonscription.");
      return fin();
    }
    if (r) {
      mesures.push({ libelle: legi() ? "Candidat en tête" : "Liste en tête", valeur: r.etat === "non_calculable" ? "—" : r.etat === "egalite" ? "égalité" : virgule(r.part) });
      if (r.etat !== "non_calculable") base(r.etat === "egalite" ? `Ex aequo : ${r.ex_aequo.join(" ; ")}` : `${r.nom} (${r.nuance ? (etatPage.nuances?.nuances[r.nuance]?.libelle ?? r.nuance) : "sans nuance attribuée"})`);
      return fin();
    }
    const v = valeur(b);
    const ind = etat().indicateur;
    if (v.valeur == null && !(solde() && v.s)) mentions.push(v.etat === "sans_selection" ? "Choisissez les candidatures à comparer (panneau de gauche)." : "Non calculable pour ce bureau.");
    else if (ind === "participation") mesures.push({ libelle: "Participation", valeur: v.texte, base: "% des inscrits du bureau" });
    else if (ind === "ecart_participation") mesures.push({ libelle: "Écart 2nd − 1er tour", valeur: v.texte, base: "points de % des inscrits" });
    else if (solde()) {
      mesures.push({ libelle: "Sélection au 1er tour", valeur: `${fmt(v.s)} voix` }, { libelle: "Au 2nd tour", valeur: `${fmt(v.s + v.solde)} voix` });
      if (ind === "solde_apparent") mesures.push({ libelle: "Report de voix probable", valeur: `${v.solde > 0 ? "+" : ""}${fmt(v.solde).replace("-", "−")} voix`, fort: true, base: `${v.valeur > 0 ? "+" : ""}${v.valeur.toFixed(1).replace(".", ",").replace("-", "−")} % des voix de la sélection au 1er tour` });
      else mesures.push({ libelle: "Taux de maintien apparent", valeur: v.texte, fort: true });
    }
    if (v.etat === "petite_base") mentions.push("Petite base : valeur peu significative.");
    return fin();
  }

  // Trois premières candidatures du bureau à ce tour, en % des exprimés du bureau ; candidature
  // de la mesure en gras ; couleur politique et numéro de panneau. Noms : candidats du catalogue,
  // ou listes de la commune (F2). Rend {barres, base} pour infobulleResultats.
  function barresBureau(b, code, tour) {
    const t = b[tour];
    const vide = { barres: [], base: "" };
    if (!t?.voix || !t.exprimes) return vide;
    let nom;
    // Couleur politique de chaque candidature (catégorie de sa nuance ; teinte du candidat à la
    // présidentielle et aux européennes, comme sur la carte)
    let couleur = (n) => ctx.teinteCandidat(tour, n);
    if (muni() || legi()) {
      const c = listesBureau(b);
      if (!c) {
        Promise.all(chargerListes([ctx.departementDe(code)])).catch(() => {}); // prêt pour le prochain survol
        return vide;
      }
      nom = (n) => c.listes[tour]?.find((l) => l[0] === n)?.[1] ?? `Liste ${n}`;
      couleur = (n) => couleurNuance(c.listes[tour]?.find((l) => l[0] === n)?.[2]);
    } else {
      nom = (n) => {
        const x = etatPage.candidats?.[tour]?.find((y) => y.no_panneau === n);
        return x ? `${x.libelle_abrege ?? `${x.prenom} ${x.nom}`}` : `Panneau ${n}`;
      };
    }
    // Part de plusieurs candidatures : les cochées, chacune avec sa part (0 voix comprises ;
    // demande du propriétaire du 10/11/2026), le total dessous ; sinon les trois premières
    const choisies = (partCandidat() || listePart()) && plusieurs() ? panneaux(etat()) : null;
    // Cochée absente du bureau : « — », jamais 0
    const premiers = (choisies ? choisies.map((n) => [n, t.voix[n]]) : Object.entries(t.voix))
      .map(([n, voix]) => ({ n: Number(n), voix: voix ?? null, part: voix == null ? null : (voix * 100) / t.exprimes }))
      .filter((p) => choisies || p.part > 0)
      .sort((a, c) => (c.part ?? -1) - (a.part ?? -1))
      .slice(0, choisies ? undefined : 3);
    // Candidature de la mesure (part d'une seule, 2nd tour du report) : sa ligne en gras
    const mesure = (n) => (!choisies && (partCandidat() || listePart()) && n === etat().candidat) || (solde() && n === etat().t2);
    return { barres: premiers.map((p) => ({ cle: p.n, numero: p.n, nom: nom(p.n), couleur: couleur(p.n), part: p.part, voix: p.voix, mesure: mesure(p.n) })), base: "% des exprimés du bureau" };
  }

  // Tableau des bureaux de la commune choisie, exclus compris : équivalent de la carte
  async function tableau() {
    const zone = el("selection-bureaux");
    const code = etat().commune;
    // Message hors du repli : une commune sans bureau dessiné le dit sans qu'on ouvre le tableau
    const message = el("bureaux-message");
    if (!code || !mesureOfferte()) return (zone.hidden = message.hidden = true);
    const [app, entrees, ecarts] = await Promise.all([appariement(), departement(ctx.departementDe(code)), anomaliesElection()]);
    if (listePart() && legi()) await preparer();
    else if (!legi() && (tete() || listePart())) await departementListes(ctx.departementDe(code)); // listes municipales
    if (solde() && muni()) await preparerCommune2026();
    if (etat().commune !== code || !mesureOfferte() || etat().indicateur === "ecart_elections") return; // état changé entre-temps
    const s = statut(app, code);
    const bureaux = (entrees ?? []).filter((b) => b.code_commune === code);
    message.textContent = {
      // Contours des bureaux de juin 2022 : une commune qui a renuméroté ou redécoupé ses bureaux
      // depuis ne se dessine pas par bureau (Bordeaux en 2024 et 2026) ; le dire simplement
      partiel_sous_seuil: "Les bureaux de cette commune sont trop peu appariés aux contours de 2022 : ils ont été renumérotés ou redécoupés depuis. La carte la montre à l'échelle de la commune ; les résultats de chaque bureau sont dans le tableau des bureaux, plus bas.",
      aucun: "Aucun bureau de cette commune n'a de contour en 2022. La carte la montre à l'échelle de la commune ; les résultats de chaque bureau sont dans le tableau des bureaux, plus bas.",
      un_seul_bureau: "Commune d'un seul bureau : ses chiffres sont ceux de la commune.",
      absent: "La commune n'a pas de résultat par bureau à ce tour.",
      // Présidentielle 2017 (ADR 0017) : commune regroupée, ou garde-fou d'inscrits
      sans_plan: texteSansPlan(ANNEE_BV[entree().id] ?? ""),
      territoire_change: "Cette commune a fusionné avec une autre, ou changé de territoire, depuis 2017 : ses bureaux d'alors ne se superposent pas sûrement aux contours actuels (bureaux de cette commune trop peu sûrs pour 2017). La carte la montre à l'échelle de la commune ; les résultats de chaque bureau sont dans le tableau des bureaux, plus bas.",
    }[s] ?? "";
    // 2017 : un seul message, qui dit aussi qu'aucun plan de la ville n'a pu servir (audit UX du 23/11/2026)
    if (["partiel_sous_seuil", "aucun"].includes(s) && ["2017_pres", "2017_legi"].includes(entree().id)) message.textContent = "Les bureaux de 2017 de cette commune ne correspondent plus assez aux contours de 2022 (un bureau n'est dessiné que si son numéro et ses inscrits ont peu changé), et le site n'a pas de plan de 2017 publié par la ville qu'il puisse utiliser. La carte la montre à l'échelle de la commune ; la cause de chaque bureau est dans le tableau des bureaux, plus bas.";
    message.hidden = !message.textContent;
    // Plan publié par la ville : « Plan du bureau : … » au-dessus du tableau (spec 0020, critère 24)
    const plan = s === "par_bureau" ? bureaux.find((b) => b.id_bv && sourceDe(b.id_bv) === SOURCE_VILLES) : null;
    el("bureaux-aide").textContent = plan ? texteContour(plan.id_bv, bloc().plans) : "";
    zone.querySelector("summary").textContent = bureaux.length ? `Bureaux de vote (${bureaux.length})` : "Bureaux de vote";
    const table = el("bureaux-tableau");
    el("bureaux-defilement").hidden = !bureaux.length;
    if (bureaux.length) {
      el("bureaux-legende").textContent = `Bureaux de vote de ${ctx.nomCommune(code) ?? code} : ${ctx.libelleMesure()} (${bureaux.length} bureaux, exclus compris)`;
      // En-tête de la valeur : la mesure et sa base (spec 0012, critère 23)
      table.tHead.rows[0].cells[1].textContent = `${ctx.libelleMesure().replace(/^./, (x) => x.toUpperCase())} (${BASES[etat().indicateur] ?? "voix et % des exprimés"})`;
      const corps = table.tBodies[0];
      corps.replaceChildren();
      const texteCandidat = (b) => {
        const c = candidatEnTete(b[etat().tour]);
        return c.etat === "valeur" ? `${ctx.nomCandidat(etat().tour, c.panneau)} : ${fmt(c.voix)} voix, ${c.part.toFixed(1).replace(".", ",")} % des exprimés` : c.etat === "egalite" ? `égalité : ${c.panneaux.map((p) => ctx.nomCandidat(etat().tour, p)).join(", ")}` : "—";
      };
      const textePart = (b) => {
        const p = partBureau(b);
        if (p.etat === "autre_circonscription") return `autre circonscription (${b.circonscription})`;
        return p.valeur == null ? "—" : `${p.valeur.toFixed(1).replace(".", ",")} % (${fmt(p.voix)} voix sur ${fmt(b[tourPart()].exprimes)} exprimés)`;
      };
      const lignes = partCandidat() || listePart()
        ? bureaux.map((b) => ({ code_bv: b.code_bv, texte: textePart(b), etat: partBureau(b).etat, motif: b.motif ? MOTIFS_BV[b.motif] ?? b.motif : null })) // petite base signalée
        : candidat()
        ? bureaux.map((b) => ({ code_bv: b.code_bv, texte: texteCandidat(b), motif: b.motif ? MOTIFS_BV[b.motif] ?? b.motif : null }))
        : tete()
        ? bureaux.map((b) => ({ code_bv: b.code_bv, texte: texteTete(resultatTete(b)), motif: b.motif ? MOTIFS_BV[b.motif] ?? b.motif : null }))
        : lignesTableauBureaux({ bureaux, mesure: etat().indicateur, selection: selection(), tour: toursMesure().length === 2 ? "t2" : toursMesure()[0] });
      for (const l of lignes) {
        const ligne = corps.insertRow();
        // Bouton par bureau : la fiche du bureau sans souris (WCAG 2.1.1)
        const b = bureaux.find((x) => x.code_bv === l.code_bv);
        const bouton = Object.assign(document.createElement("button"), { type: "button", className: "lien", textContent: l.code_bv });
        bouton.setAttribute("aria-label", `Fiche du bureau ${l.code_bv.replace(/^0+(?=\d)/, "")}`);
        bouton.addEventListener("click", () => ficheBureau(b, { focus: true }).catch((erreur) => console.error(erreur)));
        cellule(ligne, "", true).appendChild(bouton);
        cellule(ligne, l.texte);
        const anomalie = ["t1", "t2"].map((t) => ecarts[`${code}/${l.code_bv}/${t}`]).filter(Boolean);
        cellule(ligne, [l.motif ?? (l.etat === "petite_base" ? "petite base" : ""), ...anomalie].filter(Boolean).join(" ; "));
      }
    }
    zone.hidden = false;
  }

  function limites() {
    if (ecartSel()) {
      el("limites-bureaux").hidden = false;
      el("limites-bureaux").replaceChildren(...[TEXTE_ADR_0012, "Côté municipales, une nuance cochée désigne les listes de cette nuance dans la commune ; côté législatives, les candidats de cette nuance dans la circonscription du bureau : une circonscription sans candidat de ces nuances y compte 0 voix (résultat publié), ce qui peut donner un fort écart (l'infobulle le dit)."].map((t) => Object.assign(document.createElement("li"), { textContent: t })));
      return;
    }
    const visible = mesureOfferte();
    el("limites-bureaux").hidden = !visible;
    if (visible) el("limites-bureaux").replaceChildren(...textesLimites({ election: entree().id, mesure: etat().indicateur }).map((t) => Object.assign(document.createElement("li"), { textContent: t })));
  }

  // --- Solde apparent : sélection, communes, légende ------------------------------------------

  // Municipales : listes de la commune choisie (F2) ; présidentielle : candidats du catalogue
  async function preparerCommune2026() {
    const code = etat().commune;
    return code ? communeF2(code) : null;
  }

  // Voix des nuances cochées au tour choisi (1er, 2nd ou dernier : <tour>/nuance-<code>.json) et
  // exprimés des communes ; au dernier tour, ceux du tour décisif de chaque commune
  async function preparerNuances() {
    const tour = etat().tour;
    const codes = etat().nuances ?? [];
    // 2nd tour : seulement s'il sert (2nd ou dernier tour : quelles communes l'ont eu)
    await Promise.all((tour === "t1" ? ["t1"] : ["t1", "t2"]).map(ctx.chargerParticipation));
    // Fichier absent (404) : la nuance n'a aucune voix à ce tour, aucun fichier n'est écrit pour
    // elle ; toute autre erreur est une panne, jamais lue comme un zéro (CLAUDE.md)
    const lire = async (n) => {
      const cle = `${entree().id}/${tour}/${n}`;
      if (!fichiersNuances.has(cle)) {
        const chemin = `data/f3/${entree().id}/${tour}/nuance-${n}.json`;
        const reponse = await fetch(chemin);
        if (!reponse.ok && reponse.status !== 404) throw new Error(`${chemin} : ${reponse.status}`);
        fichiersNuances.set(cle, reponse.status === 404 ? {} : await reponse.json());
      }
      return [n, fichiersNuances.get(cle)];
    };
    const voix = Object.fromEntries(await Promise.all(codes.map(lire)));
    const categories = Object.fromEntries(Object.entries(etatPage.nuances?.nuances ?? {}).map(([k, v]) => [k, v.categorie]));
    nuances = { voix, seuils: [], teinte: codes.length ? couleurPartNuances({ nuances: codes, categories }) : null, cle: JSON.stringify([entree().id, tour, codes]) };
    nuances.seuils = seuilsPositifs(ctx.codesContours(null).map((c) => partNuanceCommune(c).valeur));
  }
  // Part des nuances cochées dans un bureau : voix des candidats de sa circonscription qui ont ces
  // nuances ÷ exprimés du bureau (jeu agrégé par bureau) ; null sans exprimés ou sans ce tour
  function partNuancesBureau(b) {
    const tour = etat().tour === "dernier" ? tourLegi(b) : etat().tour;
    const candidats = circonscriptions.get(entree().id)?.[tour]?.[b.circonscription]?.candidats;
    const c = b[tour];
    if (!candidats || !c?.exprimes) return { valeur: null };
    const cochees = new Set(etat().nuances ?? []);
    const voix = candidats.filter((l) => cochees.has(l[2])).reduce((n, l) => n + (c.voix?.[l[0]] ?? NaN), 0);
    return Number.isFinite(voix) ? { valeur: (voix * 100) / c.exprimes, voix, exprimes: c.exprimes, tour } : { valeur: null };
  }
  const libelleNuancesCochees = () => {
    const n = etat().nuances ?? [];
    return `${n.length > 1 ? "Part cumulée des nuances" : "Part de la nuance"} ${n.map((x) => etatPage.nuances?.nuances[x]?.libelle ?? x).join(", ")}`;
  };
  const texteNuancesBureau = (b) => {
    const p = partNuancesBureau(b);
    return p.valeur == null ? "—" : `${p.valeur.toFixed(1).replace(".", ",")} % (${fmt(p.voix)} voix sur ${fmt(p.exprimes)})`;
  };
  function partNuanceCommune(code) {
    const tour = etat().tour;
    const t2 = etatPage.valeurs.t2?.[code];
    const decisif = tour === "dernier" ? (t2 ? "t2" : "t1") : tour;
    const c = etatPage.valeurs[decisif]?.[code];
    const voix = Object.fromEntries(Object.entries(nuances.voix).filter(([, f]) => Object.hasOwn(f, code)).map(([n, f]) => [n, f[code]]));
    return partNuances({ voix, exprimes: c?.exprimes, nuances: etat().nuances ?? [], etat: tour === "t2" && !t2 ? "pas_de_2nd_tour" : null });
  }
  const couleursNuances = () => (nuances.teinte ? rampeTeinte(nuances.teinte, nuances.seuils.length + 1) : couleursClasses("sequentielle", nuances.seuils));

  async function preparer() {
    if (modeNuances()) return preparerNuances();
    if (listePart() && legi()) {
      // Candidat choisi : sa circonscription, même la fiche de la commune fermée (spec 0024)
      await Promise.all([chargerCirconscriptions(), nomsCirc(), chargerPartiesCirc()]);
      circCourante = etat().circonscription;
      // Paliers sur les bureaux et les communes de toute la circonscription
      return void preparerListe(await Promise.all((await departementsCirc(tourPart(), circCourante)).map(async (d) => (await departement(d)) ?? [])));
    } else if (listePart() && etat().commune) await communeListes(etat().commune);
    // Paliers et teinte de la liste dès le choix, pour colorier la commune choisie à tout zoom
    if (listePart()) return void (etat().commune && preparerListe([(await departement(ctx.departementDe(etat().commune))) ?? []]));
    if (!solde()) return;
    await appariement();
    const { t1, t2 } = selection();
    if (legi()) return void (await chargerCirconscriptions());
    if (muni() || !t1.length || t2 == null) return;
    await Promise.all(["t1", "t2"].map(ctx.chargerParticipation));
    await Promise.all([...t1.map((p) => ctx.chargerCandidat("t1", p)), ctx.chargerCandidat("t2", t2)]);
  }

  // Solde d'une commune : chiffres du ministère, jamais la somme des bureaux
  function valeurCommune(code) {
    if (modeNuances()) {
      if (!etat().nuances?.length) return { valeur: null, etat: "sans_selection", texte: "—" };
      const p = partNuanceCommune(code);
      return p.valeur == null ? { valeur: null, etat: "non_calculable", texte: "—" } : { valeur: p.valeur, etat: "ok", texte: `${p.valeur.toFixed(1).replace(".", ",")} %` };
    }
    // Législatives, candidat choisi : chaque commune de sa circonscription, fichier communal du
    // ministère (spec 0024) ; hors de sa circonscription, ni couleur ni motif
    if (candidatLegi()) {
      const p = partCandidatCommune(code);
      if (p.valeur == null) return { valeur: null, etat: p.etat === "hors_circonscription" ? "sans_selection" : "non_calculable", texte: "—" };
      return { valeur: p.valeur, etat: "ok", texte: `${p.valeur.toFixed(1).replace(".", ",")} %`, voix: p.voix, exprimes: p.exprimes };
    }
    if (listePart()) {
      // Commune choisie seulement : part de la liste dans les chiffres de la commune (ministère)
      // Législatives : pas de voix par candidat et par commune dans le site, seuls les bureaux
      const c = code === etat().commune && !legi() ? listesDe(code) : null;
      const tour = tourPart();
      const listes = panneaux(ctx.mesure()).map((n) => c?.listes[tour]?.find((l) => l[0] === n));
      if (!listes.length || listes.some((l) => !l) || !c[tour]?.exprimes) return { valeur: null, etat: "sans_selection", texte: "—" };
      const valeur = (listes.reduce((n, l) => n + l.at(-1), 0) * 100) / c[tour].exprimes;
      return { valeur, etat: "ok", texte: `${valeur.toFixed(1).replace(".", ",")} %` };
    }
    const { t1, t2 } = selection();
    // Législatives : pas de voix par candidat et par commune dans le site, et une commune ne se
    // déduit jamais de ses bureaux : seuls les bureaux sont coloriés
    if (!t1.length || t2 == null || legi()) return { valeur: null, etat: "sans_selection", texte: "—" };
    let c1 = etatPage.valeurs.t1?.[code];
    let c2 = etatPage.valeurs.t2?.[code];
    if (muni()) {
      // Municipales : listes de la commune choisie seulement (F2, chiffres du ministère)
      const c = code === etat().commune ? f2.get(ctx.departementDe(code))?.get(code) : null;
      if (!c?.listes.t2) return { valeur: null, etat: "sans_selection", texte: "—" };
      const voix = (listes) => Object.fromEntries(listes.map((l) => [l[0], l.at(-1)]));
      c1 = { voix: voix(c.listes.t1) };
      c2 = { voix: voix(c.listes.t2) };
    }
    return valeurBureau({ mesure: etat().indicateur, bureau: { t1: c1 ?? null, t2: c2 ?? null }, tour: "t2", selection: selection() });
  }

  function colorer(source, codes) {
    for (const code of codes) {
      const v = valeurCommune(code);
      const couleur = couleurDe(v);
      const sansChoix = v.etat === "sans_selection";
      carte().setFeatureState({ source, id: code }, { couleur, motif: couleur || sansChoix ? null : "hachures", valeur: couleur ? v.valeur : null, masque: false }); // valeur : export en relief (spec 0018) ; repeinte, une commune masquée ne reprend pas ses anciens chiffres
    }
    etatPage.colorees.add(source);
  }

  const libelle = () =>
    modeNuances()
      ? etat().nuances?.length
        ? `part ${etat().nuances.length > 1 ? "cumulée des nuances" : "de la nuance"} ${etat().nuances.map((n) => etatPage.nuances?.nuances[n]?.libelle ?? n).join(", ")}`
        : "part d'une nuance"
      : listePart()
      ? etat().candidat != null && (etat().commune || legi())
        ? nomChoix(tourPart(), etat().candidat) == null
          ? `part de la candidature numéro ${etat().candidat} (absente du ${tourPart() === "t2" ? "2nd" : "1er"} tour)`
          : `part ${plusieurs() ? "cumulée " : ""}de ${panneaux(ctx.mesure()).map((n) => `« ${nomChoix(tourPart(), n)} »`).join(" et ")} au ${tourPart() === "t2" ? "2nd" : "1er"} tour`
        : legi() ? "part d'un candidat" : "part d'une liste"
      : etat().indicateur === "solde_apparent"
        ? "report de voix probable entre les deux tours"
        : "taux de maintien apparent entre les deux tours";

  function legende() {
    if (modeNuances()) return legendeNuances();
    if (listePart() || (partCandidat() && legendeDesBureaux)) return legendePart();
    if (legendeDesBureaux && (tete() || candidat())) return legendeEnTete();
    // Rien de choisi (audit du 03/11/2026, E2) : pas d'échelle active sur une carte vide, les étapes
    if (solde() && (!etat().t1?.length || etat().t2 == null)) {
      el("legende-classes").replaceChildren();
      el("legende-formule").textContent = "Report de voix probable : voix de la candidature choisie au 2nd tour moins les voix additionnées des candidatures choisies au 1er tour.";
      el("legende-sens").textContent = !etat().commune
        ? `Rien n'est colorié pour l'instant : 1. cliquez une commune sur la carte ; 2. dans l'exploration, « Du 1er au 2nd tour », cochez les listes du 1er tour et choisissez celle du 2nd.`
        : `Rien n'est colorié pour l'instant : dans l'exploration, « Du 1er au 2nd tour », cochez les ${muni() ? "listes" : "candidatures"} du 1er tour et choisissez celle du 2nd.`;
      el("legende-aide").textContent = "Le report de voix probable compare des totaux : il ne dit pas qui a voté pour qui.";
      return;
    }
    const taux = etat().indicateur === "taux_maintien";
    const seuils = seuilsSolde();
    const couleurs = couleursClasses("divergente", seuils);
    const s = (x) => `${fmt(taux ? x + 100 : x)} %`;
    const textes = couleurs.map((_, i) => (i === 0 ? `moins de ${s(seuils[0])}` : i === seuils.length ? `${s(seuils[i - 1])} et plus` : `de ${s(seuils[i - 1])} à moins de ${s(seuils[i])}`));
    const elements = textes.map((t, i) => [couleurs[i], null, t]);
    elements.push([null, "points", "bureau à petite base (moins de 50 voix pour la sélection du 1er tour) : valeur peu significative"], [null, "hachures", "non calculable (aucune voix pour la sélection du 1er tour, ou bureau absent d'un tour)"]);
    el("legende-formule").textContent = taux
      ? "Taux de maintien apparent : voix de la candidature choisie au 2nd tour, divisées par les voix additionnées des candidatures choisies au 1er tour (la sélection), × 100."
      : "Report de voix probable : voix de la candidature choisie au 2nd tour moins les voix additionnées des candidatures choisies au 1er tour (la sélection). En % : rapporté aux voix de la sélection au 1er tour.";
    el("legende-classes").replaceChildren(
      ...elements.map(([couleur, motif, texte]) => {
        const li = document.createElement("li");
        li.append(ctx.pastille(couleur, motif), ` ${texte}`);
        return li;
      }),
    );
    el("legende-sens").textContent = `Orange : moins de voix au 2nd tour que la sélection au 1er ; bleu : plus. Pourcentages : ${taux ? "voix du 2nd tour" : "écart"} rapporté aux voix de la sélection au 1er tour.`;
    el("legende-aide").textContent = !etat().t1?.length ? "Aucune sélection : cochez des candidatures du 1er tour, choisissez celle du 2nd tour, puis appliquez." : muni() ? "Municipales : les listes sont propres à chaque commune ; seule la commune choisie est coloriée, par bureau." : legi() ? "Législatives : les candidats sont propres à chaque circonscription ; seuls les bureaux de la circonscription choisie sont coloriés (jeu agrégé par bureau), jamais les communes." : "Communes : chiffres du ministère ; bureaux (à partir du zoom 12) : jeu agrégé par bureau. Paliers modifiables sur la barre de couleurs ; une valeur égale à un seuil va dans la classe supérieure.";
  }

  // Légende du candidat ou de la liste en tête par bureau : chaque catégorie (municipales) ou
  // candidat (présidentielle) avec ses quatre intensités, puis égalités et hachures ; nombre de
  // bureaux dessinés dans la vue entre parenthèses, jamais des voix
  function legendeEnTete() {
    const nb = (n) => `${fmt(n)} bureau${n > 1 ? "x" : ""}`;
    const ligne = (debut, texte) => {
      const li = document.createElement("li");
      li.append(debut, ` ${texte}`);
      return li;
    };
    const intensites = (teinte) => {
      const s = Object.assign(document.createElement("span"), { className: "pastilles" });
      s.setAttribute("aria-hidden", "true");
      for (let classe = 0; classe < 4; classe++) s.append(ctx.pastille(teinteIntensite(teinte, classe)));
      return s;
    };
    const lignes = [];
    if (tete()) {
      const palette = paletteCategories();
      for (const [cle, c] of Object.entries(etatPage.nuances?.categories ?? {})) if (comptes.get(cle)) lignes.push(ligne(intensites(palette[cle]), `${c.libelle} (${nb(comptes.get(cle))})`));
      if (comptes.get("sans_nuance")) lignes.push(ligne(ctx.pastille(palette.sans_nuance), `Liste sans nuance attribuée (${nb(comptes.get("sans_nuance"))})`));
    } else {
      const tour = etat().tour;
      const candidats = [...comptes].filter(([cle]) => !["egalite", "non_calculable"].includes(cle)).sort((a, b) => b[1] - a[1]);
      for (const [panneau, n] of candidats) lignes.push(ligne(intensites(ctx.teinteCandidat(tour, panneau)), `${ctx.nomCandidat(tour, panneau)} (${nb(n)})`));
    }
    if (comptes.get("egalite")) lignes.push(ligne(ctx.pastille(null, "egalite"), `Égalité de voix en tête (traits) (${nb(comptes.get("egalite"))})`));
    if (comptes.get("pas_de_2nd_tour")) lignes.push(ligne(ctx.pastille(null, "points"), `Pas de 2nd tour : député élu dès le 1er tour dans la circonscription (points) (${nb(comptes.get("pas_de_2nd_tour"))})`));
    if (comptes.get("non_calculable")) lignes.push(ligne(ctx.pastille(null, "hachures"), `Hachures : aucune valeur calculable (${nb(comptes.get("non_calculable"))})`));
    // Municipales, 2nd tour : une commune élue au 1er tour n'a pas de bureaux à ce tour, elle reste
    // dessinée à son échelle avec ses points (audit d'interface I4)
    if (muni() && etat().tour === "t2") lignes.push(ligne(ctx.pastille(null, "points"), "Commune sans 2nd tour (points ; sièges attribués dès le 1er tour, commune dessinée à son échelle)"));
    el("legende-classes").replaceChildren(...lignes);
    const qui = tete() && !legi() ? "la liste" : "le candidat";
    const paliers = (s) => `moins de ${s[0]} %, ${s[0]} à ${s[1]} %, ${s[1]} à ${s[2]} %, ${s[2]} % et plus`;
    el("legende-formule").textContent = `${tete() && !legi() ? "Liste" : "Candidat"} en tête par bureau de vote : ${qui} qui a le plus de voix dans le bureau ; l'intensité de la couleur dit sa part des exprimés du bureau (duel : ${paliers(SEUILS_DUEL)} ; trois candidatures ou plus : ${paliers(SEUILS_PLURIEL)}). Base du pourcentage : exprimés. Entre parenthèses : bureaux dessinés dans la vue, pas des voix.`;
    el("legende-sens").textContent = `Couleur : ${legi() ? "la catégorie de la nuance du candidat" : tete() ? "la catégorie de la nuance de la liste" : "le candidat"} en tête ; plus elle est soutenue, plus sa part des exprimés est forte. Elle ne dit pas le nombre d'électeurs du bureau.`;
    // Provenance des contours : Etalab (2022), plans des villes (spec 0020), Bordeaux Métropole
    const sources = [...(PLANS_SEULS[entree().id] ? [] : ["Contours des bureaux reconstruits par Etalab (2022) : approximatifs"]), ...(communesPlan.size ? [`plans publiés par les villes : ${Object.values(bloc().plans ?? {}).join(" ; ")}`] : []), ...(dessinesMetropole ? ["dans certaines communes de Bordeaux Métropole, secteurs officiels publiés par la métropole (2026)"] : [])];
    el("legende-aide").textContent = `${sources.join(" ; ").replace(/^./, (x) => x.toUpperCase())}. Les chiffres des bureaux viennent du jeu agrégé des résultats par bureau, distinct du fichier des communes.`;
  }

  // Légende de la part d'une liste ou d'un candidat : paliers propres (municipales, législatives)
  // ou classes nationales (part d'un candidat), en % des exprimés du bureau
  function legendePart() {
    const seuils = seuilsPart();
    const couleurs = couleursPart();
    const n = (i) => String(seuils[i]).replace(".", ","); // seuils au dixième (part d'un candidat)
    // Aucune liste choisie : pas de classe ; aucun seuil : une seule classe, toutes les parts
    const textes = listePart() && !liste.teinte ? [] : !seuils.length ? [legi() ? "plus de 0 %" : "toutes les parts"] : couleurs.map((_, i) => (i === 0 ? `moins de ${n(0)} %` : i === seuils.length ? `${n(i - 1)} % et plus` : `de ${n(i - 1)} à moins de ${n(i)} %`));
    const elements = [...(legi() && liste.teinte ? [[couleurZeroVoix(), null, "0 voix"]] : []), ...textes.map((x, i) => [couleurs[i], null, x]), [null, "points", "bureau à petite base (moins de 50 exprimés)"], [null, "hachures", `non calculable (${legi() ? "candidat" : "liste"} absent${legi() ? "" : "e"}, aucun exprimé)`]];
    el("legende-formule").textContent = cumul()
      ? "Part cumulée par bureau : somme des voix des candidatures choisies dans le bureau ÷ exprimés du bureau × 100. Base du pourcentage : exprimés. Mêmes classes que la carte des communes."
      : partCandidat()
      ? "Part du candidat par bureau : ses voix dans le bureau ÷ exprimés du bureau × 100. Base du pourcentage : exprimés. Classes propres aux bureaux, différentes de celles des communes (en dézoomant)."
      : legi()
        ? "Part d'un candidat : ses voix ÷ exprimés × 100. Base du pourcentage : exprimés. Communes de sa circonscription : fichier communal du ministère (commune partagée : sa seule partie qui vote dans cette circonscription) ; bureaux, à partir du zoom 12 : jeu agrégé par bureau. Les candidats sont propres à chaque circonscription : les autres communes ne sont pas coloriées."
        : "Part d'une liste : ses voix dans le bureau ÷ exprimés du bureau × 100. Base du pourcentage : exprimés. Les listes sont propres à chaque commune : seuls les bureaux de la commune choisie sont coloriés.";
    el("legende-classes").replaceChildren(
      ...elements.map(([couleur, motif, x]) => {
        const li = document.createElement("li");
        li.append(ctx.pastille(couleur, motif), ` ${x}`);
        return li;
      }),
    );
    el("legende-sens").textContent = cumul()
      ? "Bureaux de vote : plus la couleur est soutenue, plus la part cumulée est forte."
      : partCandidat()
      ? "Bureaux de vote : plus le bleu est soutenu, plus la part est forte. Classes propres à ce candidat."
      : etat().commune && plusieurs() && liste.teinte
        ? "Couleur des listes cochées : celle de leur catégorie si elles en ont une seule, sinon rose pour la gauche au sens large (écologistes compris), bleu pour la droite au sens large, gris pour des familles mêlées ou une liste sans nuance. Plus elle est soutenue, plus leur part cumulée est forte. L'échelle est propre à cette sélection."
      : (etat().commune || legi()) && etat().candidat != null && liste.teinte
        ? `Couleur de la catégorie de sa nuance : plus elle est soutenue, plus la part ${legi() ? "du candidat" : "de la liste"} est forte. L'échelle est propre à ${legi() ? "ce candidat" : "cette liste"} : une même intensité ne veut pas dire la même part pour ${legi() ? "deux candidats" : "deux listes"}.`
        : (etat().commune || legi()) && etat().candidat != null
          ? `${legi() ? "Ce candidat n'a" : "Cette liste n'a"} pas de résultat à ce tour : rien n'est colorié. Choisissez-en ${legi() ? "un autre" : "une autre"} dans l'exploration, ou l'autre tour.`
          : !etat().commune
          ? `Choisissez une commune sur la carte, puis ${legi() ? "un candidat de sa circonscription" : "une de ses listes"} dans la liste « ${legi() ? "Candidat" : "Liste"} » de l'exploration.`
          : `Choisissez ${legi() ? "un candidat" : "une liste"} dans la liste « ${legi() ? "Candidat" : "Liste"} » de l'exploration : rien n'est colorié avant.`;
    el("legende-aide").textContent = cumul()
      ? `Classes de la part cumulée dans les communes de France : chacune réunit environ un cinquième des communes${entree().libelles_mesures ? " qui ont des voix (0 voix : classe à part)" : ""}. Une valeur égale à un seuil va dans la classe supérieure.`
      : partCandidat()
      ? "Classes propres à chaque candidat : chacune réunit environ un cinquième des bureaux dessinés en France (50 exprimés ou plus). Une valeur égale à un seuil va dans la classe supérieure."
      : `Paliers ronds propres à ${legi() ? "ce candidat, jusqu'à sa part la plus forte dans les communes et les bureaux de sa circonscription" : "cette liste, jusqu'à sa part la plus forte dans les bureaux de la commune"} (${legi() ? "communes et bureaux" : "bureaux"} de 50 exprimés ou plus) : une petite liste a une petite échelle. Une valeur égale à un seuil va dans la classe supérieure.`;
  }

  // Légende de la part de nuances, par commune (spec 0021)
  function legendeNuances() {
    const couleurs = couleursNuances();
    const textes = textesClassesPositives(nuances.seuils, couleurs);
    const plusieurs = (etat().nuances?.length ?? 0) > 1;
    // Aucune nuance cochée : aucune classe, pas de ligne « aucun exprimé » qui ferait croire à un trou
    const elements = !etat().nuances?.length ? [] : [[couleurZeroVoix(), null, "0 voix"], ...textes.map((x, i) => [couleurs[i], null, x]), [null, "hachures", etat().tour === "t2" ? "pas de 2nd tour dans la commune, ou aucun exprimé" : "aucun exprimé"]];
    el("legende-classes").replaceChildren(
      ...elements.map(([couleur, motif, x]) => {
        const li = document.createElement("li");
        li.append(ctx.pastille(couleur, motif), ` ${x}`);
        return li;
      }),
    );
    el("legende-formule").textContent = `Part des nuances cochées, par commune : voix de tous leurs candidats ÷ exprimés × 100 ; par bureau (à partir du zoom 12), mêmes paliers, voix des candidats de ces nuances dans le bureau (jeu agrégé par bureau). Base du pourcentage : exprimés.${etat().tour === "dernier" ? ` ${LEGENDE_DERNIER}` : ""}`;
    // Nombre de communes avec des voix : une nuance présente dans peu de circonscriptions (FI en
    // 2024) laisse presque toute la carte en « 0 voix », et la légende le dit
    const parts = etat().nuances?.length ? ctx.codesContours(null).map((c) => partNuanceCommune(c).valeur).filter((v) => v != null) : [];
    const avecVoix = parts.filter((v) => v > 0).length;
    const presence = parts.length ? `Des voix pour ${plusieurs ? "ces nuances" : "cette nuance"} dans ${fmt(avecVoix)} commune${avecVoix > 1 ? "s" : ""} sur ${fmt(parts.length)} ; 0 voix ailleurs, le plus souvent faute de candidat dans la circonscription. ` : "";
    el("legende-sens").textContent = etat().nuances?.length
      ? presence + "Une nuance n'est pas un candidat : ses candidats changent d'une circonscription à l'autre, et une commune sans candidat de ces nuances dans sa circonscription compte 0 voix (résultat publié). Couleur : celle de leur catégorie si elles en ont une seule, rose pour la gauche au sens large, bleu pour la droite au sens large, gris sinon."
      : "Cochez une ou plusieurs nuances dans l'exploration : rien n'est colorié avant. Choisir une commune propose les candidats de sa circonscription.";
    el("legende-aide").textContent = "Classes de la part dans les communes de France qui ont des voix pour ces nuances : chacune en réunit environ un cinquième (0 voix : classe à part). Une valeur égale à un seuil va dans la classe supérieure.";
  }

  function manquantes() {
    if (modeNuances()) return "Part de nuances : communes sans valeur hachurées (pas de 2nd tour, aucun exprimé).";
    if (listePart()) return legi() ? "Part d'un candidat : seules les communes et les bureaux de sa circonscription sont coloriés." : "Part d'une liste : seuls les bureaux de la commune choisie sont coloriés.";
    return muni() ? "Municipales : choisissez une commune à deux tours pour colorier ses bureaux." : `Communes de la carte sans valeur calculable : ${fmt(ctx.codesContours(null).filter((c) => valeurCommune(c).valeur == null).length)}.`;
  }

  // Choix des candidatures (maquette, écran 7) : lignes à cocher au 1er tour, une ligne au 2nd ;
  // la carte suit dès que la sélection est complète (carte.js). Le site ne propose aucune alliance.
  // Liste ou candidature : numéro de panneau dans un carré de la couleur de sa catégorie politique
  // (couleur du candidat à la présidentielle, comme sur la carte), décoratif : le nom suit
  function ligneChoix(type, nom, n, libelle, voix, coche, couleur = null) {
    const ligne = document.createElement("label");
    ligne.className = "ligne-choix";
    const entree = Object.assign(document.createElement("input"), { type, name: nom, value: String(n), checked: coche });
    const marque = Object.assign(document.createElement("span"), { className: "case" });
    marque.setAttribute("aria-hidden", "true");
    ligne.append(entree, marque);
    if (couleur) ligne.append(carreCouleur(couleur, n));
    ligne.append(Object.assign(document.createElement("span"), { className: "nom-choix", textContent: libelle }));
    if (voix != null) ligne.append(Object.assign(document.createElement("span"), { className: "tag", textContent: `${fmt(voix)} voix` }));
    return ligne;
  }

  let soldeAvant = false; // mesure de report déjà affichée au choix précédent
  async function choix() {
    if (listePart()) return choixListe();
    const groupe = el("groupe-solde");
    // carte.js rend le groupe visible avant : l'apparition se lit au passage à la mesure
    const apparait = solde() && !soldeAvant;
    soldeAvant = solde();
    groupe.hidden = !solde();
    if (!solde()) return;
    // Première apparition : le choix des candidatures est amené dans la vue du panneau (audit E2)
    if (apparait) requestAnimationFrame(() => groupe.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
    const focus = groupe.contains(document.activeElement) ? [document.activeElement.name, document.activeElement.value] : null;
    let t1 = [];
    let t2 = [];
    let circs = [];
    if (legi()) {
      const code = etat().commune;
      circs = code ? await circonscriptionsCommune(code) : [];
      const choisie = await circonscriptionChoisie();
      circCourante = choisie;
      const c = choisie ? (await chargerCirconscriptions()) : null;
      const noms = await nomsCirc();
      el("solde-aide").textContent = !code
        ? "Choisissez une commune sur la carte : les candidats de sa circonscription apparaîtront ici."
        : !circs.length
          ? `${ctx.nomCommune(code) ?? code} n'est pas découpée en bureaux sur la carte (un seul bureau) : choisissez une commune de plusieurs bureaux.`
          : !choisie
            ? `${await nommer(code)} est partagée entre ${circs.length} circonscriptions : choisissez-en une.`
          : !c.t2[choisie]
            ? `${noms[choisie] ?? choisie} : député élu dès le 1er tour, pas de 2nd tour à comparer.`
            : `Candidats de la circonscription ${noms[choisie] ?? choisie}. Seuls ses bureaux sont coloriés.`;
      if (choisie && c.t2[choisie]) {
        t1 = c.t1[choisie].candidats.map((l) => [l[0], `${l[1]} (${l[2]})`, l[3], couleurNuance(l[2])]);
        t2 = c.t2[choisie].candidats.map((l) => [l[0], `${l[1]} (${l[2]})`, l[3], couleurNuance(l[2])]);
      }
      const radios = circs.length > 1 ? circs.map((x) => ligneChoix("radio", "solde-circ", x, noms[x] ?? x, null, x === choisie)) : [];
      let zoneCirc = document.getElementById("solde-circ");
      if (!zoneCirc) {
        zoneCirc = Object.assign(document.createElement("div"), { id: "solde-circ", className: "choix-lignes" });
        zoneCirc.setAttribute("role", "radiogroup");
        zoneCirc.setAttribute("aria-label", "Circonscription");
        el("solde-aide").after(zoneCirc);
      }
      zoneCirc.replaceChildren(...radios);
      zoneCirc.hidden = !radios.length;
    } else if (muni()) {
      const c = etat().commune ? await preparerCommune2026() : null;
      el("solde-aide").textContent = c ? `Listes de ${c.nom}. La liste du même numéro au 1er tour est cochée d'office : décochez-la si besoin.` : "Choisissez sur la carte une commune où un 2nd tour a eu lieu : ses listes apparaîtront ici.";
      if (c?.listes.t2) {
        t1 = c.listes.t1.map((l) => [l[0], l[1], l.at(-1), couleurNuance(l[2])]);
        t2 = c.listes.t2.map((l) => [l[0], l[1], l.at(-1), couleurNuance(l[2])]);
      }
    } else {
      el("solde-aide").textContent = "Cochez les candidats dont on additionne les voix au 1er tour, puis celui du 2nd tour.";
      t1 = etatPage.candidats.t1.map((c) => [c.no_panneau, `${c.prenom} ${c.nom}`, null, ctx.teinteCandidat("t1", c.no_panneau)]);
      t2 = etatPage.candidats.t2.map((c) => [c.no_panneau, `${c.prenom} ${c.nom}`, null, ctx.teinteCandidat("t2", c.no_panneau)]);
    }
    if (!legi()) document.getElementById("solde-circ")?.replaceChildren();
    if (!legi() && document.getElementById("solde-circ")) el("solde-circ").hidden = true;
    const coches = new Set(etat().t1 ?? []);
    el("solde-t1").replaceChildren(...t1.map(([n, nom, voix, couleur]) => ligneChoix("checkbox", "solde-t1", n, nom, voix, coches.has(n), couleur)));
    el("solde-t2").replaceChildren(...t2.map(([n, nom, voix, couleur]) => ligneChoix("radio", "solde-t2", n, nom, voix, etat().t2 === n, couleur)));
    // Sans commune choisie (municipales) : ni titres ni listes vides, seulement l'explication
    for (const id of ["titre-solde-t1", "solde-t1", "titre-solde-t2", "solde-t2"]) el(id).hidden = !t1.length;
    if (focus) groupe.querySelector(`input[name="${focus[0]}"][value="${CSS.escape(focus[1])}"]`)?.focus();
    resume();
  }

  // Part d'une ou plusieurs listes : les listes de la commune choisie, au tour choisi (cases)
  // Nuance politique d'une liste ou d'un candidat dans les listes de choix : libellé et code du
  // ministère (« Union de la gauche (LUG) »), ou « sans nuance attribuée »
  const nomNuance = (code) => (code ? `${etatPage.nuances?.nuances[code]?.libelle ?? code} (${code})` : "sans nuance attribuée");

  let communeAjouts = null; // commune des listes additionnées
  async function choixListe() {
    el("groupe-solde").hidden = true;
    if (legi()) return choixCandidatLegi();
    el("etiquette-candidat").textContent = "Liste";
    const c = etat().commune ? await communeListes(etat().commune) : null;
    const listes = c?.listes[tourPart()] ?? [];
    // Une ou plusieurs listes, en cases (demande du propriétaire du 10/11/2026) : couleur de la
    // catégorie de sa nuance, nom et nuance de chacune
    // Listes additionnées : propres à une commune (un numéro y désigne une autre liste), retirées
    // quand la commune change ; celles absentes du tour (lien) aussi
    const autreCommune = communeAjouts != null && communeAjouts !== etat().commune;
    communeAjouts = etat().commune;
    const ajouts = autreCommune ? [] : etat().ajouts?.filter((n) => listes.some((l) => l[0] === n));
    if (etat().ajouts && (autreCommune || (listes.length && ajouts.length !== etat().ajouts.length))) return void ctx.changerMesure({ ...etat(), ajouts: ajouts.length ? ajouts : null }, autreCommune ? "Autre commune, autres listes : les listes additionnées sont retirées." : undefined);
    const palette = paletteCategories();
    remplirCases(etatPage, listes.map((l) => ({ numero: l[0], nom: `${l[1]}, ${nomNuance(l[2])}`, couleur: palette[etatPage.nuances?.nuances[l[2]]?.categorie] ?? palette.sans_nuance, categorie: etatPage.nuances?.nuances[l[2]]?.categorie, nuance: l[2] })), ctx.changerMesure, "Listes (une ou plusieurs)");
    el("cumul").hidden = !listes.length;
    el("aide-candidat").textContent = !etat().commune ? "Choisissez d'abord une commune sur la carte : ses listes apparaîtront ici." : listes.length ? "" : "Pas de listes à ce tour dans cette commune.";
  }

  // Nom de la commune pour les aides : celui des résultats, fichier du département chargé au besoin
  // (lien direct : l'aide s'écrit avant le tableau) ; le code en dernier recours
  async function nommer(code) {
    if (!ctx.nomCommune(code)) await ctx.resultatsDepartement("t1", ctx.departementDe(code)).catch(() => null);
    return ctx.nomCommune(code) ?? code;
  }

  // Part d'un candidat (législatives) : candidats de la circonscription de la commune choisie, ou de
  // chacune de ses circonscriptions (groupes) ; valeur « circonscription/panneau »
  async function choixCandidatLegi() {
    // Cases des nuances toujours (spec 0021, spec 0024 décision 1) ; une case cochée ou décochée
    // revient à la part des nuances (remplirCasesNuances retire le candidat)
    remplirCasesNuances(etatPage, casesNuances(etatPage.nuances), ctx.changerMesure);
    const code = etat().commune;
    const select = el("choix-candidat");
    // Liste « Candidat » dès qu'une commune est choisie, qu'elle ait un ou plusieurs bureaux
    // (spec 0024, décision 4), et tant qu'un candidat l'est (fiche fermée : « Aucun » reste offert)
    const avecCandidat = etat().candidat != null && etat().circonscription;
    select.hidden = el("etiquette-candidat").hidden = !code && !avecCandidat;
    if (!code && !avecCandidat) return;
    el("etiquette-candidat").textContent = "Candidat";
    const [circs, c, noms] = await Promise.all([code ? circsDeCommune(code) : [etat().circonscription], chargerCirconscriptions(), nomsCirc()]);
    if (etat().commune !== code) return; // autre commune choisie entre-temps
    // Candidat d'une autre circonscription que celles de la commune : retour à la part des nuances
    if (code && etat().candidat != null && !circs.includes(etat().circonscription)) {
      return void ctx.changerMesure({ ...etat(), candidat: null, circonscription: null, ajouts: null }, `${ctx.nomCommune(code) ?? code} ne vote pas dans la circonscription du candidat choisi : retour à la part des nuances cochées.`);
    }
    const tour = tourPart();
    const options = (x) => {
      const candidats = c[tour][x]?.candidats ?? [];
      if (!candidats.length) return [Object.assign(new Option("Pas de 2nd tour : député élu dès le 1er tour", "-"), { disabled: true })];
      return candidats.map((l) => new Option(`${l[1]}, ${nomNuance(l[2])}`, `${x}/${l[0]}`));
    };
    const aucun = new Option("Aucun : part des nuances cochées", "");
    select.replaceChildren(aucun, ...(circs.length > 1 ? circs.map((x) => Object.assign(document.createElement("optgroup"), { label: noms[x] ?? x })).map((g, i) => (g.append(...options(circs[i])), g)) : circs.flatMap(options)));
    select.value = etat().candidat != null ? `${etat().circonscription}/${etat().candidat}` : "";
    if (select.selectedIndex < 0) select.value = "";
    const nom = code ? await nommer(code) : "";
    if (etat().commune !== code) return;
    const circsTexte = circs.length > 1 ? `de ses ${circs.length} circonscriptions` : `de sa circonscription (${noms[circs[0]] ?? circs[0]})`;
    el("aide-candidat").textContent = etat().candidat != null
      ? `Part de ce candidat dans chaque commune de la circonscription ${noms[etat().circonscription] ?? etat().circonscription} (communes) et dans ses bureaux (bureaux). « Aucun » revient à la part des nuances cochées.`
      : `Part des nuances cochées dans chaque commune, bureau, circonscription, département et région. Ou choisissez un candidat ${circsTexte} : la carte montrera sa part dans chaque commune de sa circonscription.${circs.length ? "" : ` ${nom} : aucun candidat dans la source.`}`;
  }

  // Part d'un candidat (législatives), panneau d'une commune : part dans la circonscription
  // choisie (fichier publié par circonscription) ; municipales : dans la commune (ministère)
  async function valeurPanneau(code) {
    await preparer(); // circonscriptions, noms et circonscription choisie chargés avant lecture
    if (!legi()) {
      const v = valeurCommune(code);
      return { ...v, note: v.valeur == null ? "Choisissez une liste dans l'exploration." : "Base : exprimés de la commune ; ses bureaux sont coloriés sur la carte." };
    }
    const pct = (x) => `${x.toFixed(1).replace(".", ",")} %`;
    // Part des nuances cochées dans la commune : la valeur de la carte et de l'infobulle (spec 0024)
    if (modeNuances()) {
      if (!etat().nuances?.length) return { valeur: null, texte: "—", note: "Cochez une ou plusieurs nuances dans l'exploration." };
      const p = partNuanceCommune(code);
      if (p.valeur == null) return { valeur: null, texte: "—", note: "Aucun exprimé, ou pas de 2nd tour dans la commune." };
      // Les fichiers par nuance omettent les voix nulles : un candidat à 0 voix n'est pas « aucun
      // candidat » ; on le lit dans les candidats de ses circonscriptions (validation du 30/11/2026)
      const tour = etat().tour === "dernier" ? (etatPage.valeurs.t2?.[code] ? "t2" : "t1") : etat().tour;
      const cochees = new Set(etat().nuances);
      const aucun = !(await circsDeCommune(code)).some((x) => circonscriptions.get(entree().id)?.[tour]?.[x]?.candidats.some((l) => cochees.has(l[2])));
      return { valeur: p.valeur, texte: pct(p.valeur), note: `${fmt(p.voix)} voix sur ${fmt(p.exprimes)} exprimés de la commune (base : exprimés, fichier communal du ministère)${aucun ? ". Aucun candidat de ces nuances dans sa circonscription" : p.voix === 0 ? ". Candidat de ces nuances présent, 0 voix" : ""}.` };
    }
    const circ = circonscriptions.get(entree().id)[tourPart()][circCourante];
    const p = partCirconscription(circ, etat().candidat);
    if (!p) return { valeur: null, texte: "—", note: circCourante && !circ ? "Pas de 2nd tour dans cette circonscription : député élu dès le 1er tour." : etat().candidat != null && circ ? "Ce candidat n'est pas présent à ce tour." : "Choisissez un candidat dans l'exploration." };
    const nomCirc = nomsCirconscriptions.get(entree().id)[circCourante] ?? circCourante;
    const dansCirc = `Dans toute la circonscription ${nomCirc} : ${pct(p.valeur)}, ${fmt(p.voix)} voix sur ${fmt(p.exprimes)} exprimés (fichier publié par circonscription).`;
    const c = partCandidatCommune(code);
    if (c.etat === "hors_circonscription") return { valeur: null, texte: "—", note: `${ctx.nomCommune(code) ?? code} ne vote pas dans la circonscription de ce candidat. ${dansCirc}` };
    if (c.valeur == null) return { valeur: null, texte: "—", note: `Aucun exprimé dans la commune. ${dansCirc}` };
    // 2024 : une seule ligne par commune ; les exprimés d'une partie sont la somme des voix des
    // candidats de la circonscription (non publiés tels quels, validation du 30/11/2026)
    const partagee = (await circsDeCommune(code)).length > 1 ? ` de sa partie qui vote dans cette circonscription${entree().id === "2024_legi" ? " (somme des voix de ses candidats : exprimés de la partie non publiés)" : ""}` : "";
    return { valeur: c.valeur, texte: pct(c.valeur), note: `Dans la commune : ${fmt(c.voix)} voix sur ${fmt(c.exprimes)} exprimés${partagee} (base : exprimés, fichier communal du ministère). ${dansCirc}` };
  }

  // Proposition par numéro (municipales, F2) : la liste du même numéro est cochée au 1er tour
  function proposer() {
    if (!muni()) return;
    const n = el("solde-t2").querySelector("input:checked")?.value;
    for (const c of el("solde-t1").querySelectorAll("input")) {
      if (c.value === n && !c.checked) {
        c.checked = true;
        annoncer(`Liste ${n} cochée au 1er tour (même numéro) : décochez-la si elle ne fait pas partie de la sélection.`, "annonce");
      }
    }
  }

  function lireChoix() {
    const t1 = [...el("solde-t1").querySelectorAll("input:checked")].map((c) => Number(c.value));
    const coche = el("solde-t2").querySelector("input:checked");
    const t2 = coche ? Number(coche.value) : null;
    return t1.length && t2 != null ? { t1, t2 } : null;
  }

  // Résumé sous le choix : voix de la sélection aux deux tours, solde et taux de la commune choisie
  // (chiffres du ministère), ou ce qu'il reste à faire
  function resume() {
    const zone = el("solde-resume");
    const choisi = lireChoix();
    const code = etat().commune;
    const ligne = (a, b, classe = "") => {
      const p = Object.assign(document.createElement("p"), { className: `kv ${classe}` });
      p.append(Object.assign(document.createElement("span"), { textContent: a }), Object.assign(document.createElement("strong"), { className: "num", textContent: b }));
      return p;
    };
    const note = (texte) => Object.assign(document.createElement("p"), { className: "aide", textContent: texte });
    if (!choisi) return zone.replaceChildren(note("Choisissez au moins une candidature à chaque tour."));
    if (!code) return zone.replaceChildren(note("Cliquez une commune pour lire ses chiffres ; la carte colore toutes les communes."), note("Le report de voix probable compare des totaux : il ne dit pas qui a voté pour qui."));
    // Législatives : chiffres de toute la circonscription (fichier publié par circonscription)
    const c = legi() ? circonscriptions.get(entree().id) : null;
    const x = circCourante;
    if (legi() && !c?.t2[x]) return zone.replaceChildren(note("Choisissez une circonscription où un 2nd tour a eu lieu."));
    const voixDe = (candidats) => ({ voix: Object.fromEntries(candidats.map((l) => [l[0], l[3]])) });
    const s = legi() ? valeurBureau({ mesure: etat().indicateur, bureau: { t1: voixDe(c.t1[x].candidats), t2: voixDe(c.t2[x].candidats) }, tour: "t2", selection: selection() }) : valeurCommune(code);
    const titre = legi() ? `Circonscription ${nomsCirconscriptions.get(entree().id)?.[x] ?? x}` : (ctx.nomCommune(code) ?? code);
    if (!s.s || s.solde == null) return zone.replaceChildren(note(`${titre} : non calculable pour cette sélection.`));
    const v2 = s.s + s.solde;
    zone.replaceChildren(
      Object.assign(document.createElement("p"), { className: "titre-groupe", textContent: titre }),
      ligne("Sélection au 1er tour", `${fmt(s.s)} voix`),
      ligne("Au 2nd tour", `${fmt(v2)} voix`),
      ligne("Report de voix probable", `${s.solde > 0 ? "+" : ""}${fmt(s.solde).replace("-", "−")} voix`, "fort"),
      ligne("Taux de maintien apparent", `${((v2 * 100) / s.s).toFixed(1).replace(".", ",")} % des voix de la sélection`),
      note("Le report de voix probable compare des totaux : il ne dit pas qui a voté pour qui."),
    );
  }

  // --- Comparer deux sélections par bureau (ADR 0012) ----------------------------------------
  // Bureaux de la commune choisie aux deux élections ; une nuance cochée désigne les listes de cette
  // nuance dans la commune (municipales) ou les candidats de cette nuance dans la circonscription
  // du bureau (législatives). Bureaux comparés : garde-fous de l'ADR
  // (bureauxComparables) ; les autres sont hachurés, avec leur cause dans l'infobulle.
  let ecart = null; // dernier calcul : {commune, comparables, parContour, cotes, message}
  const fichiersElection = new Map(); // chemin -> contenu (null : absent)
  async function fichierElection(chemin) {
    if (!fichiersElection.has(chemin)) {
      const reponse = await fetch(`data/f3/${chemin}`);
      if (!reponse.ok && reponse.status !== 404) throw new Error(`${chemin} : ${reponse.status}`);
      fichiersElection.set(chemin, reponse.status === 404 ? null : await reponse.json());
    }
    return fichiersElection.get(chemin);
  }
  const entreeDe = (id) => etatPage.catalogue.elections.find((e) => e.id === id);
  async function coteEcart(id, tour, cles, code) {
    const e = entreeDe(id);
    const gabarit = e.echelles?.bureau?.valeurs;
    if (!gabarit) return { message: `${e.libelle} n'a pas de résultats par bureau.` };
    const dep = ctx.departementDe(code);
    const valeursBv = ((await fichierElection(gabarit.replace("{dep}", dep))) ?? []).filter((b) => b.code_commune === code);
    if (!valeursBv.some((b) => b[tour]?.voix)) return { message: `${e.libelle} : pas de voix par bureau dans les données (participation seule).` };
    const numeros = cles.map(Number);
    let panneaux = () => numeros;
    let noms = () => null; // noms des candidatures retenues dans un bureau
    // Candidatures retenues dans un bureau, pour découper la barre du résumé : [numéro, nom, couleur]
    let candidatures = () => [];
    if (e.selection === "nuance" && id.endsWith("_legi")) {
      // Législatives : dans chaque bureau, les candidats des nuances cochées dans sa circonscription
      const circs = await fichierElection(`${id}/${tour}/circonscriptions.json`);
      if (!circs) return { message: `${e.libelle} : candidats des circonscriptions introuvables.` };
      const vus = [...new Set(valeursBv.map((b) => b.circonscription))].flatMap((x) => (circs[x]?.candidats ?? []).filter((l) => cles.includes(l[2])));
      if (cles.length && !vus.length) return { message: `${e.libelle} : aucun candidat des nuances cochées dans les circonscriptions de la commune.` };
      panneaux = (b) => panneauxDesNuances(circs, b.circonscription, cles);
      // Bureau par bureau : les candidats de sa circonscription ; aucun, dit (0 voix, pas une absence)
      candidatures = (b) => (circs[b.circonscription]?.candidats ?? []).filter((l) => cles.includes(l[2])).map((l) => [l[0], `${l[1]} (${l[2]})`, couleurNuance(l[2])]);
      noms = (b) => {
        const retenus = (circs[b.circonscription]?.candidats ?? []).filter((l) => cles.includes(l[2]));
        return retenus.length ? retenus.map((l) => `${l[1]} (${l[2]})`) : ["aucun candidat des nuances cochées dans la circonscription de ce bureau : 0 voix"];
      };
    } else if (e.selection === "nuance") {
      const listesCommune = (await fichierElection(gabarit.replace("dep-{dep}", `listes-${dep}`)))?.[code]?.listes[tour] ?? [];
      if (listesCommune.some((l) => !l[2])) return { message: `${e.libelle} : une liste sans nuance dans la commune, sélection par nuance non comparable.` };
      const retenues = listesCommune.filter((l) => cles.includes(l[2]));
      if (cles.length && !retenues.length) return { message: `${e.libelle} : aucune liste des nuances cochées dans la commune.` };
      panneaux = () => retenues.map((l) => l[0]);
      const liste = retenues.map((l) => `${l[1]} (${l[2]})`);
      noms = () => liste;
      candidatures = () => retenues.map((l) => [l[0], l[1], couleurNuance(l[2])]);
    } else {
      // Candidats ou listes nationales (présidentielle, européennes) : noms et teintes de la carte
      const tous = await fichierElection(`${id}/candidats.json`);
      const couleur = tous ? couleurCandidat(tous, etatPage.catalogue.elections.find((x) => x.id === id)?.teintes) : () => "#8e8c86";
      const retenus = (tous?.[tour] ?? []).filter((x) => numeros.includes(x.no_panneau));
      candidatures = () => retenus.map((x) => [x.no_panneau, x.libelle_abrege ?? `${x.prenom} ${x.nom}`, couleur(x)]);
    }
    const details = (b) => candidatures(b).map(([numero, nom, couleur]) => ({ numero, nom, couleur, voix: b[tour]?.voix?.[numero] ?? 0 }));
    return { libelle: `${e.libelle}${e.tours.length > 1 ? `, ${tour === "t2" ? "2nd" : "1er"} tour` : ""}`, tour, valeurs: valeursBv, panneaux, noms, details };
  }

  async function dessinerEcart(numero) {
    await ctx.chargerF5(); // couleursEcart, classeEcart, formaterEcart, trouverComparaison : carte_f5.js
    const e = etat();
    const code = e.commune;
    const paire = trouverComparaison(etatPage.catalogue, e.election, e.tour, e.comparer, e.tour_comparer);
    const courant = await coteEcart(e.election, e.tour, e.selection, code);
    const compare = paire ? await coteEcart(e.comparer, e.tour_comparer, e.selection_comparer ?? [], code) : { message: "Aucune comparaison." };
    if (numero !== generation) return;
    effacer();
    const message = courant.message ?? compare.message ?? (!e.selection.length || !e.selection_comparer?.length ? "Cochez au moins une candidature de chaque côté." : null);
    // Même élection (spec 0015) : deux sélections A et B, chaque bureau comparé à lui-même
    if (paire?.meme && !message) {
      courant.libelle = `A, ${courant.libelle}`;
      compare.libelle = `B, ${compare.libelle}`;
    }
    ecart = { commune: code, message, meme: Boolean(paire?.meme), parContour: new Map(), comparables: [], cotes: { courant, compare } };
    if (!message) {
      const recenteCourante = paire.recente === e.election;
      ecart.recenteCourante = recenteCourante;
      // Mêmes paliers et couleurs que les communes et la légende (carte_f5_page.js), paliers
      // déplacés compris : sinon un bureau à +5,9 points prenait la couleur de « +10 à +20 »
      const seuils = etatPage.seuilsSelection?.() ?? SEUILS_SELECTION;
      const couleurs = couleursEcart(seuils, etatPage.rampesSelection?.());
      ecart.comparables = bureauxComparables(courant.valeurs, compare.valeurs, courant.tour, compare.tour);
      for (const x of ecart.comparables) {
        if (!x.motif) {
          const pc = partBureauSelection(x.b[courant.tour], courant.panneaux(x.b));
          const pa = partBureauSelection(x.a[compare.tour], compare.panneaux(x.a));
          x.parts = { courant: pc, compare: pa };
          // Même arrondi que les communes (ecartSelection) : un écart sur un seuil va au-dessus
          x.valeur = pc == null || pa == null ? null : ecartSelection({ part: recenteCourante ? pc : pa }, { part: recenteCourante ? pa : pc });
          if (x.valeur == null) x.motif = "exprimes"; // aucun exprimé dans l'un des deux bureaux
          else if (pc === 0 && pa === 0) [x.motif, x.valeur] = ["sans_voix", null]; // rien à comparer
          x.petite = Math.min(x.b[courant.tour].exprimes, x.a[compare.tour].exprimes) < 50;
        }
        if (!x.b.id_bv) continue; // sans contour : compté, pas dessiné
        ecart.parContour.set(x.b.id_bv, x);
        if (x.valeur == null) peindre(x.b.id_bv, { couleur: null, motif: "hachures" });
        else peindre(x.b.id_bv, x.petite ? { couleur: null, motif: "points" } : { couleur: couleurs[classeEcart(x.valeur, seuils)], motif: null, valeur: x.valeur });
      }
    }
    if (!message) hachurerOrphelins(numero, new Set(courant.valeurs.map((b) => b.id_bv)));
    dessines = ecart.comparables.length ? 1 : 0;
    legendeEcart = true;
    ctx.afficherLegende();
    afficherMillesime();
    limites(); // le module peut se charger après l'affichage des limites de la page
  }

  const CAUSES_ECART = { sans_contour: "sans contour (bureaux créés après juin 2022 ou non retrouvés), non dessinés", absent: "absent de l'une des élections", autre_source: "contours différents aux deux élections (contours de 2022, secteurs de Bordeaux Métropole ou plans de ville différents) : périmètres non comparés", inscrits: "inscrits trop différents : périmètre probablement redécoupé", exprimes: "aucun exprimé dans l'un des deux bureaux", sans_voix: "aucune voix pour l'une ni pour l'autre sélection : rien à comparer" };
  const TEXTE_ADR_0012 =
    "Comparaison par bureau dans la commune choisie (ADR 0012) : un bureau n'est comparé que s'il correspond au même bureau de référence (contour de juin 2022) aux deux élections, avec des inscrits proches (rapport de ses inscrits, rapporté à celui de la commune, à moins de 10 % près dans un sens ou dans l'autre). Ces critères ne garantissent pas le même territoire.";
  function texteEcart() {
    if (!ecart || ecart.commune !== etat().commune) return null;
    if (ecart.message) return `Bureaux de vote : ${ecart.message}`;
    const n = (motif) => ecart.comparables.filter((x) => x.motif === motif).length;
    const non = Object.keys(CAUSES_ECART).filter(n).map((m) => `${fmt(n(m))} ${CAUSES_ECART[m]}`);
    const nom = ctx.nomCommune(ecart.commune) ?? ecart.commune;
    const petites = ecart.comparables.filter((x) => !x.motif && x.petite).length;
    return `Bureaux de ${nom} : ${fmt(n(null))} comparés, mêmes couleurs que les communes${petites ? `, dont ${fmt(petites)} à petite base (moins de 50 exprimés, points)` : ""}. Non comparés : ${non.join(" ; ") || "aucun"}. ${ecart.meme ? "Même élection : part de A moins part de B dans chaque bureau." : TEXTE_ADR_0012}`;
  }

  // Légende de la comparaison par bureau : bureaux non comparés et à petite base, comptés (ils
  // ont des résultats : ce ne sont pas des contours sans résultat)
  function legendeEcartBureaux() {
    if (!legendeEcart || !ecart || ecart.commune !== etat().commune || ecart.message) return [];
    // La formule (écrite par le module F5 pour les communes) dit le calcul par bureau
    el("legende-formule").textContent = `${ecart.meme ? "Écart de part A − B" : "Écart de part de la sélection"} par bureau de vote de la commune choisie : ${ecart.meme ? "part de A moins part de B" : "part à l'élection la plus récente moins part à la plus ancienne"}, chacune voix des candidatures cochées ÷ exprimés du bureau × 100. Base : exprimés ; unité : points de pourcentage.`;
    const dessinesEcart = [...ecart.parContour.values()];
    const non = dessinesEcart.filter((x) => x.motif).length;
    const petites = dessinesEcart.filter((x) => !x.motif && x.petite).length;
    const nb = (n) => `${fmt(n)} bureau${n > 1 ? "x" : ""}`;
    return [
      ...(non ? [[null, "hachures", `bureau non comparé : absent de l'une des élections, inscrits trop différents ou aucun exprimé (${nb(non)} dessinés)`]] : []),
      ...(petites ? [[null, "points", `bureau à petite base, moins de 50 exprimés : écart peu significatif (${nb(petites)} dessinés)`]] : []),
    ];
  }

  // Résumé visuel d'un bureau comparé (resume_selections.js) : la sélection récente (ou A) d'abord,
  // dans la couleur des valeurs positives de la carte
  function resumeEcart(x, compact) {
    const { courant, compare } = ecart.cotes;
    const couleurs = couleursCotes(etatPage.rampesSelection?.());
    const cotes = [
      { c: courant, b: x.b, part: x.parts.courant },
      { c: compare, b: x.a, part: x.parts.compare },
    ];
    if (!ecart.recenteCourante) cotes.reverse();
    return resumeSelections({
      ecart: x.valeur,
      base: baseEcart(ecart.meme, ecart.meme ? "du bureau" : "de chaque bureau"),
      compact,
      cotes: cotes.map(({ c, b, part }, i) => ({
        lettre: ecart.meme ? "AB"[i] : String(i + 1),
        nom: c.libelle,
        couleur: couleurs[i],
        part,
        detail: `${fmt(b[c.tour]?.exprimes ?? 0)} exprimés`,
        noms: c.noms(b),
        exprimes: b[c.tour]?.exprimes,
        details: c.details(b),
      })),
    });
  }
  // Fiche d'un bureau comparé : le même résumé, en tête de la fiche, et son contour sur la carte
  function ficheEcartBureau(x) {
    const titre = `Bureau ${x.b.code_bv.replace(/^0+(?=\d)/, "")}`;
    const section = Object.assign(document.createElement("section"), { id: "fiche-bureau", className: "fiche-comparaison" });
    section.setAttribute("aria-labelledby", "titre-fiche-bureau");
    const h3 = Object.assign(document.createElement("h3"), { id: "titre-fiche-bureau", textContent: titre, tabIndex: -1 });
    section.append(h3);
    if (x.motif) section.append(Object.assign(document.createElement("p"), { className: "aide", textContent: `Non comparé : ${CAUSES_ECART[x.motif]}.` }));
    else section.append(resumeEcart(x, false));
    if (!x.motif && x.petite) section.append(Object.assign(document.createElement("p"), { className: "aide", textContent: "Moins de 50 exprimés : écart peu significatif." }));
    if (!x.motif && !ecart.meme) section.append(Object.assign(document.createElement("p"), { className: "aide", textContent: `Inscrits : ${fmt(x.b[ecart.cotes.courant.tour].inscrits)} (${ecart.cotes.courant.libelle}), ${fmt(x.a[ecart.cotes.compare.tour].inscrits)} (${ecart.cotes.compare.libelle}) ; rapport, rapporté à celui de la commune : ${x.rapport.toFixed(2).replace(".", ",")}.` }));
    document.getElementById("fiche-bureau")?.remove();
    el("titre-selection").after(section);
    marquerBureau(x.b);
    annoncer(`Fiche du ${titre.toLowerCase()} affichée en tête du panneau.`, "annonce");
  }

  function blocEcart(x) {
    const div = document.createElement("div");
    const p = (texte, classe = "") => div.appendChild(Object.assign(document.createElement("p"), { className: classe, textContent: texte }));
    div.appendChild(Object.assign(document.createElement("strong"), { textContent: `Bureau ${x.b.code_bv.replace(/^0+(?=\d)/, "")}` }));
    const { courant, compare } = ecart.cotes;
    if (x.motif) {
      p(`Non comparé : ${CAUSES_ECART[x.motif]}.`);
      return div;
    }
    div.append(resumeEcart(x, true));
    if (x.petite) p("Moins de 50 exprimés : écart peu significatif.", "mention-infobulle");
    if (!ecart.meme) p(`Inscrits : ${fmt(x.b[courant.tour].inscrits)} (${courant.libelle}), ${fmt(x.a[compare.tour].inscrits)} (${compare.libelle}) ; rapport, rapporté à celui de la commune : ${x.rapport.toFixed(2).replace(".", ",")}.`, "mention-infobulle");
    return div;
  }

  // Infobulle d'une commune, candidat choisi (spec 0024, décision 7) : sa part, ou hors de sa
  // circonscription ; nuance du candidat (en gras dans les barres des nuances)
  function partCandidatInfobulle(code) {
    const p = partCandidatCommune(code);
    const l = circonscriptions.get(entree().id)?.[tourPart()]?.[etat().circonscription]?.candidats.find((x) => x[0] === etat().candidat);
    return { ...p, nom: l?.[1] ?? `candidat numéro ${etat().candidat}`, nuance: l?.[2] ?? null };
  }
  return { partCandidatInfobulle, paliers, actualiser, bloc: bloc_, tableau, limites, preparer, colorer, valeurCommune, soldeCommune, valeurPanneau, libelle, legende, legendeEcartBureaux, manquantes, choix, proposer, lireChoix, resume, etatsDessines, legendeDesBureaux: () => legendePropre() && legendeDesBureaux };
}
