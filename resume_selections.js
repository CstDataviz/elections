// Résumé visuel de deux sélections comparées (demande du propriétaire du 09/11/2026) : l'écart en
// grand, puis chaque sélection sur une ligne, sa part en % des exprimés écrite et dessinée en barre
// de sa couleur (celle de la carte), ses candidatures résumées dessous. Sert à la fiche d'une
// commune (carte_f5_page.js), à la fiche d'un bureau et à son infobulle (carte_bureaux_page.js).
// Chargé à la demande. Aucun HTML injecté.

import { carreCouleur } from "./resultat_carte.js?v=19eeb3ff99";

const nombre = new Intl.NumberFormat("fr-FR");
const pourcent = (v) => (v == null ? "—" : `${v.toFixed(1).replace(".", ",")} %`);
const ecartTexte = (v) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1).replace(".", ",")} point${Math.abs(v) >= 2 ? "s" : ""}`);
const noeud = (balise, classe, texte) => Object.assign(document.createElement(balise), { className: classe, textContent: texte ?? "" });

function chargerFeuille() {
  if (!document.querySelector('link[href="comparaison.css?v=19eeb3ff99"]')) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "comparaison.css?v=19eeb3ff99" }));
}

// Bascule entre parts et nombres bruts (demande du propriétaire du 13/12/2026) : toucher un
// pourcentage d'une fiche montre les voix (ou les votants), partout à la fois ; le toucher de nouveau
// revient aux pourcentages. Les deux textes sont écrits, la classe `affichage-voix` de la page
// choisit lequel se voit (comparaison.css) : aucun redessin, et une fiche ou une infobulle dessinée
// plus tard suit le même choix. Sans nombre brut connu, la part reste seule et ne bascule pas.
// Bouton sans état : son nom est le chiffre affiché, le title dit ce que fait le toucher.
const AFFICHAGE_VOIX = "affichage-voix";
function basculer(e) {
  e.stopPropagation(); // la ligne ou le bloc qui le contient ne réagit pas
  document.documentElement.classList.toggle(AFFICHAGE_VOIX);
}
// Valeur en % (texte déjà formaté) et son nombre brut : bouton qui bascule (fiche), ou texte qui suit
// la bascule (infobulle, `bouton` faux). brut null : la part seule.
export function valeurBascule(classe, texte, brut, unite = "voix", bouton = true) {
  if (brut == null) return noeud("span", classe, texte);
  const n = noeud(bouton ? "button" : "span", `${classe} bascule-voix`);
  if (bouton) {
    n.type = "button";
    n.title = "Voir les nombres de voix ou les pourcentages";
    n.addEventListener("click", basculer);
  }
  n.append(noeud("span", "en-pourcent", texte), noeud("span", "en-voix", `${nombre.format(brut)} ${unite}`));
  return n;
}

// Couleurs des deux côtés : les plus soutenues des rampes de la carte (couleurs des sélections, ou
// orange et bleu par défaut) ; le côté A (ou l'élection récente) prend celle des valeurs positives
export function couleursCotes(rampes) {
  return [rampes?.hausses.at(-1) ?? "#2f72de", rampes?.baisses[0] ?? "#e8742a"];
}

// Candidatures d'une sélection, en bref : les trois premières, puis le nombre des autres
function enBref(noms) {
  if (!noms?.length) return "";
  const court = noms.map((n) => n.replace(/ \([A-Z]+\)$/, ""));
  return court.length > 3 ? `${court.slice(0, 3).join(", ")} et ${court.length - 3} autre${court.length > 4 ? "s" : ""}` : court.join(", ");
}

// Base de l'écart, la même pour une commune et pour un bureau (échelon : « de la commune »…)
export function baseEcart(meme, echelon) {
  return `${meme ? "A moins B" : "Élection la plus récente moins la plus ancienne"}, en points de % des exprimés ${echelon} ; écart calculé avant arrondi des parts.`;
}

// Barre d'une sélection découpée par candidature (demande du propriétaire du 09/11/2026) : chaque
// part dans la couleur politique de sa candidature, sur l'échelle de 0 à 100 % des exprimés ; au
// survol (ou au toucher) d'une part, une bulle donne la candidature, son numéro, sa part et ses
// voix. Décor pour les lecteurs d'écran : les candidatures sont écrites sous la barre.
// Largeur : voix ÷ echelle (par défaut les exprimés) ; bulle : part des exprimés s'ils sont connus,
// sinon les voix seules (report de voix probable : barres à l'échelle du plus grand côté)
function barreDecoupee(piste, details, exprimes, echelle = exprimes) {
  piste.classList.add("piste-decoupee");
  const bulle = noeud("div", "bulle-barre");
  bulle.hidden = true;
  let active = null;
  const cacher = () => {
    active?.classList.remove("survolee");
    active = null;
    bulle.hidden = true;
  };
  for (const d of details) {
    if (!d.voix) continue;
    const part = exprimes ? (d.voix * 100) / exprimes : null;
    const s = piste.appendChild(noeud("span", "part-selection"));
    s.style.width = `${(d.voix * 100) / echelle}%`;
    s.style.backgroundColor = d.couleur;
    const montrer = () => {
      active?.classList.remove("survolee");
      active = s;
      s.classList.add("survolee");
      const tete = noeud("p", "bulle-barre-tete");
      tete.append(...(d.numero == null ? [] : [carreCouleur(d.couleur, d.numero)]), noeud("strong", "", d.nom));
      bulle.replaceChildren(tete, noeud("p", "", part == null ? `${nombre.format(d.voix)} voix` : `${pourcent(part)} des exprimés, ${nombre.format(d.voix)} voix`));
      bulle.hidden = false;
      const centre = s.offsetLeft + s.offsetWidth / 2;
      bulle.style.left = `${Math.max(0, Math.min(piste.clientWidth - bulle.offsetWidth, centre - bulle.offsetWidth / 2))}px`;
    };
    s.addEventListener("pointerenter", montrer);
    s.addEventListener("click", () => (active === s ? cacher() : montrer()));
  }
  piste.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && cacher());
  piste.append(bulle);
}

// ecart : valeur en points ; base : texte de la base ; cotes : [{ lettre, nom, couleur, part,
// detail, noms, details?, exprimes? }] (part en % des exprimés, null si inconnue ; detail : voix et
// exprimés, ou rien ; details : [{ numero, nom, couleur, voix }] pour découper la barre).
// Sans écart (part cumulée d'une fiche de bureau) : `titre` en tête, pas de lettre ni d'écart
// grand : texte en grand à la place de l'écart (report de voix probable : « −50 voix ») ; une côte
// peut écrire sa valeur (texte, « 211 voix ») au lieu de sa part
export function resumeSelections({ ecart, base, cotes, compact = false, titre = null, grand = null }) {
  chargerFeuille();
  const bloc = noeud("div", `resume-selections${compact ? " compact" : ""}`);
  const tete = noeud("p", "resume-ecart");
  // Part cumulée : sa base suit la bascule quand une côte a ses voix
  if (titre && cotes.some((c) => c.voix != null && c.part != null)) {
    const b = noeud("span", "resume-base");
    b.append(noeud("span", "en-pourcent", base), noeud("span", "en-voix", base.replace("en % des exprimés", "en nombre de voix")));
    tete.append(noeud("strong", "", titre), b);
  } else if (titre) tete.append(noeud("strong", "", titre), noeud("span", "resume-base", base));
  else tete.append(noeud("strong", "valeur-grande", grand ?? ecartTexte(ecart)), noeud("span", "resume-base", base));
  bloc.append(tete);
  const liste = bloc.appendChild(noeud("ul", "comparaison"));
  for (const c of cotes) {
    const li = liste.appendChild(document.createElement("li"));
    const nom = noeud("span", "nom-part", c.nom);
    if (c.lettre != null) nom.prepend(carreCouleur(c.couleur, c.lettre));
    const valeur = c.texte != null || c.part == null ? noeud("span", "num", c.texte ?? pourcent(c.part)) : valeurBascule("num", pourcent(c.part), c.voix ?? null);
    li.appendChild(noeud("div", "ligne-comparaison")).append(nom, valeur);
    const piste = li.appendChild(noeud("div", "piste-comparaison"));
    piste.setAttribute("aria-hidden", "true");
    if (c.details?.some((d) => d.voix) && (c.echelle ?? c.exprimes)) barreDecoupee(piste, c.details, c.exprimes, c.echelle ?? c.exprimes);
    else {
      const barre = piste.appendChild(noeud("span", "barre-choix"));
      barre.style.width = `${Math.min(100, c.part ?? 0)}%`;
      barre.style.backgroundColor = c.couleur;
    }
    const bref = enBref(c.noms);
    const detail = [c.detail, bref].filter(Boolean).join(" : ");
    if (detail) {
      const d = li.appendChild(noeud("p", "aide detail-selection", detail));
      if (c.noms?.length > 3) d.title = c.noms.join(", ");
    }
  }
  return bloc;
}

// Fiche d'une commune (carte_f5_page.js) : p = préparation de la comparaison, id = commune ou
// groupe, rampes = couleurs de la carte. Faux hors d'une page (tests sous Node) : le texte reste
export function afficherFicheSelections(zone, p, id, rampes) {
  if (typeof document === "undefined") return false;
  zone.classList.remove("bloc-resultat");
  zone.replaceChildren(resumeCommune(p, id, rampes));
  return true;
}

// Résumé d'une commune (ou d'un groupe) : fiche, et infobulle en version compacte, comme celle
// d'un bureau (demande du propriétaire du 11/11/2026)
export function resumeCommune(p, id, rampes, compact = false) {
  const x = p.selection.parts[id];
  const couleurs = couleursCotes(rampes);
  const noms = (c) => p.selection.cles[c].map((k) => p.selection.listes[c].find((y) => y.cle === k)?.libelle ?? k);
  // Voix de chaque candidature cochée dans la commune (ou son groupe) : mêmes fichiers que la part
  const codes = (c) => p.fichiers.groupes.groupes[id]?.[c] ?? [id];
  const details = (c) =>
    p.selection.cles[c].map((k, i) => {
      const y = p.selection.listes[c].find((z) => z.cle === k);
      return { numero: y?.numero ?? null, nom: y?.libelle ?? k, couleur: y?.couleur ?? "#8e8c86", voix: codes(c).reduce((n, code) => n + (p.selection.cotes[c].voix[i]?.[code] ?? 0), 0) };
    });
  const cote = (c, i) => ({
    lettre: p.paire.meme ? "AB"[i] : String(i + 1),
    nom: p.paire.meme ? `Sélection ${"AB"[i]}` : p.noms[c],
    couleur: couleurs[i],
    part: x[c].part,
    voix: x[c].part == null ? null : x[c].voix,
    detail: x[c].part == null ? "" : `${nombre.format(x[c].voix)} voix sur ${nombre.format(x[c].exprimes)} exprimés`,
    noms: noms(c),
    exprimes: x[c].exprimes,
    details: details(c),
  });
  return resumeSelections({ ecart: p.selection.valeurs[id], base: baseEcart(p.paire.meme, p.paire.meme ? "de la commune" : "de chaque élection"), cotes: [cote("recente", 0), cote("ancienne", 1)], compact });
}

// Infobulle d'une commune comparée (carte_f5_page.js) : [nom, valeur, ligne A, ligne B, mentions…] ;
// avec l'écart calculé (resume = [p, id, rampes]), le résumé visuel compact remplace la valeur et
// les lignes A et B, comme l'infobulle d'un bureau (demande du propriétaire du 11/11/2026)
export function infobulleCommune([nom, ...autres], resume) {
  const div = document.createElement("div");
  div.append(noeud("strong", "", nom));
  if (resume) div.append(resumeCommune(...resume, true));
  for (const t of resume ? autres.slice(3) : autres) div.append(noeud("p", resume ? "mention-infobulle" : "", t));
  return div;
}
