// Fiche d'une commune dans le panneau de la carte (spec 0025) : présidentielles et européennes,
// législatives et municipales, composées par presentation_resultats.js comme toutes les échelles.
// Chargé au premier choix d'une commune (hors première vue) ; carte.js passe ses outils.
import * as m from "./presentation_resultats.js?v=19eeb3ff99";
import { couleurPartNuances } from "./carte_en_tete.js?v=19eeb3ff99";

// Réponse arrivée après un autre choix (commune, tour, mesure, élection) : ignorée
const empreinte = (etatPage) => m.empreinteChoix(etatPage.entree, etatPage.etat);

// Zones de la page dans l'ordre des blocs : titre, participation, mesure de la carte, rangées
const zonesFiche = (el) => ({ titre: el("titre-resultats"), participation: el("fiche-participation"), mesure: el("selection-indicateur"), lignes: el("fiche-lignes") });
// Couleur de la catégorie politique d'une nuance (sans nuance : gris)
const couleurNuance = (etatPage, nuance) => {
  const palette = paletteCategories();
  return palette[etatPage.nuances?.nuances?.[nuance]?.categorie] ?? palette.sans_nuance;
};
const partDe = (v, cle) => (v?.voix?.[cle] == null || !v.exprimes ? null : (v.voix[cle] * 100) / v.exprimes);
const echouer = (erreur) => (console.error(erreur), null);

// Commune d'une présidentielle ou des européennes : face à son département (somme des communes du
// fichier communal, ADR 0006) ; candidatures cochées en gras, part cumulée de plusieurs en tête
export async function ficheCommuneCandidats({ etatPage, el, majuscule, nomTour, nomCandidat, teinteCandidat, mesure, couleurCumul }, code, resultat, tour, dep) {
  const demande = empreinte(etatPage);
  const ref = m.referenceDistincte(resultat, await m.totauxReference(etatPage.entree.id, tour, "departement", dep).catch(echouer));
  if (empreinte(etatPage) !== demande || etatPage.etat.commune !== code) return;
  const nomRef = ref ? m.REFERENCES.departement : null;
  const choisis = mesure().indicateur === "part_candidat" ? panneaux(mesure()) : [];
  const details = (v) => choisis.map((n) => ({ numero: n, nom: nomCandidat(tour, n), couleur: teinteCandidat(tour, n), voix: v?.voix?.[n] ?? null }));
  const cotes = [{ nom: "Commune", exprimes: resultat.exprimes, details: details(resultat) }, ...(ref ? [{ nom: majuscule(nomRef), exprimes: ref.exprimes, details: details(ref) }] : [])];
  m.remplirFiche(zonesFiche(el), {
    titre: `Résultats de la commune${etatPage.entree.tours.length > 1 ? `, ${nomTour(tour)}` : ""}`,
    choix: "commune",
    sansMesure: mesure().indicateur === "participation",
    participation: m.structureParticipation({ echelon: "commune", valeurs: resultat, reference: ref && { nom: nomRef, valeurs: ref } }),
    mesure: choisis.length > 1 ? m.structureCumul({ titre: `Part cumulée de ${choisis.map((n) => nomCandidat(tour, n)).join(", ")}`, couleur: couleurCumul, cotes }) : null,
    lignes: m.structureLignes({
      titre: `${nomSelecteurCandidat(etatPage.entree)}s`,
      choix: "commune",
      reference: nomRef,
      lignes: (etatPage.candidats[tour] ?? []).map((c) => ({ nom: nomCandidat(tour, c.no_panneau), numero: c.no_panneau, teinte: teinteCandidat(tour, c.no_panneau), choix: partDe(resultat, c.no_panneau), reference: partDe(ref, c.no_panneau), voix: resultat?.voix?.[c.no_panneau], voixReference: ref?.voix?.[c.no_panneau], mesure: choisis.includes(c.no_panneau) })),
    }),
  });
}

