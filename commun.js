// Outils partagés par les pages du site : recherche de commune, mise en forme des nombres,
// tableaux et annonces. Aucune dépendance externe ; chargé avant le script de chaque page.
"use strict";

const MAX_SUGGESTIONS = 20;
// Types d'anomalie de cohérence entre la commune (ministère) et la somme de ses bureaux
const LIBELLES_ANOMALIE = {
  ecart_valeurs: "les chiffres de la commune diffèrent de la somme de ses bureaux",
  absente_jeu_agrege: "la commune n'apparaît pas dans les résultats par bureau",
  absente_ministere: "la commune n'apparaît pas dans les résultats communaux du ministère",
};

const nombre = new Intl.NumberFormat("fr-FR");
const decimal = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signe = new Intl.NumberFormat("fr-FR", { signDisplay: "exceptZero" });
const signeDecimal = new Intl.NumberFormat("fr-FR", { signDisplay: "exceptZero", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moins = (texte) => texte.replace("-", "−"); // vrai signe moins, mieux lu par les synthèses vocales
const fmt = (v, f = nombre) => (v == null ? "—" : moins(f.format(v)));
// Une part positive qui s'arrondirait à 0 est dite « moins de 0,01 % », jamais « 0,00 % »
const fmtPct = (v) => (v == null ? "—" : v > 0 && v < 0.005 ? "moins de 0,01\u00a0%" : `${moins(decimal.format(v))} %`);
const ecart = (a, b) => (a == null || b == null ? null : b - a);

const el = (id) => document.getElementById(id);

// Comparaison sans accents, majuscules ni ponctuation ; « Cheylard (Le) » devient « le cheylard »
function normaliser(texte) {
  const article = texte.match(/^(.*)\s\((les?|la|l')\)$/i);
  const remis = article ? `${article[2]} ${article[1]}` : texte;
  return remis
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // accents
    .toLowerCase()
    .replace(/œ/g, "oe") // ligature œ
    .replace(/æ/g, "ae") // ligature æ
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\bst\b/g, "saint")
    .replace(/\bste\b/g, "sainte");
}

// Exécute `fonction` une fois la frappe arrêtée depuis `delai` ms (évite un calcul par touche) ;
// `annuler()` abandonne l'appel en attente
function differer(fonction, delai = 150) {
  let minuterie = null;
  const differee = (...args) => {
    clearTimeout(minuterie);
    minuterie = setTimeout(() => fonction(...args), delai);
  };
  differee.annuler = () => clearTimeout(minuterie);
  return differee;
}

// Liste de communes à choisir quand la saisie est ambiguë ; `choisir(code)` au clic.
// `zone` est l'id du bloc, qui contient `<zone>-titre` et `<zone>-liste` ; `adresse(code)` est le
// lien de chaque commune (ouverture dans un nouvel onglet).
function proposerChoix(titre, choix, choisir, zone = "choix", adresse = (code) => `?commune=${encodeURIComponent(code)}`) {
  el(`${zone}-titre`).textContent = titre;
  const liste = el(`${zone}-liste`);
  liste.replaceChildren();
  for (const { code, libelle } of choix) {
    const item = document.createElement("li");
    const lien = document.createElement("a");
    lien.href = adresse(code);
    lien.textContent = libelle;
    lien.addEventListener("click", (evenement) => {
      evenement.preventDefault();
      choisir(code);
    });
    item.appendChild(lien);
    liste.appendChild(item);
  }
  el(zone).hidden = false;
}

function cellule(ligne, texte, entete = false) {
  const td = document.createElement(entete ? "th" : "td");
  if (entete) td.scope = "row";
  td.textContent = texte; // textContent : aucun libellé de source interprété comme HTML
  ligne.appendChild(td);
  return td;
}

// Écrit un message d'état ; vider puis réécrire force l'annonce d'un message identique
function annoncer(texte, id = "message") {
  const message = el(id);
  message.textContent = "";
  setTimeout(() => {
    message.textContent = texte;
  }, 50);
}

// Index national des communes : une seule promesse par page, oubliée après un échec pour qu'une
// nouvelle saisie retélécharge le fichier (une panne réseau n'est pas définitive)
const indexCharges = new Map();
function chargerIndex(chemin) {
  if (!indexCharges.has(chemin)) {
    const promesse = chargerJson(chemin).then((brut) => preparerIndexParTranches(brut));
    promesse.catch(() => indexCharges.delete(chemin));
    indexCharges.set(chemin, promesse);
  }
  return indexCharges.get(chemin);
}

async function chargerJson(chemin) {
  const reponse = await fetch(chemin);
  if (!reponse.ok) throw new Error(`${chemin} : ${reponse.status}`);
  return reponse.json();
}

// --- Index national des communes et recherche (F4, spec 0005, ADR 0004) ----------------------
// Fonctions pures : testées sous Node (tests/js/recherche.test.js), sans accès à la page.

const ETATS_PRESENCE = { "-": "absent", 1: "t1", 2: "t1_t2", n: "non_traite" };
const CODE_COMMUNE_SITE = /^(?:[0-9]{5}|2[AB][0-9]{3}|ZZ[0-9]{3})$/;
// Arrondissements de Paris, Lyon et Marseille : le site présente les résultats de la ville entière
const VILLES_A_ARRONDISSEMENTS = [
  { premier: 75101, dernier: 75120, ville: "75056", nom: "Paris" },
  { premier: 69381, dernier: 69389, ville: "69123", nom: "Lyon" },
  { premier: 13201, dernier: 13216, ville: "13055", nom: "Marseille" },
];

// Index brut (site/data/communes/index.json) -> entrées prêtes à chercher, présence en toutes
// lettres, noms normalisés (libellé courant et anciens libellés) calculés une seule fois.
function preparerIndex(brut) {
  return assemblerIndex(brut, brut.communes.map(preparateurCommune(brut)));
}

// Une ligne de l'index brut -> commune prête à chercher (noms normalisés compris)
function preparateurCommune(brut) {
  const ids = brut.scrutins.map((s) => s.id);
  return ([code, libelle, dep, rang, presence, anciens = {}]) => ({
    code,
    libelle,
    dep,
    departement: brut.departements[dep],
    rang,
    presence: Object.fromEntries(ids.map((id, i) => [id, ETATS_PRESENCE[presence[i]]])),
    anciens,
    noms: [...new Set([libelle, ...Object.values(anciens)].map(normaliser))],
  });
}

function assemblerIndex(brut, communes) {
  const annees = Object.fromEntries(brut.scrutins.map((s) => [s.id, s.tours[0].slice(0, 4)]));
  return { scrutins: brut.scrutins, communes, parCode: new Map(communes.map((c) => [c.code, c])), annees };
}

// Même résultat que preparerIndex, par tranches séparées par une pause : la page reste réactive
// pendant la préparation des 35 000 communes (aucune tâche de plus de 200 ms sur un téléphone
// lent, spec 0007, critère 28)
const TRANCHE_INDEX = 4000;
async function preparerIndexParTranches(brut, taille = TRANCHE_INDEX) {
  const preparer = preparateurCommune(brut);
  const communes = [];
  for (let debut = 0; debut < brut.communes.length; debut += taille) {
    if (debut > 0) await new Promise((suite) => setTimeout(suite, 0));
    for (const ligne of brut.communes.slice(debut, debut + taille)) communes.push(preparer(ligne));
  }
  return assemblerIndex(brut, communes);
}

function arrondissement(index, code) {
  const n = /^[0-9]{5}$/.test(code) ? Number(code) : null;
  const zone = VILLES_A_ARRONDISSEMENTS.find((v) => n != null && n >= v.premier && n <= v.dernier);
  if (!zone) return null;
  const ville = index.parCode.get(zone.ville);
  return {
    type: "arrondissement",
    communes: ville ? [ville] : [],
    message: `Le code ${code} est un arrondissement de ${zone.nom} : le site présente les résultats de la ville entière, ${zone.nom} (${zone.ville}).`,
  };
}

// Nom exact d'abord (il exclut les correspondances partielles, sauf `partielles` : suggestions), sinon
// début puis contenu du nom ;
// dans chaque groupe, les communes à 2nd tour du scrutin prioritaire d'abord, puis les plus grandes.
function rechercher(index, saisie, options = {}, partielles = false) {
  const texte = (saisie ?? "").trim();
  if (!texte) return { type: "vide", communes: [], message: "" };
  const brut = (texte.match(/\(([0-9A-Za-z]{5})\)$/)?.[1] ?? texte).toUpperCase();
  // Code à quatre chiffres sans son zéro initial (« 1053 » pour 01053, spec 0012, décision 5)
  const code = /^[0-9]{4}$/.test(brut) ? `0${brut}` : brut;
  const parCode = index.parCode.get(code);
  if (parCode) return { type: "code", communes: [parCode], message: "" };
  const enArrondissement = arrondissement(index, code);
  if (enArrondissement) return enArrondissement;
  const absent = {
    type: "absent",
    communes: [],
    message: `Aucune commune ne correspond à « ${texte} ». Vérifiez l'orthographe ou essayez le code INSEE.`,
  };
  const cherche = normaliser(texte);
  if (!cherche || CODE_COMMUNE_SITE.test(code) || /^[0-9]+$/.test(cherche)) return absent;
  const exactes = [], debut = [], contenu = [];
  for (const c of index.communes) {
    if (c.noms.includes(cherche)) exactes.push(c);
    else if (c.noms.some((n) => n.startsWith(cherche))) debut.push(c);
    else if (c.noms.some((n) => n.includes(cherche))) contenu.push(c);
  }
  const prioritaire = (c) => (options.scrutinPrioritaire && c.presence[options.scrutinPrioritaire] === "t1_t2" ? 1 : 0);
  const trier = (liste) => liste.sort((a, b) => prioritaire(b) - prioritaire(a) || b.rang - a.rang);
  const communes = exactes.length && !partielles ? trier(exactes) : [...trier(exactes), ...trier(debut), ...trier(contenu)];
  return communes.length ? { type: "noms", communes, message: "" } : absent;
}

function suggestions(index, saisie, options = {}) {
  if (normaliser(saisie ?? "").length < 2) return [];
  // Les noms exacts, puis ceux qui commencent ainsi : « Neuilly » propose aussi Neuilly-sur-Seine (audit M12)
  return rechercher(index, saisie, options, true).communes.slice(0, MAX_SUGGESTIONS);
}

// Même nom dans le même département sous deux codes (commune recréée sous un nouveau code entre
// deux scrutins : Conques-en-Rouergue 12076 puis 12218) : seul le scrutin les distingue.
// {code: « sur ce site : présidentielle 2022 »} (le code a pu voter à d'autres scrutins que le site
// ne traite pas, européennes 2024 par exemple), calculé au premier affichage d'une suggestion et
// non à la préparation de l'index (temps d'ouverture des pages).
const SCRUTINS_DES_HOMONYMES = new WeakMap();

function scrutinsDesHomonymes(index) {
  if (SCRUTINS_DES_HOMONYMES.has(index)) return SCRUTINS_DES_HOMONYMES.get(index);
  const parNom = new Map(); // noms[0] : libellé courant normalisé
  for (const c of index.communes) {
    const memes = parNom.get(c.noms[0]);
    if (memes) memes.push(c);
    else parNom.set(c.noms[0], [c]);
  }
  const textes = new Map();
  for (const memes of parNom.values()) {
    if (memes.length < 2) continue;
    for (const c of memes) {
      const presents = index.scrutins.filter((s) => c.presence[s.id] !== "absent");
      if (presents.length < index.scrutins.length && memes.some((h) => h !== c && h.dep === c.dep)) {
        textes.set(c.code, `sur ce site : ${presents.map((s) => s.libelle.toLowerCase()).join(", ")}`);
      }
    }
  }
  SCRUTINS_DES_HOMONYMES.set(index, textes);
  return textes;
}

// « Sainte-Colombe – Doubs (25515) » ; une entrée ZZ est dite circonscription consulaire ; un
// libellé qui a changé rappelle l'ancien nom ; F2 signale les communes élues au 1er tour ; deux
// codes de même nom et même département disent leur scrutin.
function libelleSuggestion(index, entree, options = {}) {
  const lieu = entree.dep === "ZZ" ? `${entree.departement}, circonscription consulaire` : entree.departement;
  const premierTour = options.scrutinPrioritaire && entree.presence[options.scrutinPrioritaire] === "t1" ? ", pas de 2nd tour" : "";
  const anciens = Object.entries(entree.anciens).map(([id, nom]) => `, ${nom} en ${index.annees[id]}`).join("");
  const scrutins = scrutinsDesHomonymes(index).get(entree.code);
  const seulement = scrutins ? `, ${scrutins}` : "";
  return `${entree.libelle} – ${lieu}${premierTour} (${entree.code})${seulement}${anciens}`;
}

function lienCommune(code) {
  return typeof code === "string" && CODE_COMMUNE_SITE.test(code) ? `commune.html?code=${code}` : null;
}

function annonceSuggestions(nombre) {
  if (nombre === 0) return "Aucune commune ne correspond";
  if (nombre === 1) return "1 commune correspond, flèche bas pour la choisir";
  return `${nombre} communes correspondent, flèche bas pour les parcourir`;
}

// --- Combobox (motif ARIA « listbox popup ») : état en fonction pure --------------------------

function etatInitialCombobox() {
  return { ouvert: false, actif: -1, nb: 0, saisie: "" };
}

// evenement : {type: "saisie", texte, nb} ou {type: "touche", touche, nb?} -> {etat, action}
function reduireCombobox(etat, evenement) {
  const ferme = { ...etat, ouvert: false, actif: -1 };
  if (evenement.type === "saisie") {
    const nb = evenement.nb;
    return { etat: { ouvert: normaliser(evenement.texte).length >= 2 && nb > 0, actif: -1, nb, saisie: evenement.texte }, action: null };
  }
  const nb = evenement.nb ?? etat.nb;
  const courant = { ...etat, nb };
  switch (evenement.touche) {
    case "ArrowDown":
      if (nb === 0) return { etat: { ...courant, ouvert: false, actif: -1 }, action: null };
      if (!courant.ouvert) return { etat: { ...courant, ouvert: true, actif: 0 }, action: null };
      return { etat: { ...courant, actif: Math.min(courant.actif + 1, nb - 1) }, action: null };
    case "ArrowUp":
      if (!courant.ouvert) return { etat: courant, action: null };
      return { etat: { ...courant, actif: Math.max(courant.actif - 1, -1) }, action: null };
    case "Enter":
      if (courant.ouvert && courant.actif >= 0) return { etat: { ...ferme, nb }, action: { type: "choisir", index: courant.actif } };
      return { etat: { ...ferme, nb }, action: { type: "valider", saisie: courant.saisie } };
    case "Escape":
      if (courant.ouvert) return { etat: { ...ferme, nb }, action: null };
      return { etat: { ...ferme, nb, saisie: "" }, action: { type: "effacer" } };
    case "Tab":
      return { etat: { ...ferme, nb }, action: null };
    default:
      return { etat: courant, action: null };
  }
}

function attributsCombobox(etat, prefixe) {
  const options = etat.ouvert ? Array.from({ length: etat.nb }, (_, i) => ({ id: `${prefixe}-${i}`, "aria-selected": String(i === etat.actif) })) : [];
  return {
    "aria-expanded": String(etat.ouvert),
    "aria-activedescendant": etat.ouvert && etat.actif >= 0 ? `${prefixe}-${etat.actif}` : null,
    options,
  };
}

// Titre d'une commune dans une page : « Bordeaux – Gironde (33063) »
function titreCommune(entree) {
  const lieu = entree.dep === "ZZ" ? `${entree.departement}, circonscription consulaire` : entree.departement;
  return `${entree.libelle} – ${lieu} (${entree.code})`;
}

// Saisie avec composition (IME, clavier virtuel, spec 0012 critère 38) : `rappel` attend la fin de
// la composition, jamais une lettre intermédiaire
function ecouterSaisie(champ, rappel) {
  champ.addEventListener("input", (e) => e.isComposing || rappel());
  champ.addEventListener("compositionend", rappel);
}

// --- Composant de recherche (combobox ARIA) branché sur #champ-commune -------------------------
// `obtenirIndex()` rend l'index préparé (promesse) ; `choisir(code)` ouvre une commune ;
// `masquer()` cache ce que la page affiche quand la saisie ne désigne aucune commune.
// `message` et `zoneChoix` : ids de la zone d'annonce et du bloc des homonymes ; `adresse` : voir
// proposerChoix.
function brancherRecherche({ obtenirIndex, choisir, masquer, options = {}, message = "message", zoneChoix = "choix", adresse }) {
  const champ = el("champ-commune");
  const liste = el(champ.getAttribute("aria-controls"));
  const prefixe = `${liste.id}-option`;
  let etat = etatInitialCombobox();
  let proposees = [];

  function appliquer() {
    const attributs = attributsCombobox(etat, prefixe);
    champ.setAttribute("aria-expanded", attributs["aria-expanded"]);
    if (attributs["aria-activedescendant"]) champ.setAttribute("aria-activedescendant", attributs["aria-activedescendant"]);
    else champ.removeAttribute("aria-activedescendant");
    liste.hidden = !etat.ouvert;
    for (const [rang, option] of [...liste.children].entries()) {
      option.setAttribute("aria-selected", attributs.options[rang]?.["aria-selected"] ?? "false");
    }
    if (etat.actif >= 0) liste.children[etat.actif]?.scrollIntoView({ block: "nearest" });
  }

  async function proposer() {
    const index = await obtenirIndex();
    proposees = suggestions(index, champ.value, options);
    liste.replaceChildren(
      ...proposees.map((entree, rang) => {
        const option = document.createElement("li");
        option.id = `${prefixe}-${rang}`;
        option.setAttribute("role", "option");
        option.dataset.rang = String(rang);
        option.textContent = libelleSuggestion(index, entree, options); // jamais de HTML
        return option;
      }),
    );
    ({ etat } = reduireCombobox(etat, { type: "saisie", texte: champ.value, nb: proposees.length }));
    // Suggestions arrivées après la sortie du champ (Tab, clic ailleurs) : la liste reste fermée
    if (document.activeElement !== champ) etat = { ...etat, ouvert: false, actif: -1 };
    appliquer();
    if (normaliser(champ.value).length >= 2) annoncer(annonceSuggestions(proposees.length), message);
  }

  function ouvrir(code) {
    etat = { ...etat, ouvert: false, actif: -1 };
    appliquer();
    el(zoneChoix).hidden = true;
    choisir(code);
  }

  async function valider(texte) {
    const index = await obtenirIndex();
    const resultat = rechercher(index, texte, options);
    if (resultat.type === "vide") {
      annoncer("Saisissez le nom ou le code INSEE d'une commune.", message);
    } else if (resultat.type === "absent") {
      masquer();
      el(zoneChoix).hidden = true;
      annoncer(resultat.message, message);
    } else if (resultat.type === "arrondissement") {
      masquer();
      annoncer(resultat.message, message);
      proposerChoix(resultat.message, resultat.communes.map((c) => ({ code: c.code, libelle: titreCommune(c) })), ouvrir, zoneChoix, adresse);
    } else if (resultat.communes.length === 1) {
      ouvrir(resultat.communes[0].code);
    } else {
      // Homonymes ou saisie partielle : jamais une commune ouverte sans choix
      masquer();
      const cherche = normaliser(texte);
      const exactes = resultat.communes.every((c) => c.noms.includes(cherche));
      const affichees = exactes ? resultat.communes : resultat.communes.slice(0, 10);
      const titre = exactes
        ? `${affichees.length} communes s'appellent « ${texte.trim()} ». Choisissez la vôtre :`
        : `${resultat.communes.length} communes correspondent à « ${texte.trim()} »${resultat.communes.length > 10 ? " (10 premières)" : ""}. Choisissez :`;
      annoncer(titre, message);
      proposerChoix(titre, affichees.map((c) => ({ code: c.code, libelle: libelleSuggestion(index, c, options) })), ouvrir, zoneChoix, adresse);
    }
  }

  // Une panne (index qui ne se charge pas) est dite, avec une issue : la saisie suivante réessaie
  const sansErreur = (promesse) =>
    promesse.catch((erreur) => {
      console.error(erreur);
      annoncer("La liste des communes n'a pas pu être chargée. Vérifiez la connexion puis appuyez sur Entrée ou modifiez la saisie pour réessayer.", message);
    });
  // Une validation juste après la frappe annule les suggestions en attente : elles rouvriraient
  // la liste et remplaceraient l'annonce du résultat
  const proposerDiffere = differer(() => sansErreur(proposer()));
  ecouterSaisie(champ, proposerDiffere);
  champ.addEventListener("keydown", (evenement) => {
    // keyCode 229 : touche de validation d'une composition (Safari, après compositionend)
    if (evenement.isComposing || evenement.keyCode === 229 || !["ArrowDown", "ArrowUp", "Enter", "Escape", "Tab"].includes(evenement.key)) return;
    const { etat: suivant, action } = reduireCombobox(etat, { type: "touche", touche: evenement.key, nb: proposees.length });
    if (evenement.key !== "Tab" && (evenement.key !== "Escape" || etat.ouvert || champ.value)) evenement.preventDefault();
    if (evenement.key === "Escape") evenement.stopPropagation(); // Échap sert d'abord au champ
    etat = suivant;
    appliquer();
    if (action?.type === "choisir") ouvrir(proposees[action.index].code);
    else if (action?.type === "valider") {
      proposerDiffere.annuler();
      sansErreur(valider(champ.value));
    }
    else if (action?.type === "effacer") {
      champ.value = "";
      liste.replaceChildren();
      proposees = [];
    }
  });
  liste.addEventListener("mousedown", (evenement) => evenement.preventDefault()); // le focus reste au champ
  liste.addEventListener("click", (evenement) => {
    const option = evenement.target.closest('[role="option"]');
    if (option) ouvrir(proposees[Number(option.dataset.rang)].code);
  });
  champ.addEventListener("blur", () => {
    etat = { ...etat, ouvert: false, actif: -1 };
    appliquer();
  });
  el("recherche")?.addEventListener("submit", (evenement) => {
    evenement.preventDefault();
    proposerDiffere.annuler();
    sansErreur(valider(champ.value));
  });
}

if (typeof module !== "undefined") {
  module.exports = {
    chargerIndex,
    normaliser,
    preparerIndex,
    preparerIndexParTranches,
    rechercher,
    suggestions,
    libelleSuggestion,
    lienCommune,
    annonceSuggestions,
    etatInitialCombobox,
    reduireCombobox,
    ecouterSaisie,
    attributsCombobox,
    titreCommune,
    LIBELLES_ANOMALIE,
    fmt,
    fmtPct,
  };
}
