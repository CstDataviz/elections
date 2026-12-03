// Fiche de la carte (spec 0017, critères 17 et 18) : bloc de résultat coloré et synthèse sous lui.
// Module chargé au premier choix d'une commune, hors première vue ; carte.js lui passe ses outils.

// Feuille du module, ajoutée au premier dessin (pas à l'import : le module se charge aussi hors page)
function chargerFeuille() {
  if (!document.querySelector('link[href="resultat_carte.css?v=a98af946ce"]')) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "resultat_carte.css?v=a98af946ce" }));
}

// Barre empilée des listes d'un tour (bloc et synthèse) : une part par liste, de la couleur de sa
// catégorie ; au survol (ou au toucher) d'une part, une bulle donne la liste, son numéro, sa part
// et ses voix. Décor pour les lecteurs d'écran : les mêmes chiffres sont dans le tableau du tour.
function barreListes(listes, couleur, nomListe, fmt) {
  const cadre = Object.assign(document.createElement("div"), { className: "barre-survol" });
  const barre = cadre.appendChild(Object.assign(document.createElement("div"), { className: "barre-listes" }));
  cadre.setAttribute("aria-hidden", "true");
  const bulle = cadre.appendChild(Object.assign(document.createElement("div"), { className: "bulle-barre" }));
  bulle.hidden = true;
  let active = null;
  const montrer = (s, l) => {
    active?.classList.remove("survolee");
    active = s;
    s.classList.add("survolee");
    const tete = Object.assign(document.createElement("p"), { className: "bulle-barre-tete" });
    tete.append(...(l.panneau == null ? [] : [carreCouleur(couleur(l.categorie), l.panneau)]), Object.assign(document.createElement("strong"), { textContent: nomListe(l) }));
    bulle.replaceChildren(tete, Object.assign(document.createElement("p"), { textContent: `${l.partTexte} des exprimés, ${fmt(l.voix)} voix` }));
    bulle.hidden = false;
    // Centrée sur la part, sans sortir du cadre
    const centre = s.offsetLeft + s.offsetWidth / 2;
    bulle.style.left = `${Math.max(0, Math.min(cadre.clientWidth - bulle.offsetWidth, centre - bulle.offsetWidth / 2))}px`;
  };
  const cacher = () => {
    active?.classList.remove("survolee");
    active = null;
    bulle.hidden = true;
  };
  for (const l of listes) {
    if (l.part == null) continue;
    const s = barre.appendChild(document.createElement("span"));
    s.style.flexGrow = String(l.part);
    s.style.backgroundColor = couleur(l.categorie);
    s.addEventListener("pointerenter", () => montrer(s, l));
    s.addEventListener("click", () => (active === s ? cacher() : montrer(s, l)));
  }
  cadre.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && cacher());
  return cadre;
}

// Synthèse sous le bloc de résultat (spec 0017, critère 18) : au 2nd tour, le 1er tour en barre
// empilée par liste, parts au survol. La participation est un bloc de la fiche (spec 0025).
export function afficherSynthese({ etatPage, el, fmt, mots, majuscule, PALETTE, contenuPanneauMunicipales }, commune, p) {
  chargerFeuille();
  const enfants = [];
  const titre = (texte, base) => {
    const h = Object.assign(document.createElement("p"), { className: "synthese-titre" });
    h.append(Object.assign(document.createElement("strong"), { textContent: texte }), Object.assign(document.createElement("span"), { textContent: base }));
    return h;
  };
  if (p.tour === "t2" && commune.t1?.exprimes > 0) {
    const p1 = contenuPanneauMunicipales(commune, { tour: "t1" }, etatPage.nuances, etatPage.entree.dates);
    const couleur = (cat) => etatPage.nuances.categories[cat]?.couleur ?? PALETTE.sans_nuance;
    // Parts écrites au survol de la barre et dans le tableau du tour, plus bas (demande du 08/11/2026)
    const pile = barreListes(p1.listes ?? [], couleur, (l) => nomListe(etatPage, mots, l), fmt);
    enfants.push(titre(majuscule(p1.tourTexte), mots(`${fmt(p1.nombreDeListes)} liste${p1.nombreDeListes > 1 ? "s" : ""}, en % des exprimés`)), pile);
  }
  el("selection-synthese").replaceChildren(...enfants);
}

