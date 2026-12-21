// PremierJob — page publique d'une offre (Netlify Edge Function), /o/<id>
// - Une vraie page lisible (aussi sans JavaScript), avec un bouton « Postuler ».
// - Les balises Open Graph pour les aperçus de partage (Messenger, Facebook…).
// - Les données JobPosting (JSON-LD) pour apparaître dans Google Emplois (toutes les offres publiées).
// - Offre fermée ou introuvable : code 404 et page « plus disponible » (Google la retire).
// Utilise seulement la clé publique : le public ne lit que les offres publiées.

const SUPABASE_URL = "https://hejkousthfnfckblwkqw.supabase.co";
const CLE_PUBLIQUE = "sb_publishable_rgYHtZv4yq6S39nzOAhVKQ_RptFXlad";
const COLONNES = "id,titre,employeur,ville,lieu,salaire,type,description,qualification,date_debut,nb_postes,verifie_le,publiee_le,creneaux_obligatoires,creneaux_souhaites,horaires,candidature_externe,offre_publique,lien,date_limite,dispos_a_confirmer";
// Adresse officielle du site : la seule que Google doit retenir (balise canonique, plan du site, partages).
export const SITE = "https://premierjob.ca";
// Anciennes adresses du même site : on y renvoie (301) vers l'adresse officielle pour éviter les pages en double.
const ANCIENS_HOTES = ["premierjob-saguenay.netlify.app", "premierjob-seven.vercel.app"];
export const versSiteOfficiel = (url) =>
  ANCIENS_HOTES.includes(url.hostname) ? Response.redirect(SITE + url.pathname + url.search, 301) : null;

// Villes couvertes, avec l'adresse de leur page (/emplois/<slug>).
export const VILLES = {
  chicoutimi: "Chicoutimi",
  jonquiere: "Jonquière",
  "la-baie": "La Baie",
  laterriere: "Laterrière",
  alma: "Alma",
};
const slugVille = (v) => Object.keys(VILLES).find((k) => VILLES[k] === v);

