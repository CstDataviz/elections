// Outils de la carte chargés une fois la carte prête, hors première vue (spec 0012, décision 11) :
// fond de carte de l'IGN (ADR 0010) et pont vers l'export en image (export_image.js).

// Fond de l'IGN : éteint par défaut ; le navigateur ne demande des images à l'IGN que si le
// visiteur choisit le plan ou les photographies. Les couleurs deviennent en partie transparentes
// pour laisser voir le fond ; avec le plan, qui écrit ses propres noms de lieux, ceux du site
// s'effacent (style.css).
const FONDS_IGN = {
  plan: { couche: "GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2", format: "image/png", opacite: 0.6 },
  photos: { couche: "ORTHOIMAGERY.ORTHOPHOTOS", format: "image/jpeg", opacite: 0.55 },
};
// Tuiles blanches de l'IGN (hors de France, au large) comblées : fond_ign.js
const tuilesIgn = (f) => viaComble(`https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${f.couche}&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=${f.format}`);

// Filtre des tableaux de plus de 50 lignes (spec 0012, critère 24) : filtre_tableau.js, partagé
// avec participation.html
import { brancherFiltre, ligneGardee } from "./filtre_tableau.js?v=a98af946ce";
import { viaComble } from "./fond_ign.js?v=a98af946ce";
export { ligneGardee };

// Paliers déplacés à la molette ou aux flèches sur la légende (demande du propriétaire du
// 04/11/2026) : le palier `i` monte ou descend d'un pas (un point ; un dixième si tous les seuils
// sont sous 5) sans atteindre ses voisins. Seul le 0 d'origine d'un écart, borne du signe, ne
// bouge pas : un palier amené à 0 reste déplaçable (bogue signalé le 08/11/2026). Une mesure
// sans valeur négative (participation, part) ne descend pas sous 0.
export function deplacerPalier(seuils, i, sens, origine = seuils) {
  const pas = Math.max(...seuils.map(Math.abs)) < 5 ? 0.1 : 1;
  const v = Math.round((seuils[i] + sens * pas) * 10) / 10;
  const plancher = origine.some((s) => s < 0) ? -Infinity : 0;
  const bas = i > 0 ? seuils[i - 1] : -Infinity;
  const haut = i < seuils.length - 1 ? seuils[i + 1] : Infinity;
  if (origine[i] === 0 || !(v > bas && v < haut && v >= plancher)) return seuils;
  return seuils.map((s, j) => (j === i ? v : s));
}

// Flèches de déplacement à la demande (ADR 0014, décision 4), branchées une fois la carte prête.
// Interrupteur du menu : éteint par défaut ; le choix est gardé dans le navigateur, jamais dans
// l'adresse. La page marche sans stockage (navigation privée) : le choix vaut alors pour la visite.
const CLE_FLECHES = "carte-electorale:fleches";
function brancherFleches(toast) {
  const interrupteur = document.getElementById("interrupteur-fleches");
  const fleches = document.getElementById("fleches");
  if (!interrupteur || !fleches) return;
  const appliquer = (allumees) => {
    interrupteur.setAttribute("aria-pressed", String(allumees));
    fleches.hidden = !allumees;
  };
  let memorise = false;
  try {
    memorise = localStorage.getItem(CLE_FLECHES) === "1";
  } catch {
    // stockage refusé : flèches éteintes
  }
  appliquer(memorise);
  interrupteur.addEventListener("click", () => {
    const allumees = interrupteur.getAttribute("aria-pressed") !== "true";
    appliquer(allumees);
    try {
      localStorage.setItem(CLE_FLECHES, allumees ? "1" : "0");
    } catch {
      // stockage refusé : le choix vaut pour la visite
    }
    toast(allumees ? "Flèches de déplacement affichées en bas à droite de la carte." : "Flèches de déplacement masquées.");
  });
}

