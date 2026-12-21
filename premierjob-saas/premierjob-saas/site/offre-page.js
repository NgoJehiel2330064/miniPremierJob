// PremierJob — page d'une offre (/o/<id>) : le formulaire de candidature s'ouvre sur la même page,
// la description se replie après 4 lignes, et le clic vers le site d'un employeur est compté.
(function () {
  const donnees = document.getElementById("pj-offre");
  let offre = null;
  try { offre = JSON.parse(donnees ? donnees.textContent : "null"); } catch (e) { offre = null; }

  // « Lire la suite » seulement si la description dépasse 4 lignes
  document.querySelectorAll("[data-replie]").forEach((p) => {
    const b = p.parentElement.querySelector("[data-lire-suite]");
    if (b) b.hidden = !(p.scrollHeight > p.clientHeight + 2);
  });

  document.addEventListener("click", (e) => {
    const lire = e.target.closest("[data-lire-suite]");
    if (lire) {
      const p = lire.parentElement.querySelector("[data-replie]"), ouvert = p.classList.toggle("ouvert");
      lire.textContent = ouvert ? "Réduire" : "Lire la suite"; lire.setAttribute("aria-expanded", ouvert);
      return;
    }
    const postuler = e.target.closest("[data-postuler]");
    // Sans le formulaire (script bloqué), le lien mène à l'offre sur l'accueil.
    if (postuler && offre && window.PJ && window.PJ.Postuler && window.supabase) {
      e.preventDefault();
      window.PJ.Postuler.ouvrir(offre);
      return;
    }
    const sortant = e.target.closest("a[data-sortant]");
    if (sortant && window.PJ && window.PJ.Postuler) window.PJ.Postuler.noterClicExterne(sortant.dataset.sortant);
  });

  // Arrivée depuis un partage « …/o/<id>#postuler » : le formulaire s'ouvre tout de suite
  if (location.hash === "#postuler" && offre && window.PJ && window.PJ.Postuler) window.PJ.Postuler.ouvrir(offre);
})();
