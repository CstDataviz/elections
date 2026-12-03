// Infobulles de la carte (survol d'une commune, d'un département, d'une région), déplacées de
// carte.js (spec 0021 : place pour la première vue, accord du propriétaire du 24/11/2026). Module
// chargé juste après l'affichage de la carte ; barres sur le modèle d'un bureau (carte_en_tete.js).
import { couleurCategorie } from "./couleurs_selection.js?v=a98af946ce";
import { candidaturesDe, contenuInfobulleEntite, partNuances } from "./carte_en_tete.js?v=a98af946ce";
import { infobulleResultats } from "./presentation_resultats.js?v=a98af946ce";

const PIED = "Cliquer pour ouvrir la fiche";

export function installer(ctx) {
  const { etatPage } = ctx;
  // Lignes des barres à carré numéroté : mêmes styles que l'infobulle d'un bureau
  if (!document.querySelector('link[href="bureaux.css?v=a98af946ce"]')) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "bureaux.css?v=a98af946ce" }));
  const legi = () => etatPage.entree.id.endsWith("_legi");
  const virgule = (v) => `${v.toFixed(1).replace(".", ",")} %`;

  // Toutes les infobulles passent par infobulleResultats (presentation_resultats.js, spec 0025) : en-tête,
  // barres des premières candidatures, lignes de mesure (libellé, valeur, base dessous), mentions,
  // pied. Une description i = {nom, tag, barres, base, mesures, textes, mentions, pied} est remplie
  // puis rendue ; un état sans chiffre est une phrase (textes), jamais un paragraphe de calcul.
  const description = (nom, tag) => ({ nom, tag, barres: [], base: "", mesures: [], textes: [], mentions: [], pied: null });
  // Barres d'un contenu de contenuInfobulleEntite (carte_en_tete.js) ; `mesurees` : en gras
  const avecBarres = (i, contenu, mesurees = []) => {
    i.barres = contenu.barres.map((b) => ({ ...b, mesure: mesurees.includes(b.cle) }));
    i.base = contenu.base;
    return contenu.barres.length > 0;
  };
  const ligneEnTete = (i, contenu) => i.mesures.push({ libelle: "En tête", valeur: contenu.enTete ? formaterPourcentage(contenu.enTete.part) : "égalité", base: contenu.enTete?.nom ?? "" });
  // Part d'une ou plusieurs nuances : valeur, voix sur exprimés ; aucune voix de ces nuances : dit
  function ligneNuances(i, { voix, exprimes, nuances, echelon }) {
    const p = partNuances({ voix, exprimes, nuances });
    const libelle = nuances.length > 1 ? "Part cumulée des nuances cochées" : `Part de ${etatPage.nuances?.nuances?.[nuances[0]]?.libelle ?? nuances[0]}`;
    i.mesures.push({ libelle, valeur: p.valeur == null ? "—" : virgule(p.valeur), base: p.valeur == null ? "aucune voix exprimée" : `${fmt(p.voix)} voix sur ${fmt(p.exprimes)} exprimés ${echelon}` });
    if (p.aucunCandidat) i.mentions.push(echelon === "de la commune" ? `Aucun candidat de ${nuances.length > 1 ? "ces nuances" : "cette nuance"} dans la circonscription.` : `Aucune voix pour ${nuances.length > 1 ? "ces nuances" : "cette nuance"}.`);
  }

  // Législatives, nuance en tête (spec 0021, critère 6) : barres par nuance de la commune, voix de
  // ses candidats additionnées, au tour que la carte montre pour elle (etatCommune)
  function barresNuancesCommune(commune, tour) {
    const voix = {};
    for (const l of commune.listes?.[tour] ?? []) if (l[2]) voix[l[2]] = (voix[l[2]] ?? 0) + l.at(-1);
    return contenuInfobulleEntite({ echelle: "commune", nom: commune.nom, tour, voix, exprimes: commune[tour]?.exprimes, candidatures: candidaturesDe(etatPage, tour) });
  }
  // Municipales : barres par liste de la commune (numéro de panneau, couleur de la catégorie de sa
  // nuance, gris sans nuance), au tour que la carte montre pour elle
  function barresListesCommune(commune, tour) {
    const voix = {};
    const candidatures = {};
    // Voix : dernier champ (2nd tour des municipales : tête de liste avant les voix, export_f4)
    for (const [panneau, libelle, nuance, ...reste] of commune.listes?.[tour] ?? []) {
      voix[panneau] = reste.at(-1);
      const categorie = nuance ? etatPage.nuances?.nuances?.[nuance]?.categorie : null;
      candidatures[panneau] = { nom: libelle, numero: panneau, couleur: categorie ? couleurCategorie(categorie) : "#c9c7c1" };
    }
    return contenuInfobulleEntite({ echelle: "commune", nom: commune.nom, tour, voix, exprimes: commune[tour]?.exprimes, candidatures });
  }
  // Tag d'une commune : département et tour (le même pour toutes les élections)
  const tagCommune = (code, tour) => [etatPage.departements?.[ctx.departementDe(code)] ?? ctx.departementDe(code), tour && etatPage.entree.tours.length > 1 ? ctx.nomTour(tour) : null].filter(Boolean).join(", ");
  const rendre = (i) => infobulleResultats(i);

  // Infobulle d'une commune
  function blocCommune(code) {
    const nom = ctx.nomCommune(code);
    if (ctx.municipales()) return rendre(communeListes(code, nom));
    const tour = ctx.tourAffiche(code);
    const i = description(nom ?? code, tagCommune(code, tour));
    if (ctx.departementDe(code) === "986") {
      // Les trois circonscriptions ont un contour, mais le ministère publie une seule ligne
      i.textes.push("Wallis-et-Futuna : résultats publiés pour l'ensemble du territoire, dans le tableau du département 986.");
      return rendre(i);
    }
    // Barres colorées et numérotées comme pour un bureau (spec 0021, critère 4 quater)
    const c = etatPage.cacheDepartements.get(`${tour}/${ctx.departementDe(code)}`)?.[code];
    const mesurees = ctx.mesure().indicateur === "part_candidat" ? panneaux(ctx.mesure()).map(String) : [];
    const b = c ? avecBarres(i, contenuInfobulleEntite({ echelle: "commune", nom, tour, voix: c.voix, exprimes: c.exprimes, candidatures: candidaturesDe(etatPage, tour) }), mesurees) : false;
    // Part d'un candidat déjà lue dans les barres (en gras) : pas de seconde ligne ; part cumulée écrite
    ajouterValeur(i, code, nom, { sansValeur: b && ctx.mesure().indicateur === "part_candidat" && !ctx.mesure().ajouts });
    return rendre(i);
  }

  // Commune des municipales et des législatives : même infobulle qu'aux présidentielles, pour
  // toutes les mesures (nom, département et tour, barres des listes ou des nuances, mesure, pied ;
  // demande du propriétaire du 30/11/2026). États sans valeur (pas de 2nd tour, aucun résultat) :
  // la phrase reste
  function communeListes(code, nom) {
    const etat = etatCommune(code, etatPage.etat, ctx.donneesMunicipales());
    const commune = etatPage.cacheDepartements.get(`f4/${ctx.departementDe(code)}`)?.get(code) ?? null;
    // Part des nuances tant qu'aucun candidat n'est choisi (spec 0024, décision 1)
    const partNuancesCarte = legi() && etatPage.etat.indicateur === "part_liste" && etatPage.etat.candidat == null;
    const candidatCarte = legi() && etatPage.etat.indicateur === "part_liste" && etatPage.etat.candidat != null ? ctx.bureaux()?.partCandidatInfobulle(code) : null;
    // Candidat choisi, commune à 2nd tour partiel : sa partie a bien voté au 2nd tour
    if (candidatCarte && commune && etat.etat === "pas_de_2nd_tour" && candidatCarte.valeur != null) etat.tour = etatPage.etat.tour === "dernier" ? "t1" : etatPage.etat.tour;
    if (commune && etat.tour && !["non_traitee", "sans_resultat"].includes(etat.etat) && (etat.etat !== "pas_de_2nd_tour" || candidatCarte)) {
      const i = description(commune.nom, tagCommune(code, etat.tour));
      const contenu = legi() ? barresNuancesCommune(commune, etat.tour) : barresListesCommune(commune, etat.tour);
      const cochees = partNuancesCarte ? etatPage.etat.nuances ?? [] : candidatCarte?.nuance && candidatCarte.etat !== "hors_circonscription" ? [candidatCarte.nuance] : [];
      const b = avecBarres(i, contenu, cochees);
      if (!b && !candidatCarte) i.textes.push(contenu.texte); // 2nd tour partiel : pas de chiffres de la commune entière
      const p = contenuPanneauMunicipales(commune, { ...etatPage.etat, tour: etat.tour }, etatPage.nuances, etatPage.entree.dates);
      // Tour retenu : « pas de 2nd tour » ou 2nd tour partiel, dits comme dans la phrase d'avant
      const suite = p.tourTexte?.split(", ").slice(1).join(", ");
      if (suite) i.mentions.push(ctx.majuscule(`${suite}.`));
      i.pied = PIED;
      if (etatPage.etat.indicateur === "tete") {
        if (b) ligneEnTete(i, contenu);
        for (const mention of p.mentions ?? []) i.mentions.push(ctx.mots(mention));
        return i;
      }
      // Candidat choisi : sa part dans la commune, ou hors de sa circonscription (spec 0024)
      if (candidatCarte) {
        if (candidatCarte.etat === "hors_circonscription") i.textes.push("Commune hors de la circonscription du candidat choisi : pas coloriée.");
        else i.mesures.push({ libelle: `Part de ${candidatCarte.nom}`, valeur: candidatCarte.valeur == null ? "—" : formaterPourcentage(candidatCarte.valeur), base: candidatCarte.valeur == null ? "aucun exprimé" : `${fmt(candidatCarte.voix)} voix sur ${fmt(candidatCarte.exprimes)} exprimés de la commune` });
        return i;
      }
      if (partNuancesCarte) {
        if (!cochees.length) i.textes.push("Cochez une ou plusieurs nuances dans l'exploration.");
        // Part déjà lue dans les barres (une nuance, en gras) : pas de seconde ligne ; sinon (part
        // cumulée, nuance hors des trois premières ou sans candidat) la part est écrite
        else if (!(cochees.length === 1 && contenu.barres.some((x) => x.cle === cochees[0]))) {
          const voix = {};
          for (const l of commune.listes?.[etat.tour] ?? []) if (l[2]) voix[l[2]] = (voix[l[2]] ?? 0) + l.at(-1);
          ligneNuances(i, { voix, exprimes: commune[etat.tour]?.exprimes, nuances: cochees, echelon: "de la commune" });
        }
        return i;
      }
      // Municipales, part d'une liste : rien n'est colorié avant le choix d'une commune
      if (!legi() && etatPage.etat.indicateur === "part_liste" && !etatPage.etat.commune) i.textes.push("Cliquez la commune pour choisir une de ses listes.");
      else ajouterValeur(i, code, nom);
      return i;
    }
    const i = description(commune?.nom ?? nom ?? code, tagCommune(code, null));
    if (["non_traitee", "sans_resultat"].includes(etat.etat) || commune || !nom) {
      i.textes.push(ctx.mots(texteInfobulleMunicipales({ code, nom: commune?.nom ?? nom, etat: etat.etat, vue: etatPage.etat, commune, nuances: etatPage.nuances, dates: etatPage.entree.dates })));
    } else i.textes.push(`${code} : chargement…`);
    if (legi() && partNuancesCarte) {
      if (!etatPage.etat.nuances?.length) i.textes.push("Cochez une ou plusieurs nuances dans l'exploration.");
      return i;
    }
    if (etatPage.etat.indicateur !== "tete" && etat.etat === "valeur") ajouterValeur(i, code, nom);
    return i;
  }

  // Infobulle d'une circonscription, d'un département ou d'une région : nom et échelle, barres des
  // premières candidatures (nuances aux législatives, candidats dans une circonscription), mesure
  function blocEntite(code) {
    const appariement = etatPage.echelles.appariement[etatPage.etat.echelle];
    const { etat, libelle } = etatEntite(code, appariement);
    const echelle = etatPage.etat.echelle;
    const tour = etatPage.etat.tour;
    const i = description(ctx.nomEntite(code), [{ circonscription: "Circonscription", departement: "Département", region: "Région" }[echelle], tour && etatPage.entree.tours.length > 1 ? (tour === "dernier" ? "dernier tour" : ctx.nomTour(tour)) : null].filter(Boolean).join(", "));
    if (etat !== "valeur") {
      i.textes.push(`${ctx.majuscule(libelle)} (hachures)`);
      return rendre(i);
    }
    i.pied = PIED;
    // Circonscription : ses candidats (fichier publié par circonscription) ; la mesure dessous
    if (echelle === "circonscription") {
      Object.assign(i, ctx.echelles().infobulleCirconscription(code));
      return rendre(i);
    }
    const contenu = ctx.echelles().contenuEnTete(code);
    // Part de nuances d'un département ou d'une région (spec 0021) : barres des nuances, cochées en
    // gras ; leur part écrite quand les barres ne la donnent pas (part cumulée, nuance hors des trois)
    if (etatPage.etat.indicateur === "part_liste") {
      const cochees = etatPage.etat.nuances ?? [];
      const b = avecBarres(i, contenu, cochees);
      if (!cochees.length) i.textes.push("Cochez une ou plusieurs nuances dans l'exploration.");
      else if (!(b && cochees.length === 1 && contenu.barres.some((x) => x.cle === cochees[0]))) Object.assign(i, { mesures: [ctx.echelles().mesureNuances(code)] });
      return rendre(i);
    }
    // En tête d'un département ou d'une région (spec 0021) : barres comme pour un bureau
    if (["tete", "candidat_tete"].includes(etatPage.etat.indicateur)) {
      if (avecBarres(i, contenu)) ligneEnTete(i, contenu);
      else i.textes.push(contenu.texte);
      return rendre(i);
    }
    avecBarres(i, contenu);
    const p = contenuPanneauEntite(ctx.echelles().entite(code), ctx.mesure());
    i.mesures.push({ libelle: ctx.majuscule(ctx.libelleMesure()), valeur: p.valeurTexte, base: `${p.base.toLowerCase()} ; ${p.effectifs}` });
    if (possede(appariement.hors_region, code)) i.mentions.push("Collectivité hors région");
    return rendre(i);
  }

  // Valeur de la carte en une ligne (mesure, valeur), sa base dessous, les mentions en petit ; les
  // effectifs sont dans la fiche (maquette, écran 1)
  function ajouterValeur(i, code, nom, { sansValeur = false } = {}) {
    i.pied = PIED;
    if (ctx.sansVotantAu(code)) return i.textes.push("Aucun votant publié : la cause n'est pas établie par les fichiers.");
    const r = contenuCommune({ code, nom, t1: etatPage.valeurs.t1?.[code] ?? null, t2: etatPage.valeurs.t2?.[code] ?? null }, ctx.mesure());
    if (ctx.candidatTete()) {
      const e = ctx.enTete(code);
      i.mesures.push({ libelle: `En tête (${ctx.nomTour(etatPage.etat.tour)})`, valeur: e.etat === "valeur" ? formaterPourcentage(e.part) : e.etat === "egalite" ? "égalité" : "—", base: e.etat === "valeur" ? ctx.nomCandidat(etatPage.etat.tour, e.panneau) : ctx.texteEnTete(e, etatPage.etat.tour) });
    } else if (r.valeur == null) i.textes.push("Aucune valeur calculable (hachures)");
    else if (!sansValeur) i.mesures.push({ libelle: ctx.majuscule(ctx.libelleMesure()), valeur: r.valeurTexte, base: `base : ${r.base}` });
    for (const mention of r.mentions) i.mentions.push(mention);
  }

  return { blocCommune, blocEntite };
}
