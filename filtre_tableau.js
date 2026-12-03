// Outils des tableaux longs, partagés par la carte (carte_outils.js) et participation.html (app.js),
// chargés à la demande.

// Filtre des tableaux de plus de 50 lignes (spec 0012, critère 24) : par nom ou numéro (deux
// premières cellules de la ligne), nombre de lignes affichées annoncé, absence de résultat dite
const SEUIL_FILTRE = 50;
const sansAccents = (t) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
export const ligneGardee = (texte, saisie) => !sansAccents(saisie) || sansAccents(texte).includes(sansAccents(saisie));
// libelle : nom du champ ; cellules : cellules lues (nom et code des communes, numéro des bureaux)
export function brancherFiltre(table, libelle, cellules) {
  const bloc = Object.assign(document.createElement("div"), { className: "filtre-tableau", hidden: true });
  const champ = Object.assign(document.createElement("input"), { type: "search", id: `filtre-${table.id}`, autocomplete: "off" });
  const statut = Object.assign(document.createElement("p"), { className: "aide" });
  statut.setAttribute("role", "status");
  bloc.append(Object.assign(document.createElement("label"), { htmlFor: champ.id, textContent: libelle }), champ, statut);
  (table.closest(".defilement") ?? table).before(bloc);
  let annonce = 0;
  const appliquer = () => {
    const lignes = [...table.tBodies[0].rows];
    bloc.hidden = table.hidden || lignes.length <= SEUIL_FILTRE; // jamais devant un tableau masqué
    const saisie = bloc.hidden ? "" : champ.value;
    let n = 0;
    for (const l of lignes) {
      l.hidden = !ligneGardee([...l.cells].slice(0, cellules).map((c) => c.textContent).join(" "), saisie);
      n += l.hidden ? 0 : 1;
    }
    // Focus dans une ligne masquée : il revient au champ, jamais perdu (WCAG 2.4.3)
    if (document.activeElement?.closest("tr")?.hidden) champ.focus();
    // Annonce une fois la frappe arrêtée, pas à chaque lettre
    clearTimeout(annonce);
    const texte = !sansAccents(saisie) ? "" : n ? `${n} ligne${n > 1 ? "s" : ""} affichée${n > 1 ? "s" : ""} sur ${lignes.length}.` : `Aucune ligne ne correspond à « ${saisie.trim()} ».`;
    annonce = setTimeout(() => (statut.textContent = texte), 500);
  };
  champ.addEventListener("input", appliquer);
  // Le corps du tableau est vidé puis rempli (replaceChildren), jamais remplacé : l'observateur reste
  new MutationObserver(appliquer).observe(table.tBodies[0], { childList: true });
  new MutationObserver(appliquer).observe(table, { attributes: true, attributeFilter: ["hidden"] });
  appliquer();
}

// Tri par colonne (audit M18, participation.html) : chaque en-tête devient un bouton ; nombres
// lus au format français (espaces, virgule, signe −), « — » toujours en dernier ; un nouveau
// remplissage du tableau rend l'ordre de la source
const nombre = (texte) => Number.parseFloat(texte.replace(/[\s\u00a0\u202f]/g, "").replace("−", "-").replace(",", "."));
export function brancherTri(table) {
  const entetes = [...table.tHead.rows[0].cells];
  let enTri = false;
  // Tri annoncé (le changement d'aria-sort ne l'est pas toujours) et montré par une flèche (pages.css)
  const statut = Object.assign(document.createElement("p"), { className: "visuellement-cache" });
  statut.setAttribute("role", "status");
  (table.closest(".defilement") ?? table).before(statut);
  const marquer = (actif, sens) => {
    entetes.forEach((th) => th.setAttribute("aria-sort", th === actif ? sens : "none"));
    statut.textContent = actif ? `Tableau trié par « ${actif.textContent} », ordre ${sens === "ascending" ? "croissant" : "décroissant"}.` : "";
  };
  entetes.forEach((th, i) => {
    const bouton = Object.assign(document.createElement("button"), { type: "button", className: "lien", textContent: th.textContent });
    th.replaceChildren(bouton);
    bouton.addEventListener("click", () => {
      const sens = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
      const signe = sens === "ascending" ? 1 : -1;
      const cle = (l) => l.cells[i].firstChild?.textContent ?? "";
      const lignes = [...table.tBodies[0].rows].sort((a, b) => {
        const [x, y] = [cle(a), cle(b)];
        if (x === "—" || y === "—") return (x === "—") - (y === "—");
        const [nx, ny] = [nombre(x), nombre(y)];
        return signe * (Number.isNaN(nx) || Number.isNaN(ny) || i === 0 ? x.localeCompare(y, "fr", { numeric: true }) : nx - ny);
      });
      if (!lignes.length) return; // aucune mutation à attendre : pas de tri annoncé
      enTri = true;
      table.tBodies[0].append(...lignes);
      marquer(th, sens);
    });
  });
  new MutationObserver(() => (enTri ? (enTri = false) : marquer(null))).observe(table.tBodies[0], { childList: true });
  marquer(null);
}
