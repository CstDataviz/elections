// Échelles département et région (spec 0008, ADR 0006) : légende, panneau d'une entité et tableau
// des entités. Chargé à la demande par carte.js avec l'appariement des échelles (première vue
// allégée, demande du propriétaire du 02/11/2026) ; calculs dans carte_calcul.js (testés).

import { candidaturesDe, contenuInfobulleEntite, couleurPartNuances, partNuances, teteEntite } from "./carte_en_tete.js?v=19eeb3ff99";
import { seuilsPositifs, textesClassesPositives } from "./carte_cumul.js?v=19eeb3ff99";
import { couleurCategorie } from "./couleurs_selection.js?v=19eeb3ff99";
import { empreinteChoix } from "./presentation_resultats.js?v=19eeb3ff99";

// Textes des tours des départements et régions (revue du 24/11/2026, constats des données)
const LEGENDE_DERNIER_ECHELLES = "Dernier tour : voix du tour décisif de chaque circonscription, le 2nd s'il a eu lieu, sinon le 1er ; une commune partagée entre plusieurs circonscriptions compte chaque partie au tour qui l'a décidée (en 2024, les exprimés d'une partie décidée au 1er tour sont la somme des voix de ses candidats, le ministère ne les publiant pas par partie).";
const LEGENDE_SECOND = "2nd tour : seules les circonscriptions qui l'ont eu sont comptées, par les lignes communales du 2nd tour (somme égale au fichier publié par le ministère).";