// Téléphone : le tour se change d'un toucher dans la barre d'exploration repliée (spec 0017,
// critère 24). Mêmes boutons que le panneau : ils écrivent dans la liste du tour (interface.js).
function brancherToursBarre() {
  const tour = document.getElementById("choix-tour");
  const entete = document.querySelector(".panneau-reglages > .entete-panneau");
  if (!tour || !entete) return;
  const groupe = Object.assign(document.createElement("div"), { className: "tours-barre" });
  groupe.setAttribute("role", "group");
  groupe.setAttribute("aria-label", "Tour");
  entete.querySelector("button.replier").before(groupe);
  const COURTS = { dernier: "Dernier", t1: "1er", t2: "2nd" };
  const dessiner = () => {
    groupe.hidden = tour.hidden || tour.options.length < 2;
    groupe.replaceChildren(
      ...[...tour.options].map((o) => {
        const b = Object.assign(document.createElement("button"), { type: "button", className: "segment", textContent: COURTS[o.value] ?? o.textContent });
        b.setAttribute("aria-label", o.textContent);
        b.setAttribute("aria-pressed", String(o.value === tour.value && !tour.disabled));
        b.disabled = tour.disabled || o.disabled;
        b.addEventListener("click", () => globalThis.ecrireChoix(tour, o.value));
        return b;
      }),
    );
  };
  globalThis.surveiller(tour, globalThis.planifierRedessin(dessiner));
  dessiner();
}

function brancherPaliers(ctx) {
  const zone = document.getElementById("legende-rampe");
  if (!zone) return;
  let choisi = 0; // palier choisi au clavier
  const unite = () => ctx.paliers.unite() ?? (ctx.etatPage.etat.indicateur === "ecart_participation" ? "points" : "%");
  // Valeur affichée d'un palier : le taux de maintien écrit ses seuils décalés de 100
  const texte = (s) => String(s + (ctx.paliers.decalage() ?? 0)).replace(".", ",");
  const aide = Object.assign(document.createElement("p"), { id: "aide-paliers", className: "visuellement-cache", textContent: "Molette, ou flèches gauche et droite pour choisir un palier puis haut et bas pour le déplacer." });
  const retour = Object.assign(document.createElement("button"), { type: "button", className: "lien", textContent: "Paliers d'origine", hidden: true });
  zone.after(aide, retour);
  // Bouton posé en haut à droite de la frise, hors du flux : il apparaît sans décaler la légende
  // (demande du propriétaire du 09/11/2026). Styles par CSSOM (la CSP refuse l'attribut style)
  Object.assign(retour.style, { position: "absolute", right: "14px", margin: "0", fontSize: "0.75rem", zIndex: "1" });
  const placerRetour = () => {
    if (!retour.hidden) retour.style.top = `${Math.max(0, zone.offsetTop - retour.offsetHeight - 2)}px`;
  };
  // Légende repliée, masquée puis rouverte, titre sur deux lignes : la frise bouge, le bouton la suit
  new ResizeObserver(placerRetour).observe(zone.parentElement);
  const majRetour = () => {
    const modifies = ctx.paliers.modifiables() && JSON.stringify(ctx.paliers.seuils()) !== JSON.stringify(ctx.paliers.calcules());
    retour.hidden = !modifies;
    placerRetour();
    zone.tabIndex = ctx.paliers.modifiables() ? 0 : -1;
    zone.setAttribute("aria-describedby", "aide-paliers");
    majValeur();
  };
  // Curseur (audit d'interface I24) : rôle et valeur du palier choisi exposés, bornés par ses voisins
  const majValeur = () => {
    const seuils = ctx.paliers.modifiables() ? ctx.paliers.seuils() : [];
    if (!seuils.length) {
      for (const a of ["aria-valuenow", "aria-valuemin", "aria-valuemax", "aria-valuetext"]) zone.removeAttribute(a);
      return zone.setAttribute("role", "img");
    }
    const i = Math.min(choisi, seuils.length - 1);
    zone.setAttribute("role", "slider");
    const d = ctx.paliers.decalage() ?? 0; // valeurs telles qu'affichées (taux de maintien : + 100)
    zone.setAttribute("aria-valuenow", String(seuils[i] + d));
    zone.setAttribute("aria-valuemin", String((i > 0 ? seuils[i - 1] : Math.min(seuils[i], 0)) + d));
    zone.setAttribute("aria-valuemax", String((i < seuils.length - 1 ? seuils[i + 1] : Math.max(seuils[i], 100)) + d));
    zone.setAttribute("aria-valuetext", `Palier ${i + 1} sur ${seuils.length} : ${texte(seuils[i])} ${unite()}`);
  };
  // Palier choisi au clavier marqué sur la rampe (redessinée à chaque légende : marque reposée)
  const marquer = () => requestAnimationFrame(() => zone.querySelectorAll(".bornes span").forEach((s, j) => s.classList.toggle("palier-choisi", document.activeElement === zone && j === choisi)));
  zone.addEventListener("focus", marquer);
  zone.addEventListener("blur", marquer);
  const deplacer = (i, sens) => {
    const seuils = ctx.paliers.seuils();
    const origine = ctx.paliers.calcules() ?? seuils;
    const nouveaux = deplacerPalier(seuils, i, sens, origine);
    if (nouveaux === seuils) return void annoncer(origine[i] === 0 ? "Le palier qui sépare baisse et hausse ne bouge pas." : "Ce palier ne peut pas aller plus loin sans rejoindre son voisin.", "annonce");
    ctx.paliers.appliquer(nouveaux);
    majRetour();
    marquer();
    annoncer(`Palier déplacé à ${texte(nouveaux[i])} ${unite()} : classes de la carte modifiées.`, "annonce");
  };
  zone.addEventListener(
    "wheel",
    (e) => {
      if (!ctx.paliers.modifiables() || !ctx.paliers.seuils().length) return;
      e.preventDefault();
      const n = ctx.paliers.seuils().length;
      const r = zone.getBoundingClientRect();
      const i = Math.min(n - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (n + 1)) - 1));
      deplacer(i, e.deltaY < 0 ? 1 : -1);
    },
    { passive: false },
  );
  zone.addEventListener("keydown", (e) => {
    if (!ctx.paliers.modifiables()) return;
    const n = ctx.paliers.seuils().length;
    if (!n) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      choisi = Math.min(n - 1, Math.max(0, choisi + (e.key === "ArrowRight" ? 1 : -1)));
      annoncer(`Palier ${choisi + 1} sur ${n} : ${texte(ctx.paliers.seuils()[choisi])} ${unite()}.`, "annonce");
      majValeur();
      marquer();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") deplacer(Math.min(choisi, n - 1), e.key === "ArrowUp" ? 1 : -1);
    else return;
    e.preventDefault();
  });
  retour.addEventListener("click", () => {
    ctx.paliers.appliquer(null);
    majRetour();
    annoncer("Paliers d'origine rétablis.", "annonce");
  });
  new MutationObserver(majRetour).observe(document.getElementById("legende-classes"), { childList: true });
  majRetour();
}

