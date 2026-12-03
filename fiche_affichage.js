// F4 : affichage de la fiche d'une commune (spec 0007), pour commune.html et pour le panneau de la
// carte. Charge les chiffres de la commune, puis met dans un conteneur l'arbre de structureFiche
// (fiche_calcul.js). Tout texte est écrit par textContent. La page hôte garde l'adresse,
// l'historique, les annonces et le focus.
"use strict";

const F3_FICHE = "data/f3/2022_pres";
const F3_FICHE_2024 = "data/f3/2024_euro"; // européennes 2024 (spec 0009)
const F4_FICHE = "data/f4/2026_muni";
const fichiersFiche = new Map(); // chemin -> promesse du contenu

// Fichier départemental : seul un fichier absent (404) veut dire « aucune commune de ce
// département à ce tour » ; toute autre erreur est une panne, qui n'est pas gardée en mémoire.
function lireDepartementFiche(chemin) {
  if (!fichiersFiche.has(chemin)) {
    const promesse = fetch(chemin).then((reponse) => {
      if (reponse.status === 404) return null;
      if (!reponse.ok) throw new Error(`${chemin} : ${reponse.status}`);
      return reponse.json();
    });
    promesse.catch(() => fichiersFiche.delete(chemin));
    fichiersFiche.set(chemin, promesse);
  }
  return fichiersFiche.get(chemin);
}

// candidats.json d'une élection, gardé en mémoire ; un échec n'est pas gardé
const candidatsFiche = new Map();
function candidatsDe(dossier) {
  if (!candidatsFiche.has(dossier)) {
    const promesse = chargerJson(`${dossier}/candidats.json`);
    promesse.catch(() => candidatsFiche.delete(dossier));
    candidatsFiche.set(dossier, promesse);
  }
  return candidatsFiche.get(dossier);
}

async function donneesPresidentielle(dossier, entree) {
  const [candidats, t1, t2] = await Promise.all([
    candidatsDe(dossier),
    lireDepartementFiche(`${dossier}/t1/dep-${entree.dep}.json`),
    lireDepartementFiche(`${dossier}/t2/dep-${entree.dep}.json`),
  ]);
  return { candidats, t1: t1?.[entree.code] ?? null, t2: t2?.[entree.code] ?? null };
}
async function donnees2022(entree) {
  if (entree.presence["2022_pres"] === "absent") return { t1: null, t2: null, candidats: null };
  return donneesPresidentielle(F3_FICHE, entree);
}
// Présidentielles 2007 à 2017 (spec 0019) : comme les législatives, une panne ou un fichier absent
// n'empêche pas la fiche des autres scrutins (bloc omis)
const donneesPresidentiellesOuRien = (entree) =>
  Promise.all(SCRUTINS_PRESIDENTIELLES.map(async ({ id }) => [id, await donneesPresidentielle(`data/f3/${id}`, entree)]))
    .then(Object.fromEntries)
    .catch((erreur) => {
      console.error(erreur);
      return null;
    });

// Enregistrement 2026 de la commune, seulement si le scrutin a des chiffres à montrer (ni absence
// ni Polynésie : fiche_calcul.js donne alors le motif sans chiffre)
async function donnees2026(entree) {
  if (!["t1", "t1_t2"].includes(entree.presence["2026_muni"])) return null;
  const communes = await lireDepartementFiche(`${F4_FICHE}/dep-${entree.dep}.json`);
  return communeF4(communes?.find((c) => c.code === entree.code));
}

// Chiffres de tous les scrutins de la commune (forme attendue par structureFiche) ; rejette sur
// une panne, sans résultat partiel
// Européennes 2024 : un seul tour, les listes de candidats.json
async function donnees2024(entree) {
  if (entree.presence["2024_euro"] === "absent") return { t1: null, candidats: null };
  const [candidats, t1] = await Promise.all([candidatsDe(F3_FICHE_2024), lireDepartementFiche(`${F3_FICHE_2024}/t1/dep-${entree.dep}.json`)]);
  return { candidats, t1: t1?.[entree.code] ?? null };
}

// Législatives (spec 0013) : fiche de la commune dans le fichier de son département (absente :
// aucun résultat sous ce code), nuances du scrutin pour leurs libellés. Leurs fichiers manquants
// ou en panne n'empêchent pas la fiche des autres scrutins : les blocs sont alors omis (null)
const nuancesFiche = new Map();
async function donneesLegislatives(entree) {
  const ids = SCRUTINS_LEGISLATIVES.map((s) => s.id);
  const lus = await Promise.all(
    ids.map(async (id) => {
      if (!nuancesFiche.has(id)) {
        const promesse = chargerJson(`data/f3/${id}/nuances.json`);
        promesse.catch(() => nuancesFiche.delete(id));
        nuancesFiche.set(id, promesse);
      }
      const [communes, nuances] = await Promise.all([lireDepartementFiche(`data/f3/${id}/communes/dep-${entree.dep}.json`), nuancesFiche.get(id)]);
      return [id, { commune: communes?.find((c) => c.code === entree.code) ?? null, nuances }];
    }),
  );
  return Object.fromEntries(lus);
}
const donneesLegislativesOuRien = (entree) =>
  donneesLegislatives(entree).catch((erreur) => {
    console.error(erreur);
    return null;
  });

