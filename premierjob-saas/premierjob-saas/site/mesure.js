// PremierJob — d'où viennent les gens (mesure simple, sans cookie, sans identifiant).
// 1. Provenance de la visite : utm_source de l'adresse (liens Facebook, alertes…), sinon le site d'où
//    l'on arrive (Google, Facebook…), sinon « direct ».
// 2. Elle est gardée 30 jours sur l'appareil (localStorage), pour qu'une inscription faite plus tard
//    soit comptée pour la bonne source. Une visite « direct » n'efface pas une source connue.
// 3. Une visite est comptée une fois par onglet (table « visites » : provenance, campagne, type de page,
//    rien d'autre). Les robots et la page admin ne sont pas comptés.
// Lecture : window.PJ_PROVENANCE() → { provenance, campagne } pour les inscriptions et candidatures.
(function () {
  var CLE = "pj_prov", DUREE = 30 * 864e5;
  var slug = function (t) {
    t = String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 60);
    return t || null;
  };
  var SITES = [
    [/(^|\.)google\./, "google"], [/(^|\.)bing\.com$/, "bing"], [/(^|\.)duckduckgo\.com$/, "duckduckgo"], [/(^|\.)yahoo\./, "yahoo"],
    [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, "facebook"], [/(^|\.)instagram\.com$/, "instagram"],
    [/(^|\.)tiktok\.com$/, "tiktok"], [/(^|\.)reddit\.com$/, "reddit"], [/(^|\.)linkedin\.com$/, "linkedin"],
    [/(^|\.)(t\.co|x\.com|twitter\.com)$/, "x"], [/(^|\.)(mail\.google\.com|outlook\.live\.com|outlook\.office\.com)$/, "courriel"]
  ];
  function lire() {
    try { var o = JSON.parse(localStorage.getItem(CLE) || "null"); if (o && Date.now() - o.t < DUREE) return o; } catch (e) { /* stockage bloqué */ }
    return null;
  }
  function calculer() {
    var q = new URLSearchParams(location.search), src = slug(q.get("utm_source") || q.get("ref")), camp = slug(q.get("utm_campaign"));
    if (src) return { s: src, c: camp };
    var r = "";
    try { r = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : ""; } catch (e) { r = ""; }
    if (!r || r === location.hostname.replace(/^www\./, "") || /(^|\.)premierjob\.ca$/.test(r)) return null; // navigation interne ou accès direct
    // mail.google.com avant google.
    if (/(^|\.)mail\.google\.com$/.test(r)) return { s: "courriel", c: null };
    for (var i = 0; i < SITES.length; i++) if (SITES[i][0].test(r)) return { s: SITES[i][1], c: null };
    return { s: slug(r), c: null }; // autre site : on garde son nom de domaine (ex. cjesag.qc.ca)
  }
  var actuelle = calculer(), gardee = lire();
  if (actuelle) { gardee = { s: actuelle.s, c: actuelle.c, t: Date.now() }; try { localStorage.setItem(CLE, JSON.stringify(gardee)); } catch (e) { /* rien */ } }
  window.PJ_PROVENANCE = function () {
    var g = lire();
    return { provenance: g ? g.s : "direct", campagne: g ? g.c || null : null };
  };

  // Compter la visite (une fois par onglet)
  var p = location.pathname;
  if (/admin/.test(p) || navigator.webdriver) return;
  try { if (sessionStorage.getItem("pj_vu")) return; sessionStorage.setItem("pj_vu", "1"); } catch (e) { /* on compte quand même */ }
  var page = p === "/" || p === "/index.html" ? "accueil" : /^\/o\//.test(p) ? "offre" : /^\/emplois\/./.test(p) ? "ville"
    : /^\/emploi-etudiant/.test(p) ? "etudiant" : /^\/emplois/.test(p) ? "emplois" : /^\/employeur/.test(p) ? "employeur" : "autre";
  var cfg = window.PJ_CONFIG || {};
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) return;
  // Provenance de CETTE visite (pas celle gardée) : une visite directe compte comme « direct ».
  var corps = { provenance: actuelle ? actuelle.s : "direct", campagne: actuelle ? actuelle.c : null, page: page };
  try {
    fetch(cfg.supabaseUrl + "/rest/v1/visites", {
      method: "POST", keepalive: true,
      headers: { apikey: cfg.supabaseAnonKey, Authorization: "Bearer " + cfg.supabaseAnonKey, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(corps)
    }).catch(function () { /* mesure facultative */ });
  } catch (e) { /* mesure facultative */ }
})();