// Survol de la légende (demandes du propriétaire du 10/11/2026) : les communes, entités ou bureaux
// de la classe survolée (même couleur, ou même motif) gardent leur couleur et prennent un contour,
// sombre sur une classe claire et clair sur une classe sombre ; les autres s'estompent. Une couche
// de contour par source coloriée, ajoutée au premier survol, sous les noms des lieux ; l'opacité
// d'origine des couleurs est rendue en quittant la légende.
const hex = (c) => {
  const m = /rgba?\((\d+), (\d+), (\d+)/.exec(c ?? "");
  return m ? `#${m.slice(1, 4).map((x) => Number(x).toString(16).padStart(2, "0")).join("")}` : (c ?? "").toLowerCase();
};
const claire = (h) => [1, 3, 5].reduce((s, i, k) => s + parseInt(h.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k], 0) > 150;
const AUCUNE = ["==", ["to-string", ["feature-state", "couleur"]], "aucune"]; // jamais vraie
let oublierSurvol = null; // opacités changées hors du survol (fond, curseur) : rien à rendre
function brancherSurvolLegende(ctx) {
  const zone = document.getElementById("legende-rampe");
  const detail = document.getElementById("legende-classes");
  let vise = null;
  const origines = new Map(); // couche de couleur -> son opacité avant le survol
  oublierSurvol = () => {
    origines.clear();
    vise = null;
  };
  function marquer(couleurs, motif) {
    const carte = ctx.carte();
    const cle = JSON.stringify([couleurs, motif]);
    if (!carte || cle === vise) return;
    vise = cle;
    // Toujours une expression liée à l'état de chaque zone, jamais une valeur fixe : passer de l'une
    // à l'autre sur une couche de tuiles, au survol rapide, fait lever à MapLibre « this.expression
    // .evaluate is not a function » (bogue du 10/11/2026)
    const condition = motif ? ["==", ["feature-state", "motif"], motif] : ["in", ["downcase", ["to-string", ["coalesce", ["feature-state", "couleur"], ""]]], ["literal", couleurs]];
    // La carte retire ses sources sans connaître ces couches de contour : avant qu'elle retire une
    // source, sa couche de contour part (sinon MapLibre refuse, la source reste et son rechargement
    // échoue : « Source … already exists », bannière de panne ; robot, 10/11/2026)
    if (!carte.retraitSurveille) {
      const retirer = carte.removeSource.bind(carte);
      carte.removeSource = (source) => {
        if (carte.getLayer(`${source}-classe`)) carte.removeLayer(`${source}-classe`);
        origines.delete(`${source}-couleur`);
        return retirer(source);
      };
      carte.retraitSurveille = true;
    }
    const dessus = carte.getStyle().layers.find((c) => c.type === "symbol")?.id;
    for (const c of carte.getStyle().layers.filter((x) => x.type === "fill" && x.id.endsWith("-couleur"))) {
      const id = c.id.replace(/-couleur$/, "-classe");
      if (!carte.getLayer(id)) {
        if (!couleurs.length && !motif) continue;
        carte.addLayer({ id, type: "line", source: c.source, ...(c["source-layer"] && { "source-layer": c["source-layer"] }), ...(c.minzoom != null && { minzoom: c.minzoom }), ...(c.maxzoom != null && { maxzoom: c.maxzoom }), ...(c.filter && { filter: c.filter }), paint: { "line-width": 2.2, "line-opacity": ["case", AUCUNE, 1, 0] } }, dessus);
      }
      const actif = couleurs.length || motif;
      if (actif && !origines.has(c.id)) origines.set(c.id, carte.getPaintProperty(c.id, "fill-opacity") ?? 1);
      if (origines.has(c.id)) carte.setPaintProperty(c.id, "fill-opacity", actif ? ["case", condition, origines.get(c.id), ["min", 0.15, origines.get(c.id)]] : origines.get(c.id));
      // Hors survol, la couche de contour est retirée : elle empêcherait la carte de retirer sa
      // source (changement d'élection ; bogue trouvé par le robot le 10/11/2026)
      if (!actif) {
        carte.removeLayer(id);
        continue;
      }
      carte.setPaintProperty(id, "line-color", !motif && couleurs.length && claire(couleurs[0]) ? "#1b1c1f" : "#f3f1ea");
      carte.setPaintProperty(id, "line-opacity", ["case", condition, 1, 0]);
    }
    if (!couleurs.length && !motif) origines.clear();
  }
  // Un seul changement de style par image, le dernier demandé : un survol rapide n'en empile pas
  let demande = null;
  const planifier = (couleurs, motif) => {
    if (!demande) requestAnimationFrame(() => {
      const [c, m] = demande;
      demande = null;
      marquer(c, m);
    });
    demande = [couleurs, motif];
  };
  const survol = (e) => {
    const ligne = e.target.closest?.(".rampe > span, .rampe-etat, #legende-classes > li");
    if (!ligne) return planifier([], null);
    const pastilles = ligne.matches(".rampe > span") ? [ligne] : [...ligne.querySelectorAll(".pastille")];
    const motif = ["hachures", "points", "egalite"].find((m) => pastilles.some((p) => p.classList.contains(m))) ?? null;
    planifier(motif ? [] : pastilles.map((p) => hex(p.style.backgroundColor)).filter(Boolean), motif);
  };
  for (const z of [zone, detail]) {
    z?.addEventListener("pointerover", survol);
    z?.addEventListener("pointerleave", () => planifier([], null));
    z?.addEventListener("pointercancel", () => planifier([], null));
  }
  window.addEventListener("blur", () => planifier([], null));
  // Au toucher, quitter la légende n'émet pas toujours « pointerleave » : une légende redessinée
  // (autre mesure, autre échelle) ou un toucher ailleurs rend les couleurs (robot, 10/11/2026)
  new MutationObserver(() => planifier([], null)).observe(detail, { childList: true });
  document.addEventListener("pointerdown", (e) => !zone?.contains(e.target) && !detail?.contains(e.target) && planifier([], null));
}

export function installer(ctx) {
  brancherPaliers(ctx);
  brancherSurvolLegende(ctx);
  brancherFleches(ctx.toast);
  brancherToursBarre();
  const { etatPage } = ctx;
  // Lien dont la mesure n'est pas disponible ici (élection, échelle ou choix manquants) : la carte
  // montre une autre mesure, et le dit au lieu de changer en silence (audit UX du 08/11/2026)
  // Lue par interface.js avant que la carte réécrive l'adresse
  const demandee = typeof MESURE_DEMANDEE === "string" ? MESURE_DEMANDEE : null;
  if (demandee && demandee !== etatPage.etat.indicateur) ctx.toast?.(`La mesure demandée par le lien n'est pas disponible ici : la carte montre « ${ctx.titre()} ».`);
  if (document.getElementById("tableau")) brancherFiltre(document.getElementById("tableau"), "Filtrer le tableau par nom ou code", 2);
  if (document.getElementById("bureaux-tableau")) brancherFiltre(document.getElementById("bureaux-tableau"), "Filtrer les bureaux par numéro", 1);
  let fond = "aucun";
  let opacite = 1;

  // Opacité des couleurs (résultats) sur le fond : 1 sans fond, sinon celle du fond ou du curseur
  function appliquerOpacite(valeur) {
    const carte = ctx.carte();
    opacite = valeur;
    ctx.definirOpacite(valeur);
    for (const couche of carte.getStyle().layers) {
      if (couche.id.endsWith("-couleur")) carte.setPaintProperty(couche.id, "fill-opacity", ["case", ["==", ["feature-state", "couleur"], null], 0, valeur]);
    }
    oublierSurvol?.();
  }

  // Curseur du menu des calques (demande du 31/10/2026) : actif seulement avec un fond
  const curseur = Object.assign(document.createElement("input"), { type: "range", min: "10", max: "100", step: "5", value: "100", disabled: true });
  curseur.style.cssText = "width: 100%; accent-color: var(--accent);";
  const valeurCurseur = document.createElement("output");
  const etiquette = Object.assign(document.createElement("label"), { className: "note-menu" });
  etiquette.style.cssText = "display: block;";
  etiquette.append("Opacité des résultats sur le fond : ", valeurCurseur, curseur);
  const majCurseur = () => {
    curseur.value = String(Math.round(opacite * 100));
    valeurCurseur.textContent = `${curseur.value} %`;
  };
  curseur.addEventListener("input", () => {
    appliquerOpacite(Number(curseur.value) / 100);
    valeurCurseur.textContent = `${curseur.value} %`;
  });
  const ligne = document.createElement("li");
  ligne.append(etiquette);
  document.querySelector(".menu-fond ul")?.append(ligne);
  majCurseur();

  function choisirFond(type) {
    const carte = ctx.carte();
    if (!carte || !(type === "aucun" || FONDS_IGN[type])) return;
    fond = type;
    if (carte.getLayer("fond-ign")) carte.removeLayer("fond-ign");
    if (carte.getSource("fond-ign")) carte.removeSource("fond-ign");
    if (type !== "aucun") {
      carte.addSource("fond-ign", { type: "raster", tiles: [tuilesIgn(FONDS_IGN[type])], tileSize: 256, maxzoom: 19, attribution: "Fond : IGN, Géoplateforme" });
      // Juste au-dessus du fond uni, sous toutes les couleurs
      const dessus = carte.getStyle().layers.find((l) => l.id !== "fond")?.id;
      carte.addLayer({ id: "fond-ign", type: "raster", source: "fond-ign", paint: { "raster-brightness-max": type === "plan" ? 0.9 : 1 } }, dessus);
    }
    appliquerOpacite(type === "aucun" ? 1 : FONDS_IGN[type].opacite);
    curseur.disabled = type === "aucun";
    majCurseur();
    el("carte").classList.toggle("fond-plan", type === "plan");
    for (const b of document.querySelectorAll("[data-fond]")) b.setAttribute("aria-pressed", String(b.dataset.fond === type));
    annoncer(type === "aucun" ? "Fond de carte retiré." : `Fond de carte : ${type === "plan" ? "plan" : "photographies aériennes"} de l'IGN.`, "annonce");
  }
  // Noms des quartiers (demandes du propriétaire du 09/11/2026, ADR 0010) : tuiles vectorielles du
  // Plan IGN, couche des localités, seuls les quartiers (ni la ville ni les lieux-dits), écrits par la carte en clair sur un contour sombre, nets à tout zoom. Éteints par
  // défaut, indépendants du fond ; tuiles et police demandées à l'IGN seulement à l'allumage
  const IGN_VECTEUR = "https://data.geopf.fr/tms/1.0.0/PLAN.IGN/{z}/{x}/{y}.pbf";
  const IGN_POLICES = "https://data.geopf.fr/annexes/ressources/vectorTiles/fonts/{fontstack}/{range}.pbf";
  // Source et couche des quartiers, partagées avec l'image exportée (pont, quartiers()). Quartiers :
  // « QUARTIER » à partir du zoom 13 ; au zoom 12, l'IGN les classe par typographie
  const SOURCE_QUARTIERS = { type: "vector", tiles: [IGN_VECTEUR], minzoom: 6, maxzoom: 16, attribution: "Noms des quartiers : IGN, Géoplateforme" };
  const COUCHE_QUARTIERS = {
    type: "symbol",
    "source-layer": "toponyme_localite_ponc",
    minzoom: 11,
    // Noms bien espacés, un nom trop près d'un autre n'est pas écrit : moins de noms, moins denses ;
    // les grands quartiers d'abord (demandes du propriétaire du 10/11/2026). Au zoom 13 et plus,
    // l'IGN classe les quartiers par taille de texte (TYPO_A_6 : grands quartiers, A_7 et A_9 :
    // moyens, E_GE : petits lieux, résidences, monuments, écartés) ; au zoom 12, en quartiers ou
    // hameaux, sans autre rang
    filter: ["any", ["all", ["==", ["get", "symbo"], "QUARTIER"], ["!=", ["get", "txt_typo"], "TYPO_E_GE"]], ["in", ["get", "txt_typo"], ["literal", ["BAT_QUARTIER", "BAT_HAMEAU"]]]],
    layout: {
      "text-field": ["get", "texte"],
      "text-font": ["Source Sans Pro Semibold"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 11, 11, 15, 14],
      "text-padding": 30,
      "text-max-width": 8,
      "symbol-sort-key": ["match", ["get", "txt_typo"], "TYPO_A_6", 0, "BAT_QUARTIER", 1, "TYPO_A_7", 1, "TYPO_A_9", 2, 3],
    },
    paint: { "text-color": "#f3f1ea", "text-halo-color": "rgba(20, 21, 24, 0.9)", "text-halo-width": 1.4 },
  };
  // Paris, Lyon et Marseille : noms des arrondissements à la place des quartiers (demande du
  // propriétaire du 11/11/2026), fichier du site (elections/reperes.py) : points des noms et
  // contour des trois villes, où les quartiers de l'IGN sont retirés. Sans ce fichier, les quartiers
  let arrondissements = null; // contenu lu, ou null
  let lecture = null;
  const lireArrondissements = () =>
    (lecture ??= fetch("data/f3/contours/arrondissements.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((a) => (arrondissements = a))
      .catch(() => null));
  // Couches des noms sur une carte (celle de la page, ou celle de l'image exportée) : id, et id-arr
  function ajouterNoms(carte, id) {
    const a = arrondissements;
    carte.addSource(id, SOURCE_QUARTIERS);
    carte.addLayer({ ...COUCHE_QUARTIERS, id, source: id, ...(a && { filter: ["all", COUCHE_QUARTIERS.filter, ["!", ["within", a.villes]]] }) });
    if (!a) return;
    const points = a.arrondissements.map(([, nom, lon, lat]) => ({ type: "Feature", properties: { texte: nom }, geometry: { type: "Point", coordinates: [lon, lat] } }));
    carte.addSource(`${id}-arr`, { type: "geojson", data: { type: "FeatureCollection", features: points } });
    const { "source-layer": _, filter: __, ...style } = COUCHE_QUARTIERS;
    carte.addLayer({ ...style, id: `${id}-arr`, source: `${id}-arr`, minzoom: 10.5, layout: { ...style.layout, "text-padding": 2, "text-max-width": 12 } });
  }
  function retirerNoms(carte, id) {
    for (const x of [`${id}-arr`, id]) {
      if (carte.getLayer(x)) carte.removeLayer(x);
      if (carte.getSource(x)) carte.removeSource(x);
    }
  }
  // Bouton à bascule du menu des calques, rangé avant la note du menu
  function interrupteur(texte, allume) {
    const bouton = Object.assign(document.createElement("button"), { type: "button", className: "article-menu interrupteur", textContent: texte });
    bouton.setAttribute("aria-pressed", String(allume));
    const marque = Object.assign(document.createElement("span"), { className: "switch" });
    marque.setAttribute("aria-hidden", "true");
    bouton.append(marque);
    const ligne = document.createElement("li");
    ligne.append(bouton);
    document.querySelector(".menu-fond .note-menu")?.closest("li")?.before(ligne);
    return bouton;
  }
  // Noms des villes (carte_reperes.js), à retirer comme ceux des quartiers (demande du
  // propriétaire du 11/11/2026) ; l'image exportée suit ce choix à l'ouverture de sa fenêtre
  const boutonVilles = interrupteur("Noms des villes", true);
  const villesAffichees = () => boutonVilles.getAttribute("aria-pressed") === "true";
  boutonVilles.addEventListener("click", (e) => {
    e.stopPropagation();
    const allume = !villesAffichees();
    boutonVilles.setAttribute("aria-pressed", String(allume));
    const couche = ctx.carte()?.getContainer().querySelector(".reperes");
    if (couche) couche.hidden = !allume;
    annoncer(allume ? "Noms des villes affichés." : "Noms des villes retirés.", "annonce");
  });
  const boutonNoms = interrupteur("Noms des quartiers (IGN)", false);
  async function afficherNoms(allume) {
    const carte = ctx.carte();
    if (!carte) return;
    if (allume) await lireArrondissements();
    retirerNoms(carte, "noms-ign");
    if (allume) {
      if (!carte.getStyle().glyphs) carte.setGlyphs(IGN_POLICES);
      ajouterNoms(carte, "noms-ign");
    }
    boutonNoms.setAttribute("aria-pressed", String(allume));
    annoncer(allume ? "Noms des quartiers affichés à partir de l'échelle d'une ville (images de l'IGN), et des arrondissements à Paris, Lyon et Marseille." : "Noms des quartiers retirés.", "annonce");
  }
  boutonNoms.addEventListener("click", (e) => {
    e.stopPropagation();
    afficherNoms(boutonNoms.getAttribute("aria-pressed") !== "true");
  });

  // Le menu reste ouvert après un choix de fond : le curseur d'opacité est juste dessous
  for (const b of document.querySelectorAll("[data-fond]")) {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      choisirFond(b.dataset.fond);
    });
  }

  // Pont vers l'export en image : lecture seule de la vue affichée, jamais d'écriture dans l'état
  window.carteElectorale = {
    prete: () => Boolean(ctx.carte() && etatPage.carteChargee),
    // Sources coloriées au zoom courant : adresse des contours et état de chaque entité (couleur,
    // motif). France entière demandée : la source nationale, coloriée au besoin (jamais 20
    // départements seuls)
    sources({ france = false } = {}) {
      const carte = ctx.carte();
      const nationale = france || carte.getZoom() < ZOOM_DETAIL;
      if (!ctx.agregee() && nationale && carte.getSource("france") && !etatPage.colorees.has("france")) ctx.colorerSource("france", ctx.codesContours(null));
      const noms = ctx.agregee() ? [ctx.sourceEchelle(etatPage.etat.echelle)] : nationale ? ["france"] : etatPage.charges.map((d) => `dep-${d}`);
      return noms
        .filter((s) => carte.getSource(s))
        .map((source) => {
          const codes = source === "france" ? ctx.codesContours(null) : source.startsWith("dep-") ? ctx.codesContours(source.slice(4)) : ctx.codesEchelle(etatPage.echelles.appariement[etatPage.etat.echelle]);
          return { source, donnees: carte.getSource(source).serialize().data, etats: codes.map((code) => [code, carte.getFeatureState({ source, id: code })]) };
        });
    },
    // Emprise visible entre les panneaux (marges intérieures de la carte)
    cadre() {
      const carte = ctx.carte();
      const p = carte.getPadding();
      const conteneur = carte.getContainer();
      const so = carte.unproject([p.left, conteneur.clientHeight - p.bottom]);
      const ne = carte.unproject([conteneur.clientWidth - p.right, p.top]);
      return [[so.lng, so.lat], [ne.lng, ne.lat]];
    },
    metropole: () => ctx.METROPOLE,
    // Zone choisie : la commune, ou la circonscription, le département, la région à leur échelle ;
    // son code, ou null
    zone: () => etatPage.etat.commune ?? etatPage.etat.zone ?? null,
    nomZone: () => (etatPage.etat.commune ?? etatPage.etat.zone ? (el("fil-ariane").lastElementChild?.textContent ?? null) : null), // dernier niveau du fil
    // Fond de l'IGN choisi : {tuiles, opacite, plan} ou null
    fond: () => (fond === "aucun" ? null : { tuiles: tuilesIgn(FONDS_IGN[fond]), opacite, plan: fond === "plan" }),
    // Réglages propres à l'image (export) : fond choisi sur la carte et tous les fonds possibles ;
    // noms des quartiers (allumés ou non, et de quoi les dessiner)
    typeFond: () => fond,
    // Paliers de la légende (ceux de la carte : l'image et la carte gardent les mêmes classes)
    paliers: ctx.paliers,
    fonds: () => Object.fromEntries(Object.entries(FONDS_IGN).map(([type, f]) => [type, { tuiles: tuilesIgn(f), opacite: f.opacite, plan: type === "plan" }])),
    quartiers: () => (lireArrondissements(), { allumes: boutonNoms.getAttribute("aria-pressed") === "true", polices: IGN_POLICES, ajouter: ajouterNoms }),
    // Noms des lieux écrits à l'écran ({nom, lon, lat, majeur})
    reperes: () => ctx.reperes()?.visibles() ?? [],
    villes: villesAffichees,
    // Bureaux dessinés à l'écran : l'image, elle, montre les communes (chiffres du ministère)
    bureaux: () => Boolean(ctx.bureaux()) && ctx.carte().getZoom() >= 12 && !ctx.agregee(),
    // Bureaux dessinés à l'écran (couleur et motif de chacun), ou null
    etatsBureaux: () => (ctx.carte().getZoom() >= 12 && !ctx.agregee() ? (ctx.bureaux()?.etatsDessines() ?? null) : null),
    titre: ctx.titre,
    sousTitre: () => el("sous-titre").textContent,
    indicateur: () => etatPage.etat.indicateur,
    // Graphe en compas (spec 0022) : la mesure affichée et la zone choisie, pour relire les
    // chiffres des communes dans les mêmes fichiers que la carte (export_compas.js)
    mesureCompas: () => {
      const { indicateur, tour, candidat, ajouts, nuances, circonscription, echelle, commune, zone } = etatPage.etat;
      return { election: etatPage.entree.id, millesime: etatPage.entree.millesime, indicateur, tour, candidat, ajouts: ajouts ?? [], nuances: nuances ?? [], circonscription: circonscription ?? null, echelle: echelle ?? "commune", commune: commune ?? null, zone: zone ?? null };
    },
    // Couleurs du site gardées telles quelles : catégories, candidats, et part d'une liste ou d'un
    // candidat aux municipales et législatives (couleur de la catégorie de sa nuance)
    // Couleurs politiques gardées par l'export : catégories, candidats en tête, liste d'une commune,
    // teinte d'un candidat ou d'une famille ; une gamme neutre (part cumulée de teintes mêlées)
    // prend la palette choisie (bogue signalé par le propriétaire le 10/11/2026)
    couleursDuSite: () => {
      const { indicateur, ajouts } = etatPage.etat;
      if (["tete", "candidat_tete"].includes(indicateur)) return true;
      if (indicateur === "part_liste") return etatPage.entree.mesures.includes("tete");
      return indicateur === "part_candidat" && Boolean(etatPage.teintePart || (!ajouts && !etatPage.entree.libelles_mesures));
    },
  };
}