// Libellés des nuances des municipales (audit d'interface I8) : sans eux, la fiche garde le code
const nuancesMunicipales = () => {
  if (!nuancesFiche.has("2026_muni")) {
    const promesse = chargerJson("data/f3/2026_muni/nuances.json");
    promesse.catch(() => nuancesFiche.delete("2026_muni"));
    nuancesFiche.set("2026_muni", promesse);
  }
  return nuancesFiche.get("2026_muni").catch(() => null);
};

async function donneesFiche(entree) {
  const [presidentielle, europeennes, municipales, legislatives, nuances, presidentielles] = await Promise.all([donnees2022(entree), donnees2024(entree), donnees2026(entree), donneesLegislativesOuRien(entree), municipalesPresentes(entree) ? nuancesMunicipales() : null, donneesPresidentiellesOuRien(entree)]);
  return { presidentielle, europeennes, municipales, legislatives, nuancesMunicipales: nuances, presidentielles };
}
const municipalesPresentes = (entree) => ["t1", "t1_t2"].includes(entree.presence["2026_muni"]);

// --- Arbre -> DOM -------------------------------------------------------------------------------

const elementFiche = (nom, proprietes = {}) => Object.assign(document.createElement(nom), proprietes);
// Texte noir ou blanc, celui qui contraste le plus avec le fond (4,5:1 au moins)
function texteSurFond(fond) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(fond.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) ? "#000" : "#fff";
}

function listeFiche(textes, classe = "mentions") {
  const liste = elementFiche("ul", { className: classe });
  for (const texte of textes) liste.appendChild(elementFiche("li", { textContent: texte }));
  return liste;
}

function lienFiche({ href, texte }) {
  return elementFiche("a", { href, textContent: texte });
}

// Un tour : effectifs et participation, puis le tableau des voix dans une zone défilante
// focalisable et nommée par le titre du tour
function tourFiche(tour, prefixe) {
  const bloc = elementFiche("div", { className: "tour" });
  const titre = elementFiche("h4", { id: `${prefixe}-${tour.tour}`, textContent: tour.titre });
  const defilement = elementFiche("div", { className: "defilement" });
  defilement.tabIndex = 0;
  defilement.setAttribute("role", "region");
  defilement.setAttribute("aria-labelledby", titre.id);
  const table = document.createElement("table");
  const legende = table.createCaption();
  legende.textContent = tour.legende;
  legende.className = "visuellement-cache";
  const entete = table.createTHead().insertRow();
  // Colonnes secondaires (panneau, nuance, tête de liste, candidats des législatives) : masquées dans le panneau étroit de la
  // carte (style.css) et sur téléphone (pages.css), leur contenu écrit alors sous le nom de la ligne,
  // pour que voix et part tiennent dans la largeur (audit du 03/11/2026, E1) ; gardées en page
  const secondaires = new Set(tour.colonnes.map((t, i) => (i > 0 && /^(panneau|nuance|tête de liste|candidats)/i.test(t) ? i : -1)).filter((i) => i >= 0));
  tour.colonnes.forEach((texte, i) => entete.appendChild(elementFiche("th", { scope: "col", textContent: texte, className: secondaires.has(i) ? "col-secondaire" : "" })));
  const corps = table.createTBody();
  // Barre de part (maquette, écran 2) : décor sous le pourcentage, longueur égale à la part des
  // exprimés (100 % = toute la largeur, comme dans l'infobulle) ; le pourcentage reste écrit,
  // aucune barre pour une part absente ou nulle, un trait pour « moins de 0,01 % »
  const iPart = tour.colonnes.findIndex((t) => /^part/i.test(t));
  const part = (c) => {
    const texte = (c?.texte ?? "").replace(/\s/g, "");
    return texte.startsWith("moinsde") ? 0.005 : Number.parseFloat(texte.replace(",", "."));
  };
  const parts = iPart < 0 ? [] : tour.lignes.map((l) => part(l[iPart])).filter(Number.isFinite);
  const maximum = parts.length ? Math.max(...parts) : 0;
  for (const cellules of tour.lignes) {
    const ligne = corps.insertRow();
    cellules.forEach((c, i) => {
      const td = elementFiche(c.entete ? "th" : "td", { textContent: c.texte });
      if (c.entete) td.scope = "row";
      // Carré de la couleur politique, avec le numéro de panneau : décor (le numéro est aussi dans sa
      // colonne), le nom de la ligne reste son texte
      if (c.carre) {
        const carre = elementFiche("span", { className: "carre-panneau carre-ligne", textContent: c.carre.numero == null ? "" : String(c.carre.numero) });
        carre.setAttribute("aria-hidden", "true");
        carre.style.setProperty("--fond-carre", c.carre.couleur);
        carre.style.color = texteSurFond(c.carre.couleur);
        td.prepend(carre);
        td.classList.add("avec-carre");
      }
      if (c.entete && secondaires.size) {
        // Affiché (et lu) seulement là où les colonnes sont masquées : une seule lecture partout ;
        // le panneau, déjà dans le carré, n'y est pas répété
        const resume = elementFiche("span", { className: "secondaires-ligne", textContent: [...secondaires].filter((j) => cellules[j]?.texte && !(c.carre?.numero != null && /^panneau/i.test(tour.colonnes[j]))).map((j) => `${tour.colonnes[j]} : ${cellules[j].texte}`).join(" ; ") });
        td.appendChild(resume);
      }
      if (secondaires.has(i)) td.className = "col-secondaire";
      if (c.cache) td.appendChild(elementFiche("span", { className: "visuellement-cache", textContent: c.cache }));
      const v = i === iPart ? part(c) : Number.NaN;
      if (Number.isFinite(v) && v > 0) {
        const jauge = elementFiche("span", { className: "jauge" });
        jauge.setAttribute("aria-hidden", "true");
        const remplissage = jauge.appendChild(elementFiche("span"));
        remplissage.style.width = `${Math.min(100, v).toFixed(2)}%`;
        // Barre de la couleur politique de la ligne quand elle est connue
        const couleur = cellules.find((x) => x.carre)?.carre.couleur;
        if (couleur) remplissage.style.backgroundColor = couleur;
        if (v === maximum && maximum > 0) ligne.classList.add("tete");
        td.classList.add("avec-barre");
        td.appendChild(jauge);
      }
      ligne.appendChild(td);
    });
  }
  defilement.appendChild(table);
  // Indice de défilement (audit E1, téléphone) : bord droit estompé tant que le tableau dépasse
  // et n'a pas défilé jusqu'au bout
  const indice = () => defilement.classList.toggle("a-droite", defilement.scrollLeft + defilement.clientWidth < defilement.scrollWidth - 1);
  defilement.addEventListener("scroll", indice, { passive: true });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(indice).observe(defilement);
  bloc.append(titre, elementFiche("p", { textContent: tour.participation }), defilement);
  return bloc;
}

