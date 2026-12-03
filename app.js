// F1 : participation entre deux tours (spec 0002). Aucune dépendance externe ; outils
// partagés dans commun.js, chargé avant ce script.
"use strict";

// Élection choisie par l'adresse (?election=, spec 0019) ; présidentielles 2007 à 2017 : communes
// d'aujourd'hui, une commune formée de plusieurs communes de l'époque en donne la somme (ADR 0017)
const ELECTIONS_F1 = {
  "2007_pres": "Présidentielle 2007 (1er tour le 22 avril, 2nd tour le 6 mai)",
  "2012_pres": "Présidentielle 2012 (1er tour le 22 avril, 2nd tour le 6 mai)",
  "2017_pres": "Présidentielle 2017 (1er tour le 23 avril, 2nd tour le 7 mai)",
  "2022_pres": "Présidentielle 2022 (1er tour le 10 avril, 2nd tour le 24 avril)",
};
const demandee = new URLSearchParams(location.search).get("election");
const SCRUTIN = Object.hasOwn(ELECTIONS_F1, demandee) ? demandee : "2022_pres";
const ANNEE = SCRUTIN.slice(0, 4);
const DONNEES = `data/f1/${SCRUTIN}`;
const LIBELLE = `Présidentielle ${ANNEE}`;
const PETITE_BASE = 50; // inscrits : en dessous, les écarts en points sont peu significatifs

const INDICATEURS = [
  ["inscrits", "Inscrits"],
  ["votants", "Votants"],
  ["abstentions", "Abstentions"],
  ["blancs", "Blancs"],
  ["nuls", "Nuls"],
  ["exprimes", "Exprimés"],
];
// Bureaux qui ne sont pas de vrais bureaux géographiques (voir docs/donnees/inventaire.md)
const BUREAUX_SPECIAUX = {
  "2022_pres/75056/JUS1":
    "bureau sans contour géographique, probablement le vote par correspondance des personnes détenues de toute la France, rattaché à Paris ; il est inclus dans les totaux de la commune",
};

// Index national des communes (F4, ADR 0004), chargé une fois et préparé pour la recherche
const obtenirIndex = () => chargerIndex("data/communes/index.json");
const cacheDepartements = new Map();
let demandeEnCours = null; // dernière commune demandée : ignore les réponses arrivées en retard

function pct(valeur, inscrits) {
  if (valeur == null || !inscrits) return null; // jamais 0 par défaut
  return (valeur * 100) / inscrits;
}

// Avant 2014, blancs et nuls sont publiés ensemble : une seule ligne, jamais « Blancs : 0 »
const indicateursDe = (c) =>
  c.t1?.blancs == null && c.t2?.blancs == null
    ? INDICATEURS.filter(([cle]) => cle !== "blancs").map(([cle, libelle]) => [cle, cle === "nuls" ? "Blancs et nuls" : libelle])
    : INDICATEURS;
// Territoires publiés seulement en bloc (2007) : aucun fichier par commune, ce n'est pas une panne
const EN_BLOC = { "2007_pres": ["975", "986", "987", "988"] };
const adresse = (code) => `?election=${SCRUTIN}&commune=${encodeURIComponent(code)}`;

async function initialiser() {
  el("sous-titre").textContent = ELECTIONS_F1[SCRUTIN];
  document.title = `Participation entre deux tours – ${LIBELLE}`;
  // Tableau des bureaux : filtre au-delà de 50 lignes et tri par colonne (filtre_tableau.js)
  import("./filtre_tableau.js?v=a98af946ce")
    .then((m) => {
      const table = el("table-bureaux");
      m.brancherFiltre(table, "Filtrer les bureaux par numéro", 1);
      m.brancherTri(table);
    })
    .catch(console.error);
  await obtenirIndex();
  const code = new URLSearchParams(location.search).get("commune");
  if (code) await afficher(code, { depuisUtilisateur: false, historique: false });
}

function masquerFiche() {
  demandeEnCours = null;
  el("fiche").hidden = true;
  if (location.search) history.replaceState(null, "", location.pathname); // l'adresse ne désigne plus une fiche masquée
  document.title = `Participation entre deux tours – ${LIBELLE}`;
}

