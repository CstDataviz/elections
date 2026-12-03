// Part cumulée de plusieurs candidatures (présidentielle, européennes, listes d'une commune aux
// municipales ; demandes du propriétaire du 04 et du 10/11/2026) : somme de leurs voix ÷ exprimés
// du même tour. Chargé à la demande par carte.js et carte_bureaux_page.js.

import { barreGroupes, couleurFamille } from "./couleurs_selection.js?v=a98af946ce";
import { carreCouleur } from "./resultat_carte.js?v=a98af946ce";

// Paliers d'une part cumulée : quantiles de 20 en 20 % des valeurs de l'échelle affichée, arrondis
// au dixième, sans doublon, strictement positifs (même règle que `_seuils` de f3_carte.py)
export function seuilsCumul(valeurs) {
  const triees = valeurs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!triees.length) return [];
  const quantile = (p) => {
    const position = (triees.length - 1) * p;
    const bas = Math.floor(position);
    const haut = Math.min(bas + 1, triees.length - 1);
    return triees[bas] + (triees[haut] - triees[bas]) * (position - bas);
  };
  return [...new Set([0.2, 0.4, 0.6, 0.8].map((p) => Number(quantile(p).toFixed(1))))].filter((s) => s > 0).sort((a, b) => a - b);
}

// Part de nuances (législatives) : une nuance peut n'avoir de candidat que dans quelques
// circonscriptions (FI en 2024 : 51 communes, ses candidats étant sous l'étiquette UG). Calculés
// sur toutes les entités, les paliers valaient tous 0 et la carte prenait une seule couleur sans
// pourcentage (signalé par le propriétaire le 30/11/2026). Paliers des seules valeurs positives ;
// 0 voix : classe à part (couleurZeroVoix, comme aux européennes)
export function seuilsPositifs(valeurs) {
  return seuilsCumul(valeurs.filter((v) => Number.isFinite(v) && v > 0));
}
// Libellés des classes de la légende, toujours en pourcentage : une seule classe positive se lit
// « plus de 0 % », jamais « toutes les parts »
export function textesClassesPositives(seuils, couleurs) {
  const n = (i) => String(seuils[i]).replace(".", ",");
  if (!seuils.length) return ["plus de 0 %"];
  return couleurs.map((_, i) => (i === 0 ? `plus de 0 à moins de ${n(0)} %` : i === seuils.length ? `${n(i - 1)} % et plus` : `de ${n(i - 1)} à moins de ${n(i)} %`));
}

// Paliers de l'échelle affichée (`echelle` faux : communes et bureaux). Comme f3_carte.py : aux
// échelles, les entités avec valeur sauf les territoires hors région (`_retenue`) ; aux européennes,
// les seules valeurs positives, la classe « 0 voix » étant à part (`_seuils_positifs`)
export function seuilsEchelle(etatPage, m, echelle, positifs) {
  const donnees = (echelle ? etatPage.echelles[echelle] : etatPage.valeurs)?.[m.tour] ?? {};
  const a = echelle && etatPage.echelles.appariement?.[echelle];
  const codes = a ? Object.keys(a.avec_valeur).filter((c) => !(c in (a.hors_region ?? {}))) : Object.keys(donnees);
  // partCandidat et panneaux : carte_calcul.js, script classique de la page
  return seuilsCumul(codes.map((c) => partCandidat(donnees[c], panneaux(m))).filter((v) => !positifs || v > 0));
}

// Couleur de la part d'une ou plusieurs candidatures : celle de leur famille politique (ADR 0016 ;
// candidats.json : nuance du ministère aux européennes, famille donnée par le propriétaire à la
// présidentielle) ; null sans famille connue
export function teintePart(etatPage, m) {
  const candidats = etatPage.candidats?.[m.tour] ?? [];
  const choisis = panneaux(m).map((n) => candidats.find((c) => c.no_panneau === n));
  return choisis.every((c) => c?.categorie) ? couleurFamille(choisis) : null;
}