function blocFiche(bloc, prefixe, { sansTours = false } = {}) {
  const id = `${prefixe}-${bloc.id}`;
  const section = elementFiche("section", { className: "bloc-scrutin" });
  section.setAttribute("aria-labelledby", `${id}-titre`);
  section.append(elementFiche("h3", { id: `${id}-titre`, textContent: bloc.titre }));
  for (const textes of [bloc.messages, bloc.mentions]) if (textes.length) section.appendChild(listeFiche(textes));
  if (bloc.anomalies.length) {
    const anomalies = elementFiche("ul", { className: "mentions" });
    for (const a of bloc.anomalies) {
      const item = elementFiche("li", { textContent: a.texte });
      if (a.lien) item.appendChild(lienFiche(a.lien));
      anomalies.appendChild(item);
    }
    section.appendChild(anomalies);
  }
  // Panneau de la carte : les chiffres des tours sont dans la fiche commune à toutes les échelles
  // (presentation_resultats.js, spec 0025) ; commune.html garde ses tableaux
  if (!sansTours) for (const tour of bloc.tours) section.appendChild(tourFiche(tour, `${id}-tour`));
  if (bloc.liens.length) {
    const liens = elementFiche("ul", { className: "liens-analyses" });
    for (const l of bloc.liens) liens.appendChild(elementFiche("li")).appendChild(lienFiche(l));
    section.appendChild(liens);
  }
  // Source en bas du bloc, après les chiffres et les liens (demande du propriétaire du 08/11/2026)
  section.appendChild(elementFiche("p", { className: "source", textContent: bloc.source }));
  return section;
}

// Remplace le contenu de `conteneur` par la fiche. `prefixe` rend uniques les identifiants dans la
// page hôte. Niveaux de titre de la page : commune en h2, scrutins et limites en h3, tours en h4.
// Rend le titre (focalisable par la page hôte). options.sansTours : sans les tableaux des tours.
function afficherFiche(conteneur, arbre, prefixe, options = {}) {
  const titre = elementFiche("h2", { id: `${prefixe}-titre`, className: "titre-fiche", tabIndex: -1, textContent: arbre.titre });
  const article = elementFiche("article");
  article.setAttribute("aria-labelledby", titre.id);
  article.appendChild(titre);
  if (arbre.notes.length) {
    const notes = elementFiche("div", { className: "avertissements notes-fiche" });
    for (const texte of arbre.notes) notes.appendChild(elementFiche("p", { textContent: texte }));
    article.appendChild(notes);
  }
  for (const bloc of arbre.blocs) article.appendChild(blocFiche(bloc, prefixe, options));
  const limites = elementFiche("section", { className: "limites-fiche" });
  limites.setAttribute("aria-labelledby", `${prefixe}-limites`);
  limites.appendChild(elementFiche("h3", { id: `${prefixe}-limites`, textContent: arbre.limites.titre }));
  for (const texte of arbre.limites.paragraphes) limites.appendChild(elementFiche("p", { textContent: texte }));
  article.appendChild(limites);
  conteneur.replaceChildren(article);
  return titre;
}
