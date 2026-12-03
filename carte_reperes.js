// Noms des lieux sur la carte (demande du propriétaire du 30/10/2026) : nom des communes, écrit
// dans la police du site, pour se repérer une fois zoomé. Aucune requête vers un autre site : les
// repères viennent des contours du site (elections/reperes.py). Les plus grandes communes passent
// d'abord ; un nom qui en chevaucherait un autre n'est pas écrit. Décor : les noms sont aussi
// dans l'infobulle, la fiche et le tableau (aria-hidden).
"use strict";

// Nombre de noms au plus selon le zoom (vue d'ensemble : les grandes villes seulement)
const MAX_REPERES = (zoom, largeur) => Math.round((zoom < 6 ? 14 : zoom < 8 ? 26 : zoom < 11 ? 40 : 55) * Math.min(1, largeur / 1200));
const HAUTEUR_REPERE = 18;

// Choix des noms à écrire : dans la vue, du plus peuplé au moins, sans chevauchement.
// candidats : [[code, nom, lon, lat, inscrits]] ; projeter([lon, lat]) -> {x, y} en pixels.
function choisirReperes(candidats, projeter, { largeur, hauteur, zoom, marge = 8 }) {
  const places = [];
  const max = MAX_REPERES(zoom, largeur);
  const tries = [...candidats].sort((a, b) => b[4] - a[4]);
  for (const r of tries) {
    if (places.length >= max) break;
    const p = projeter([r[2], r[3]]);
    if (p.x < 0 || p.y < 0 || p.x > largeur || p.y > hauteur) continue;
    const majeur = places.length < Math.ceil(max / 4);
    const l = r[1].length * (majeur ? 8 : 7) + 10;
    const boite = { x1: p.x - l / 2 - marge, x2: p.x + l / 2 + marge, y1: p.y - HAUTEUR_REPERE / 2 - marge, y2: p.y + HAUTEUR_REPERE / 2 + marge };
    if (places.some((b) => b.x1 < boite.x2 && boite.x1 < b.x2 && b.y1 < boite.y2 && boite.y1 < b.y2)) continue;
    places.push({ ...boite, code: r[0], nom: r[1], lon: r[2], lat: r[3], majeur });
  }
  return places;
}

// Affichage : une couche de noms au-dessus de la carte, recalculée en fin de geste et suivie
// pendant le geste ; ctx = {carte, dossierContours, departementsVisibles}
function installerReperes(ctx) {
  const carte = ctx.carte;
  const couche = document.createElement("div");
  couche.className = "reperes";
  couche.setAttribute("aria-hidden", "true");
  carte.getContainer().appendChild(couche);
  const fichiers = new Map(); // adresse -> promesse des repères
  let places = [];
  let demande = 0;

  const lire = (nom) => {
    const adresse = `${ctx.dossierContours()}${nom}`;
    if (!fichiers.has(adresse)) {
      const p = fetch(adresse).then((r) => (r.ok ? r.json() : []));
      p.catch(() => fichiers.delete(adresse));
      fichiers.set(adresse, p);
    }
    return fichiers.get(adresse);
  };

  function placer() {
    for (const p of places) {
      const { x, y } = carte.project([p.lon, p.lat]);
      p.element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    }
  }

  async function actualiser() {
    const numero = ++demande;
    const zoom = carte.getZoom();
    const deps = zoom >= 8 ? ctx.departementsVisibles() : [];
    const listes = await Promise.all(deps.length && deps.length <= 12 ? deps.map((d) => lire(`reperes-${d}.json`)) : [lire("villes.json")]).catch(() => []);
    if (numero !== demande) return;
    const conteneur = carte.getContainer();
    places = choisirReperes(listes.flat(), (c) => carte.project(c), { largeur: conteneur.clientWidth, hauteur: conteneur.clientHeight, zoom });
    couche.replaceChildren(
      ...places.map((p) => {
        p.element = Object.assign(document.createElement("span"), { className: p.majeur ? "repere majeur" : "repere", textContent: p.nom });
        return p.element;
      }),
    );
    placer();
  }

  carte.on("move", () => requestAnimationFrame(placer));
  carte.on("moveend", actualiser);
  actualiser();
  return {
    actualiser,
    // Pour l'export en image : noms écrits à l'écran, avec leur position géographique
    visibles: () => places.map(({ nom, lon, lat, majeur }) => ({ nom, lon, lat, majeur })),
  };
}

if (typeof module !== "undefined") module.exports = { choisirReperes, MAX_REPERES };