// Cases des candidatures, à la place de la liste déroulante (demande du propriétaire du
// 10/11/2026 : une ou plusieurs, comme pour la comparaison) : présidentielle et européennes
// (carte.js), listes de la commune choisie aux municipales (carte_bureaux_page.js). choix :
// [{ numero, nom, couleur, categorie, nuance }] dans l'ordre des panneaux ; cochées : la candidature de la mesure et
// ses ajouts. Mêmes candidatures qu'avant : seules les coches changent (le focus reste sur la case)
export function remplirCases(etatPage, choix, changerMesure, titre) {
  const { etat } = etatPage;
  const conteneur = document.getElementById("cases-cumul");
  afficherCases(true);
  document.getElementById("titre-cases").textContent = titre;
  // Une case cochée ou décochée recolore la carte, et l'annonce ; la candidature de la mesure
  // reste la même tant qu'elle est cochée (ses classes), sinon la première cochée
  conteneur.onchange = (e) => {
    const cochees = [...conteneur.querySelectorAll(":checked")].map((x) => Number(x.value));
    if (!cochees.length) {
      e.target.checked = true;
      return annoncer("Une case au moins reste cochée : la carte montre la part d'au moins une candidature.", "annonce");
    }
    const actuelle = etatPage.etat.candidat;
    const candidat = cochees.includes(actuelle) ? actuelle : cochees[0];
    const ajouts = cochees.filter((n) => n !== candidat);
    changerMesure({ ...etatPage.etat, candidat, ajouts: ajouts.length ? ajouts : null }, `Carte : ${ajouts.length ? `part cumulée de ${cochees.length} candidatures` : "part d'une seule candidature"}.`).catch(console.error);
  };
  if (!document.querySelector('link[href="bureaux.css?v=a98af946ce"]')) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "bureaux.css?v=a98af946ce" }));
  const cle = JSON.stringify([etat.election, etat.tour, choix]);
  if (conteneur.dataset.cle !== cle) {
    conteneur.dataset.cle = cle;
    conteneur.replaceChildren(
      ...choix.map((c) => {
        // Même balisage que les cases de la comparaison (carte_f5_page.js) : carré numéroté de sa couleur
        const label = Object.assign(document.createElement("label"), { className: "ligne-choix" });
        const marque = Object.assign(document.createElement("span"), { className: "case" });
        marque.setAttribute("aria-hidden", "true");
        label.append(Object.assign(document.createElement("input"), { type: "checkbox", value: String(c.numero) }), marque);
        if (c.couleur) label.append(carreCouleur(c.couleur, c.numero));
        label.append(Object.assign(document.createElement("span"), { className: "nom-choix", textContent: c.nom }));
        return label;
      }),
    );
    // Boutons par famille politique au-dessus des cases (ADR 0016, décision 4)
    document.getElementById("groupes-cumul")?.remove();
    // Nuance (écologistes comptés à gauche) : celle des listes, sinon de candidats.json
    const nuance = (c) => c.nuance ?? etatPage.candidats?.[etat.tour]?.find((x) => x.no_panneau === c.numero)?.nuance;
    const candidatures = new Map(choix.map((c) => [String(c.numero), { ...c, nuance: nuance(c) }]));
    const barre = barreGroupes(conteneur, (v) => candidatures.get(v));
    if (barre) conteneur.before(Object.assign(barre, { id: "groupes-cumul" }));
  }
  const cochees = new Set([etat.candidat, ...(etat.ajouts ?? [])]);
  for (const x of conteneur.querySelectorAll("input")) x.checked = cochees.has(Number(x.value));
  conteneur.dispatchEvent(new Event("coches")); // boutons par famille à jour
}

// Cases ou liste déroulante (législatives : un candidat d'une circonscription)
export function afficherCases(oui) {
  document.getElementById("cumul").hidden = !oui;
  document.getElementById("choix-candidat").hidden = document.getElementById("etiquette-candidat").hidden = oui;
}

// Cases des nuances (législatives, part d'une ou plusieurs nuances sur toute la France, spec 0021) :
// une case par nuance du ministère, carré de la couleur de sa catégorie, boutons par famille
// (ADR 0016) ; aucune case cochée : rien n'est colorié. cases : casesNuances (carte_en_tete.js)
export function remplirCasesNuances(etatPage, cases, changerMesure) {
  const conteneur = document.getElementById("cases-cumul");
  afficherCases(true);
  document.getElementById("titre-cases").textContent = "Nuances (une ou plusieurs)";
  document.getElementById("aide-candidat").textContent = "Part des nuances cochées dans chaque commune, bureau, circonscription, département et région. Choisir une commune sur la carte propose aussi les candidats de sa circonscription.";
  conteneur.onchange = () => {
    const cochees = [...conteneur.querySelectorAll(":checked")].map((x) => x.value);
    changerMesure({ ...etatPage.etat, candidat: null, circonscription: null, ajouts: null, nuances: cochees.length ? cochees : null }, `Carte : ${cochees.length > 1 ? `part cumulée de ${cochees.length} nuances` : cochees.length ? "part d'une nuance" : "aucune nuance cochée"}.`).catch(console.error);
  };
  if (!document.querySelector('link[href="bureaux.css?v=a98af946ce"]')) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "bureaux.css?v=a98af946ce" }));
  const cle = JSON.stringify(["nuances", etatPage.etat.election, cases.map((c) => c.code)]);
  if (conteneur.dataset.cle !== cle) {
    conteneur.dataset.cle = cle;
    conteneur.replaceChildren(
      ...cases.map((c) => {
        const label = Object.assign(document.createElement("label"), { className: "ligne-choix" });
        const marque = Object.assign(document.createElement("span"), { className: "case" });
        marque.setAttribute("aria-hidden", "true");
        label.append(Object.assign(document.createElement("input"), { type: "checkbox", value: c.code }), marque, carreCouleur(c.couleur), Object.assign(document.createElement("span"), { className: "nom-choix", textContent: `${c.libelle} (${c.code})` }));
        return label;
      }),
    );
    document.getElementById("groupes-cumul")?.remove();
    const parCode = new Map(cases.map((c) => [c.code, { categorie: c.categorie, nuance: c.code }]));
    const barre = barreGroupes(conteneur, (v) => parCode.get(v));
    if (barre) conteneur.before(Object.assign(barre, { id: "groupes-cumul" }));
  }
  const cochees = new Set(etatPage.etat.nuances ?? []);
  for (const x of conteneur.querySelectorAll("input")) x.checked = cochees.has(x.value);
  conteneur.dispatchEvent(new Event("coches"));
}
