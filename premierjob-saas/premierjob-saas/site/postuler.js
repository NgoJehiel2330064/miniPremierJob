// PremierJob — formulaire de candidature, partagé par l'accueil (fiche en modale) et les pages d'offre /o/<id>.
// Visible au départ : prénom, téléphone OU courriel (un seul obligatoire), 4 boutons de disponibilités
// (« Préciser jour par jour » replié) et le consentement. Nom, ville, transport, CV et présentation sont
// dans le bloc replié « Ajouter mon CV ou un mot (facultatif) ».
// Les infos du candidat sont gardées sur l'appareil (localStorage « pj_moi ») pour préremplir la suivante.
// Champ piège anti-robots : hors du parcours clavier (tabindex=-1, inert, aria-hidden, autocomplete=off),
// et la fenêtre donne le focus au titre à l'ouverture, jamais au champ piège.
// Utilisation : PJ.Postuler.ouvrir(offre, { onEnvoye(candidature) {} })
(function () {
  const PJ = window.PJ;
  if (!PJ) return;
  const { esc } = PJ;
  const $ = (s, r) => (r || document).querySelector(s);

  // ----- Mémoire de l'appareil -----
  const memo = {
    get() { try { return JSON.parse(localStorage.getItem("pj_moi") || "{}"); } catch (e) { return {}; } },
    set(v) { try { localStorage.setItem("pj_moi", JSON.stringify(v)); } catch (e) { /* stockage bloqué */ } },
  };
  // « Mes candidatures » (même format que l'accueil)
  const mes = {
    liste() { try { return JSON.parse(localStorage.getItem("pj_candidatures") || "[]"); } catch (e) { return []; } },
    ajouter(c) {
      const l = mes.liste().filter((x) => x.id !== c.id && !(x.local && x.offre_id === c.offre_id));
      l.unshift({ ...c, date: new Date().toISOString(), reponses: {} });
      try { localStorage.setItem("pj_candidatures", JSON.stringify(l.slice(0, 50))); } catch (e) { /* stockage bloqué */ }
    },
  };

  // ----- Disponibilités en 4 boutons -----
  const SEM = ["lun", "mar", "mer", "jeu", "ven"], TOUS = [...SEM, "sam", "dim"];
  const GROUPES = [
    ["Jours de semaine", SEM.map((j) => j + "-jour")],
    ["Soirs", SEM.map((j) => j + "-soir")],
    ["Fins de semaine", ["sam-jour", "sam-soir", "dim-jour", "dim-soir"]],
    ["Nuits", TOUS.map((j) => j + "-nuit")],
  ];

  const FORM = `
  <form id="applyForm" novalidate>
    <div class="hp" aria-hidden="true" inert><label for="site_web2">Ne pas remplir<input type="text" id="site_web2" name="site_web" tabindex="-1" autocomplete="off"></label></div>
    <div class="apply-tete"><span class="small" id="applyEmp"></span><h3 id="applyT" tabindex="-1" autofocus></h3></div>
    <div id="applyFields" class="apply-champs">
      <label for="a_prenom">Prénom<input type="text" id="a_prenom" name="prenom" required maxlength="60" autocomplete="given-name" enterkeyhint="next"></label>
      <div class="field-groupe" role="group" aria-labelledby="a_contactT">
        <div class="lbl" id="a_contactT">Comment l'employeur te joint <span class="opt">(un des deux suffit)</span></div>
        <div class="grid2 serre">
          <label for="a_tel">Téléphone<input type="tel" id="a_tel" name="telephone" maxlength="30" autocomplete="tel" inputmode="tel" placeholder="418 555-0123"></label>
          <label for="a_courriel">Courriel<input type="email" id="a_courriel" name="courriel" maxlength="160" autocomplete="email" inputmode="email" placeholder="toi@exemple.com"></label>
        </div>
      </div>
      <fieldset><legend>Quand peux-tu travailler?</legend>
        <div class="chips rapides" id="a_rapides"></div>
        <div id="a_fit" class="small" role="status"></div>
        <details class="plus" id="a_jours"><summary>Préciser jour par jour</summary>
          <div class="small" style="margin-bottom:8px">Les cases encadrées sont les quarts requis pour ce poste.</div>
          <div class="avail"><table id="a_avail" aria-label="Tes disponibilités jour par jour"></table></div></details>
      </fieldset>
      <details class="plus" id="a_plus"><summary>Ajouter mon CV ou un mot <span class="opt">(facultatif)</span></summary>
        <div class="plus-corps">
          <div class="grid2 serre">
            <label for="a_nom">Nom<input type="text" id="a_nom" name="nom" maxlength="80" autocomplete="family-name"></label>
            <label for="a_ville">Ville où tu habites<select id="a_ville" name="ville"></select></label>
          </div>
          <fieldset><legend>Comment tu te déplaces?</legend><div class="chips" id="a_transport"></div></fieldset>
          <div class="field">
            <span>Ton CV <span class="opt">(PDF ou Word, 5 Mo max)</span></span>
            <label class="drop" for="a_cv"><input type="file" id="a_cv" name="cv" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
              <span class="drop-t" id="a_cvNom">Ajouter mon CV</span><span class="drop-s">Presque tous les employeurs le demandent. Sans CV, ta candidature passe quand même.</span></label>
          </div>
          <label for="a_msg">Un mot pour l'employeur <span class="opt" id="a_msgOpt">(conseillé si tu n'as pas de CV)</span><textarea id="a_msg" name="message" maxlength="1500" rows="4" placeholder="Qui tu es, ce que tu sais faire (même bénévolat, école, sport) et quand tu peux commencer."></textarea><span class="opt" id="a_msgNb" aria-live="polite"></span></label>
        </div>
      </details>
      <label class="consent" for="a_consent"><input type="checkbox" id="a_consent" required>
        <span>J'ai 14 ans ou plus, et j'accepte que PremierJob transmette ma candidature (et mon CV si je l'ajoute) à <b class="applyEmp2"></b> pour ce poste. <a href="/confidentialite.html" target="_blank" rel="noopener">Confidentialité</a> <span class="opt">Moins de 14 ans : un parent doit nous écrire à premierjob.ca@gmail.com.</span></span>
      </label>
      <label class="consent" for="a_alertes" id="a_alertesL" hidden><input type="checkbox" id="a_alertes">
        <span>Envoie-moi aussi par courriel les prochaines offres qui vont avec mon horaire (facultatif).</span>
      </label>
      <div class="actions"><button class="btn" type="submit" id="applyBtn">Envoyer ma candidature</button><button class="btn ghost" type="button" data-apply-close>Annuler</button></div>
    </div>
    <div id="applyMsg" role="status"></div>
    <div id="applyDone" hidden></div>
  </form>`;

  let dlg = null, offre = null, opts = {}, aDispo = new Set(), aTransport = "", rapides = [], trBtns = [];

  function monter() {
    dlg = document.getElementById("apply");
    if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "apply"; document.body.appendChild(dlg); }
    dlg.setAttribute("aria-labelledby", "applyT");
    dlg.innerHTML = FORM;
    PJ.remplirVilles($("#a_ville"), { autre: true });
    rapides = GROUPES.map(([l, ks]) => {
      const b = PJ.chip(l, false, () => {
        const tout = ks.every((k) => aDispo.has(k)), v = new Set(aDispo);
        ks.forEach((k) => (tout ? v.delete(k) : v.add(k)));
        aDispo = PJ.grilleDispos($("#a_avail"), [...v]); marquerRequis(); majDispos();
      });
      b.dataset.ks = ks.join(","); $("#a_rapides").appendChild(b); return b;
    });
    trBtns = Object.entries(PJ.TRANSPORTS).map(([k, l]) => {
      const b = PJ.chip(l, false, () => { aTransport = aTransport === k ? "" : k; trBtns.forEach((x) => x.setAttribute("aria-pressed", x.dataset.k === aTransport)); });
      b.dataset.k = k; $("#a_transport").appendChild(b); return b;
    });
    $("#a_avail").addEventListener("click", () => setTimeout(majDispos, 0));
    $("#a_cv").addEventListener("change", (e) => {
      const fi = e.target.files[0], err = PJ.verifierCV(fi);
      $("#a_cvNom").textContent = fi ? (err || "✓ " + fi.name) : "Ajouter mon CV";
      $("#a_cvNom").closest(".drop").classList.toggle("ok", !!fi && !err);
      $("#a_cvNom").closest(".drop").classList.toggle("bad", !!err);
      majPresentation();
    });
    $("#a_msg").addEventListener("input", majPresentation);
    $("#a_courriel").addEventListener("input", majAlertes);
    $("#applyForm").addEventListener("submit", envoyer);
    dlg.addEventListener("click", (e) => {
      if (e.target.closest("[data-apply-close]")) dlg.close();
      else if (e.target === dlg) dlg.close(); // toucher le fond ferme la fenêtre
    });
  }

  function marquerRequis() {
    const req = new Set(offre && !offre.dispos_a_confirmer ? offre.creneaux_obligatoires || [] : []);
    document.querySelectorAll("#a_avail .slot").forEach((b) => b.classList.toggle("requis-offre", req.has(b.dataset.k)));
  }
  function majDispos() {
    rapides.forEach((b) => b.setAttribute("aria-pressed", b.dataset.ks.split(",").every((k) => aDispo.has(k))));
    const el = $("#a_fit"), f = PJ.jumelerV2(offre, { dispos: [...aDispo] });
    if (f.inconnu) { el.className = "small"; el.textContent = PJ.DISPOS_A_CONFIRMER + " Indique quand même quand tu es libre : l'employeur le verra."; return; }
    if (!aDispo.size) { el.className = "small"; el.textContent = "Touche tout ce qui marche pour toi."; return; }
    if (f.manquants.length) { el.className = "msg info"; el.textContent = "Ce poste demande aussi : " + f.manquants.map(PJ.nomCreneau).join(", ") + ". Tu peux quand même postuler : l'employeur verra tes disponibilités."; return; }
    el.className = "fit ok"; el.textContent = (offre.creneaux_obligatoires || []).length ? "✓ Tes disponibilités couvrent les quarts requis." : "✓ C'est noté.";
  }
  function majPresentation() {
    const fi = $("#a_cv").files[0], avecCV = !!(fi && !PJ.verifierCV(fi));
    $("#a_msgOpt").textContent = avecCV ? "(facultatif)" : "(conseillé si tu n'as pas de CV)";
    const n = $("#a_msg").value.length; $("#a_msgNb").textContent = n > 1200 ? `${n} / 1500` : "";
  }
  const courrielOk = (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
  function majAlertes() { $("#a_alertesL").hidden = !courrielOk($("#a_courriel").value.trim()); }

  function ouvrir(o, options) {
    if (!o) return;
    if (!dlg) monter();
    offre = o; opts = options || {};
    const f = $("#applyForm"); f.reset();
    const m = memo.get();
    f.prenom.value = m.prenom || ""; f.telephone.value = m.telephone || ""; f.courriel.value = m.courriel || "";
    f.nom.value = m.nom || ""; if (m.ville) f.ville.value = m.ville;
    aTransport = m.transport || ""; trBtns.forEach((x) => x.setAttribute("aria-pressed", x.dataset.k === aTransport));
    aDispo = PJ.grilleDispos($("#a_avail"), m.dispos || []);
    marquerRequis(); majDispos();
    // Quarts requis : on déplie la grille pour qu'ils se voient ; le bloc facultatif reste replié
    $("#a_jours").open = !!(o.creneaux_obligatoires || []).length && !o.dispos_a_confirmer;
    $("#a_plus").open = false;
    $("#applyT").textContent = o.titre;
    $("#applyEmp").textContent = o.employeur + " · " + o.ville;
    dlg.querySelectorAll(".applyEmp2").forEach((el) => { el.textContent = o.employeur; });
    $("#a_cvNom").textContent = "Ajouter mon CV"; $("#a_cvNom").closest(".drop").classList.remove("ok", "bad");
    majPresentation(); majAlertes();
    $("#applyFields").hidden = false; $("#applyDone").hidden = true; $("#applyDone").innerHTML = "";
    $("#applyMsg").className = ""; $("#applyMsg").textContent = "";
    dlg.showModal();
    // Le focus va au titre (pas de clavier qui s'ouvre, jamais le champ piège)
    try { $("#applyT").focus({ preventScroll: true }); } catch (e) { /* rien */ }
    dlg.scrollTop = 0;
    PJ.track("postuler-ouvert/" + o.id);
  }

  // Ce qui se passe ensuite, sans promettre plus que ce que l'équipe fait vraiment.
  function suite(row, o) {
    const ref = row.id.slice(0, 8).toUpperCase();
    const etapes = [
      row.courriel ? `Tu reçois une confirmation à <b>${esc(row.courriel)}</b> (regarde aussi les indésirables).` : "",
      `L'équipe PremierJob présente ta candidature à <b>${esc(o.employeur)}</b>${row.cv_path ? ", avec ton CV" : ""}.`,
      `Si l'employeur veut te rencontrer, il te contacte directement${row.telephone ? ", souvent par téléphone : réponds même si le numéro est inconnu" : " par courriel"}.`,
      "Pas de nouvelles après une semaine? C'est fréquent : continue de postuler à d'autres offres qui vont avec ton horaire.",
    ].filter(Boolean);
    return `<div class="msg ok" style="display:grid;gap:8px">
      <b style="font-size:16px">C'est envoyé, ${esc(row.prenom)}!</b>
      <span>Référence : ${ref}. Voici la suite :</span>
      <ol class="suite">${etapes.map((t) => `<li>${t}</li>`).join("")}</ol>
      ${row.cv_path ? "" : '<span class="small">Conseil : joins ton CV à ta prochaine candidature et apporte-le à l\'entrevue.</span>'}
    </div>
    <div class="actions"><a class="btn" href="/#offres" data-apply-close data-voir-offres>Voir d'autres offres</a><button class="btn ghost" type="button" data-apply-close>Fermer</button></div>`;
  }

  async function envoyer(e) {
    e.preventDefault();
    const f = e.target, msg = $("#applyMsg"), btn = $("#applyBtn"), o = offre;
    const say = (cls, t) => { msg.className = "msg " + cls; msg.textContent = t; };
    const fini = (html) => { msg.className = ""; msg.textContent = ""; $("#applyFields").hidden = true; $("#applyDone").innerHTML = html; $("#applyDone").hidden = false; dlg.scrollTop = 0; };
    if (f.site_web.value) return fini('<div class="msg ok">Candidature envoyée.</div>');
    const v = (n) => f[n].value.trim();
    const tel = v("telephone"), courriel = v("courriel");
    if (!v("prenom")) { f.prenom.focus(); return say("err", "Entre ton prénom."); }
    if (!tel && !courriel) { f.telephone.focus(); return say("err", "Entre ton téléphone ou ton courriel : l'employeur doit pouvoir te joindre."); }
    if (tel && tel.replace(/\D/g, "").length < 10) { f.telephone.focus(); return say("err", "Le téléphone doit avoir 10 chiffres (ex. : 418 555-0123)."); }
    if (courriel && !courrielOk(courriel)) { f.courriel.focus(); return say("err", "Ce courriel ne semble pas valide."); }
    if (!aDispo.size) return say("err", "Touche au moins un moment où tu peux travailler (ex. : Fins de semaine).");
    const fichier = f.cv.files[0], errCV = PJ.verifierCV(fichier);
    if (errCV) { $("#a_plus").open = true; return say("err", errCV); }
    if (!$("#a_consent").checked) return say("err", "Coche la case pour accepter que ta candidature soit transmise.");
    const id = PJ.uuid();
    const row = {
      id, offre_id: o.id, prenom: v("prenom"), nom: v("nom") || null, courriel: courriel || null, telephone: tel || null,
      ville: f.ville.value || null, transport: aTransport || null, dispos: [...aDispo], message: v("message") || null, consentement: true,
      consentement_texte: ("v1 · 14 ans ou plus · transmission de ma candidature et de mon CV à " + o.employeur + " pour « " + o.titre + " »").slice(0, 400),
    };
    btn.disabled = true;
    try {
      if (fichier) { btn.textContent = "Envoi du CV…"; row.cv_path = await PJ.deposerCV(fichier); }
      btn.textContent = "Envoi…";
      const { error } = await PJ.insererAvecRepli("candidatures", { ...row, ...PJ.provenance() }, PJ.COLONNES_PROVENANCE);
      if (error) {
        if (error.code === "23505") return say("info", "Tu as déjà postulé à cette offre avec ces coordonnées.");
        if (error.code === "42501") return say("err", "Cette offre n'est plus disponible. Regarde les autres offres.");
        // Base pas encore à jour : le courriel y est encore obligatoire
        if (error.code === "23502" || error.code === "23514") { f.courriel.focus(); return say("err", "Ajoute aussi ton courriel pour envoyer ta candidature."); }
        if (/PJ_/.test(error.message || "")) return say("err", PJ.messageErreur(error));
        throw error;
      }
      memo.set({ ...memo.get(), prenom: row.prenom, nom: row.nom || "", courriel: row.courriel || "", telephone: row.telephone || "", ville: row.ville || "", transport: row.transport || "", dispos: row.dispos });
      mes.ajouter({ id, courriel: row.courriel, offre_id: o.id, titre: o.titre, employeur: o.employeur, canal: "interne" });
      PJ.track("candidature/" + o.id);
      if (row.courriel && $("#a_alertes").checked) {
        try {
          await PJ.insererAvecRepli("candidats", { prenom: row.prenom, nom: row.nom || "", courriel: row.courriel, telephone: row.telephone, ville: row.ville,
            transport: row.transport, dispos: row.dispos, cv_path: row.cv_path || null, types: [], consentement: true, ...PJ.provenance() }, PJ.COLONNES_PROVENANCE);
        } catch (x) { /* déjà inscrit : sans effet */ }
      }
      fini(suite(row, o));
      if (opts.onEnvoye) try { opts.onEnvoye(row); } catch (x) { /* rien */ }
    } catch (err) {
      say("err", err.message === "config" || err.message === "lib" ? PJ.configMessage(err)
        : (err.statusCode || err.status) ? "Ton CV n'a pas pu être envoyé. Essaie en PDF, ou postule sans CV."
        : PJ.messageErreur(err, "L'envoi n'a pas fonctionné. Vérifie ta connexion et réessaie : tes réponses sont toujours là."));
    } finally { btn.disabled = false; btn.textContent = "Envoyer ma candidature"; }
  }

  // Clic sur « Postuler sur le site de … » : compté comme une candidature externe (anonyme, sans donnée personnelle).
  // Une seule fois par offre et par appareil et par jour, pour ne pas compter les doubles clics.
  function noterClicExterne(offreId) {
    try {
      const cle = "pj_clic_" + offreId + "_" + new Date().toISOString().slice(0, 10);
      if (sessionStorage.getItem(cle) || localStorage.getItem(cle)) return;
      localStorage.setItem(cle, "1");
    } catch (e) { /* on compte quand même */ }
    const cfg = window.PJ_CONFIG || {};
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) return;
    const p = window.PJ_PROVENANCE ? window.PJ_PROVENANCE() : { provenance: "direct", campagne: null };
    try {
      fetch(cfg.supabaseUrl + "/rest/v1/clics_externes", {
        method: "POST", keepalive: true,
        headers: { apikey: cfg.supabaseAnonKey, Authorization: "Bearer " + cfg.supabaseAnonKey, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ offre_id: offreId, provenance: p.provenance, campagne: p.campagne || null, page: /^\/o\//.test(location.pathname) ? "offre" : "accueil" }),
      }).catch(() => { /* mesure facultative */ });
    } catch (e) { /* mesure facultative */ }
    PJ.track("clic-sortant/" + offreId);
  }

  PJ.Postuler = { ouvrir, memo, mes, GROUPES, noterClicExterne };
})();
