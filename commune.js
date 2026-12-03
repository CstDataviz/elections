// F4 : fiche d'une commune (spec 0005). Texte de la fiche par structureFiche (fiche_calcul.js),
// chiffres et affichage par fiche_affichage.js (partagés avec le panneau de la carte, spec 0007) ;
// outils communs (el, annoncer, recherche) dans commun.js. Cette page garde l'adresse
// (`?code=`), l'historique, les annonces et le focus.
"use strict";

const TITRE_PAGE = "Fiche d'une commune – Résultats par scrutin";

const obtenirIndex = () => chargerIndex("data/communes/index.json");
let demandeEnCours = null; // dernière commune demandée : ignore les réponses arrivées en retard

function masquerFiche() {
  demandeEnCours = null;
  el("fiche").hidden = true;
  document.title = TITRE_PAGE;
}

async function afficher(code, { depuisUtilisateur = true, historique = true } = {}) {
  el("choix").hidden = true;
  const index = await obtenirIndex();
  const entree = index.parCode.get(code);
  if (!entree) {
    masquerFiche();
    annoncer(`Aucune commune n'a le code « ${code.slice(0, 12)} ». Cherchez-la par son nom ou son code INSEE.`);
    return;
  }
  demandeEnCours = code;
  annoncer(`Chargement des résultats de ${titreCommune(entree)}…`);
  let arbre;
  try {
    arbre = structureFiche(entree, index.scrutins, await donneesFiche(entree), { page: "fiche" });
  } catch (erreur) {
    console.error(erreur);
    if (demandeEnCours === code) {
      masquerFiche();
      annoncer(`Les chiffres de ${titreCommune(entree)} n'ont pas pu être chargés. Vérifiez votre connexion puis réessayez.`);
    }
    return;
  }
  if (demandeEnCours !== code) return; // une autre commune a été demandée entre-temps
  const titre = afficherFiche(el("fiche"), arbre, "fiche");
  el("fiche").hidden = false;
  document.title = arbre.titreOnglet;
  annoncer(`Fiche affichée : ${arbre.titre}.`);
  const adresse = `?code=${encodeURIComponent(code)}`;
  if (historique && adresse !== location.search) history.pushState({ code }, "", adresse); // pas de doublon
  if (depuisUtilisateur) titre.focus();
}

brancherRecherche({
  obtenirIndex,
  choisir: (code) => afficher(code),
  masquer: masquerFiche,
  adresse: (code) => `?code=${encodeURIComponent(code)}`,
});

// ?code= (adresse de la fiche) ou ?commune= (nom du paramètre des autres pages, audit d'interface I21)
const codeDemande = () => {
  const p = new URLSearchParams(location.search);
  return p.get("code") ?? p.get("commune");
};

window.addEventListener("popstate", () => {
  const code = codeDemande();
  if (code) {
    afficher(code, { depuisUtilisateur: false, historique: false }).catch((erreur) => {
      console.error(erreur);
      annoncer("La liste des communes n'a pas pu être chargée. Vérifiez la connexion puis rechargez la page.");
    });
  } else {
    masquerFiche();
    el("message").textContent = "";
  }
});

async function initialiser() {
  await obtenirIndex(); // une panne est signalée dès l'ouverture, même sans commune demandée
  const code = codeDemande();
  if (code) await afficher(code, { depuisUtilisateur: false, historique: false });
}

initialiser().catch((erreur) => {
  console.error("Échec du chargement initial (données du site générées ? serveur lancé ?)", erreur);
  annoncer("La liste des communes n'a pas pu être chargée. Vérifiez la connexion puis rechargez la page, ou relancez la recherche.");
});