const VALIDITE_JOURS = 30; // une offre non reconfirmée n'est plus annoncée à Google après 30 jours

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Coupe un texte à `max` caractères sans couper un mot, avec « … » à la fin.
// Google tronque les titres (~60-65 car.) et les descriptions (~155-160 car.) trop longs.
export function couper(texte, max) {
  const t = String(texte ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const coupe = t.slice(0, max - 1);
  const espace = coupe.lastIndexOf(" ");
  return (espace > max * 0.6 ? coupe.slice(0, espace) : coupe).replace(/[\s·,;:.(-]+$/, "") + "…";
}
export const TITRE_MAX = 65, DESC_MAX = 155;
const JOURS = { lun: "lundi", mar: "mardi", mer: "mercredi", jeu: "jeudi", ven: "vendredi", sam: "samedi", dim: "dimanche" };
const MOMENTS = { jour: "jour", soir: "soir", nuit: "nuit" };
const creneau = (k) => { const [j, m] = String(k).split("-"); return `${JOURS[j] || j} ${MOMENTS[m] || m}`; };
// Mêmes règles d'affichage que le site (common.js)
export const nettoyerLieu = (l) => String(l || "").replace(/\s*\bType\s*:[\s\S]*$/i, "").replace(/[\s,;·-]+$/, "").trim();
export const exigences = (q) => String(q || "").split(/\n+/).map((x) => x.replace(/^\s*[-–•·*]\s*/, "").trim()).filter(Boolean);
const HORAIRES = { jour: "Jour", soirs: "Soirs", nuit: "Nuit", fds: "Fins de semaine", flexible: "Flexible" };
export const lienEtiquete = (u) => { try { const x = new URL(u); if (!/^https?:$/.test(x.protocol)) return null; if (!x.searchParams.has("utm_source")) { x.searchParams.set("utm_source", "premierjob"); x.searchParams.set("utm_medium", "referral"); } return x.toString(); } catch (e) { return null; } };
const JOURS_C = [["lun", "Lun"], ["mar", "Mar"], ["mer", "Mer"], ["jeu", "Jeu"], ["ven", "Ven"], ["sam", "Sam"], ["dim", "Dim"]], PERIODES_C = [["jour", "Jour"], ["soir", "Soir"], ["nuit", "Nuit"]];
function grille(oblig, souh) {
  const O = new Set(oblig || []), S = new Set(souh || []);
  if (!O.size && !S.size) return "";
  const lignes = PERIODES_C.filter(([p]) => JOURS_C.some(([j]) => O.has(j + "-" + p) || S.has(j + "-" + p)));
  return `<table class="glect"><tr><th></th>${JOURS_C.map(([, l]) => `<th>${l}</th>`).join("")}</tr>` + lignes.map(([p, pl]) => `<tr><th>${pl}</th>${JOURS_C.map(([j]) => {
    const k = j + "-" + p, e = O.has(k) ? "req" : S.has(k) ? "ideal" : "";
    return `<td><span class="g ${e}">${e === "req" ? "R" : e === "ideal" ? "I" : ""}</span></td>`; }).join("")}</tr>`).join("") + "</table>";
}
export const PREUVE = `<p class="preuve petite"><span class="preuve-i" aria-hidden="true">✓</span><span><b>1re embauche grâce à PremierJob :</b> manutentionnaire chez Bédard Ressources.</span></p>`;
const TYPES_GOOGLE = { "Temps partiel": "PART_TIME", "Temps plein": "FULL_TIME", "Stage": "INTERN", "Été": "TEMPORARY" };
const fmtDate = (d) => { try { return new Date(String(d).length === 10 ? d + "T12:00:00" : d).toLocaleDateString("fr-CA", { day: "numeric", month: "long", year: "numeric" }); } catch (e) { return d; } };

// « 16,10 à 18,50 $/h » → { min: 16.1, max: 18.5 } ; seulement pour un salaire horaire
export function salaireHoraire(texte) {
  const t = String(texte || "");
  if (!/\/\s*h\b|heure/i.test(t)) return null;
  const n = (t.match(/\d+(?:[,.]\d+)?/g) || []).map((x) => parseFloat(x.replace(",", "."))).filter((x) => x > 5 && x < 200);
  if (!n.length) return null;
  return { min: n[0], max: n.length > 1 && n[1] > n[0] ? n[1] : null };
}

export function jobPosting(o, page) {
  const debut = o.publiee_le || o.verifie_le;
  const base = o.verifie_le ? new Date(o.verifie_le + "T23:59:00-05:00") : new Date(debut);
  const valide = new Date(base.getTime() + VALIDITE_JOURS * 864e5);
  const req = (o.creneaux_obligatoires || []).map(creneau), ideal = (o.creneaux_souhaites || []).map(creneau);
  const desc = [
    `<p>${esc(o.description || "")}</p>`,
    "<p><b>Aucune expérience professionnelle préalable exigée.</b></p>",
    o.qualification ? `<p>Exigence : ${esc(o.qualification)}</p>` : "",
    req.length ? `<p>Quarts requis : ${esc(req.join(", "))}</p>` : "",
    ideal.length ? `<p>Quarts souhaités : ${esc(ideal.join(", "))}</p>` : "",
  ].join("");
  const j = {
    "@context": "https://schema.org/", "@type": "JobPosting",
    title: o.titre, description: desc,
    identifier: { "@type": "PropertyValue", name: "PremierJob", value: o.id },
    datePosted: String(debut).slice(0, 10),
    validThrough: valide.toISOString(),
    hiringOrganization: { "@type": "Organization", name: o.employeur },
    jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", ...(nettoyerLieu(o.lieu) ? { streetAddress: nettoyerLieu(o.lieu) } : {}), addressLocality: o.ville, addressRegion: "QC", addressCountry: "CA" } },
    experienceRequirements: "no requirements",
    directApply: !o.candidature_externe,
    url: page,
  };
  if (TYPES_GOOGLE[o.type]) j.employmentType = TYPES_GOOGLE[o.type];
  if (o.nb_postes > 1) j.totalJobOpenings = o.nb_postes;
  if (o.date_debut) j.jobStartDate = o.date_debut;
  const s = salaireHoraire(o.salaire);
  if (s) j.baseSalary = { "@type": "MonetaryAmount", currency: "CAD", value: s.max ? { "@type": "QuantitativeValue", minValue: s.min, maxValue: s.max, unitText: "HOUR" } : { "@type": "QuantitativeValue", value: s.min, unitText: "HOUR" } };
  return j;
}

const json = (x) => JSON.stringify(x).replace(/</g, "\\u003c");

export function gabarit({ titre, desc, page, origin, corps, jsonld, indexer, scripts }) {
  desc = couper(desc, DESC_MAX);
  return `<!DOCTYPE html><html lang="fr-CA"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(titre)}</title><meta name="description" content="${esc(desc)}">
${indexer ? "" : '<meta name="robots" content="noindex">'}
<meta name="theme-color" content="#f8f7f4">
<meta property="og:type" content="website"><meta property="og:site_name" content="PremierJob Saguenay"><meta property="og:locale" content="fr_CA">
<meta property="og:title" content="${esc(titre)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(page)}"><meta property="og:image" content="${esc(origin)}/og.jpg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="${esc(page)}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Instrument+Serif:ital@0;1&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/styles.css">
<script src="/theme.js"></script>
<script src="/config.js" defer></script><script src="/mesure.js" defer></script>
${jsonld ? `<script type="application/ld+json">${json(jsonld)}</script>` : ""}
${scripts || ""}
</head><body>
<div class="glow" aria-hidden="true"></div><div class="page">
<nav class="nav"><div class="wrap"><a class="logo" href="/"><span class="mark">P</span>PremierJob <small>Saguenay</small></a>
<div class="navlinks"><a class="btn ghost sm" href="/#offres">Toutes les offres</a></div></div></nav>
<main class="wrap offre-page">${corps}</main>
<footer><div class="wrap"><div class="foot-row"><span>PremierJob · lancé au Saguenay</span><span><a href="/confidentialite.html">Confidentialité</a> · <a href="/conditions.html">Conditions</a> · <a href="/employeur.html">Afficher une offre</a></span></div></div></footer>
</div></body></html>`;
}

export default async (request) => {
  const url = new URL(request.url);
  const ancien = versSiteOfficiel(url);
  if (ancien) return ancien;
  const id = (url.pathname.split("/")[2] || "").toLowerCase();
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.redirect(url.origin + "/", 302);
  const page = `${SITE}/o/${id}`;

  let o = null, erreur = false;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/offres?id=eq.${id}&statut=eq.published&select=${COLONNES}`, {
      headers: { apikey: CLE_PUBLIQUE, Authorization: `Bearer ${CLE_PUBLIQUE}` },
    });
    if (r.ok) o = (await r.json())[0] || null; else erreur = true;
  } catch (e) { erreur = true; }

  if (!o) {
    const corps = `<section class="offre-carte"><h1 class="offre-titre">${erreur ? "Offre momentanément indisponible" : "Cette offre n'est plus disponible"}</h1>
      <p class="lead">${erreur ? "Réessaie dans un instant." : "Le poste est pourvu ou l'offre est fermée."} Voici les offres actuelles, toutes sans expérience exigée.</p>
      <div class="cta"><a class="btn" href="/#offres">Voir les offres</a><a class="btn ghost" href="/#alerte">M'avertir des nouvelles</a></div></section>`;
    return new Response(gabarit({ titre: "Offre non disponible · PremierJob Saguenay", desc: "Cette offre est pourvue ou fermée. Voir les offres actuelles sur PremierJob.", page, origin: SITE, corps, indexer: false }), {
      status: erreur ? 503 : 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" },
    });
  }

  // Titre de l'onglet et de Google : poste · employeur (ville), raccourci si trop long.
  const titre = [`${o.titre} · ${o.employeur} (${o.ville})`, `${o.titre} · ${o.employeur}`, `${o.titre} (${o.ville})`]
    .find((t) => t.length <= TITRE_MAX) || couper(o.titre, TITRE_MAX);
  const desc = `Sans expérience exigée · ${o.type}${o.salaire ? " · " + o.salaire : ""}. ${o.description || ""}`;
  const ligne = (k, v) => (v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : "");
  const lieu = nettoyerLieu(o.lieu), exig = exigences(o.qualification), lienExt = lienEtiquete(o.lien);
  // Mode de candidature, comme sur l'accueil : une offre publique se postule via PremierJob ;
  // une offre « formulaire de l'employeur » renvoie directement sur son site.
  const externe = !!(o.candidature_externe && lienExt && !o.offre_publique);
  const horaire = o.dispos_a_confirmer || !(o.horaires || []).length ? "À confirmer avec l'employeur" : o.horaires.map((x) => HORAIRES[x] || x).join(", ");
  const bouton = externe
    ? `<a class="btn" href="${esc(lienExt)}" target="_blank" rel="noopener" data-sortant="${esc(o.id)}">${o.employeur.length <= 24 ? "Postuler sur le site de " + esc(o.employeur) : "Postuler sur leur site"} ↗</a>`
    : `<a class="btn" href="/#offre-${esc(o.id)}" data-postuler>Postuler · 2 min</a>`;
  const mode = externe
    ? `Gratuit. Tu postules directement sur le site officiel de ${esc(o.employeur)} : PremierJob ne reçoit pas ta candidature. Si on te demande comment tu as connu l'entreprise, écris <b>PremierJob</b>.`
    : o.offre_publique
    ? `Gratuit, sans compte. Offre reprise d'une annonce publique de ${esc(o.employeur)}. Tu postules ici : PremierJob présente ta candidature à l'employeur, avec ton accord.`
    : `Gratuit, sans compte. Tu postules ici : PremierJob transmet ta candidature à ${esc(o.employeur)}, avec ton accord.`;
  const g = o.dispos_a_confirmer ? "" : grille(o.creneaux_obligatoires, o.creneaux_souhaites);
  const corps = `<article class="offre-carte">
    <div class="tags">${o.offre_publique ? `<span class="badge">Offre publique</span>` : `<span class="badge ok">✓ Sans expérience exigée · vérifiée avec l'employeur</span>`}</div>
    <h1 class="offre-titre">${esc(o.titre)}</h1>
    <p class="offre-emp">${esc(o.employeur)} · ${esc(o.ville)}</p>
    <dl class="faits">
      <div><dt>Salaire</dt><dd>${o.salaire ? esc(o.salaire) : "Non affiché"}</dd></div>
      <div><dt>Horaire</dt><dd>${esc(horaire)}</dd></div>
      <div><dt>Lieu</dt><dd>${esc(lieu || o.ville)}</dd></div>
    </dl>
    ${PREUVE}
    ${o.description ? `<div class="desc-bloc"><p class="desc replie" data-replie>${esc(o.description)}</p><button class="lire-suite" type="button" data-lire-suite hidden aria-expanded="false">Lire la suite</button></div>` : ""}
    ${exig.length ? `<div class="exige"><div class="exige-t">Exigé</div><ul>${exig.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
    <dl class="kv">
      ${ligne("Type", o.type)}${o.nb_postes > 1 ? ligne("Postes", String(o.nb_postes)) : ""}${o.date_debut ? ligne("Début", fmtDate(o.date_debut)) : ""}
      ${o.date_limite ? ligne("Postuler avant", fmtDate(o.date_limite)) : ""}${o.verifie_le ? ligne("Vérifiée le", fmtDate(o.verifie_le)) : ""}
    </dl>
    ${g ? `<details class="plus quarts"><summary>Quarts jour par jour</summary><p class="small" style="margin:0 0 6px"><span class="g req">R</span> requis · <span class="g ideal">I</span> idéal</p>${g}</details>` : ""}
    <p class="small mode" style="margin:0">${mode}</p>
    <div class="cta-colle">${bouton}</div>
    <div class="cta"><a class="btn ghost" href="/#offres">Voir les autres offres</a></div>
    ${slugVille(o.ville) ? `<p class="small" style="margin:0"><a href="/emplois/${slugVille(o.ville)}">Autres emplois sans expérience à ${esc(o.ville)}</a> · <a href="/emploi-etudiant">Emploi étudiant au Saguenay</a></p>` : ""}
  </article>`;
  // Le formulaire s'ouvre sur cette page (postuler.js) ; sans JavaScript, le bouton mène à l'offre sur l'accueil.
  const pourFormulaire = { id: o.id, titre: o.titre, employeur: o.employeur, ville: o.ville, creneaux_obligatoires: o.creneaux_obligatoires || [], creneaux_souhaites: o.creneaux_souhaites || [], dispos_a_confirmer: !!o.dispos_a_confirmer, offre_publique: !!o.offre_publique };
  const scripts = `<noscript><style>.desc.replie{display:block;-webkit-line-clamp:unset;overflow:visible}</style></noscript>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js" defer></script>
<script src="/common.js" defer></script><script src="/postuler.js" defer></script>
<script type="application/json" id="pj-offre">${json(pourFormulaire)}</script>
<script src="/offre-page.js" defer></script>`;
  // Toutes les offres publiées sont annoncées à Google Emplois (offres publiques comprises : PremierJob est un site d'emploi tiers).
  return new Response(gabarit({ titre, desc, page, origin: SITE, corps, jsonld: jobPosting(o, page), indexer: true, scripts }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
  });
};

export const config = { path: "/o/*" };
