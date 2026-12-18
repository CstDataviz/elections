// Fiche et infobulle uniques (spec 0025) : une seule présentation pour toutes les élections et
// toutes les échelles (bureau, commune, circonscription, département, région). Modèle : la fiche
// d'un bureau des municipales 2026 (demande du propriétaire du 30/11/2026).
//
// Fiche, blocs toujours dans cet ordre (ORDRE_BLOCS) : participation de l'élément face à sa
// référence (l'échelon qui l'englobe), mesure de la carte, rangées colorées (carré de couleur, nom,
// part de l'élément, part de la référence en gris, double barre), notes. Un bloc sans données est
// omis, jamais remplacé par un autre format. Infobulle : en-tête, barres des premières
// candidatures, lignes de mesure (libellé, valeur en gras, base dessous), mentions, pied.
//
// Les structures (structure*) sont pures et testées sous Node ; le rendu (fiche*, infobulle*,
// remplirFiche) ne fait que les écrire dans le DOM, toujours par textContent. Aucun nouveau module
// ne doit dessiner une fiche ou une infobulle de résultats sans passer par ici
// (tests/js/presentation_resultats.test.js).

import { carreCouleur } from "./resultat_carte.js?v=19eeb3ff99";
import { resumeSelections, valeurBascule } from "./resume_selections.js?v=19eeb3ff99";

export const ORDRE_BLOCS = ["participation", "mesure", "lignes", "notes"];

// Au-delà de 12 candidatures (européennes : 38 listes), seules celles d'au moins 1 % d'un côté
const MAX_LIGNES = 12;
const SEUIL_LIGNE = 1;
const GRIS = "#c9c7c1";

const nombre = new Intl.NumberFormat("fr-FR");
const pourcent = (x) => `${x.toFixed(1).replace(".", ",")} %`;
const majuscule = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

// Échelon choisi : article pour les titres (« de la commune »), et nom court
export const ECHELONS = {
  bureau: { de: "du bureau", dans: "dans le bureau" },
  commune: { de: "de la commune", dans: "dans la commune" },
  circonscription: { de: "de la circonscription", dans: "dans la circonscription" },
  departement: { de: "du département", dans: "dans le département" },
  region: { de: "de la région", dans: "dans la région" },
};
// Référence, l'échelon qui englobe (décision du propriétaire du 30/11/2026) : nom écrit dans la
// légende, à côté de la barre grise
export const REFERENCES = {
  ville: "ville entière",
  commune: "commune entière",
  circonscription: "circonscription entière",
  departement: "département entier",
  region: "région entière",
  france: "France entière",
};

// Nom de la référence (ou précision de l'élément) selon ce que couvrent les fichiers : au 2nd tour
// des législatives et des municipales, département, région et France ne comptent que les communes
// qui l'ont eu ; au tour décisif des législatives, chaque commune à son tour (revue du 30/11/2026)
export function nomReference(echelon, { election = "", tour = "t1" } = {}) {
  const nom = REFERENCES[echelon];
  const partiel = /_(legi|muni)$/.test(election) && ["departement", "region", "france"].includes(echelon);
  if (!partiel || tour === "t1") return nom;
  const court = nom.replace(/ entière$| entier$/, "");
  return tour === "t2" ? `${court} (communes à 2nd tour)` : `${court} (tour décisif de chaque commune)`;
}
export const precisionPartielle = (election, tour) => (/_(legi|muni)$/.test(election) ? { t2: "communes à 2nd tour", dernier: "tour décisif de chaque commune" }[tour] ?? "" : "");

// « que la circonscription entière », « que le département entier »
const avecArticle = (nom) => (/^ensemble/.test(nom) ? `l'${nom}` : /^département/.test(nom) ? `le ${nom}` : /^(France|région|circonscription|ville|commune)/.test(nom) ? `la ${nom}` : nom);
const taux = (x) => (x?.inscrits && x.votants > 0 ? (x.votants * 100) / x.inscrits : null);