async function afficher(code, { depuisUtilisateur = true, historique = true } = {}) {
  el("choix").hidden = true;
  const entree = (await obtenirIndex()).parCode.get(code);
  if (!entree) {
    masquerFiche();
    annoncer(`Aucune commune n'a le code ${code}. Cherchez-la par son nom ci-dessus.`);
    return;
  }
  if (entree.presence[SCRUTIN] === "absent") {
    // Code présent à un autre scrutin seulement : pas de résultat, jamais des zéros
    masquerFiche();
    annoncer(`${titreCommune(entree)} : aucun résultat à la ${LIBELLE.toLowerCase()} sous ce code (la commune a pu être créée, fusionnée ou recodée depuis).`);
    return;
  }
  demandeEnCours = code;
  const dep = entree.dep;
  try {
    if (!cacheDepartements.has(dep)) {
      annoncer(`Chargement des données (${entree.departement})…`);
      cacheDepartements.set(dep, await chargerJson(`${DONNEES}/dep-${dep}.json`));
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
  const commune = cacheDepartements.get(dep).find((c) => c.code === code);
  if (!commune) {
    masquerFiche();
    annoncer(`${titreCommune(entree)} : aucun résultat à la ${LIBELLE.toLowerCase()} pour cette commune d'aujourd'hui.`);
    return;
  }
  const nbBureaux = remplirFiche(commune, entree);
  annoncer(`Fiche affichée : ${titreCommune(entree)}, résultats de la commune et ${nbBureaux} bureau${nbBureaux > 1 ? "x" : ""} de vote.`);
  if (historique) history.pushState({ code }, "", adresse(code));
  if (depuisUtilisateur) el("titre-commune").focus();
}

// Des inscrits, 0 votant et 0 exprimé : la cause n'est pas établie par les fichiers
const sansVotant = (t) => Boolean(t?.inscrits > 0 && t.votants === 0 && t.exprimes === 0);

function avertissementsCommune(c, entree) {
  const liste = [];
  for (const [tour, nom] of [["t1", "1er"], ["t2", "2nd"]]) {
    if (sansVotant(c[tour])) liste.push(`Aucun votant publié au ${nom} tour : la cause n'est pas établie par les fichiers ; aucune part ni aucun écart n'est calculé pour ce tour.`);
  }
  if (entree.dep === "ZZ") {
    liste.push("Français établis hors de France : cette ligne regroupe une circonscription consulaire, pas une commune, et son unique « bureau » n'est pas comparable à un bureau de vote ordinaire.");
  }
  if (c.code === "98601") {
    liste.push("Wallis-et-Futuna est publié comme une seule unité (code 98601, qui n'est pas un code INSEE officiel) : son « bureau » n'est pas comparable à un bureau de vote ordinaire.");
  }
  const epoque = c.communes_epoque ?? [];
  if (c.partagee) liste.push(`Valeur partagée : somme de ${epoque.map((x) => `${x.nom} (${x.code})`).join(", ")} en ${ANNEE}. Ces communes ont fusionné ou changé de territoire, puis ont été redécoupées : la même valeur est donnée à chaque commune d'aujourd'hui issue d'elles. Chiffres de chacune et ses bureaux ci-dessous.`);
  else if (epoque.length > 1) liste.push(`Somme des ${epoque.length} communes de ${ANNEE} qui forment aujourd'hui cette commune : ${epoque.map((x) => `${x.nom} (${x.code})`).join(", ")}. Chiffres de chacune et ses bureaux ci-dessous.`);
  for (const x of epoque) liste.push(...avertissementsCommune(x, { dep: entree.dep }).map((t) => `${x.nom} : ${t}`));
  if (c.statut !== "complet") {
    liste.push(c.statut === "absent_t1" ? "Pas de résultat au 1er tour pour cette commune." : "Pas de résultat au 2nd tour pour cette commune.");
  }
  const inscrits = Math.min(c.t1?.inscrits ?? Infinity, c.t2?.inscrits ?? Infinity);
  if (inscrits < PETITE_BASE) {
    liste.push(`Petite commune (${nombre.format(inscrits)} inscrits) : quelques électeurs suffisent à créer un grand écart en points.`);
  }
  for (const [tour, coherence] of Object.entries(c.coherence ?? {})) {
    if (coherence.type === "aucune") continue;
    let texte = `Anomalie au ${tour === "t1" ? "1er" : "2nd"} tour : ${LIBELLES_ANOMALIE[coherence.type] ?? coherence.type}.`;
    if (coherence.detail) {
      const differences = INDICATEURS.filter(([cle]) => coherence.detail[cle][2])
        .map(([cle, libelle]) => {
          const [ministere, bureaux, diff] = coherence.detail[cle];
          return `${libelle.toLowerCase()} : ${fmt(ministere)} (commune) contre ${fmt(bureaux)} (somme des bureaux), écart commune − bureaux ${fmt(diff, signe)}`;
        });
      if (differences.length) texte += ` ${differences.join(" ; ")}.`;
    }
    liste.push(texte);
  }
  return liste;
}

function remplirFiche(c, entree) {
  el("fiche").hidden = false;
  el("titre-commune").textContent = titreCommune(entree);
  document.title = `${entree.libelle} (${entree.code}) – Participation entre deux tours`;
  // Renvoi à la fiche de la commune, tous scrutins (F4)
  Object.assign(el("lien-tous-resultats"), { href: lienCommune(entree.code), textContent: `Tous les résultats de ${entree.libelle}` });

  const avertissements = el("avertissements");
  avertissements.replaceChildren();
  const textes = avertissementsCommune(c, entree);
  for (const texte of textes) {
    const p = document.createElement("p");
    p.textContent = texte;
    avertissements.appendChild(p);
  }
  avertissements.hidden = textes.length === 0;

  const corps = document.querySelector("#table-commune tbody");
  corps.replaceChildren();
  for (const [cle, libelle] of indicateursDe(c)) {
    const v1 = c.t1?.[cle], v2 = c.t2?.[cle];
    const ligne = document.createElement("tr");
    cellule(ligne, libelle, true);
    if (cle === "inscrits") {
      cellule(ligne, fmt(v1));
      cellule(ligne, fmt(v2));
      cellule(ligne, fmt(ecart(v1, v2), signe));
      cellule(ligne, "sans objet");
    } else {
      // Aucun votant publié à un tour (critère 12, spec 0019) : ni part ni écart calculés
      const sans1 = sansVotant(c.t1), sans2 = sansVotant(c.t2);
      const p1 = sans1 ? null : pct(v1, c.t1?.inscrits), p2 = sans2 ? null : pct(v2, c.t2?.inscrits);
      cellule(ligne, v1 == null ? "—" : sans1 ? "aucun votant publié" : `${fmt(v1)} (${fmtPct(p1)})`);
      cellule(ligne, v2 == null ? "—" : sans2 ? "aucun votant publié" : `${fmt(v2)} (${fmtPct(p2)})`);
      cellule(ligne, sans1 || sans2 ? "—" : fmt(ecart(v1, v2), signe));
      cellule(ligne, fmt(ecart(p1, p2), signeDecimal));
    }
    corps.appendChild(ligne);
  }

  const corpsBv = document.querySelector("#table-bureaux tbody");
  corpsBv.replaceChildren();
  const speciaux = el("bureaux-speciaux-liste");
  speciaux.replaceChildren();
  // Commune formée de plusieurs communes de l'époque : leurs bureaux, chacun sous son nom
  const plusieurs = (c.communes_epoque ?? []).length > 1;
  const bureaux = c.communes_epoque ? c.communes_epoque.flatMap((x) => x.bureaux.map((b) => ({ ...b, bv: plusieurs ? `${x.nom} ${b.bv}` : b.bv, commune: x.code }))) : c.bureaux;
  for (const b of bureaux) {
    const special = BUREAUX_SPECIAUX[`${SCRUTIN}/${b.commune ?? c.code}/${b.bv}`];
    if (special) {
      // Sorti du tableau : il ne se compare pas aux autres bureaux
      const item = document.createElement("li");
      item.textContent = `Bureau ${b.bv} (${fmt(b.t1?.inscrits)} inscrits au 1er tour) : ${special}.`;
      speciaux.appendChild(item);
      continue;
    }
    const ligne = document.createElement("tr");
    const notes = [];
    if (b.statut === "absent_t1") notes.push("absent au 1er tour");
    if (b.statut === "absent_t2") notes.push("absent au 2nd tour");
    for (const [tour, nom] of [["t1", "1er"], ["t2", "2nd"]]) {
      if (b[tour]?.inscrits === 0) notes.push(`aucun inscrit au ${nom} tour, pourcentage non calculable`);
    }
    const inscrits = Math.min(b.t1?.inscrits || Infinity, b.t2?.inscrits || Infinity);
    if (inscrits < PETITE_BASE) notes.push(`moins de ${PETITE_BASE} inscrits`);
    const entete = cellule(ligne, b.bv, true);
    if (notes.length) {
      const note = document.createElement("span");
      note.className = "note";
      note.textContent = ` (${notes.join(", ")})`;
      entete.appendChild(note);
      ligne.classList.add("signale");
    }
    const p1 = pct(b.t1?.votants, b.t1?.inscrits), p2 = pct(b.t2?.votants, b.t2?.inscrits);
    cellule(ligne, fmt(b.t1?.inscrits));
    cellule(ligne, fmt(b.t1?.votants));
    cellule(ligne, fmtPct(p1));
    cellule(ligne, fmt(b.t2?.inscrits));
    cellule(ligne, fmt(b.t2?.votants));
    cellule(ligne, fmtPct(p2));
    cellule(ligne, fmt(ecart(b.t1?.votants, b.t2?.votants), signe));
    cellule(ligne, fmt(ecart(p1, p2), signeDecimal));
    corpsBv.appendChild(ligne);
  }
  el("bureaux-speciaux").hidden = speciaux.children.length === 0;
  return corpsBv.children.length;
}

brancherRecherche({
  obtenirIndex,
  choisir: (code) => {
    demandeEnCours = null;
    afficher(code, { depuisUtilisateur: true });
  },
  masquer: masquerFiche,
});

window.addEventListener("popstate", () => {
  const code = new URLSearchParams(location.search).get("commune");
  if (code) {
    afficher(code, { depuisUtilisateur: false, historique: false }).catch((erreur) => {
      console.error(erreur);
      annoncer("Les données n'ont pas pu être chargées. Vérifiez la connexion puis rechargez la page, ou relancez la recherche.");
    });
  } else {
    masquerFiche();
    el("choix").hidden = true;
    el("message").textContent = "";
  }
});

initialiser().catch((erreur) => {
  console.error("Échec du chargement initial (données du site générées ? serveur lancé ?)", erreur);
  annoncer("Les données n'ont pas pu être chargées. Vérifiez la connexion puis rechargez la page, ou relancez la recherche.");
});
