// PremierJob — pages de référencement (Edge Function), lisibles par Google sans JavaScript :
//   /emplois                 toutes les offres
//   /emplois/<ville>         emploi étudiant et premier emploi dans une ville (chicoutimi, jonquiere, la-baie, laterriere, alma)
//   /emploi-etudiant         offres qui conviennent aux étudiants (temps partiel, été, stage, soirs et fins de semaine)
// Chaque page : un titre et un texte propres, des chiffres à jour (offres, temps partiel, soirs et fins de semaine,
// salaires), la liste des offres (liens vers /o/<id>) regroupée, une courte FAQ, un fil d'Ariane et des liens
// vers les autres pages. Une page sans offre n'est pas indexée et montre toutes les offres.
// Utilise seulement la clé publique : le public ne lit que les offres publiées.

import { gabarit, SITE, versSiteOfficiel, VILLES, salaireHoraire } from "./offre.js";
export { VILLES };

const SUPABASE_URL = "https://hejkousthfnfckblwkqw.supabase.co";
const CLE_PUBLIQUE = "sb_publishable_rgYHtZv4yq6S39nzOAhVKQ_RptFXlad";
const COLONNES = "id,titre,employeur,ville,salaire,type,offre_publique,publiee_le,horaires,creneaux_obligatoires,creneaux_souhaites";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Créneaux d'une offre (mêmes règles que le site) : soirs, fins de semaine.
const creneaux = (o) => {
  const k = [...(o.creneaux_obligatoires || []), ...(o.creneaux_souhaites || [])];
  const h = o.horaires || [];
  return {
    soir: k.some((x) => /-soir$/.test(x)) || h.includes("soirs") || h.includes("flexible"),
    fds: k.some((x) => /^(sam|dim)-/.test(x)) || h.includes("fds") || h.includes("flexible"),
  };
};
const soirOuFds = (o) => { const c = creneaux(o); return c.soir || c.fds; };
export const estEtudiant = (o) => ["Temps partiel", "Été", "Stage"].includes(o.type) || /[ée]tudiant/i.test(o.titre || "") || soirOuFds(o);

// Texte propre à chaque ville (faits connus, sans promesse sur les offres).
const TEXTES_VILLES = {
  chicoutimi: "Chicoutimi a le plus d'offres de la région : commerces du boulevard Talbot et du centre-ville, restaurants, épiceries, entrepôts et services. Beaucoup de postes ont des quarts de soir ou de fin de semaine, pratiques avec les cours au Cégep de Chicoutimi ou à l'UQAC.",
  jonquiere: "À Jonquière (centre-ville, Arvida, Kénogami), on trouve surtout des emplois en commerce, en restauration, en entretien et dans les services. Plusieurs horaires de soir et de fin de semaine vont bien avec les cours au Cégep de Jonquière.",
  "la-baie": "À La Baie, les offres viennent des commerces, des restaurants, de l'hébergement et des entreprises du secteur de Bagotville. Vérifie le lieu exact de chaque poste : certains demandent de se déplacer entre La Baie et Chicoutimi.",
  laterriere: "À Laterrière, les offres sont moins nombreuses et souvent à temps plein. Regarde aussi les offres de Chicoutimi, tout près, si tu as un moyen de transport.",
  alma: "À Alma, au Lac-Saint-Jean, les offres viennent des commerces, de l'entretien et des services. Les postes à temps partiel et de fin de semaine conviennent bien aux élèves et aux étudiants du Cégep d'Alma.",
};

export const PAGES = {
  "/emplois": {
    titre: (n) => `Emplois sans expérience au Saguenay et à Alma${n ? ` : ${n} offres` : ""} · PremierJob`,
    h1: "Emplois sans expérience au Saguenay et à Alma",
    intro: "Toutes les offres où l'expérience n'est pas exigée, à Chicoutimi, Jonquière, La Baie, Laterrière et Alma. Chaque offre affiche ses vrais horaires : tu vois tout de suite si elle va avec les tiens. Postuler est gratuit et prend 2 minutes.",
    filtre: () => true,
    fil: [["Emplois", "/emplois"]],
  },
  "/emploi-etudiant": {
    titre: (n) => `Emploi étudiant au Saguenay et à Alma${n ? ` : ${n} jobs` : ""} sans expérience · PremierJob`,
    h1: "Emploi étudiant au Saguenay et à Alma",
    intro: "Des jobs à temps partiel, de soir, de fin de semaine, d'été et des stages qui conviennent aux étudiants du secondaire, du cégep et de l'université. Aucune expérience exigée. Choisis tes moments libres entre les cours et postule en 2 minutes, gratuitement.",
    filtre: estEtudiant,
    fil: [["Emploi étudiant", "/emploi-etudiant"]],
    parVille: true,
  },
  ...Object.fromEntries(Object.entries(VILLES).map(([slug, ville]) => [`/emplois/${slug}`, {
    titre: (n) => `Emploi étudiant à ${ville}${n ? ` : ${n} job${n > 1 ? "s" : ""}` : ""} sans expérience · PremierJob`,
    h1: `Emploi étudiant et premier emploi à ${ville}`,
    intro: `Les offres d'emploi à ${ville} où l'expérience n'est pas exigée : temps partiel, soirs, fins de semaine, temps plein et premiers stages. Chaque offre affiche ses vrais horaires, et tu postules en 2 minutes, gratuitement.`,
    texte: TEXTES_VILLES[slug],
    filtre: (o) => o.ville === ville,
    ville, slug,
    fil: [["Emplois", "/emplois"], [ville, `/emplois/${slug}`]],
  }])),
};