// Participation : valeurs {inscrits, votants, exprimes} ; reference {nom, valeurs} ou null.
// Aucun votant publié : dit, jamais 0. Écart en points de % des inscrits, arrondi à 0,1.
// Sans inscrits (tour décisif des législatives par département, Paris au 2nd tour) : bloc omis
// (null), jamais « non publiée ». `precision` : ce que couvre l'élément (« communes à 2nd tour »).
export function structureParticipation({ echelon, valeurs, reference = null, notes = [], precision = "" }) {
  if (!(valeurs?.inscrits > 0)) return null;
  const e = ECHELONS[echelon] ?? { de: "", dans: "" };
  const bloc = { type: "participation", titre: `Participation ${e.de}${precision ? ` (${precision})` : ""}`.trim(), base: "en % des inscrits", valeur: taux(valeurs), reference: null, effectifs: null, ecart: null, note: "", notes };
  if (bloc.valeur == null) {
    bloc.note = "Aucun votant publié à ce tour, cause non établie.";
    return bloc;
  }
  bloc.effectifs = `${nombre.format(valeurs.votants)} votants sur ${nombre.format(valeurs.inscrits)} inscrits`;
  if (reference) bloc.reference = { nom: reference.nom, valeur: taux(reference.valeurs) };
  const exprimes = valeurs.exprimes == null ? "" : `${nombre.format(valeurs.exprimes)} exprimés ${e.dans}`.trim();
  if (bloc.reference?.valeur != null) {
    bloc.ecart = Math.round((bloc.valeur - bloc.reference.valeur) * 10) / 10;
    // Écart dit en mots, référence nommée (audit UX du 30/11/2026, M4) : « 4,4 points de plus que… »
    const points = `${Math.abs(bloc.ecart).toFixed(1).replace(".", ",")} point${Math.abs(bloc.ecart) >= 2 ? "s" : ""}`;
    const ecart = bloc.ecart === 0 ? `Moins de 0,1 point d'écart avec ${avecArticle(reference.nom)} (en % des inscrits)` : `${points} de ${bloc.ecart > 0 ? "plus" : "moins"} que ${avecArticle(reference.nom)} (en % des inscrits)`;
    bloc.note = `${ecart}${exprimes ? ` ; ${exprimes}` : ""}.`;
  } else if (reference) bloc.note = `${majuscule(reference.nom)} : participation non publiée${exprimes ? ` ; ${exprimes}` : ""}.`;
  else bloc.note = exprimes ? `${majuscule(exprimes)}.` : "";
  return bloc;
}

// Rangées : [{ nom, sousNom?, teinte, numero?, choix, reference, voix?, voixReference? }] (parts en
// % des exprimés, null si inconnues ; voix : nombres bruts, pour la bascule entre les deux). reference : nom de la référence, ou null pour toute la fiche (municipales à la
// commune : les listes n'existent pas ailleurs). Triées par part de l'élément ; au-delà de 12, les
// rangées sous 1 % des deux côtés sont comptées, pas dessinées.
export function structureLignes({ titre, choix, reference = null, lignes, base = "en % des exprimés", unite = "listes" }) {
  let parts = (lignes ?? [])
    .filter((x) => (x.choix ?? 0) > 0 || (reference && (x.reference ?? 0) > 0) || x.garder)
    .sort((a, b) => (b.choix ?? -1) - (a.choix ?? -1) || (b.reference ?? 0) - (a.reference ?? 0));
  const haut = (x) => Math.max(x.choix ?? 0, reference ? (x.reference ?? 0) : 0);
  const cachees = parts.length > MAX_LIGNES ? parts.filter((x) => haut(x) < SEUIL_LIGNE && !x.garder).length : 0;
  if (cachees) parts = parts.filter((x) => haut(x) >= SEUIL_LIGNE || x.garder);
  if (!parts.length) return null; // bloc sans données : omis
  const max = Math.max(...parts.map(haut), 1);
  const pluriel = cachees > 1;
  const genre = unite === "candidats" ? "" : "e";
  return {
    type: "lignes",
    titre: titre ?? null,
    choix,
    reference,
    base,
    lignes: parts.map((x) => ({
      nom: x.nom,
      sousNom: x.sousNom ?? null,
      teinte: x.teinte ?? GRIS,
      numero: x.numero ?? null,
      choix: x.choix ?? null,
      reference: reference ? (x.reference ?? null) : undefined,
      voix: x.choix == null ? null : (x.voix ?? null),
      voixReference: reference && x.reference != null ? (x.voixReference ?? null) : null,
      largeurChoix: ((x.choix ?? 0) * 100) / max,
      largeurReference: reference ? ((x.reference ?? 0) * 100) / max : 0,
      mesure: Boolean(x.mesure),
    })),
    cachees: cachees ? `${cachees} ${pluriel ? unite : unite.replace(/s$/, "")} sous ${SEUIL_LIGNE} % ${base.replace(/^en % /, "")}${reference ? " des deux côtés" : ""} ${pluriel ? "ne sont pas dessiné" : "n'est pas dessiné"}${genre}${pluriel ? "s" : ""}.` : null,
  };
}