// Nom d'une liste dans la bulle : son libellé ; liste de noms regroupés (législatives, sans
// panneau) : la nuance la nomme
const nomListe = (etatPage, mots, l) => (l.panneau == null ? etatPage.nuances.nuances[l.nuance]?.libelle ?? mots(l.libelle) : mots(l.libelle));

// Texte noir ou blanc, celui qui contraste le plus avec le fond (critère 20 : 4,5:1 au moins)
function texteSur(fond) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(fond.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) ? "#000" : "#fff";
}

// Carré de couleur avec le numéro de panneau (choix du report de voix probable, comparaison) :
// décoratif, le nom de la liste ou de la candidature suit dans la ligne
export function carreCouleur(couleur, numero = null) {
  chargerFeuille();
  const carre = Object.assign(document.createElement("span"), { className: "carre-panneau carre-choix", textContent: numero == null ? "" : String(numero) });
  carre.setAttribute("aria-hidden", "true");
  carre.style.setProperty("--fond-carre", couleur);
  carre.style.color = texteSur(couleur);
  return carre;
}

// Bloc de résultat de la fiche (spec 0017, critère 17) : fond teinté de la couleur de la catégorie
// de la liste en tête, numéro de panneau en carré de couleur, part en grand avec sa base, barre des
// listes du tour, chaque part écrite sous la barre. La teinte suit la catégorie, jamais la force.
export function afficherBlocResultat({ etatPage, el, fmt, mots, PALETTE }, p) {
  chargerFeuille();
  const t = p.tete;
  const categories = etatPage.nuances.categories;
  const couleur = (cat) => categories[cat]?.couleur ?? PALETTE.sans_nuance;
  const zone = el("selection-indicateur");
  zone.classList.add("bloc-resultat");
  // Égalité entre catégories : pas de teinte (la carte montre le motif d'égalité, pas une catégorie)
  if (!p.indicateurs.egalite) zone.style.setProperty("--teinte", couleur(t.categorie));
  const [premiere, seconde] = p.listes;
  const ligne = (l, classe) => {
    const div = Object.assign(document.createElement("div"), { className: `liste-resultat ${classe}` });
    // Législatives : pas de numéro de panneau, une pastille de la couleur seule
    const carre = Object.assign(document.createElement("span"), { className: "carre-panneau", textContent: l.panneau == null ? "" : String(l.panneau) });
    if (l.panneau != null) carre.setAttribute("aria-label", `Panneau ${l.panneau}`);
    carre.style.setProperty("--fond-carre", couleur(l.categorie));
    carre.style.color = texteSur(couleur(l.categorie));
    const nuance = l.nuance ? `${etatPage.nuances.nuances[l.nuance]?.libelle ?? l.nuance} (${l.nuance})` : mots("sans nuance attribuée");
    const texte = Object.assign(document.createElement("div"), {});
    texte.append(
      Object.assign(document.createElement("p"), { className: "nom-liste", textContent: mots(l.libelle) }),
      Object.assign(document.createElement("p"), { className: "nuance-liste", textContent: classe === "premiere" ? `${nuance}, ${p.indicateurs.egalite ? "à égalité de voix en tête" : "en tête"}` : `${nuance} : ${l.partTexte} des exprimés` }),
    );
    div.append(carre, texte);
    return div;
  };
  const enfants = [ligne(premiere, "premiere")];
  const part = Object.assign(document.createElement("p"), { className: "part-grande" });
  part.append(Object.assign(document.createElement("strong"), { className: "valeur-grande", textContent: t.partTexte }), ` des exprimés, ${fmt(t.voix)} voix`);
  enfants.push(part);
  // Barre et parts seulement si une part au moins est connue (jamais une barre vide)
  if (p.listes.length > 1 && p.listes.some((l) => l.part != null)) {
    // Parts de chaque liste au survol de la barre ; voix et parts de toutes dans le tableau du tour
    enfants.push(barreListes(p.listes, couleur, (l) => nomListe(etatPage, mots, l), fmt), ligne(seconde, "seconde"));
  }
  zone.replaceChildren(...enfants);
}