export function installer(ctx) {
  const { etatPage } = ctx;

  // Une commune appartient-elle à l'entité ? Région : celle de son département dans index.json
  function dansEntite(code, echelle) {
    if (echelle === "departement") return (commune) => ctx.departementDe(commune) === code;
    return (commune) => (etatPage.index[ctx.departementDe(commune)]?.region?.code ?? ctx.departementDe(commune)) === code;
  }
  const LIBELLES_ETATS_ENTITE = {
    sans_resultat: "Aucun résultat dans la source (hachures)",
    sans_election: "Pas d'élection municipale dans ce territoire (hachures)",
    non_traitee: "Résultats non traités par le site (hachures)",
    non_calculable: "Aucune valeur calculable (hachures)",
    pas_de_2nd_tour: "Pas de 2nd tour : député élu dès le 1er tour (hachures)",
  };

  // Évolution des législatives et des municipales : enregistrements du 2nd tour portant le 1er tour
  // des mêmes communes (audit global D4)
  const partielle = () => Object.values(etatPage.echelles[etatPage.etat.echelle]?.t2 ?? {}).some((v) => v.t1);

  // Légende d'une échelle agrégée : des départements ou des régions, jamais des communes
  function afficherLegendeEchelle() {
    if (["tete", "candidat_tete"].includes(etatPage.etat.indicateur)) return etatPage.etat.echelle === "circonscription" ? legendeTete() : legendeEnTete();
    if (etatPage.etat.indicateur === "part_liste") return legendeNuances();
    const { echelle } = etatPage.etat;
    const appariement = etatPage.echelles.appariement[echelle];
    if (!appariement) return; // autre élection en chargement (sans cette échelle) : légende suivante
    const m = ctx.mesure();
    const seuils = ctx.seuilsMesure();
    const zero = ctx.europeennes() && m.indicateur === "part_candidat"; // classe « 0 voix » à part
    const entites = ctx.codesEchelle(appariement).map((code) => {
      const { etat } = etatEntite(code, appariement);
      const valeur = etat === "valeur" ? ctx.valeurZone(code) : null;
      return { code, etat: zero && valeur === 0 ? "zero_voix" : sansSecond(code) ? "pas_de_2nd_tour" : etat, valeur };
    });
    const unite = NOM_ECHELLE[echelle];
    const unites = NOM_ECHELLE_PLURIEL[echelle];
    const description = descriptionMesureEchelle(m, echelle);
    // Législatives, municipales : 2nd tour dans une partie des communes seulement (audit global D4)
    const partiel = m.indicateur === "ecart_participation" && partielle();
    // Participation au 2nd tour (législatives, 01/12/2026) : mêmes communes que l'évolution
    const partielT2 = m.indicateur === "participation" && m.tour === "t2" && partielle();
    const partagees = partiel && Object.values(etatPage.echelles[echelle].t2).some((v) => v.partielles);
    el("legende-formule").textContent = `${ctx.majuscule(ctx.libelleMesure())}, par ${unite} : ${description.formule}. Base du pourcentage : ${description.base}.${partiel ? ` Seules les communes qui ont eu un 2nd tour sont comptées, les mêmes aux deux tours${partagees ? " ; une commune partagée entre circonscriptions dont une partie seulement a eu un 2nd tour ne l'est pas" : ""}.` : ""}${partielT2 ? " Seules les communes qui ont eu un 2nd tour sont comptées ; une commune partagée entre circonscriptions dont une partie seulement l'a eu ne l'est pas." : ""}`;
    el("legende-classes").replaceChildren(
      ...(zero ? elementsLegendeZero : elementsLegendeEchelle)(entites, seuils, ctx.couleursMesure()).map((e) => {
        const li = document.createElement("li");
        const texte = e.libelle ?? (e.etat ? LIBELLES_ETATS_ENTITE[e.etat] : ctx.texteClasse(e, seuils, m));
        li.append(ctx.pastille(e.couleur, e.etat ? "hachures" : null), ` ${texte} (${fmt(e.entites)} ${e.entites > 1 ? unites : unite})`);
        return li;
      }),
    );
    el("legende-sens").textContent = m.indicateur === "ecart_participation" ? "Orange : la participation a baissé entre les deux tours ; bleu : elle a augmenté." : "Plus la couleur est soutenue, plus la valeur est élevée ; presque blanc : valeur faible.";
    const regions = Object.keys(appariement.avec_valeur).length - Object.keys(appariement.hors_region ?? {}).length;
    const horsCarte = Object.keys(appariement.hors_carte).map(ctx.nomEntite).join(", ");
    el("legende-aide").textContent = `Chaque échelle a ses propres classes, calculées sur les ${unites}${echelle === "region" ? ` (les ${fmt(regions)} régions seules ; les collectivités hors région sont coloriées avec ces seuils)` : ""} : une couleur ne se compare pas d'une échelle à l'autre. Une valeur égale à un seuil va dans la classe supérieure. Nombre de ${unites} entre parenthèses.${horsCarte ? ` Sans contour, dans le tableau : ${horsCarte}.` : ""}`;
  }

  // Entité de l'échelle affichée, sous la forme de contenuPanneauEntite (enregistrement du tour de
  // la mesure, et des deux tours pour l'écart)
  function entiteAffichee(code) {
    const { etat } = etatPage;
    const donnees = etatPage.echelles[etat.echelle] ?? {};
    // Évolution sur les communes à 2nd tour (législatives, municipales) : la fiche montre la
    // participation du 1er tour de toutes les communes, jamais celle d'un 2nd tour partiel
    const tour = etat.indicateur === "ecart_participation" && !partielle() ? "t2" : etat.tour;
    return {
      code,
      nom: ctx.nomEntite(code),
      echelle: etat.echelle,
      election: etatPage.entree.id,
      deuxToursPartout: !partielle(),
      valeurs: donnees[tour]?.[code] ?? {},
      valeursT1: donnees.t1?.[code] ?? null,
      valeursT2: donnees.t2?.[code] ?? null,
      horsRegion: possede(etatPage.echelles.appariement[etat.echelle].hors_region, code),
      horsCarte: possede(etatPage.echelles.appariement[etat.echelle].hors_carte, code),
      ecartNonCalcule: possede(etatPage.echelles.appariement[etat.echelle].ecart_non_calcule, code),
    };
  }

  // Municipales : communes de l'entité par catégorie de la liste en tête, au dernier tour, avec
  // leurs inscrits (même calcul que la légende nationale ; jamais des voix)
  async function decompteEntite(code) {
    await Promise.all([ctx.assurerCommunes(), ...["t1", "t2"].map(ctx.chargerParticipation)]);
    if (!etatPage.tetes) return []; // l'élection a changé pendant le chargement : le panneau sera refait
    const dans = dansEntite(code, etatPage.etat.echelle);
    const sous = (contenu) => Object.fromEntries(Object.entries(contenu ?? {}).filter(([c]) => dans(c)));
    const donnees = {
      tetes: { t1: sous(etatPage.tetes.t1), t2: sous(etatPage.tetes.t2) },
      participations: etatPage.participations,
      nuances: etatPage.nuances,
      appariement: { non_traitees: { liste: [] }, contours_sans_resultat: { liste: [] } },
    };
    const libelles = { sans_nuance: "Sans nuance attribuée", egalite: "Égalité entre catégories" };
    return elementsLegendeMunicipales(donnees, { tour: "dernier", indicateur: "tete" })
      .filter((e) => e.communes > 0)
      .map((e) => ({ cle: e.cle, libelle: e.libelle ?? libelles[e.cle] ?? e.cle, communes: e.communes, inscrits: e.inscrits }));
  }

  async function afficherSelectionEntite() {
    const { etat } = etatPage;
    const code = etat.zone;
    const zone = el("selection");
    if (!code) {
      zone.hidden = true;
      return;
    }
    if (etat.echelle === "circonscription") return selectionCirconscription(code);
    const presidentielle = !ctx.municipales();
    const tour = etat.indicateur === "ecart_participation" ? "t2" : etat.tour;
    const contexte = presidentielle ? { candidats: etatPage.candidats[tour] } : { decompte: await decompteEntite(code) };
    // Noms des communes non comptées : index national (sans lui, les codes seuls)
    const index = await ctx.obtenirIndex().catch(() => null);
    if (etatPage.etat.zone !== code || etatPage.etat.echelle !== etat.echelle) return; // un autre choix entre-temps
    const entite = entiteAffichee(code);
    entite.nomsExclues = Object.fromEntries((entite.valeurs.exclues ?? []).map((x) => [x.code, index?.parCode.get(x.code)?.libelle]));
    const p = contenuPanneauEntite(entite, ctx.mesure(), contexte);
    el("titre-selection").textContent = p.titre;
    if (etat.indicateur === "part_liste") ecrireNuances(code);
    else ctx.ecrireValeur(`${ctx.majuscule(ctx.libelleMesure())} : `, p.valeurTexte, ` (${p.base.toLowerCase()}). Calcul : ${p.formule}.`);
    el("selection-surtitre").textContent = `${ctx.majuscule(NOM_ECHELLE[etat.echelle])} ${code}`;
    // Participation et résultats : la fiche commune à toutes les échelles (spec 0025)
    el("selection-participation").textContent = "";
    el("selection-mentions").replaceChildren(...p.mentions.map((m) => Object.assign(document.createElement("li"), { textContent: m })));
    const contenu = [];
    if (p.lien) {
      const bouton = Object.assign(document.createElement("button"), { type: "button", className: "lien", textContent: p.lien.texte });
      bouton.dataset.departement = p.lien.departement;
      contenu.push(bouton);
    }
    el("fiche-panneau").replaceChildren(...contenu);
    el("fiche-etat").textContent = "";
    el("selection-tous").hidden = true;
    zone.hidden = false;
    await ficheEntite(code, entite, p, tour, contexte);
  }

  // --- Fiche d'une entité (spec 0025) : participation et résultats face à l'échelon englobant -----
  // Département → sa région (collectivité hors région → France) ; région → France. Chiffres :
  // somme des communes du fichier communal (ADR 0006), lus dans les fichiers de chaque échelon.
  const echouer = (erreur) => (console.error(erreur), null);
  const couleurNuance = (n) => couleurCategorie(etatPage.nuances?.nuances?.[n]?.categorie);
  const libelleNuance = (n) => etatPage.nuances?.nuances?.[n]?.libelle ?? n;
  const DE = { circonscription: "de la circonscription", departement: "du département", region: "de la région" };
  const partDe = (voix, exprimes) => (voix == null || !exprimes ? null : (voix * 100) / exprimes);
  const zones = () => ({ titre: el("titre-resultats"), participation: el("fiche-participation"), mesure: el("selection-indicateur"), lignes: el("fiche-lignes") });
  const titreFiche = (echelle, tour) => `Résultats ${DE[echelle]}${tour && etatPage.entree.tours.length > 1 ? `, ${tour === "dernier" ? "dernier tour" : ctx.nomTour(tour)}` : ""}`;
  // Part cumulée de plusieurs nuances cochées : l'entité et sa référence (null : non dessinée)
  // Réponse arrivée après un autre choix (zone, tour, mesure, élection) : ignorée
  const empreinte = () => empreinteChoix(etatPage.entree, etatPage.etat);
  const cumulNuances = (m, cotes) => {
    const n = cochees();
    if (n.length < 2) return null;
    const details = (v) => n.map((x) => ({ numero: null, nom: libelleNuance(x), couleur: couleurNuance(x), voix: v?.voix?.[x] ?? 0 }));
    // Couleur de la famille des nuances cochées, celle de la carte (ADR 0016)
    const couleur = couleurPartNuances({ nuances: n, categories: Object.fromEntries(Object.entries(etatPage.nuances?.nuances ?? {}).map(([k, v]) => [k, v.categorie])) });
    return m.structureCumul({ ...m.titreNuancesCochees(n.map(libelleNuance)), couleur, cotes: cotes.filter((c) => c.v).map((c) => ({ nom: c.nom, exprimes: c.v.exprimes, details: details(c.v) })) });
  };
  async function ficheEntite(code, entite, p, tour, contexte) {
    const m = await import("./presentation_resultats.js?v=19eeb3ff99");
    const { echelle } = etatPage.etat;
    const id = etatPage.entree.id;
    const demande = empreinte();
    const region = echelle === "departement" ? (etatPage.index?.[code]?.region?.code ?? null) : null;
    let refEchelle = region && !entite.horsRegion ? "region" : "france";
    // « Dernier tour » : fichiers publiés pour les seules législatives
    const lire = (echelon) => (tour === "dernier" && !legi() ? null : m.totauxReference(id, tour, echelon, region).catch(echouer));
    // Collectivité seule dans sa région (Guadeloupe et région 01…) : la région serait elle-même,
    // l'échelon suivant (France) sert de référence
    let ref = m.referenceDistincte(entite.valeurs, await lire(refEchelle));
    if (!ref && refEchelle === "region") ref = m.referenceDistincte(entite.valeurs, await lire((refEchelle = "france")));
    if (empreinte() !== demande || etatPage.etat.zone !== code) return;
    const nomRef = ref ? m.nomReference(refEchelle, { election: id, tour }) : null;
    const v = entite.valeurs ?? {};
    const valeurs = { inscrits: v.inscrits, votants: v.votants, exprimes: legi() ? (v.exprimes_nuances ?? v.exprimes) : v.exprimes, voix: legi() ? v.voix_nuances : v.voix };
    // Exprimés de la note : ceux des parts ; aux législatives, si la base des nuances diffère (2nd
    // tour partiel des communes partagées), aucun nombre plutôt que deux (revue des données, M1)
    const pourNote = { ...v, exprimes: legi() && v.exprimes_nuances != null && v.exprimes_nuances !== v.exprimes ? null : v.exprimes };
    const participation = m.structureParticipation({ echelon: echelle, valeurs: pourNote, precision: m.precisionPartielle(id, tour), reference: ref && { nom: nomRef, valeurs: ref }, notes: [p.communes, p.exclues].filter(Boolean).map((t) => `${ctx.majuscule(t)}.`) });
    let lignes = null;
    if (contexte.decompte && !legi()) {
      // Municipales : les listes n'existent que dans leur commune ; communes par catégorie de leur
      // liste en tête, en % des inscrits de ces communes (jamais des voix), sans référence
      const total = contexte.decompte.reduce((n, d) => n + (d.inscrits ?? 0), 0);
      const palette = paletteCategories();
      lignes = m.structureLignes({
        titre: "Liste en tête de chaque commune, au dernier tour où elle a voté",
        choix: NOM_ECHELLE[echelle],
        base: `en % des inscrits de ces communes, pas des voix ; catégorie de la liste en tête de chaque commune, jamais celle ${DE[echelle]}`,
        unite: "catégories",
        lignes: contexte.decompte.map((d) => ({ nom: d.libelle, sousNom: `${fmt(d.communes)} commune${d.communes > 1 ? "s" : ""}, ${d.inscrits == null ? "inscrits non disponibles" : `${fmt(d.inscrits)} inscrits`}`, teinte: palette[d.cle] ?? palette.sans_nuance, choix: d.inscrits == null || !total ? null : (d.inscrits * 100) / total, garder: true })),
      });
    } else if (legi()) {
      lignes = m.structureLignes({
        titre: "Nuances (voix de tous leurs candidats)",
        choix: NOM_ECHELLE[echelle],
        reference: nomRef,
        unite: "nuances",
        lignes: Object.entries(valeurs.voix ?? {}).map(([n, voix]) => ({ nom: libelleNuance(n), sousNom: n, teinte: couleurNuance(n), choix: partDe(voix, valeurs.exprimes), reference: partDe(ref?.voix?.[n], ref?.exprimes), voix, voixReference: ref?.voix?.[n], mesure: cochees().includes(n) })),
      });
    } else if (contexte.candidats) {
      const choisis = ctx.mesure().indicateur === "part_candidat" ? panneaux(ctx.mesure()) : [];
      lignes = m.structureLignes({
        titre: `${nomSelecteurCandidat(etatPage.entree)}s`,
        choix: NOM_ECHELLE[echelle],
        reference: nomRef,
        lignes: contexte.candidats.map((c) => ({ nom: ctx.nomCandidat(tour, c.no_panneau), numero: c.no_panneau, teinte: ctx.teinteCandidat(tour, c.no_panneau), choix: partDe(v.voix?.[c.no_panneau], v.exprimes), reference: partDe(ref?.voix?.[c.no_panneau], ref?.exprimes), voix: v.voix?.[c.no_panneau], voixReference: ref?.voix?.[c.no_panneau], mesure: choisis.includes(c.no_panneau) })),
      });
    }
    const cotes = [{ nom: ctx.majuscule(NOM_ECHELLE[echelle]), v: valeurs }, { nom: nomRef ? ctx.majuscule(nomRef) : "", v: ref }];
    // Part cumulée de plusieurs candidatures cochées (présidentielles, européennes), comme à la commune
    const choisis = !legi() && ctx.mesure().indicateur === "part_candidat" ? panneaux(ctx.mesure()) : [];
    const details = (x) => choisis.map((n) => ({ numero: n, nom: ctx.nomCandidat(tour, n), couleur: ctx.teinteCandidat(tour, n), voix: x?.voix?.[n] ?? null }));
    const mesure = legi() && etatPage.etat.indicateur === "part_liste" ? cumulNuances(m, cotes) : choisis.length > 1 ? m.structureCumul({ titre: `Part cumulée de ${choisis.map((n) => ctx.nomCandidat(tour, n)).join(", ")}`, couleur: ctx.couleursMesure().at(-1), cotes: cotes.filter((c) => c.v).map((c) => ({ nom: c.nom, exprimes: c.v.exprimes, details: details(c.v) })) }) : null;
    m.remplirFiche(zones(), { titre: titreFiche(echelle, tour), choix: NOM_ECHELLE[echelle], sansMesure: etatPage.etat.indicateur === "participation", participation, mesure, lignes });
  }

  // Tableau d'une échelle agrégée : une ligne par entité, plus les lignes hors carte
  // (structureTableauEntites, testée) ; le tableau du département et le décompte national
  // ne sont pas affichés
  function afficherTableauEntites() {
    const { echelle } = etatPage.etat;
    const appariement = etatPage.echelles.appariement[echelle];
    const donnees = etatPage.echelles[echelle];
    const tour = etatPage.etat.indicateur === "ecart_participation" && !partielle() ? "t2" : etatPage.etat.tour;
    const codes = [...ctx.codesEchelle(appariement), ...Object.keys(appariement.hors_carte)];
    const s = structureTableauEntites({
      echelle,
      mesure: ctx.mesure(),
      valeurs: donnees[tour] ?? {},
      donnees,
      appariement,
      libelles: Object.fromEntries(codes.map((c) => [c, ctx.nomEntite(c)])),
    });
    if (echelle === "circonscription") adapterTableau(s);
    else if (["tete", "candidat_tete", "part_liste"].includes(etatPage.etat.indicateur)) adapterTableauEnTete(s);
    el("decompte-zone").hidden = true;
    ctx.construireEntetes([
      { cle: "nom", texte: s.entetes[0] },
      { texte: s.entetes[1] },
      { cle: "valeur", texte: s.entetes[2] },
      { cle: "inscrits", texte: s.entetes[3] },
      { cle: "communes", texte: s.entetes[4] },
      { texte: s.entetes[5] },
    ]);
    const lignes = trierLignes(s.lignes, etatPage.tri.cle, etatPage.tri.sens);
    el("tableau-titre").textContent = `${s.caption} (${lignes.length} lignes)`;
    const corps = el("tableau").tBodies[0];
    corps.replaceChildren();
    for (const l of lignes) {
      const ligne = corps.insertRow();
      const choisie = l.code === etatPage.etat.zone;
      ctx.boutonCommune(ligne, l.code, l.nom, choisie);
      cellule(ligne, l.code);
      ctx.celluleValeur(ligne, l.valeurTexte, l.valeur);
      cellule(ligne, l.effectifs);
      cellule(ligne, l.communesTexte);
      const remarques = [choisie ? "sélection" : "", l.etatTexte, l.horsRegion ? "collectivité hors région" : ""].filter(Boolean);
      cellule(ligne, remarques.join(", "));
    }
    const table = el("tableau");
    table.dataset.departement = ctx.sourceEchelle(echelle);
    el("titre-tableau").textContent = `Tableau des ${NOM_ECHELLE_PLURIEL[echelle]}`;
    ctx.marquerTri();
    table.hidden = false;
    el("tableau-aide").hidden = true;
  }

  // --- Circonscriptions des législatives (spec 0013, ADR 0011) -----------------------------
  // Chiffres du fichier publié par circonscription ; candidats propres à chacune.

  const pourcent = (x) => (x == null ? "—" : `${x.toFixed(2).replace(".", ",")} %`);
  const donneesCirc = () => etatPage.echelles.circonscription ?? {};
  const auSecond = () => etatPage.etat.tour === "t2";
  // Circonscription sans 2nd tour (élu dès le 1er) quand la mesure en demande un, hors « tête »
  const sansSecond = (code) =>
    etatPage.etat.echelle === "circonscription" && etatPage.etat.indicateur !== "tete" && (auSecond() || etatPage.etat.indicateur === "ecart_participation") && !donneesCirc().t2?.[code];
  const PAS_DE_2ND = "Pas de 2nd tour : député élu dès le 1er tour.";
  // Somme des voix ≠ exprimés publiés : affichée telle quelle, jamais corrigée
  const incoherence = (v) => {
    const voix = v.candidats.reduce((n, c) => n + c[3], 0);
    return voix === v.exprimes ? null : `Chiffres publiés incohérents entre eux, affichés tels quels : ${fmt(voix)} voix pour ${fmt(v.exprimes)} exprimés.`;
  };

  // 1er tour : le candidat en tête (égalité signalée) ; 2nd tour : l'élu, celui du 1er tour dans
  // une circonscription sans 2nd tour (élu dès le 1er tour). null : pas de résultat.
  function tete(code) {
    const d = donneesCirc();
    const v = (auSecond() && d.t2?.[code]) || d.t1?.[code];
    if (!v?.candidats.length) return null;
    const premier = auSecond() ? v.candidats.find((c) => c[4]) : v.candidats[0];
    if (!premier) return null;
    const [, nom, nuance, voix, elu] = premier;
    const egalite = !auSecond() && v.candidats.filter((c) => c[3] === voix).length > 1;
    const n = etatPage.nuances.nuances[nuance];
    return { nom, nuance, libelle: n?.libelle ?? nuance, categorie: egalite ? null : n?.categorie, voix, part: v.exprimes ? (voix * 100) / v.exprimes : null, elu, egalite, auPremier: auSecond() && !d.t2?.[code], v };
  }

  // Couleur d'une entité pour « en tête » (circonscription, département, région ; spec 0021)
  const couleurTete = (code) => {
    if (etatPage.etat.echelle !== "circonscription" || etatPage.etat.indicateur === "part_liste") return couleurEnTete(code);
    const t = tete(code);
    return t?.categorie ? paletteCategories()[t.categorie] : null;
  };

  function texteTete(t) {
    if (!t) return "Aucun résultat dans la source.";
    if (t.egalite) return `Égalité de voix en tête au 1er tour (${fmt(t.voix)} voix) : aucune nuance n'est choisie.`;
    const qui = auSecond() ? (t.auPremier ? "Élu dès le 1er tour" : "Élu au 2nd tour") : t.elu ? "En tête et élu dès le 1er tour" : "En tête au 1er tour";
    const categorie = etatPage.nuances.categories[t.categorie]?.libelle ?? "sans catégorie";
    return `${qui} : ${t.nom}, ${t.libelle} (${t.nuance}), catégorie ${categorie} ; ${fmt(t.voix)} voix, ${pourcent(t.part)} des exprimés.`;
  }



  function legendeTete() {
    const appariement = etatPage.echelles.appariement.circonscription;
    const palette = paletteCategories();
    const comptes = new Map();
    let auPremier = 0;
    for (const code of ctx.codesEchelle(appariement)) {
      const t = tete(code);
      const cle = !t ? "sans_resultat" : t.categorie ?? "egalite";
      comptes.set(cle, (comptes.get(cle) ?? 0) + 1);
      if (t?.auPremier) auPremier += 1;
    }
    const circ = (n) => `${fmt(n)} circonscription${n > 1 ? "s" : ""}`;
    const lignes = Object.entries(etatPage.nuances.categories).map(([cle, c]) => [palette[cle], null, `${c.libelle} (${circ(comptes.get(cle) ?? 0)})`]);
    if (comptes.get("egalite")) lignes.push([null, "hachures", `Égalité de voix en tête (${circ(comptes.get("egalite"))})`]);
    if (comptes.get("sans_resultat")) lignes.push([null, "hachures", `Aucun résultat (${circ(comptes.get("sans_resultat"))})`]);
    el("legende-classes").replaceChildren(
      ...lignes.map(([couleur, motif, texte]) => {
        const li = document.createElement("li");
        li.append(ctx.pastille(couleur, motif), ` ${texte}`);
        return li;
      }),
    );
    el("legende-formule").textContent = auSecond()
      ? `Nuance de l'élu, par circonscription : celui du 2nd tour, ou du 1er là où il n'y a pas eu de 2nd tour (${circ(auPremier)}). Nuance attribuée par le ministère de l'Intérieur, regroupée en catégories par le site (voir les limites). Entre parenthèses : circonscriptions, pas des voix.`
      : "Nuance du candidat en tête au 1er tour, par circonscription (le plus de voix ; base : exprimés). Nuance attribuée par le ministère de l'Intérieur, regroupée en catégories par le site (voir les limites). Entre parenthèses : circonscriptions, pas des voix.";
    el("legende-sens").textContent = "La couleur dit la catégorie de la nuance, pas l'écart de voix ni le nombre d'électeurs. Regroupement des nuances : celui de la commune (voir les limites).";
    const horsCarte = Object.keys(appariement.hors_carte).length;
    el("legende-aide").textContent = `Contours des circonscriptions reconstruits à partir des contours des bureaux de vote d'Etalab (découpage de 2010) : approximatifs. Sans contour, dans le tableau : ${circ(horsCarte)} (Français de l'étranger, Wallis-et-Futuna, Polynésie française, Nouvelle-Calédonie, Saint-Barthélemy et Saint-Martin).`;
  }

  // Panneau d'une circonscription : nuance en tête ou valeur de la mesure, participation, puis
  // tous les candidats du tour (voix, part des exprimés, élu)
  function selectionCirconscription(code) {
    const t = tete(code);
    const d = donneesCirc();
    const tour = auSecond() && d.t2?.[code] ? "t2" : "t1";
    const v = d[tour]?.[code];
    el("titre-selection").textContent = `${ctx.nomEntite(code)} (${code})`;
    el("selection-surtitre").textContent = `Circonscription ${code}`;
    if (etatPage.etat.indicateur === "tete") el("selection-indicateur").textContent = texteTete(t);
    else if (etatPage.etat.indicateur === "part_liste") ecrireNuances(code);
    else {
      const p = contenuPanneauEntite(entiteAffichee(code), ctx.mesure());
      ctx.ecrireValeur(`${ctx.majuscule(ctx.libelleMesure())} : `, p.valeurTexte, ` (${p.base.toLowerCase()}).`);
    }
    el("selection-participation").textContent = v ? "" : "Aucun résultat dans la source.";
    const mentions = [];
    if ((auSecond() || etatPage.etat.indicateur === "ecart_participation") && !d.t2?.[code]) mentions.push(`${PAS_DE_2ND} Résultats ci-dessous : ceux du 1er tour.`);
    if (v && incoherence(v)) mentions.push(incoherence(v));
    if (v?.communes === 1 && v.partagees) mentions.push("Elle couvre une partie d'une commune, partagée avec d'autres circonscriptions.");
    else if (v?.partagees) mentions.push(`${fmt(v.communes)} communes ou parties de communes y votent, dont ${fmt(v.partagees)} partagée${v.partagees > 1 ? "s" : ""} avec une autre circonscription.`);
    if (possede(etatPage.echelles.appariement.circonscription.hors_carte, code)) mentions.push("Hors carte : pas de contour dans la source.");
    mentions.push("Chiffres du fichier publié par circonscription (ministère de l'Intérieur).");
    el("selection-mentions").replaceChildren(...mentions.map((m) => Object.assign(document.createElement("li"), { textContent: m })));
    el("fiche-panneau").replaceChildren();
    el("fiche-etat").textContent = "";
    el("selection-tous").hidden = true;
    el("selection").hidden = false;
    ficheCirconscription(code, tour, v).catch(echouer);
  }

  // Fiche d'une circonscription (spec 0025) : participation et candidats face à son département ;
  // la référence d'un candidat est la part de sa nuance dans le département (voix de tous les
  // candidats de cette nuance), dite dans la légende
  async function ficheCirconscription(code, tour, v) {
    const m = await import("./presentation_resultats.js?v=19eeb3ff99");
    const id = etatPage.entree.id;
    const demande = empreinte();
    const dep = v ? await m.departementDeCirconscription(id, tour, code).catch(echouer) : null;
    const ref = dep ? await m.totauxReference(id, tour, "departement", dep).catch(echouer) : null;
    if (empreinte() !== demande || etatPage.etat.zone !== code) return;
    if (!v) return m.viderFiche(zones());
    // Colonne grise des candidats : part de leur nuance dans le département, dite en clair (audit UX, E2)
    const nomDep = !ref ? null : dep === "ZZ" ? "ensemble des Français de l'étranger" : m.nomReference("departement", { election: id, tour });
    const nomRef = !ref ? null : dep === "ZZ" ? "sa nuance chez les Français de l'étranger" : "sa nuance dans le département";
    const valeurs = { inscrits: v.inscrits, votants: v.votants, exprimes: v.exprimes, voix: {} };
    for (const [, , nuance, voix] of v.candidats) valeurs.voix[nuance] = (valeurs.voix[nuance] ?? 0) + voix;
    m.remplirFiche(zones(), {
      titre: titreFiche("circonscription", tour),
      choix: "circonscription",
      sansMesure: etatPage.etat.indicateur === "participation",
      participation: m.structureParticipation({ echelon: "circonscription", valeurs: v, reference: ref && { nom: nomDep, valeurs: ref } }),
      mesure: etatPage.etat.indicateur === "part_liste" ? cumulNuances(m, [{ nom: "Circonscription", v: valeurs }, { nom: nomDep ? ctx.majuscule(nomDep) : "", v: ref }]) : null,
      lignes: m.structureLignes({
        titre: "Candidats",
        choix: "circonscription",
        reference: nomRef,
        unite: "candidats",
        lignes: v.candidats.map(([panneau, nom, nuance, voix, elu]) => ({ nom, sousNom: `${libelleNuance(nuance)} (${nuance})${elu ? ", élu" : ""}`, numero: panneau, teinte: couleurNuance(nuance), choix: partDe(voix, v.exprimes), reference: partDe(ref?.voix?.[nuance], ref?.exprimes), voix, voixReference: ref?.voix?.[nuance], mesure: (etatPage.etat.candidat == null ? cochees().includes(nuance) : etatPage.etat.circonscription === code && etatPage.etat.candidat === panneau), garder: true })),
      }),
      notes: ref ? [`Chiffre gris d'un candidat : part de sa nuance dans ${dep === "ZZ" ? "l'" : "le "}${nomDep} (voix de tous les candidats de cette nuance), pas la part du candidat ; ${dep === "ZZ" ? "les autres circonscriptions des Français de l'étranger ont" : "le département a"} d'autres candidats.`] : [],
    });
  }

  // Infobulle d'une circonscription : ses trois premiers candidats (ex aequo compris), puis la
  // mesure ; description pour infobulleResultats (carte_infobulles.js)
  function infobulleCirconscription(code) {
    const d = donneesCirc();
    const tour = auSecond() && d.t2?.[code] ? "t2" : "t1";
    const v = d[tour]?.[code];
    const i = { barres: [], base: "", mesures: [], textes: [], mentions: [] };
    if (v?.exprimes) {
      const tries = [...v.candidats].sort((a, b) => b[3] - a[3]);
      const troisieme = tries[2]?.[3];
      i.barres = tries.filter((c, k) => k < 3 || c[3] === troisieme).map(([panneau, nom, nuance, voix]) => ({ cle: nuance, numero: panneau, nom, couleur: couleurNuance(nuance), part: (voix * 100) / v.exprimes, voix, mesure: cochees().includes(nuance) }));
      i.base = "% des exprimés de la circonscription";
    }
    if (sansSecond(code)) {
      i.textes.push(PAS_DE_2ND);
      return i;
    }
    const ind = etatPage.etat.indicateur;
    if (ind === "tete") {
      const t = tete(code);
      if (!t) i.textes.push("Aucun résultat dans la source.");
      else if (t.egalite) i.mesures.push({ libelle: "En tête au 1er tour", valeur: "égalité", base: `${fmt(t.voix)} voix chacun` });
      else i.mesures.push({ libelle: auSecond() ? (t.auPremier ? "Élu dès le 1er tour" : "Élu au 2nd tour") : t.elu ? "En tête, élu dès le 1er tour" : "En tête au 1er tour", valeur: pourcent(t.part), base: `${t.nom}, ${t.libelle} (${t.nuance})` });
    } else if (ind === "part_liste") {
      if (!cochees().length) i.textes.push("Cochez une ou plusieurs nuances dans l'exploration.");
      else if (!(cochees().length === 1 && i.barres.some((b) => b.cle === cochees()[0]))) i.mesures.push(mesureNuances(code));
    } else {
      const p = contenuPanneauEntite(entiteAffichee(code), ctx.mesure());
      i.mesures.push({ libelle: ctx.majuscule(ctx.libelleMesure()), valeur: p.valeurTexte, base: `${p.base.toLowerCase()} ; ${p.effectifs}` });
    }
    if (v && incoherence(v)) i.mentions.push(incoherence(v));
    return i;
  }

  // Tableau : chiffres du fichier par circonscription ; nuance en tête, l'élu ou le candidat en tête
  function adapterTableau(s) {
    s.entetes[4] = "Communes ou parties de communes";
    for (const l of s.lignes) if (sansSecond(l.code)) l.etatTexte = "pas de 2nd tour : député élu dès le 1er tour";
    if (etatPage.etat.indicateur !== "tete") return;
    s.entetes[2] = auSecond() ? "Élu : nuance, part des exprimés" : "En tête au 1er tour : nuance, part des exprimés";
    s.entetes[3] = "Voix / exprimés";
    s.caption = `Nuance ${auSecond() ? "de l'élu" : "du candidat en tête au 1er tour"} par circonscription, fichier publié par circonscription`;
    for (const l of s.lignes) {
      const t = tete(l.code);
      l.valeur = t?.part ?? null;
      l.valeurTexte = !t ? "—" : t.egalite ? "égalité" : `${t.nom}, ${t.nuance}, ${pourcent(t.part)}${t.auPremier ? " (élu au 1er tour)" : ""}`;
      if (t) l.effectifs = `${fmt(t.voix)} voix / ${fmt(t.v.exprimes)} exprimés`;
      if (t) l.communesTexte = fmt(t.v.communes);
    }
  }

  // --- « En tête » des départements et des régions (spec 0021) -----------------------------
  // Somme des communes du fichier communal (ADR 0006) : voix par panneau (présidentielles,
  // européennes) ou par nuance (législatives, `voix_nuances`), au tour choisi
  const legi = () => etatPage.entree.id.endsWith("_legi");
  const enregistrement = (code) => (etatPage.etat.echelle === "circonscription" ? enregistrementCirc(code) : (etatPage.echelles[etatPage.etat.echelle]?.[etatPage.etat.tour]?.[code] ?? null));
  // Circonscription (spec 0024, décision 2) : voix par nuance de ses candidats et exprimés, fichier
  // publié par circonscription ; au 2nd tour, null là où le député a été élu dès le 1er tour
  function enregistrementCirc(code) {
    const v = donneesCirc()[etatPage.etat.tour]?.[code];
    if (!v) return null;
    const voix_nuances = {};
    for (const [, , nuance, voix] of v.candidats) voix_nuances[nuance] = (voix_nuances[nuance] ?? 0) + voix;
    return { voix_nuances, exprimes: v.exprimes };
  }
  const voixDe = (v) => (legi() ? v?.voix_nuances : v?.voix);
  // Base des voix par nuance : au 2nd tour, toutes les lignes communales du 2nd tour
  // (`exprimes_nuances`), communes partagées à 2nd tour partiel comprises (revue du 24/11/2026)
  const exprimesDe = (v) => (legi() ? (v?.exprimes_nuances ?? v?.exprimes) : v?.exprimes);
  function couleurEnTete(code) {
    if (etatPage.etat.indicateur === "part_liste") return couleurNuances(code);
    const t = teteEntite(voixDe(enregistrement(code)));
    return t.cle ? candidaturesDe(etatPage, etatPage.etat.tour)[t.cle]?.couleur ?? null : null;
  }
  // Infobulle d'un département ou d'une région en « en tête » : barres comme pour un bureau
  const contenuEnTete = (code) => {
    const v = enregistrement(code);
    return contenuInfobulleEntite({ echelle: etatPage.etat.echelle, nom: ctx.nomEntite(code), tour: etatPage.etat.tour, voix: voixDe(v), exprimes: exprimesDe(v), candidatures: candidaturesDe(etatPage, etatPage.etat.tour) });
  };
  // Part d'une ou plusieurs nuances (législatives, spec 0021) : voix_nuances ÷ exprimés de l'entité ;
  // paliers : quantiles des entités de l'échelle ; couleur de la famille des nuances (ADR 0016)
  const cochees = () => etatPage.etat.nuances ?? [];
  const partEntite = (code) => partNuances({ voix: enregistrement(code)?.voix_nuances, exprimes: exprimesDe(enregistrement(code)), nuances: cochees() });
  let paletteMemo = { cle: null, valeur: null };
  const paletteNuances = () => {
    const cle = JSON.stringify([etatPage.entree.id, etatPage.etat.echelle, etatPage.etat.tour, cochees()]);
    if (paletteMemo.cle === cle && etatPage.echelles[etatPage.etat.echelle] === paletteMemo.donnees) return paletteMemo.valeur;
    paletteMemo = { cle, donnees: etatPage.echelles[etatPage.etat.echelle], valeur: calculerPalette() };
    return paletteMemo.valeur;
  };
  const calculerPalette = () => {
    const appariement = etatPage.echelles.appariement[etatPage.etat.echelle];
    const seuils = seuilsPositifs(ctx.codesEchelle(appariement).filter((c) => !(c in (appariement.hors_region ?? {}))).map((c) => partEntite(c).valeur));
    const categories = Object.fromEntries(Object.entries(etatPage.nuances?.nuances ?? {}).map(([k, v]) => [k, v.categorie]));
    const teinte = cochees().length ? couleurPartNuances({ nuances: cochees(), categories }) : null;
    return { seuils, couleurs: teinte ? rampeTeinte(teinte, seuils.length + 1) : couleursClasses("sequentielle", seuils) };
  };
  function couleurNuances(code) {
    const v = partEntite(code).valeur;
    if (v == null || !cochees().length) return null;
    if (v === 0) return couleurZeroVoix(); // aucune voix pour ces nuances : classe à part
    const { seuils, couleurs } = paletteNuances();
    return couleurs[classer(v, seuils)];
  }
  // Fiche d'une entité en part de nuances : la valeur de la carte et de l'infobulle (spec 0024)
  const nomNuancesCochees = () => `${cochees().length > 1 ? "Part cumulée des nuances" : "Part de la nuance"} ${cochees().map((n) => etatPage.nuances?.nuances[n]?.libelle ?? n).join(", ")}`;
  function ecrireNuances(code) {
    if (!cochees().length) return ctx.ecrireValeur("Part des nuances : ", "—", " Cochez une ou plusieurs nuances dans l'exploration.");
    const p = partEntite(code);
    if (p.valeur == null) return ctx.ecrireValeur(`${nomNuancesCochees()} : `, "—", sansSecond(code) ? ` ${PAS_DE_2ND}` : " aucune voix exprimée.");
    ctx.ecrireValeur(`${nomNuancesCochees()} : `, `${p.valeur.toFixed(1).replace(".", ",")} %`, ` (base : exprimés), ${fmt(p.voix)} voix sur ${fmt(p.exprimes)} exprimés${p.aucunCandidat ? ` ; aucune voix pour ${cochees().length > 1 ? "ces nuances" : "cette nuance"}` : ""}.`);
  }
  // Ligne de mesure de l'infobulle : part des nuances cochées dans l'entité, voix sur exprimés
  function mesureNuances(code) {
    const p = partEntite(code);
    const libelle = cochees().length > 1 ? "Part cumulée des nuances cochées" : `Part de ${libelleNuance(cochees()[0])}`;
    return { libelle, valeur: p.valeur == null ? "—" : `${p.valeur.toFixed(1).replace(".", ",")} %`, base: p.valeur == null ? "aucune voix exprimée" : `${fmt(p.voix)} voix sur ${fmt(p.exprimes)} exprimés ${DE[etatPage.etat.echelle] ?? ""}`.trim() };
  }
  const libellesNuances = () => Object.fromEntries(Object.entries(etatPage.nuances?.nuances ?? {}).map(([k, n]) => [k, n.libelle]));
  function legendeNuances() {
    const { echelle, tour } = etatPage.etat;
    const { seuils, couleurs } = paletteNuances();
    const appariement = etatPage.echelles.appariement[echelle];
    const zero = ctx.codesEchelle(appariement).some((c) => !(c in (appariement.hors_region ?? {})) && partEntite(c).valeur === 0);
    const sansSecondTour = echelle === "circonscription" && tour === "t2" && ctx.codesEchelle(appariement).some((c) => sansSecond(c));
    const elements = !cochees().length ? [] : [...(zero ? [[couleurZeroVoix(), null, "0 voix"]] : []), ...textesClassesPositives(seuils, couleurs).map((x, i) => [couleurs[i], null, x]), ...(sansSecondTour ? [[null, "hachures", "pas de 2nd tour : député élu dès le 1er tour"]] : [])];
    el("legende-classes").replaceChildren(
      ...elements.map(([couleur, motif, x]) => {
        const li = document.createElement("li");
        li.append(ctx.pastille(couleur, motif), ` ${x}`);
        return li;
      }),
    );
    el("legende-formule").textContent = echelle === "circonscription" ? "Part des nuances cochées, par circonscription : voix de leurs candidats ÷ exprimés × 100, fichier publié par circonscription. Base du pourcentage : exprimés." : `Part des nuances cochées, par ${NOM_ECHELLE[echelle]} : voix de tous leurs candidats dans les communes ÷ exprimés de ces communes × 100. Base du pourcentage : exprimés.${tour === "dernier" ? ` ${LEGENDE_DERNIER_ECHELLES}` : ""}${tour === "t2" ? ` ${LEGENDE_SECOND}` : ""}`;
    // Candidat choisi : sa part se lit aux communes et aux bureaux ; ici, les nuances (spec 0024)
    const candidat = etatPage.etat.candidat != null ? "Le candidat choisi se lit à l'échelle des communes et des bureaux ; ici, part des nuances cochées. " : "";
    // Règle A.4 (spec 0021) : combien d'entités ont des voix pour ces nuances
    const parts = cochees().length ? ctx.codesEchelle(appariement).filter((c) => !(c in (appariement.hors_region ?? {}))).map((c) => partEntite(c).valeur).filter((v) => v != null) : [];
    const avecVoix = parts.filter((v) => v > 0).length;
    const presence = parts.length && avecVoix < parts.length ? `Des voix pour ${cochees().length > 1 ? "ces nuances" : "cette nuance"} dans ${fmt(avecVoix)} ${avecVoix > 1 ? NOM_ECHELLE_PLURIEL[echelle] : NOM_ECHELLE[echelle]} sur ${fmt(parts.length)}. ` : "";
    el("legende-sens").textContent = cochees().length ? candidat + presence + "Une nuance n'est pas un candidat : ses candidats changent d'une circonscription à l'autre. Plus la couleur est soutenue, plus la part est forte." : "Cochez une ou plusieurs nuances dans l'exploration : rien n'est colorié avant.";
    el("legende-aide").textContent = `Classes propres à cette sélection : chacune réunit environ un cinquième des ${NOM_ECHELLE_PLURIEL[echelle]} qui ont des voix pour ces nuances (0 voix : classe à part). Une valeur égale à un seuil va dans la classe supérieure.`;
  }

  // Tableau des départements et régions en « en tête » ou part de nuances (spec 0021, revue du
  // 24/11/2026) : le seul équivalent textuel de la carte dit la même chose qu'elle
  function adapterTableauEnTete(s) {
    const { echelle, tour, indicateur } = etatPage.etat;
    const nuances = indicateur === "part_liste";
    const quoi = nuances ? `Part ${cochees().length > 1 ? "cumulée des nuances" : "de la nuance"} ${cochees().map((n) => libellesNuances()[n] ?? n).join(", ") || "(aucune cochée)"}` : legi() ? "Nuance en tête" : ctx.europeennes() ? "Liste en tête" : "Candidat en tête";
    const au = { t1: "au 1er tour", t2: "au 2nd tour", dernier: "au dernier tour (tour décisif de chaque circonscription)" }[tour] ?? "";
    s.entetes[2] = nuances ? "Part (% des exprimés)" : `${quoi} (% des exprimés)`;
    s.caption = `${quoi} ${au}, par ${NOM_ECHELLE[echelle]} : somme des voix des communes`;
    for (const l of s.lignes) {
      const v = enregistrement(l.code);
      if (!v) {
        // Législatives, 2nd tour : une entité sans 2nd tour n'est pas écrite (Wallis-et-Futuna)
        if (legi() && tour === "t2" && !l.etatTexte) l.etatTexte = "pas de 2nd tour";
        continue; // sans résultat : texte d'état de la structure
      }
      // Voix par nuance : communes comptées et exprimés de leur base (dernier tour : tours mêlés,
      // ni inscrits ni votants)
      if (v.communes_comptees != null) l.communesTexte = fmt(v.communes_comptees);
      if (legi()) l.effectifs = `${fmt(exprimesDe(v))} exprimés`;
      if (nuances) {
        const p = partEntite(l.code);
        l.valeur = p.valeur;
        l.valeurTexte = p.valeur == null ? "—" : `${p.valeur.toFixed(1).replace(".", ",")} % (${fmt(p.voix)} voix)`;
        continue;
      }
      const c = contenuEnTete(l.code);
      l.valeur = c.enTete?.part ?? null;
      l.valeurTexte = c.enTete ? `${c.enTete.nom}, ${c.enTete.part.toFixed(1).replace(".", ",")} %` : c.barres.length ? "égalité de voix en tête" : "—";
    }
  }

  function legendeEnTete() {
    const { echelle, tour } = etatPage.etat;
    const appariement = etatPage.echelles.appariement[echelle];
    if (!appariement) return;
    const candidatures = candidaturesDe(etatPage, tour);
    // Législatives : par catégorie de la nuance, comme les communes ; sinon par candidature
    const categorie = (cle) => etatPage.nuances?.nuances[cle]?.categorie;
    const comptes = new Map();
    for (const code of ctx.codesEchelle(appariement)) {
      const t = teteEntite(voixDe(enregistrement(code)));
      const cle = t.egalite ? "egalite" : !t.cle ? "sans_resultat" : legi() ? categorie(t.cle) : t.cle;
      comptes.set(cle, (comptes.get(cle) ?? 0) + 1);
    }
    const unite = NOM_ECHELLE[echelle];
    const nombre = (n) => `${fmt(n)} ${n > 1 ? NOM_ECHELLE_PLURIEL[echelle] : unite}`;
    const lignes = legi()
      ? Object.entries(etatPage.nuances.categories).filter(([cle]) => comptes.get(cle)).map(([cle, c]) => [paletteCategories()[cle], null, `${c.libelle} (${nombre(comptes.get(cle))})`])
      : Object.entries(candidatures).filter(([cle]) => comptes.get(cle)).sort((a, b) => comptes.get(b[0]) - comptes.get(a[0])).map(([cle, c]) => [c.couleur, null, `${c.nom} (${nombre(comptes.get(cle))})`]);
    if (comptes.get("egalite")) lignes.push([null, "hachures", `Égalité de voix en tête (${nombre(comptes.get("egalite"))})`]);
    if (comptes.get("sans_resultat")) lignes.push([null, "hachures", `Aucun résultat (${nombre(comptes.get("sans_resultat"))})`]);
    el("legende-classes").replaceChildren(
      ...lignes.map(([couleur, motif, texte]) => {
        const li = document.createElement("li");
        li.append(ctx.pastille(couleur, motif), ` ${texte}`);
        return li;
      }),
    );
    const qui = legi() ? "Nuance qui a le plus de voix, tous ses candidats additionnés" : ctx.europeennes() ? "Liste qui a le plus de voix" : "Candidat qui a le plus de voix";
    el("legende-formule").textContent = `${qui}, par ${unite} : somme des voix des communes (base : exprimés).${legi() && tour === "dernier" ? ` ${LEGENDE_DERNIER_ECHELLES}` : ""}${legi() && tour === "t2" ? ` ${LEGENDE_SECOND}` : ""}`;
    el("legende-sens").textContent = legi() ? "La couleur dit la catégorie de la nuance, pas l'écart de voix. Une nuance n'est pas un candidat : ses candidats ne sont pas les mêmes d'une circonscription à l'autre." : "La couleur dit qui est en tête, pas l'écart de voix.";
    el("legende-aide").textContent = `Entre parenthèses : nombre de ${NOM_ECHELLE_PLURIEL[echelle]}, pas des voix.`;
  }

  return { legende: afficherLegendeEchelle, entite: entiteAffichee, selection: afficherSelectionEntite, tableau: afficherTableauEntites, couleurTete, infobulleCirconscription, mesureNuances, contenuEnTete };
}