// Part cumulée de plusieurs candidatures (ou nuances) : l'élément et sa référence, barre découpée
// par candidature. cotes : [{ nom, exprimes, details: [{numero, nom, couleur, voix}] }] ; une voix
// inconnue rend la part non calculable, jamais 0.
export function structureCumul({ titre, sousTitre = "", cotes, couleur = "#8e8c86" }) {
  return {
    type: "mesure",
    forme: "cumul",
    titre,
    base: `${sousTitre ? `${sousTitre} ; ` : ""}en % des exprimés ; survolez une barre pour la part de chaque candidature.`,
    cotes: cotes.map((c) => {
      const voix = c.details.some((d) => d.voix == null) ? null : c.details.reduce((n, d) => n + d.voix, 0);
      const part = voix == null || !c.exprimes ? null : (voix * 100) / c.exprimes;
      return { nom: c.nom, couleur, part, voix: part == null ? null : voix, detail: part == null ? "" : `${nombre.format(voix)} voix sur ${nombre.format(c.exprimes)} exprimés`, exprimes: c.exprimes, details: c.details };
    }),
  };
}

// Report de voix probable (spec 0026, demande du propriétaire du 03/12/2026), forme de la
// comparaison de deux sélections : le report de voix probable, en voix, en grand (le taux de maintien apparent pour
// cette mesure), puis la sélection du 1er tour et la candidature du 2nd, chacune en voix, barre
// découpée par candidature à l'échelle du plus grand des deux. Toujours dit comme une estimation.
// cotes : [candidatures du 1er tour, candidatures du 2nd], chacune [{numero, nom, couleur, voix}]
// Signe pris sur la valeur arrondie : jamais « −0,0 % »
const signe = (n, texte) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${texte}`;
const virgule1 = (v) => Math.abs(v).toFixed(1).replace(".", ",");
const arrondi1 = (v) => Math.round(v * 10) / 10;
// exprimes : [exprimés du 1er tour, du 2nd] de l'élément, pour la bulle des barres (sinon les
// voix seules). Une voix inconnue n'est jamais dessinée comme 0 : barre pleine, non découpée.
export function structureSolde({ lieu, mesure = "solde_apparent", s, solde, cotes, exprimes = [null, null] }) {
  if (!s || solde == null) return null;
  const v2 = s + solde;
  const echelle = Math.max(s, v2) || 1;
  const pct = arrondi1((solde * 100) / s);
  const voixSolde = signe(solde, `${nombre.format(Math.abs(solde))} voix`);
  const maintien = mesure === "taux_maintien";
  const cote = (lettre, nom, voix, liste, e) => {
    const complet = liste.length && liste.every((c) => c.voix != null);
    return { lettre, nom, texte: `${nombre.format(voix)} voix`, couleur: liste[0]?.couleur ?? "#8e8c86", part: (voix * 100) / echelle, details: complet ? liste : null, exprimes: e ?? null, echelle, noms: liste.map((c) => c.nom) };
  };
  return {
    type: "mesure",
    forme: "solde",
    grand: maintien ? `${virgule1((v2 * 100) / s)} %` : voixSolde,
    base: `${maintien ? `Taux de maintien apparent ${lieu} : voix de la candidature choisie au 2nd tour, en % des voix de la sélection au 1er tour ; report de voix probable : ${voixSolde}` : `Report de voix probable ${lieu} : ${signe(pct, `${virgule1(pct)} %`)} des voix de la sélection au 1er tour`}. Une estimation tirée des totaux : elle ne dit pas qui a voté pour qui.`,
    cotes: [cote("1", "Sélection au 1er tour", s, cotes[0], exprimes[0]), cote("2", "Au 2nd tour", v2, cotes[1], exprimes[1])],
  };
}

// Titre court de la part cumulée de nuances (audit UX du 30/11/2026, M3) : leur nombre en titre,
// leurs noms dessous ; une seule nuance : son nom
export function titreNuancesCochees(noms) {
  return noms.length > 1 ? { titre: `Part cumulée des ${noms.length} nuances cochées`, sousTitre: noms.join(", ") } : { titre: `Part de la nuance ${noms[0] ?? ""}`.trim(), sousTitre: "" };
}

// Mesure déjà dessinée par la page (ligne de part des nuances d'un bureau)
export const mesureNoeud = (noeud) => ({ type: "mesure", forme: "noeud", noeud });

// Fiche entière : descripteur des blocs dans l'ordre ORDRE_BLOCS, blocs absents omis
// Exception (demande du propriétaire du 03/12/2026) : le report de voix probable passe avant la
// participation (mesureEnTete), sur ordinateur comme sur téléphone
export function structureFicheResultats({ titre, participation = null, mesure = null, lignes = null, notes = [], mesureEnTete = false }) {
  const blocs = { participation, mesure, lignes, notes: notes.length ? { type: "notes", textes: notes } : null };
  const ordre = mesureEnTete ? ["mesure", ...ORDRE_BLOCS.filter((t) => t !== "mesure")] : ORDRE_BLOCS;
  return { titre, blocs: ordre.map((t) => blocs[t]).filter(Boolean) };
}

// Infobulle : en-tête (nom, tag), barres [{cle, numero, nom, couleur, part, mesure}] et leur base,
// phrases d'état (textes : aucun résultat, consigne), lignes de mesure [{libelle, valeur, base?,
// fort?}], mentions courtes, pied
export function structureInfobulle({ nom, tag = "", barres = [], base = "", textes = [], mesures = [], mentions = [], pied = null }) {
  return { nom, tag, barres: barres.filter((b) => b.part == null || b.part >= 0), base: barres.length ? base : "", textes, mesures, mentions, pied };
}

// --- Rendu ---------------------------------------------------------------------------------------

function chargerFeuille() {
  if (!document.querySelector('link[href="comparaison.css?v=19eeb3ff99"]')) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "comparaison.css?v=19eeb3ff99" }));
}
const noeud = (balise, classe, texte) => Object.assign(document.createElement(balise), { className: classe ?? "", textContent: texte ?? "" });

// Nombre lu avec son côté par les lecteurs d'écran (« bureau : 41,4 % »)
// brut : le nombre de voix, montré à la place de la part par la bascule (la participation n'en a
// pas : ses votants sont déjà écrits à côté)
function nombreCote(classe, qui, v, brut = null) {
  const s = v == null ? noeud("span", classe, "—") : valeurBascule(classe, pourcent(v), brut);
  s.prepend(noeud("span", "visuellement-cache", `${qui} : `));
  if (v == null) s.append(noeud("span", "visuellement-cache", " non calculable"));
  return s;
}
// Base dite selon la bascule : « en % des exprimés », ou « en nombre de voix » (enVoix) ; sans
// nombre brut dans le bloc (enVoix null), la base des parts seule
function baseBascule(base, enVoix) {
  if (!enVoix) return noeud("span", "", base);
  const s = noeud("span", "");
  s.append(noeud("span", "en-pourcent", base), noeud("span", "en-voix", enVoix));
  return s;
}
function legende(choix, reference, base, enVoix = null) {
  const p = noeud("p", "aide legende-comparaison");
  p.append(noeud("span", "cle-choix"), ` ${choix}`);
  if (reference) p.append(" ", noeud("span", "cle-reference"), ` ${reference}`);
  p.append(", ", baseBascule(base, enVoix));
  return p;
}
function titreBloc(texte, base, enVoix = null) {
  const t = noeud("p", "synthese-titre");
  t.append(noeud("strong", "", texte), baseBascule(base, enVoix));
  return t;
}

function rendreParticipation(b, choix) {
  const bloc = noeud("div", "synthese bloc-participation");
  bloc.append(titreBloc(b.titre, b.base));
  if (b.valeur == null) {
    bloc.append(noeud("p", "synthese-note", b.note));
    for (const n of b.notes) bloc.append(noeud("p", "synthese-note", n));
    return bloc;
  }
  const ligne = noeud("div", "ligne-comparaison");
  ligne.append(noeud("span", "nom-part", b.effectifs), nombreCote("num", choix, b.valeur));
  if (b.reference) ligne.append(nombreCote("num reference", b.reference.nom, b.reference.valeur));
  const piste = noeud("div", "piste-comparaison");
  piste.setAttribute("aria-hidden", "true");
  if (b.reference) piste.appendChild(noeud("span", "barre-reference")).style.width = `${Math.min(100, b.reference.valeur ?? 0)}%`;
  const barre = piste.appendChild(noeud("span", "barre-choix"));
  barre.style.width = `${Math.min(100, b.valeur)}%`;
  barre.style.backgroundColor = "var(--texte)";
  bloc.append(legende(choix, b.reference?.nom, b.base), ligne, piste);
  if (b.note) bloc.append(noeud("p", "synthese-note", b.note));
  for (const n of b.notes) bloc.append(noeud("p", "synthese-note", n));
  return bloc;
}

function rendreLignes(b) {
  const bloc = noeud("div", "bloc-lignes");
  const voix = b.lignes.some((x) => x.voix != null) ? "en nombre de voix" : null;
  if (b.titre) bloc.append(titreBloc(b.titre, b.base, voix));
  if (!b.lignes.length) return bloc;
  const liste = noeud("ul", "comparaison");
  for (const x of b.lignes) {
    const li = liste.appendChild(noeud("li", x.mesure ? "part-mesure" : ""));
    const nom = noeud("span", "nom-part");
    const texte = nom.appendChild(noeud("span", "nom-texte", x.nom));
    if (x.sousNom) texte.append(noeud("span", "sous-nom", x.sousNom));
    nom.prepend(carreCouleur(x.teinte, x.numero));
    const ligne = li.appendChild(noeud("div", "ligne-comparaison"));
    ligne.append(nom, nombreCote("num", b.choix, x.choix, x.voix));
    if (b.reference) ligne.append(nombreCote("num reference", b.reference, x.reference, x.voixReference));
    else ligne.classList.add("sans-reference");
    const piste = li.appendChild(noeud("div", "piste-comparaison"));
    piste.setAttribute("aria-hidden", "true");
    if (b.reference) piste.appendChild(noeud("span", "barre-reference")).style.width = `${x.largeurReference}%`;
    const barre = piste.appendChild(noeud("span", "barre-choix"));
    barre.style.width = `${x.largeurChoix}%`;
    barre.style.backgroundColor = x.teinte;
  }
  bloc.append(legende(b.choix, b.reference, b.base, voix), liste);
  if (b.cachees) bloc.append(noeud("p", "aide", b.cachees));
  return bloc;
}

function rendreMesure(b) {
  if (b.forme === "cumul") {
    const r = resumeSelections({ titre: b.titre, base: b.base, cotes: b.cotes });
    r.classList.add("cumul-fiche");
    return r;
  }
  if (b.forme === "solde") {
    const r = resumeSelections({ grand: b.grand, base: b.base, cotes: b.cotes });
    r.classList.add("cumul-fiche", "solde-fiche");
    return r;
  }
  return b.noeud;
}

// Bloc de mesure seul, pour une zone de la fiche du panneau écrite par la page (report de voix probable d'une commune)
export const noeudMesure = (b) => rendreMesure(b);

const RENDUS = { participation: rendreParticipation, mesure: rendreMesure, lignes: rendreLignes };

// Fiche autonome (bureau) : section encadrée, titre h3 puis les blocs
export function ficheResultats({ id, choix, ...entrees }) {
  chargerFeuille();
  const f = structureFicheResultats(entrees);
  const section = noeud("section", "fiche-comparaison");
  section.id = id;
  section.setAttribute("aria-labelledby", `titre-${id}`);
  const h3 = noeud("h3", "", f.titre);
  h3.id = `titre-${id}`;
  section.append(h3);
  for (const b of f.blocs) {
    if (b.type === "notes") for (const n of b.textes) section.append(noeud("p", "aide", n));
    else section.append(RENDUS[b.type](b, choix));
  }
  return section;
}

// Fiche du panneau (commune, circonscription, département, région) : mêmes blocs, écrits dans les
// zones de la page dans l'ordre ORDRE_BLOCS (index.html) ; la mesure de la carte reste écrite par
// la page dans sa zone, sauf la part cumulée. zones : {titre, participation, mesure, lignes}
// sansMesure : la mesure de la carte est la participation, déjà donnée par le bloc de participation
// (audit UX du 30/11/2026, E1 : jamais deux fois le même chiffre)
export function remplirFiche(zones, { choix, sansMesure = false, ...entrees }) {
  chargerFeuille();
  if (sansMesure && entrees.participation) {
    zones.mesure.replaceChildren();
    zones.mesure.classList.remove("bloc-resultat");
  }
  const f = structureFicheResultats(entrees);
  zones.titre.textContent = f.titre;
  const types = new Set(f.blocs.map((b) => b.type));
  for (const b of f.blocs) if (zones[b.type]) zones[b.type].replaceChildren(RENDUS[b.type](b, choix));
  if (!types.has("participation")) zones.participation.replaceChildren();
  if (!types.has("lignes")) zones.lignes.replaceChildren();
  // Notes sous les rangées (la page garde ses mentions dans leur liste)
  for (const b of f.blocs) if (b.type === "notes") for (const n of b.textes) zones.lignes.append(noeud("p", "aide", n));
  if (types.has("mesure")) zones.mesure.classList.remove("bloc-resultat");
  return f;
}

// Vide les zones de la fiche du panneau (autre sélection, message seul)
export function viderFiche(zones) {
  zones.participation?.replaceChildren();
  zones.lignes?.replaceChildren();
}

// Infobulle de résultats (survol de la carte), toutes échelles
export function infobulleResultats(entrees) {
  chargerFeuille();
  const s = structureInfobulle(entrees);
  const div = document.createElement("div");
  const tete = div.appendChild(noeud("div", "infobulle-tete"));
  tete.append(noeud("strong", "", s.nom));
  if (s.tag) tete.append(noeud("span", "tag", s.tag));
  if (s.barres.length) {
    const bloc = div.appendChild(noeud("div", "infobulle-barres"));
    const pile = bloc.appendChild(noeud("div", "barre-empilee"));
    pile.setAttribute("aria-hidden", "true");
    for (const b of s.barres) {
      const segment = pile.appendChild(document.createElement("span"));
      segment.style.width = `${b.part ?? 0}%`;
      segment.style.backgroundColor = b.couleur ?? GRIS;
      const ligne = bloc.appendChild(noeud("div", `ligne-part${b.mesure ? " part-mesure" : ""}`));
      ligne.append(carreCouleur(b.couleur ?? GRIS, b.numero ?? null), noeud("span", "nom-part", b.nom), b.part == null ? noeud("span", "num", "—") : valeurBascule("num", pourcent(b.part), b.voix ?? null, "voix", false));
    }
    bloc.appendChild(noeud("p", "base-part")).append(baseBascule(s.base, s.barres.some((b) => b.voix != null) ? "Nombre de voix" : null));
  }
  for (const t of s.textes) div.append(noeud("p", "texte-infobulle", t));
  for (const m of s.mesures) {
    const p = div.appendChild(noeud("p", `ligne-mesure${m.fort ? " fort" : ""}`));
    p.append(noeud("span", "", m.libelle), noeud("strong", "num", m.valeur));
    if (m.base) div.append(noeud("p", "base-part", m.base));
  }
  for (const t of s.mentions) div.append(noeud("p", "mention-infobulle", t));
  if (s.pied) div.append(noeud("p", "pied-infobulle", s.pied));
  return div;
}

// --- Références (échelon englobant) --------------------------------------------------------------
// Département et région : lignes de <tour>/departements.json et regions.json, somme des communes du
// fichier communal du ministère (ADR 0006) ; France : somme des départements, Français de
// l'étranger compris ; jamais la somme des bureaux. Législatives : voix par nuance
// (`voix_nuances`), base `exprimes_nuances` quand elle existe (2nd tour partiel).
const fichiers = new Map();
function lire(chemin) {
  if (!fichiers.has(chemin)) {
    const promesse = chargerJson(chemin); // commun.js
    promesse.catch(() => fichiers.delete(chemin));
    fichiers.set(chemin, promesse);
  }
  return fichiers.get(chemin);
}
const enregistrementReference = (v) => (v ? { inscrits: v.inscrits, votants: v.votants, exprimes: v.exprimes_nuances ?? v.exprimes, voix: v.voix_nuances ?? v.voix ?? {} } : null);
export async function totauxReference(election, tour, echelle, code) {
  if (echelle === "departement" || echelle === "region") return enregistrementReference((await lire(`data/f3/${election}/${tour}/${echelle}s.json`))?.[code]);
  if (echelle !== "france") return null;
  const deps = Object.values(await lire(`data/f3/${election}/${tour}/departements.json`));
  if (!deps.length) throw new Error(`Départements absents : ${election}/${tour}`);
  const t = { inscrits: 0, votants: 0, exprimes: 0, voix: {} };
  for (const d of deps.map(enregistrementReference).filter((x) => x && Number.isFinite(x.inscrits))) {
    for (const k of ["inscrits", "votants", "exprimes"]) t[k] += d[k];
    for (const [p, n] of Object.entries(d.voix)) t.voix[p] = (t.voix[p] ?? 0) + n;
  }
  return t;
}

// Candidature qui a le plus de voix en France à ce tour : choix par défaut de la part d'un
// candidat (audit M16 : plus le panneau n° 1, souvent une petite candidature)
export async function premier(election, tour) {
  const { voix } = await totauxReference(election, tour, "france");
  return Number(Object.entries(voix).sort((a, b) => b[1] - a[1])[0][0]);
}

// Empreinte des choix qui changent une fiche (élection, échelle, tour, mesure, sélection) ; ni le
// centre ni le zoom, que la carte change en allant vers l'élément choisi : une réponse arrivée après
// un autre choix est ignorée, jamais une réponse arrivée pendant un déplacement
export function empreinteChoix(entree, etat) {
  const { centre, zoom, ...choix } = etat ?? {};
  return JSON.stringify([entree?.id, choix]);
}

// Une référence qui a les mêmes inscrits et votants que l'élément (Paris face au département 75,
// une collectivité seule dans sa région) n'en est pas une : null
export const referenceDistincte = (valeurs, ref) => (ref && !(ref.inscrits === valeurs?.inscrits && ref.votants === valeurs?.votants) ? ref : null);

// Législatives : la circonscription d'une commune qui n'en a qu'une (noms : `circonscriptions` du
// fichier de la commune), chiffres du fichier publié par circonscription ; null si la commune est
// partagée, ou sans cette circonscription à ce tour (député élu dès le 1er tour)
export async function circonscriptionDeCommune(election, tour, noms) {
  if (noms?.length !== 1) return null;
  const parCode = (await lire(`data/f3/${election}/appariement_echelles.json`)).noms ?? {};
  const code = Object.keys(parCode).find((c) => parCode[c] === noms[0]);
  const v = code ? (await lire(`data/f3/${election}/${tour}/circonscriptions.json`))?.[code] : null;
  return v ? { code, nom: parCode[code], valeurs: v } : null;
}
// Législatives : le département d'une circonscription (index des candidats) ; null si elle en
// couvre plusieurs (Saint-Barthélemy et Saint-Martin) ou aucun
export async function departementDeCirconscription(election, tour, code) {
  const deps = (await lire(`data/f3/${election}/${tour}/candidats/index.json`))?.[code] ?? [];
  return deps.length === 1 ? deps[0] : null;
}