const TITRES_TYPES = { "Temps partiel": "Temps partiel", "Temps plein": "Temps plein", "Été": "Emplois d'été", "Stage": "Stages" };
const nouveau = (o) => o.publiee_le && Date.now() - new Date(o.publiee_le).getTime() < 7 * 864e5;
const item = (o, avecVille = true) => {
  const c = creneaux(o), moments = [c.soir ? "soirs" : "", c.fds ? "fins de semaine" : ""].filter(Boolean).join(", ");
  return `<li class="liste-offre"><a href="/o/${esc(o.id)}"><b>${esc(o.titre)}</b></a>${nouveau(o) ? ' <span class="badge new-b">Nouveau</span>' : ""}
  <span class="small">${esc(o.employeur)}${avecVille ? " · " + esc(o.ville) : ""} · ${esc(o.type)}${o.salaire ? " · " + esc(o.salaire) : ""}${moments ? " · " + esc(moments) : ""}</span></li>`;
};
const fmt$ = (n) => n.toFixed(2).replace(".", ",").replace(",00", "");

function chiffres(liste) {
  const taux = liste.map((o) => salaireHoraire(o.salaire)).filter(Boolean);
  const min = taux.length ? Math.min(...taux.map((s) => s.min)) : null;
  const max = taux.length ? Math.max(...taux.map((s) => s.max || s.min)) : null;
  return {
    n: liste.length,
    partiel: liste.filter((o) => o.type === "Temps partiel").length,
    soirFds: liste.filter(soirOuFds).length,
    nouvelles: liste.filter(nouveau).length,
    salaire: min !== null ? (max > min ? `de ${fmt$(min)} $ à ${fmt$(max)} $ de l'heure` : `${fmt$(min)} $ de l'heure`) : "",
  };
}

function faq(p, ch) {
  const ou = p.ville ? `à ${p.ville}` : "au Saguenay et à Alma";
  const Q = [
    [`Faut-il de l'expérience pour ces emplois ${ou} ?`, "Non. PremierJob affiche seulement des offres où aucune expérience professionnelle n'est exigée. Certaines demandent un permis ou une formation précise : c'est écrit dans l'offre."],
    ["Comment postuler ?", "Ouvre l'offre, coche tes disponibilités et touche « Postuler ». C'est gratuit et sans compte. Tu peux joindre ton CV ; l'employeur t'appelle directement s'il veut te rencontrer."],
    [`Comment savoir quand une nouvelle offre ${ou} est publiée ?`, "Inscris-toi aux alertes sur la page d'accueil : tu reçois au plus un courriel par jour avec les nouvelles offres qui vont avec ton horaire et ta ville. Tu te désabonnes en un clic."],
  ];
  if (ch.salaire) Q.splice(1, 0, [`Combien paient les emplois sans expérience ${ou} ?`, `Parmi les offres affichées en ce moment avec un salaire horaire, la paie va ${ch.salaire}.`]);
  return `<h2 class="sous">Questions fréquentes</h2><div class="faq" style="margin-top:0">${Q.map(([q, r]) => `<details><summary>${esc(q)}</summary><p>${esc(r)}</p></details>`).join("")}</div>`;
}

