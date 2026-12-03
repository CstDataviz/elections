// F5 : mesure « Comparer deux élections » (spec 0010, 0014, 0015 ; ADR 0007), chargée à la demande
// après carte_f5.js ; participation lue dans data/f5/<paire>/, jamais recalculée.

import { carreCouleur } from "./resultat_carte.js?v=a98af946ce";
import { barreGroupes, couleurCandidat, couleurCategorie, rampesDe } from "./couleurs_selection.js?v=a98af946ce";
import { infobulleCommune } from "./resume_selections.js?v=a98af946ce";

const FICHIERS = ["communes", "groupes", "etats", "departements", "regions", "classes"];
// Motifs disponibles sur la carte (carte.js) pour les états hors classes
const MOTIF_CARTE = { sans_selection: "hachures", sans_nuance: "hachures", absente: "hachures", sans_resultat: "hachures", non_traitee: "points", non_traitee_seule: "points", pas_de_2nd_tour: "points", aucun_votant_publie: "egalite", chiffres_incoherents: "egalite" };
const PARIS = "75056";
const ETATS = Object.fromEntries([...listeEtatsEcart(), ...ETATS_SELECTION].map((x) => [x.etat, x]));

export function installer(ctx) {
  const { etatPage } = ctx;
  const paires = new Map(); // dossier -> fichiers de la paire, téléchargés une fois
  let p = null; // paire affichée : fichiers, côtés, correspondance code -> groupe

  function nomElection(id, tour) {
    const entree = etatPage.catalogue.elections.find((e) => e.id === id);
    return entree.tours.length > 1 ? `${entree.libelle}, ${tour === "t2" ? "2nd" : "1er"} tour` : entree.libelle;
  }
  const echelle = () => etatPage.etat.echelle ?? "commune";
  const entites = () => p.fichiers[echelle() === "region" ? "regions" : "departements"];
  // Paliers déplacés à la molette (décision du propriétaire du 06/11/2026, audit global D1) : par
  // paire, échelle et mode, pour la visite ; les classes calculées restent la référence
  const seuilsCalcules = () => (enSelection() ? SEUILS_SELECTION : p.fichiers.classes[echelle()]);
  const persos = new Map();
  const cle = () => JSON.stringify([etatPage.etat.election, etatPage.etat.tour, etatPage.etat.comparer, etatPage.etat.tour_comparer, echelle(), enSelection()]);
  const seuils = () => persos.get(cle()) ?? seuilsCalcules();
  const paliers = {
    modifiables: () => Boolean(p) && finie === preparations, // aucune paire en cours de chargement
    seuils,
    calcules: seuilsCalcules,
    unite: () => "points",
    appliquer: (s) => (s ? persos.set(cle(), s) : persos.delete(cle())),
  };

  // Même élection (spec 0015) : à l'échelle de la commune seulement
  function offerte(etat, comparer, tour) {
    const c = trouverComparaison(etatPage.catalogue, etat.election, etat.tour, comparer, tour);
    return c && (!c.meme || echelle() === "commune") ? c : null;
  }

  let vu = null; // élection et tour de la dernière préparation
  let preparations = 0; // une préparation plus récente l'emporte : `p` n'est remplacé qu'à la fin
  let finie = 0; // dernière préparation terminée : paliers modifiables seulement sur la paire affichée
  async function preparer(etat) {
    const numero = ++preparations;
    try {
      return await preparerPaire(etat, numero);
    } finally {
      if (numero === preparations) finie = numero;
    }
  }
  async function preparerPaire(etat, numero) {
    const catalogue = etatPage.catalogue;
    // Autre tour : autres candidats sous les mêmes numéros, cases retirées (pas les nuances)
    const memeAvant = etat.comparer === etat.election;
    const nuances = parNuance(etat.election);
    if (!nuances && Array.isArray(etat.selection) && vu?.e === etat.election && vu.t !== etat.tour && (etat.selection.length || (memeAvant && etat.selection_comparer?.length))) {
      Object.assign(etat, { selection: [] }, memeAvant && { selection_comparer: [] });
      etatPage.annonceF5 = "Autre tour, autres candidatures : les cases cochées sont retirées.";
    }
    vu = { e: etat.election, t: etat.tour };
    // Même élection, autre tour : gardée si offerte
    if (memeAvant && etat.tour_comparer !== etat.tour && offerte(etat, etat.election, etat.tour)) Object.assign(etat, { tour_comparer: etat.tour }, !nuances && { selection: [], selection_comparer: [] });
    if (!offerte(etat, etat.comparer, etat.tour_comparer)) {
      // Première comparaison offerte pour l'élection et le tour affichés
      const choix = choixComparer(catalogue, etat.election).find((x) => offerte(etat, x.election, x.tour));
      if (!choix) {
        const tour = ["t1", "t2"].find((t) => choixComparer(catalogue, etat.election).some((x) => offerte({ ...etat, tour: t }, x.election, x.tour)));
        if (!tour || tour === etat.tour) throw new Error(`Aucune comparaison pour ${etat.election} ${etat.tour}`);
        etatPage.annonceF5 = "Pas de comparaison à ce tour : la carte compare l'autre tour.";
        return preparerPaire(Object.assign(etat, { tour }), numero);
      }
      if (etat.comparer) etatPage.annonceF5 = `Cette comparaison n'est pas offerte ${trouverComparaison(catalogue, etat.election, etat.tour, etat.comparer, etat.tour_comparer) ? "à cette échelle" : "pour ce tour"} : la carte compare avec ${choix.libelle}.${Array.isArray(etat.selection) && (etat.selection.length || etat.selection_comparer?.length) ? " Les candidatures cochées sont retirées : un même numéro désigne une autre candidature." : ""}`;
      Object.assign(etat, { comparer: choix.election, tour_comparer: choix.tour }, Array.isArray(etat.selection) ? { selection: [], selection_comparer: [] } : {});
    }
    const paire = trouverComparaison(catalogue, etat.election, etat.tour, etat.comparer, etat.tour_comparer);
    if (paire.meme) {
      // A et B de l'élection affichée, sans fichier de paire ; `valeurs` à 0 : codes comparables
      await ctx.assurerCommunes();
      const participation = await lire(`${etat.election}/${etat.tour}/participation.json`);
      if (!Array.isArray(etat.selection)) Object.assign(etat, { selection: [], selection_comparer: [] });
      const vides = { groupes: {}, par_code: {} };
      // Sans exprimé ou non traitée (Polynésie) : dit, jamais « sans résultat »
      const etats = Object.fromEntries(Object.entries(participation).filter(([, v]) => !v[2]).map(([c]) => [c, { etat: "sans_exprime" }]));
      for (const c of etatPage.appariement?.non_traitees?.liste ?? []) etats[c] = { etat: "non_traitee_seule" };
      if (etat.tour === "t2") for (const c in await lire(`${etat.election}/t1/participation.json`)) if (!participation[c]) etats[c] ??= { etat: "pas_de_2nd_tour" };
      const q = { paire, fichiers: { groupes: vides, etats: {}, communes: {} }, groupeDe: {}, etats, valeurs: Object.fromEntries(Object.keys(participation).filter((c) => !etats[c]).map((c) => [c, 0])), noms: { recente: "A", ancienne: "B" } };
      q.selection = await preparerSelection(etat, q);
      if (numero === preparations) p = q;
      return;
    }
    if (!paires.has(paire.dossier)) {
      const contenus = await Promise.all(FICHIERS.map((f) => chargerJson(`data/${paire.dossier}/${f}.json`)));
      paires.set(paire.dossier, Object.fromEntries(FICHIERS.map((f, i) => [f, contenus[i]])));
    }
    await (echelle() === "commune" ? ctx.assurerCommunes() : ctx.chargerAppariement());
    const fichiers = paires.get(paire.dossier);
    // Contours de l'élection affichée : un code de l'ancienne mène à son groupe
    const recente = paire.recente === etat.election;
    const groupeDe = { ...fichiers.groupes.par_code };
    if (!recente) {
      for (const [id, g] of Object.entries(fichiers.groupes.groupes)) for (const code of g.ancienne) groupeDe[code] = id;
    }
    const etats = {};
    for (const [etatGroupe, liste] of Object.entries(fichiers.etats)) for (const x of liste) etats[x.groupe] = { ...x, etat: etatGroupe };
    const q = { paire, fichiers, groupeDe, etats, valeurs: valeursEcart(fichiers.communes), noms: { recente: nomElection(paire.recente, paire.tour_recente), ancienne: nomElection(paire.ancienne, paire.tour_ancienne) } };
    if (enSelection()) q.selection = await preparerSelection(etat, q);
    else if (Array.isArray(etat.selection)) etatPage.annonceF5 = `${etatPage.annonceF5 ?? ""} La part d'une sélection se compare à l'échelle de la commune : la carte montre la participation.`.trim();
    if (numero === preparations) p = q;
  }

  // --- Deux sélections (spec 0014) : parts calculées ici, sur les groupes de F5 ---
  const enSelection = () => Array.isArray(etatPage.etat.selection) && echelle() === "commune";
  const fichiersLus = new Map(); // chemin sous data/f3/ -> promesse du contenu
  // `absentVide` : nuance sans voix, pas de fichier
  function lire(chemin, absentVide = false) {
    if (!fichiersLus.has(chemin)) {
      const promesse = absentVide ? fetch(`data/f3/${chemin}`).then((r) => (r.status === 404 ? {} : r.ok ? r.json() : Promise.reject(new Error(`${chemin} : ${r.status}`)))) : chargerJson(`data/f3/${chemin}`);
      promesse.catch(() => fichiersLus.delete(chemin));
      fichiersLus.set(chemin, promesse);
    }
    return fichiersLus.get(chemin);
  }
  // Sélection par nuance (municipales) : déclarée par le catalogue
  const parNuance = (id) => etatPage.catalogue.elections.find((e) => e.id === id).selection === "nuance";
  async function candidatures(id, tour) {
    if (parNuance(id)) return Object.entries((await lire(`${id}/nuances.json`)).nuances).map(([cle, x]) => ({ cle, libelle: `${x.libelle} (${cle})`, couleur: couleurCategorie(x.categorie), categorie: x.categorie, nuance: cle }));
    const candidats = await lire(`${id}/candidats.json`);
    const couleur = couleurCandidat(candidats, etatPage.catalogue.elections.find((e) => e.id === id).teintes);
    return candidats[tour].map((x) => ({ cle: String(x.no_panneau), libelle: x.libelle_abrege ?? `${x.prenom} ${x.nom}`, couleur: couleur(x), numero: x.no_panneau, categorie: x.categorie, nuance: x.nuance }));
  }
  async function coteSelection(id, tour, cles) {
    const nuance = parNuance(id);
    const [participation, sansNuance, incoherentes, ...voix] = await Promise.all([lire(`${id}/${tour}/participation.json`), nuance ? lire(`${id}/${tour}/sans_nuance.json`) : [], nuance ? lire(`${id}/${tour}/voix_exprimes.json`) : {}, ...cles.map((k) => (nuance ? lire(`${id}/${tour}/nuance-${k}.json`, true) : lire(`${id}/${tour}/candidat-${k}.json`)))]);
    return { participation, voix, sansNuance: new Set(sansNuance), incoherentes };
  }
  // Clés inconnues retirées de l'état et annoncées, jamais devinées
  async function preparerSelection(etat, q) {
    const { paire } = q;
    const affichee = paire.recente === etat.election ? "recente" : "ancienne";
    const autre = affichee === "recente" ? "ancienne" : "recente";
    const tours = { recente: paire.tour_recente, ancienne: paire.tour_ancienne };
    const ids = { recente: paire.recente, ancienne: paire.ancienne };
    const listes = { recente: await candidatures(ids.recente, tours.recente), ancienne: await candidatures(ids.ancienne, tours.ancienne) };
    const valides = (c, cles) => (cles ?? []).filter((k) => listes[c].some((x) => x.cle === k));
    const cles = { [affichee]: valides(affichee, etat.selection), [autre]: valides(autre, etat.selection_comparer) };
    if (cles[affichee].length !== etat.selection.length || cles[autre].length !== (etat.selection_comparer ?? []).length) {
      etatPage.annonceF5 = "Des candidatures de la sélection n'existent pas pour ces élections ou ces tours : elles sont retirées.";
    }
    Object.assign(etat, { selection: cles[affichee], selection_comparer: cles[autre] });
    const [r, a] = await Promise.all([coteSelection(ids.recente, tours.recente, cles.recente), coteSelection(ids.ancienne, tours.ancienne, cles.ancienne)]);
    const s = { listes, cles, affichee, complete: cles.recente.length > 0 && cles.ancienne.length > 0, parts: {}, valeurs: {}, sansNuance: new Set(), sansVoix: new Set(), incoherentes: { recente: r.incoherentes, ancienne: a.incoherentes }, cotes: { recente: r, ancienne: a } };
    // Communes comparables par nuance : toutes leurs listes ont une nuance
    s.comparables = [r, a].map((c) => (c.sansNuance.size ? Object.keys(c.participation).filter((code) => !c.sansNuance.has(code)).length : null)).find((n) => n != null) ?? null;
    if (s.complete) {
      for (const [id, valeur] of Object.entries(q.valeurs)) {
        if (valeur == null) continue; // groupe non comparable (états de F5)
        const g = q.fichiers.groupes.groupes[id] ?? { recente: [id], ancienne: [id] };
        if (g.recente.some((c) => r.sansNuance.has(c)) || g.ancienne.some((c) => a.sansNuance.has(c))) {
          s.sansNuance.add(id);
          continue;
        }
        const parts = { recente: partSelection(r, g.recente), ancienne: partSelection(a, g.ancienne) };
        s.parts[id] = parts;
        // Aucune voix de part et d'autre : rien à comparer, pas un écart nul
        if (parts.recente.voix === 0 && parts.ancienne.voix === 0) {
          s.sansVoix.add(id);
          continue;
        }
        s.valeurs[id] = ecartSelection(parts.recente, parts.ancienne);
      }
    }
    return s;
  }
  const rampes = () => (enSelection() && p?.selection?.complete ? rampesDe(p.selection) : undefined);
  etatPage.rampesSelection = rampes;
  etatPage.seuilsSelection = seuils; // les bureaux suivent les paliers de la légende
  const nomsSelection = (c) => p.selection.cles[c].map((k) => p.selection.listes[c].find((x) => x.cle === k).libelle).join(" + ");
  const textePart = (x) => (x.part == null ? "—" : `${x.part.toFixed(1).replace(".", ",")} % (${fmt(x.voix)} voix / ${fmt(x.exprimes)} exprimés)`);

  const groupe = (code) => p.groupeDe[code] ?? code;
  // État d'un code : valeur, groupe, ou état de son groupe
  function etatCode(code) {
    const id = groupe(code);
    if (enSelection()) {
      const s = p.selection;
      if (!s?.complete) return { id, etat: "sans_selection", valeur: null };
      if (s.sansNuance.has(id)) return { id, etat: "sans_nuance", valeur: null };
      if (s.sansVoix.has(id)) return { id, etat: "sans_voix", valeur: null };
      if (s.valeurs[id] != null) return { id, etat: p.fichiers.groupes.groupes[id] ? "groupe" : "valeur", valeur: s.valeurs[id] };
      return { id, etat: p.etats[id]?.etat ?? "sans_resultat", valeur: null };
    }
    if (p.valeurs[id] != null) return { id, etat: p.fichiers.groupes.groupes[id] ? "groupe" : "valeur", valeur: p.valeurs[id] };
    return { id, etat: p.etats[id]?.etat ?? "sans_resultat", valeur: null };
  }
  const commun = (code) => entites()[code]?.commun;
  const valeurEntite = (code) => (commun(code) ? ecartParticipation(commun(code)) : null);
  const codesAffiches = () => (echelle() === "commune" ? ctx.codesContours(null) : ctx.codesEchelle(etatPage.echelles.appariement[echelle()]));
  // Entité sans commune comparable : état commun de ses groupes exclus
  function etatEntite(code) {
    if (valeurEntite(code) != null) return "valeur";
    const etats = new Set((entites()[code]?.exclus.groupes ?? []).map((g) => p.etats[g]?.etat));
    return etats.size === 1 ? [...etats][0] : "absente";
  }
  const etatAffiche = (code) => (echelle() === "commune" ? etatCode(code) : { id: code, etat: etatEntite(code), valeur: valeurEntite(code) });
  const nomCode = (code) => p.index?.parCode.get(code)?.libelle;

  function colorer(source, codes = codesAffiches()) {
    const couleurs = couleursEcart(seuils(), rampes());
    for (const code of codes) {
      const e = etatAffiche(code);
      const couleur = e.valeur == null ? null : couleurs[classeEcart(e.valeur, seuils())];
      ctx.carte().setFeatureState({ source, id: code }, { couleur, motif: couleur ? null : MOTIF_CARTE[e.etat] ?? "hachures", valeur: couleur ? e.valeur : null }); // valeur : export en relief (spec 0018)
    }
    etatPage.colorees.add(source);
  }

  const meme = () => Boolean(p?.paire.meme);
  const libelle = () => (meme() ? `écart de part A − B, ${nomElection(p.paire.recente, p.paire.tour_recente)}` : enSelection() ? `écart de part de la sélection ${p.noms.recente} − ${p.noms.ancienne}` : `écart de participation ${p.noms.recente} − ${p.noms.ancienne}`);
  const cote = (v, nom) => ({ libelle: nom, inscrits: v[0], votants: v[1] });
  function texteValeur(r, a) {
    return texteInfobulleEcart({ recente: cote(r, p.noms.recente), ancienne: cote(a, p.noms.ancienne) });
  }
  function texteEtat(id) {
    const e = p.etats[id];
    const election = e?.election ? ` (${etatPage.catalogue.elections.find((x) => x.id === e.election)?.libelle ?? e.election})` : "";
    return `${ctx.majuscule(ETATS[e?.etat ?? "sans_resultat"].libelle)}${election} : aucun écart calculé.`;
  }
  function textes(code) {
    if (echelle() !== "commune") {
      const e = entites()[code];
      const n = e?.exclus.groupes.length ?? 0;
      const noms = e?.exclus.groupes.slice(0, 5).map((g) => (nomCode(g) ? `${nomCode(g)} (${g})` : g));
      const exclus = n ? `Communes ou groupes non comparés (${fmt(n)}) : ${noms.join(", ")}${n > 5 ? `, et ${fmt(n - 5)} autres` : ""}.` : "";
      const cotes = (c) => `${p.noms[c]}, ${e.complet[c][0] ? `${fmt(e.complet[c][0])} inscrits et ${fmt(e.complet[c][1])} votants` : "aucun résultat retenu"}`;
      const complet = e ? `Pour mémoire, somme de toutes les communes, comparées ou non, chiffres tels que publiés : ${cotes("recente")} ; ${cotes("ancienne")}.` : "";
      if (valeurEntite(code) == null) return [ctx.nomEntite(code), `${ctx.majuscule(ETATS[etatEntite(code)].libelle)} : aucun écart calculé.`, exclus, complet].filter(Boolean);
      return [ctx.nomEntite(code), `${texteValeur(e.commun.recente, e.commun.ancienne)}.`, "Somme des communes comparables des deux côtés.", exclus, complet].filter(Boolean);
    }
    const { id, etat } = etatCode(code);
    const nom = ctx.nomCommune(code) ?? code;
    if (enSelection() && etat === "sans_selection") return [nom, "Cochez au moins une candidature de chaque côté dans l'exploration."];
    if (enSelection() && etat === "sans_nuance") return [nom, "Une liste sans nuance dans cette commune ou son groupe (municipales) : la sélection par nuance n'y est pas comparable."];
    if (enSelection() && etat === "sans_voix") return [nom, "Aucune voix pour l'une ni pour l'autre sélection dans cette commune : rien à comparer."];
    if (etat !== "valeur" && etat !== "groupe") return [nom, texteEtat(id)];
    if (enSelection()) {
      const x = p.selection.parts[id];
      const lignes = [nom, `Écart de part de la sélection : ${formaterEcart(p.selection.valeurs[id])} (base : exprimés ${meme() ? "de la commune, A moins B" : "de chaque élection"} ; écart calculé avant arrondi des parts).`, `${p.noms.recente} (${nomsSelection("recente")}) : ${textePart(x.recente)}.`, `${p.noms.ancienne} (${nomsSelection("ancienne")}) : ${textePart(x.ancienne)}.`];
      const g = p.fichiers.groupes.groupes[id];
      for (const c of ["recente", "ancienne"]) {
        for (const code of g?.[c] ?? [id]) {
          const v = p.selection.incoherentes[c][code];
          if (v) lignes.push(`${p.noms[c]} : la source publie ${fmt(v[0])} voix pour ${fmt(v[1])} exprimés à ${code} ; chiffres affichés tels quels.`);
        }
      }
      if (id === PARIS && p.paire.ancienne === "2022_pres") lignes.push("En 2022, le vote par correspondance des détenus de toute la France (13 673 inscrits) est compté à Paris.");
      const libelles = (codes, f) => Object.fromEntries(codes.map((c) => [c, f(c)]));
      if (g) lignes.push(contenuPanneauGroupe({ id, codes: g, libelles: { recente: libelles(g.recente, ctx.nomCommune), ancienne: libelles(g.ancienne, nomCode) }, elections: p.noms }));
      if (Math.min(x.recente.exprimes, x.ancienne.exprimes) < 50) lignes.push("Moins de 50 exprimés : écart peu significatif.");
      return lignes;
    }
    const [ir, vr, ia, va] = p.fichiers.communes[id];
    const lignes = [nom, `${texteValeur([ir, vr], [ia, va])}.`];
    const g = p.fichiers.groupes.groupes[id];
    const libelles = (codes, f) => Object.fromEntries(codes.map((c) => [c, f(c)]));
    if (g) lignes.push(contenuPanneauGroupe({ id, codes: g, libelles: { recente: libelles(g.recente, ctx.nomCommune), ancienne: libelles(g.ancienne, nomCode) }, elections: p.noms }));
    if (id === PARIS && p.paire.ancienne === "2022_pres") lignes.push("En 2022, le vote par correspondance des détenus de toute la France (13 673 inscrits) est compté à Paris.");
    if (baseInscritsTresDifferente(ir, ia)) lignes.push("Base d'inscrits très différente entre les deux élections.");
    if (Math.min(ir, ia) < 50) lignes.push("Moins de 50 inscrits : écart peu significatif.");
    return lignes;
  }

  function bloc(code) {
    const id = enSelection() && etatCode(code).id;
    return infobulleCommune(textes(code), p.selection?.valeurs[id] != null && [p, id, rampes()]);
  }

  function legende() {
    const couleurs = couleursEcart(seuils(), rampes());
    // Une ligne par motif, ses états nommés ensemble
    const elements = [];
    for (const e of elementsLegendeEcart(codesAffiches().map((code) => ({ code, ...etatAffiche(code) })), seuils(), couleurs)) {
      const motif = e.etat ? MOTIF_CARTE[e.etat] ?? "hachures" : null;
      const meme = motif && elements.find((x) => x.motif === motif);
      if (meme) Object.assign(meme, { libelle: `${meme.libelle} ; ${e.libelle}`, entites: [...meme.entites, ...e.entites] });
      else elements.push({ ...e, motif });
    }
    const unite = meme() ? "commune" : echelle() === "commune" ? "commune ou groupe de communes de même territoire" : NOM_ECHELLE[echelle()];
    el("legende-formule").textContent = enSelection()
      ? `${ctx.majuscule(libelle())}, par ${unite} : part de la sélection ${p.noms.recente} moins part de la sélection ${p.noms.ancienne} ; chaque part : voix des candidatures cochées ÷ exprimés de l'élection × 100. Base : exprimés ; unité : points de pourcentage.`
      : `${ctx.majuscule(libelle())}, par ${unite} : participation (${p.noms.recente}) moins participation (${p.noms.ancienne}). Base : inscrits ; unité : points de pourcentage.`;
    el("legende-classes").replaceChildren(
      ...elements.map((e) => {
        const li = document.createElement("li");
        li.append(ctx.pastille(e.couleur, e.motif), ` ${e.libelle} (${fmt(e.entites.length)})`);
        return li;
      }),
    );
    const sens = meme() ? ["A pèse plus que B", "B pèse plus", "Orange : A pèse moins que B ; bleu : plus."] : ["elle pèse plus à l'élection la plus récente", "moins", "Orange : la sélection pèse moins à l'élection la plus récente ; bleu : plus."];
    el("legende-sens").textContent = !enSelection() ? "Orange : participation plus faible à l'élection la plus récente ; bleu : plus forte." : rampes() ? `Au-dessus de 0, couleur de la sélection ${p.noms.recente} : ${sens[0]} ; au-dessous, celle de ${p.noms.ancienne} : ${sens[1]}.` : sens[2];
    if (enSelection()) {
      el("legende-aide").textContent = `Sélections choisies par vous : ${p.noms.recente}, ${p.selection.complete ? nomsSelection("recente") : "aucune"} ; ${p.noms.ancienne}, ${p.selection.complete ? nomsSelection("ancienne") : "aucune"}. Une candidature absente d'une commune y compte 0 voix : ${meme() ? "son absence se lit comme un retard" : "l'absence de liste se lit comme une baisse"}. Classes fixes ; une valeur égale à un seuil va dans la classe supérieure.`;
      return;
    }
    el("legende-aide").textContent = `Deux scrutins différents : l'écart reflète d'abord la nature des scrutins. Écart national sur les communes comparables : ${formaterEcart(p.fichiers.classes.ecart_national)}. Classes par quantiles, propres à chaque échelle ; une valeur égale à un seuil va dans la classe supérieure.`;
  }

  async function selection() {
    const code = etatPage.etat.zone ?? etatPage.etat.commune;
    const [, index] = await Promise.all([echelle() === "commune" && ctx.resultatsDepartement("t1", departementDe(code)), ctx.obtenirIndex().catch(() => null)]);
    p.index = index;
    if ((etatPage.etat.zone ?? etatPage.etat.commune) !== code) return; // un autre choix entre-temps
    const [nom, valeur, ...autres] = textes(code);
    el("titre-selection").textContent = nom;
    el("selection-indicateur").textContent = valeur;
    el("selection-participation").textContent = autres.join(" ");
    // Écart calculé : résumé visuel (resume_selections.js) à la place des lignes A et B écrites
    const id = enSelection() && etatCode(code).id;
    if (p.selection?.valeurs[id] != null)
      try {
        const m = await import("./resume_selections.js?v=a98af946ce");
        if ((etatPage.etat.zone ?? etatPage.etat.commune) === code && m.afficherFicheSelections(el("selection-indicateur"), p, id, rampes())) el("selection-participation").textContent = autres.slice(2).join(" ");
      } catch (e) {
        console.error(e);
      }
    el("selection-mentions").replaceChildren();
    el("fiche-panneau").replaceChildren();
    el("fiche-etat").textContent = "";
    el("selection-tous").hidden = true;
    el("selection").hidden = false;
  }

  // La liste « Département » dit le département du tableau, comme hors comparaison (critère 26)
  function listeDepartement(dep) {
    const liste = el("choix-departement");
    if ([...liste.options].some((o) => o.value === dep)) liste.value = dep;
  }

  async function tableau() {
    const table = el("tableau");
    const dep = etatPage.departementTableau;
    el("decompte-zone").hidden = true;
    let groupes;
    if (echelle() === "commune") {
      if (!dep) {
        table.hidden = true;
        el("tableau-aide").hidden = false;
        el("titre-tableau").textContent = "Tableau du département";
        return;
      }
      await ctx.resultatsDepartement("t1", dep); // noms des communes
      if (etatPage.departementTableau !== dep) return;
      const ids = [...new Set(ctx.codesContours(dep).map(groupe))];
      groupes = ids.map((id) => {
        const v = p.fichiers.communes[id];
        const g = p.fichiers.groupes.groupes[id] ?? { recente: [id], ancienne: [id] };
        const e = etatCode(g.recente[0] ?? id);
        return { id, nom: ctx.nomCommune(id) ?? id, etat: e.etat, recente: v ? v.slice(0, 2) : p.etats[id]?.recente ?? null, ancienne: v ? v.slice(2) : p.etats[id]?.ancienne ?? null, codes: g };
      });
    } else {
      groupes = codesAffiches().map((id) => {
        const c = commun(id);
        return { id, nom: ctx.nomEntite(id), etat: etatEntite(id), recente: c?.recente[0] ? c.recente : null, ancienne: c?.ancienne[0] ? c.ancienne : null, codes: { recente: [id], ancienne: [id] } };
      });
    }
    if (enSelection()) return tableauSelection(groupes, dep);
    const lignes = lignesTableauEcart({ groupes });
    ctx.construireEntetes(enteteTableauEcart(p.noms).map((texte) => ({ texte })));
    const corps = table.tBodies[0];
    corps.replaceChildren();
    lignes.forEach((l, i) => {
      const ligne = corps.insertRow();
      ctx.boutonCommune(ligne, l.id, groupes[i].nom, [etatPage.etat.commune, etatPage.etat.zone].includes(l.id));
      for (const texte of [l.participationRecente, l.inscritsRecente, l.participationAncienne, l.inscritsAncienne]) cellule(ligne, texte);
      ctx.celluleValeur(ligne, l.id === PARIS && p.paire.ancienne === "2022_pres" ? `${l.ecart} (en 2022, détenus de toute la France comptés à Paris)` : l.ecart, l.valeur);
    });
    const titre = echelle() === "commune" ? `Tableau : ${etatPage.departements[dep] ?? dep}` : `Tableau des ${NOM_ECHELLE_PLURIEL[echelle()]}`;
    el("titre-tableau").textContent = titre;
    if (echelle() === "commune") listeDepartement(dep);
    el("tableau-titre").textContent = `${ctx.majuscule(libelle())} (${lignes.length} lignes)`;
    table.dataset.departement = echelle() === "commune" ? dep : ctx.sourceEchelle(echelle());
    table.hidden = false;
    el("tableau-aide").hidden = true;
  }

  function tableauSelection(groupes, dep) {
    const table = el("tableau");
    ctx.construireEntetes([meme() ? "Commune" : "Commune ou groupe (codes)", `Part de la sélection, ${p.noms.recente} (% des exprimés)`, `Part de la sélection, ${p.noms.ancienne} (% des exprimés)`, "Écart (points)"].map((texte) => ({ texte })));
    const corps = table.tBodies[0];
    corps.replaceChildren();
    for (const g of groupes) {
      const e = etatCode(g.codes.recente[0] ?? g.id);
      const x = p.selection.parts[g.id];
      const ligne = corps.insertRow();
      ctx.boutonCommune(ligne, g.id, g.nom, etatPage.etat.commune === g.id);
      cellule(ligne, x ? textePart(x.recente) : "—");
      cellule(ligne, x ? textePart(x.ancienne) : "—");
      const etat = [...ETATS_SELECTION, ...listeEtatsEcart()].find((y) => y.etat === e.etat);
      const texte = e.valeur == null ? (etat?.libelle ?? "—") : formaterEcart(e.valeur);
      ctx.celluleValeur(ligne, g.id === PARIS && p.paire.ancienne === "2022_pres" && e.valeur != null ? `${texte} (en 2022, détenus de toute la France comptés à Paris)` : texte, e.valeur);
    }
    el("titre-tableau").textContent = `Tableau : ${etatPage.departements[dep] ?? dep}`;
    listeDepartement(dep);
    el("tableau-titre").textContent = `${ctx.majuscule(libelle())} (${groupes.length} lignes)`;
    table.dataset.departement = dep;
    table.hidden = false;
    el("tableau-aide").hidden = true;
  }

  function limites() {
    el("limites-ecart").hidden = !limitesVisibles(etatPage.etat.indicateur);
    if (meme()) return void (el("limites-ecart").textContent = "Deux sélections de la même élection, au même tour : part de A moins part de B, en points de % des exprimés de chaque commune. Les sélections sont les vôtres ; un écart de parts ne suit aucun électeur. Une candidature absente d'une commune y compte 0 voix ; sans voix de part et d'autre, rien n'est comparé. Municipales : sélection par nuance, seulement dans les communes dont toutes les listes ont une nuance.");
    el("limites-ecart").textContent = phraseLimitesEcart({
      groupes: Object.keys(p.fichiers.groupes.groupes).length,
      sansResultat: Object.values(p.fichiers.etats).reduce((n, liste) => n + liste.length, 0),
      paris: p.paire.ancienne === "2022_pres" && PARIS in p.fichiers.communes,
    });
    if (enSelection()) el("limites-ecart").textContent += ` Part d'une sélection : les candidatures cochées de chaque côté sont additionnées, en % des exprimés de chaque élection ; les sélections sont les vôtres, le site n'affirme aucune équivalence entre elles et un écart de parts ne suit aucun électeur. Une candidature absente d'une commune y compte 0 voix. Municipales : sélection par nuance, seulement dans les communes dont toutes les listes ont une nuance${p.selection?.comparables != null ? ` (${fmt(p.selection.comparables)} communes, les plus peuplées)` : ""}.`;
  }

  // Un tour sans comparaison publiée est grisé
  function choix(tourPermis) {
    const { etat, catalogue } = etatPage;
    const autres = choixComparer(catalogue, etat.election);
    for (const o of el("choix-tour").options) o.disabled = !autres.some((x) => trouverComparaison(catalogue, etat.election, tourPermis({ ...etat, tour: o.value }).tour, x.election, x.tour));
    el("groupe-comparer").hidden = !listeComparerVisible(etat.indicateur);
    const offerts = choixComparer(catalogue, etat.election).filter((x) => offerte(etat, x.election, x.tour));
    el("choix-comparer").replaceChildren(...offerts.map((x) => new Option(x.libelle, `${x.election} ${x.tour}`)));
    el("choix-comparer").value = `${etat.comparer} ${etat.tour_comparer}`;
    choixSelection();
  }

  // Mode et cases à cocher des deux élections, sous « Comparer avec »
  function choixSelection() {
    if (!document.querySelector('link[href="bureaux.css?v=a98af946ce"]')) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "bureaux.css?v=a98af946ce" }));
    let zone = document.getElementById("f5-selection");
    if (!zone) {
      zone = Object.assign(document.createElement("fieldset"), { id: "f5-selection", className: "groupe-solde" });
      el("groupe-comparer").append(zone); // dans le groupe : masquée avec lui hors de la mesure
      zone.addEventListener("change", (e) => {
        const etat = etatPage.etat;
        if (e.target.name === "f5-mode") return ctx.changerMesure({ ...etat, selection: e.target.value === "selection" ? [] : undefined, selection_comparer: e.target.value === "selection" ? [] : undefined }).catch(console.error);
        const coches = (nom) => [...zone.querySelectorAll(`input[name="${nom}"]:checked`)].map((c) => c.value);
        ctx.changerMesure({ ...etat, selection: coches("f5-affichee"), selection_comparer: coches("f5-comparee") }, `Carte : ${libelle()}, sélection mise à jour.`).catch(console.error);
      });
    }
    const etat = etatPage.etat;
    zone.hidden = !listeComparerVisible(etat.indicateur) || echelle() !== "commune";
    if (zone.hidden) return;
    const focus = zone.contains(document.activeElement) ? [document.activeElement.name, document.activeElement.value] : null;
    const ligne = (type, nom, valeur, texte, coche, x = null) => {
      const l = Object.assign(document.createElement("label"), { className: "ligne-choix" });
      const marque = Object.assign(document.createElement("span"), { className: "case" });
      marque.setAttribute("aria-hidden", "true");
      l.append(Object.assign(document.createElement("input"), { type, name: nom, value: valeur, checked: coche }), marque);
      if (x?.couleur) l.append(carreCouleur(x.couleur, x.numero));
      l.append(Object.assign(document.createElement("span"), { className: "nom-choix", textContent: texte }));
      return l;
    };
    const titre = (texte, id) => Object.assign(document.createElement("p"), { className: "titre-groupe", textContent: texte, id });
    const groupeCases = (id, enfants) => {
      const g = Object.assign(document.createElement("div"), { className: "choix-lignes" });
      g.setAttribute("role", "group");
      g.setAttribute("aria-labelledby", id);
      g.append(...enfants);
      return g;
    };
    const mode = enSelection() && Boolean(p?.selection); // sélections préparées (preparer)
    // Même élection : sélections seulement (même participation des deux côtés)
    const contenu = [Object.assign(document.createElement("legend"), { textContent: "Ce qui est comparé" }), ...(meme() ? [] : [ligne("radio", "f5-mode", "participation", "La participation", !mode), ligne("radio", "f5-mode", "selection", "La part d'une sélection de candidatures", mode)])];
    if (mode) {
      const s = p.selection;
      const autre = s.affichee === "recente" ? "ancienne" : "recente";
      for (const [c, nom, idTitre] of [[s.affichee, "f5-affichee", "f5-titre-affichee"], [autre, "f5-comparee", "f5-titre-comparee"]]) {
        const g = groupeCases(idTitre, s.listes[c].map((x) => ligne("checkbox", nom, x.cle, x.libelle, s.cles[c].includes(x.cle), x)));
        contenu.push(titre(`${meme() ? "Sélection " : ""}${p.noms[c]} : additionner`, idTitre), ...[barreGroupes(g, (v) => s.listes[c].find((x) => x.cle === v)), g].filter(Boolean));
      }
      contenu.push(Object.assign(document.createElement("p"), { className: "aide", textContent: "Les deux sélections sont les vôtres : le site n'affirme aucune équivalence entre elles. Un écart de parts ne suit aucun électeur." }));
    }
    zone.replaceChildren(...contenu);
    if (focus) zone.querySelector(`input[name="${focus[0]}"][value="${CSS.escape(focus[1])}"]`)?.focus();
  }

  // Ligne du bandeau : communes sans écart calculé
  function manquantes() {
    const codes = ctx.codesContours(null).filter((code) => etatCode(code).valeur == null);
    return `Communes de la carte sans écart calculé (hachures ou motif, voir la légende) : ${fmt(codes.length)}.`;
  }

  return { manquantes, preparer, colorer, bloc, libelle, legende, selection, tableau, limites, choix, paliers };
}