// Commune des législatives ou des municipales, au tour retenu (p.tour). Législatives : face à sa
// circonscription quand elle n'en a qu'une (fichier publié par circonscription), chaque candidat
// nommé avec sa nuance ; commune partagée : sans référence, dit. Municipales : participation face
// au département ; les listes n'existent que dans la commune, sans référence.
export async function ficheCommuneListes({ etatPage, el, fmt, mots, nomTour }, code, commune, p, dep) {
  const tour = p.tour;
  const valeurs = tour ? commune[tour] : null;
  if (!valeurs) return m.viderFiche(zonesFiche(el));
  const id = etatPage.entree.id;
  const legi = id.endsWith("_legi");
  const demande = empreinte(etatPage);
  const circ = legi ? await m.circonscriptionDeCommune(id, tour, commune.circonscriptions).catch(echouer) : null;
  const dep_ = legi ? null : m.referenceDistincte(valeurs, await m.totauxReference(id, tour, "departement", dep).catch(echouer));
  if (empreinte(etatPage) !== demande || etatPage.etat.commune !== code) return;
  const refParticipation = legi ? circ && { nom: m.REFERENCES.circonscription, valeurs: circ.valeurs } : dep_ && { nom: m.nomReference("departement", { election: id, tour }), valeurs: dep_ };
  const listes = commune.listes?.[tour] ?? [];
  const part = (voix, exprimes) => (voix == null || !exprimes ? null : (voix * 100) / exprimes);
  const libelle = (n) => (n ? `${etatPage.nuances?.nuances?.[n]?.libelle ?? n} (${n})` : mots("sans nuance attribuée"));
  // Absence de référence dite sous la participation, là où elle manque (audit UX, E3)
  const sansReference = [];
  const nbCirc = commune.circonscriptions?.length ?? 0;
  if (legi && !circ && nbCirc > 1) sansReference.push(`Commune partagée entre ${fmt(nbCirc)} circonscriptions : chaque partie a ses propres candidats, aucune circonscription de référence.`);
  else if (legi && !circ) sansReference.push(`Pas de chiffres de la circonscription à ce tour${tour === "t2" ? " (député élu dès le 1er tour)" : ""} : aucune référence.`);
  else if (!legi) sansReference.push("Les listes n'existent que dans la commune : elles n'ont pas de référence.");
  // Candidat de la circonscription : même nom et même nuance (son numéro de panneau, comme au bureau)
  // Le fichier communal réunit parfois les candidats d'une même nuance (« A ; B ») : la référence
  // est alors la part de ces candidats dans la circonscription (revue des données, M2)
  const candidatCirc = (nom, nuance) => circ?.valeurs.candidats.find((c) => c[1] === nom && c[2] === nuance);
  const memeNuance = (nuance) => circ?.valeurs.candidats.filter((c) => c[2] === nuance) ?? [];
  const cochees = legi && etatPage.etat.indicateur === "part_liste" && etatPage.etat.candidat == null ? (etatPage.etat.nuances ?? []) : [];
  // Candidat choisi (législatives, spec 0024) : sa rangée en gras, dans sa circonscription
  const candidatChoisi = legi && etatPage.etat.indicateur === "part_liste" && etatPage.etat.candidat != null && (!etatPage.etat.circonscription || etatPage.etat.circonscription === circ?.code) ? etatPage.etat.candidat : null;
  const voixNuance = (lignes, n, i) => lignes.filter((l) => l[2] === n).reduce((s, l) => s + l[i], 0);
  const cotes = [{ nom: "Commune", exprimes: valeurs.exprimes, details: cochees.map((n) => ({ numero: null, nom: libelle(n), couleur: couleurNuance(etatPage, n), voix: voixNuance(listes, n, 3) })) }];
  if (circ) cotes.push({ nom: "Circonscription entière", exprimes: circ.valeurs.exprimes, details: cochees.map((n) => ({ numero: null, nom: libelle(n), couleur: couleurNuance(etatPage, n), voix: voixNuance(circ.valeurs.candidats, n, 3) })) });
  // Voix : dernier champ (2nd tour des municipales : tête de liste avant les voix, export_f4)
  const lignes = listes.map(([panneau, nom, nuance, ...reste]) => {
    const voix = reste.at(-1);
    const c = legi ? candidatCirc(nom, nuance) : null;
    return {
      nom: mots(nom),
      sousNom: legi ? `${libelle(nuance)}${!c && memeNuance(nuance).length > 1 ? `, ${memeNuance(nuance).length} candidats réunis par le fichier communal` : ""}` : null,
      numero: legi ? (c?.[0] ?? null) : panneau,
      teinte: couleurNuance(etatPage, nuance),
      choix: part(voix, valeurs.exprimes),
      reference: c ? part(c[3], circ.valeurs.exprimes) : memeNuance(nuance).length ? part(memeNuance(nuance).reduce((n, x) => n + x[3], 0), circ.valeurs.exprimes) : null,
      voix,
      voixReference: c ? c[3] : memeNuance(nuance).length ? memeNuance(nuance).reduce((n, x) => n + x[3], 0) : null,
      mesure: cochees.includes(nuance) || (candidatChoisi != null && c?.[0] === candidatChoisi) || (!legi && etatPage.etat.indicateur === "part_liste" && (etatPage.etat.candidat === panneau || (etatPage.etat.ajouts ?? []).includes(panneau))),
      garder: true,
    };
  });
  m.remplirFiche(zonesFiche(el), {
    titre: `Résultats de la commune, ${nomTour(tour)}`,
    choix: "commune",
    sansMesure: etatPage.etat.indicateur === "participation",
    participation: m.structureParticipation({ echelon: "commune", valeurs, reference: refParticipation, notes: legi ? sansReference : [] }),
    mesure: cochees.length > 1 ? m.structureCumul({ ...m.titreNuancesCochees(cochees.map((n) => etatPage.nuances?.nuances?.[n]?.libelle ?? n)), couleur: couleurPartNuances({ nuances: cochees, categories: Object.fromEntries(Object.entries(etatPage.nuances?.nuances ?? {}).map(([k, v]) => [k, v.categorie])) }), cotes }) : null,
    lignes: m.structureLignes({ titre: legi ? "Candidats" : "Listes", choix: "commune", reference: legi && circ ? m.REFERENCES.circonscription : null, lignes, unite: legi ? "candidats" : "listes" }),
    notes: legi ? [] : sansReference,
  });
}