export default async (request) => {
  const url = new URL(request.url);
  const ancien = versSiteOfficiel(url);
  if (ancien) return ancien;
  const chemin = url.pathname.replace(/\/+$/, "") || "/emplois";
  const p = PAGES[chemin];
  if (!p) return Response.redirect(url.origin + "/emplois", 302);
  const page = SITE + chemin;

  let offres = [], erreur = false;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/offres?statut=eq.published&select=${COLONNES}&order=publiee_le.desc&limit=500`, {
      headers: { apikey: CLE_PUBLIQUE, Authorization: `Bearer ${CLE_PUBLIQUE}` },
    });
    if (r.ok) offres = await r.json(); else erreur = true;
  } catch (e) { erreur = true; }

  const choisies = offres.filter(p.filtre);
  const vide = choisies.length === 0;
  const ch = chiffres(choisies);
  const avecVille = !p.ville;

  // Liste : une section par vrai type d'offre (une offre temps plein ne va jamais dans « Temps partiel »).
  // Les soirs et fins de semaine restent indiqués sur chaque offre.
  let liste;
  if (vide) liste = `<ul class="liste-offres">${offres.map((o) => item(o)).join("")}</ul>`;
  else {
    const ORDRE = ["Temps partiel", "Temps plein", "Été", "Stage"];
    const types = [...ORDRE.filter((t) => choisies.some((o) => o.type === t)), ...new Set(choisies.map((o) => o.type).filter((t) => !ORDRE.includes(t)))];
    liste = types.map((t) => { const l = choisies.filter((o) => o.type === t);
      return `<h2 class="sous">${esc(TITRES_TYPES[t] || t || "Autres")} (${l.length})</h2><ul class="liste-offres">${l.map((o) => item(o, avecVille)).join("")}</ul>`; }).join("");
  }

  const villesAvecOffres = Object.entries(VILLES).map(([s, v]) => [s, v, offres.filter((o) => o.ville === v && (!p.parVille || estEtudiant(o))).length]);
  const parVille = p.parVille && !vide ? `<p class="small" style="margin:0">Par ville : ${villesAvecOffres.filter(([, , n]) => n).map(([s, v, n]) => `<a href="/emplois/${s}">emploi étudiant à ${esc(v)}</a> (${n})`).join(" · ")}</p>` : "";
  const autres = [["/emplois", "Toutes les offres"], ["/emploi-etudiant", "Emploi étudiant au Saguenay"], ...villesAvecOffres.map(([s, v]) => [`/emplois/${s}`, `Emploi à ${v}`])]
    .filter(([c]) => c !== chemin).map(([c, t]) => `<a href="${c}">${esc(t)}</a>`).join(" · ");
  const faits = vide || erreur ? "" : `<p class="small" style="margin:0"><b>En ce moment :</b> ${ch.n} offre${ch.n > 1 ? "s" : ""}${ch.partiel ? ` · ${ch.partiel} à temps partiel` : ""}${ch.soirFds ? ` · ${ch.soirFds} avec des soirs ou des fins de semaine` : ""}${ch.nouvelles ? ` · ${ch.nouvelles} nouvelle${ch.nouvelles > 1 ? "s" : ""} cette semaine` : ""}${ch.salaire ? ` · salaire ${ch.salaire}` : ""}.</p>`;
  const fil = `<nav class="small" aria-label="Fil d'Ariane" style="margin:0"><a href="/">Accueil</a>${p.fil.map(([t, c]) => ` › ${c === chemin ? esc(t) : `<a href="${c}">${esc(t)}</a>`}`).join("")}</nav>`;
  const etat = erreur ? "Les offres se chargent mal en ce moment : réessaie dans un instant." : vide ? "Aucune offre ici pour le moment. Voici toutes les offres de la région :" : "";

  const corps = `<section class="offre-carte">
    ${fil}
    <h1 class="offre-titre">${esc(p.h1)}</h1>
    <p class="lead" style="margin:0">${esc(p.intro)}</p>
    ${p.texte ? `<p class="desc">${esc(p.texte)}</p>` : ""}
    ${faits}${parVille}
    <div class="cta" style="margin-top:4px"><a class="btn" href="/#alerte">Recevoir les nouvelles offres par courriel</a><a class="btn ghost" href="/#offres">Voir les offres selon mon horaire</a></div>
    ${etat ? `<p class="small" style="margin:0">${etat}</p>` : ""}
    ${liste}
    ${erreur ? "" : faq(p, ch)}
    <p class="small" style="margin:0">Aussi sur PremierJob : ${autres}</p>
  </section>`;

  const fils = [["Accueil", "/"], ...p.fil];
  const jsonld = { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: fils.map(([t, c], i) => ({ "@type": "ListItem", position: i + 1, name: t, item: SITE + c })) };
  const desc = vide ? p.intro.slice(0, 155)
    : `${ch.n} offre${ch.n > 1 ? "s" : ""} ${p.ville ? `à ${p.ville}` : "au Saguenay et à Alma"} sans expérience exigée${ch.partiel ? `, dont ${ch.partiel} à temps partiel` : ""}. ${ch.soirFds ? "Soirs et fins de semaine possibles. " : ""}Vrais horaires affichés, postule gratuitement en 2 minutes.`;

  return new Response(gabarit({ titre: p.titre(vide ? 0 : ch.n), desc, page, origin: SITE, corps, jsonld, indexer: !vide && !erreur }), {
    status: erreur ? 503 : 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
  });
};

export const config = { path: ["/emplois", "/emplois/*", "/emploi-etudiant"] };
