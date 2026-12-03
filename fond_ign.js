// Tuiles du fond de l'IGN sans image (demande du propriétaire du 13/11/2026) : au large et hors de
// France, l'IGN renvoie aux zooms détaillés des tuiles blanches, en tout ou en partie, qui faisaient
// des carrés blancs sur la carte et l'image exportée. Dans une tuile, le blanc pur devient
// transparent et laisse voir dessous le morceau agrandi (donc flou) de la tuile moins détaillée,
// comblée de la même façon, jusqu'à NIVEAUX zooms plus haut ; au-delà, la couleur sous la carte.
// Les sources de tuiles passent par le protocole « ign-comble:// » (adresse de l'IGN derrière).
// Chargé avec le fond (carte_outils.js) ; aucune requête vers un autre site que l'IGN.

import { addProtocol } from "./vendor/maplibre/maplibre-gl.mjs";

export const PROTOCOLE = "ign-comble";
const NIVEAUX = 6;
const TAILLE = 256;
const BLANC = 236; // rouge, vert et bleu au moins à ce niveau : pas d'image (liseré de la compression JPEG compris)

// Adresse servie à MapLibre : celle de l'IGN, protocole remplacé
export const viaComble = (adresse) => adresse.replace(/^https:\/\//, `${PROTOCOLE}://`);

// Une tuile a du blanc à combler : au moins 16 points sur 1 024 de sa réduction à 32 × 32
// (un toit blanc isolé ne fait pas demander d'autres tuiles)
function aDuBlanc(image) {
  const c = new OffscreenCanvas(32, 32);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, 32, 32);
  const d = ctx.getImageData(0, 0, 32, 32).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8 || (d[i] >= BLANC && d[i + 1] >= BLANC && d[i + 2] >= BLANC)) n++;
  return n >= 16;
}

async function lire(adresse, signal) {
  const reponse = await fetch(adresse, { signal });
  if (!reponse.ok) return null;
  const donnees = await reponse.arrayBuffer();
  return { donnees, image: await createImageBitmap(new Blob([donnees])) };
}

// Tuile comblée (canevas), ou null si rien à montrer ; les tuiles moins détaillées sont partagées
// par leurs quatre enfants : gardées le temps de la page, demandées sans interruption possible
const comblees = new Map();
function comblee(modele, z, x, y, niveau) {
  const cle = `${modele}|${z}|${x}|${y}`;
  if (!comblees.has(cle)) {
    const p = combler(modele, z, x, y, niveau, null);
    p.catch(() => comblees.delete(cle));
    comblees.set(cle, p);
  }
  return comblees.get(cle);
}
async function combler(modele, z, x, y, niveau, signal) {
  const adresse = new URL(modele);
  adresse.searchParams.set("TILEMATRIX", z);
  adresse.searchParams.set("TILECOL", x);
  adresse.searchParams.set("TILEROW", y);
  const tuile = await lire(adresse.href, signal).catch((e) => {
    if (signal?.aborted) throw e;
    return null;
  });
  if (tuile && !aDuBlanc(tuile.image)) return { tuile };
  const c = new OffscreenCanvas(TAILLE, TAILLE);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  // Dessous : le morceau de la tuile moins détaillée, agrandi
  if (niveau < NIVEAUX && z > 0) {
    const parent = await comblee(modele, z - 1, x >> 1, y >> 1, niveau + 1);
    const image = parent?.tuile?.image ?? parent?.canevas;
    if (image) ctx.drawImage(image, (x % 2) * (TAILLE / 2), (y % 2) * (TAILLE / 2), TAILLE / 2, TAILLE / 2, 0, 0, TAILLE, TAILLE);
  }
  // Dessus : la tuile, son blanc rendu transparent
  if (tuile) {
    const t = new OffscreenCanvas(TAILLE, TAILLE);
    const tc = t.getContext("2d", { willReadFrequently: true });
    tc.drawImage(tuile.image, 0, 0, TAILLE, TAILLE);
    const pixels = tc.getImageData(0, 0, TAILLE, TAILLE);
    const d = pixels.data;
    for (let i = 0; i < d.length; i += 4) if (d[i] >= BLANC && d[i + 1] >= BLANC && d[i + 2] >= BLANC) d[i + 3] = 0;
    tc.putImageData(pixels, 0, 0);
    ctx.drawImage(t, 0, 0);
  }
  return { canevas: c };
}

addProtocol(PROTOCOLE, async (params, controle) => {
  const adresse = new URL(params.url.replace(`${PROTOCOLE}://`, "https://"));
  const [z, x, y] = ["TILEMATRIX", "TILECOL", "TILEROW"].map((k) => Number(adresse.searchParams.get(k)));
  for (const k of ["TILEMATRIX", "TILECOL", "TILEROW"]) adresse.searchParams.delete(k);
  const r = await combler(adresse.href, z, x, y, 0, controle.signal);
  if (r.tuile) return { data: r.tuile.donnees };
  return { data: await (await r.canevas.convertToBlob({ type: "image/png" })).arrayBuffer() };
});
