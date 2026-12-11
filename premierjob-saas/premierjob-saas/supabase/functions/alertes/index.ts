// PremierJob — fonction « alertes » (Supabase Edge Function, Deno)
// Envoie au plus un courriel par jour à chaque inscrit aux alertes, avec les offres publiées
// récemment qui vont avec son horaire (mêmes règles que le site : jumelerV2).
// Une offre n'est jamais envoyée deux fois (table alertes_journal) ni si la personne y a déjà postulé.
//
// Planification : tâche pg_cron « pj-alertes-quotidiennes », chaque jour à 22 h UTC (17 h au Québec en hiver).
// Déploiement : Supabase > Edge Functions > alertes (verify_jwt désactivé : la fonction vérifie elle-même l'admin).
//
// Appels :
//   POST {}                                  envoi réel (planifié chaque jour).
//   POST {jeton, mode:"apercu"}              ce qui partirait, sans rien envoyer (admin).
//   POST {jeton, mode:"test"}                un exemple réel envoyé à l'admin seulement, sans rien noter (admin).
//   POST ?desabo=<jeton_desabo>              désabonnement (lien du courriel, page premierjob.ca/desabonnement.html).
//
// Règles :
//   - Fenêtre : offres publiées depuis 14 jours au plus.
//   - Premier courriel d'un inscrit : toutes les offres de la fenêtre qui vont avec son horaire
//     (même publiées avant son inscription), pour qu'il reçoive tout de suite quelque chose d'utile.
//   - Courriels suivants : seulement les offres jamais envoyées.
//   - Liens avec utm_source=alertes, pour compter les visites qui viennent des alertes.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";
const EMPREINTE_ADMIN = "5f4f099efe9235c1b02852da52d6d3a87162e2a8a36c11df85298debcc382358";
const DOMAINE_PRET = true; // premierjob.ca vérifié chez Resend le 22 novembre 2026
const ENVOI_ACTIF = true; // activé le 22 novembre 2026 (page de désabonnement en ligne)
const EXPEDITEUR = "PremierJob <alertes@premierjob.ca>";
const SITE = "https://premierjob.ca";
const MAX_OFFRES = 8;
const FENETRE_JOURS = 14;
const UTM = "utm_source=alertes&utm_medium=courriel&utm_campaign=alerte-quotidienne";

const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" };
const CORS = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...CORS } });

async function rest(chemin: string, init: RequestInit = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${chemin}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  const t = await r.text();
  try { return { ok: r.ok, data: t ? JSON.parse(t) : null }; } catch { return { ok: r.ok, data: null }; }
}
// Lit toutes les lignes (l'API en rend au plus 1000 par appel).
async function toutLire(chemin: string) {
  const tout: any[] = [];
  for (let de = 0; ; de += 1000) {
    const r = await rest(`${chemin}&limit=1000&offset=${de}`);
    // Lecture ratée : on arrête tout plutôt que d'envoyer des offres déjà envoyées.
    if (!r.ok || !Array.isArray(r.data)) throw new Error("Lecture impossible : " + chemin.split("?")[0]);
    const d = r.data;
    tout.push(...d);
    if (d.length < 1000) break;
  }
  return tout;
}
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// ---- Jumelage : copie fidèle de common.js (creneauxOffre + jumelerV2) ----
const JOURS = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"], PERIODES = ["jour", "soir", "nuit"];
function creneauxOffre(horaires: string[] = []) {
  const s = new Set<string>(), semaine = ["lun", "mar", "mer", "jeu", "ven"];
  for (const h of horaires) {
    if (h === "jour") semaine.forEach((j) => s.add(j + "-jour"));
    if (h === "soirs") semaine.forEach((j) => s.add(j + "-soir"));
    if (h === "nuit") JOURS.forEach((j) => s.add(j + "-nuit"));
    if (h === "fds") ["sam", "dim"].forEach((j) => { s.add(j + "-jour"); s.add(j + "-soir"); });
    if (h === "flexible") JOURS.forEach((j) => PERIODES.forEach((p) => s.add(j + "-" + p)));
  }
  return s;
}
function convient(o: any, c: any) {
  const D = new Set<string>(c.dispos || []);
  const O: string[] = o.creneaux_obligatoires || [];
  let S: string[] = o.creneaux_souhaites || [];
  if (!O.length && !S.length) S = [...creneauxOffre(o.horaires)];
  const manquants = O.filter((k) => !D.has(k));
  const couverts = S.filter((k) => D.has(k)).length + (O.length - manquants.length);
  const compatible = D.size > 0 && manquants.length === 0 && (O.length > 0 || couverts > 0);
  const villeOk = !c.ville || c.ville === "Peu importe" || c.ville === o.ville;
  const typeOk = !c.types || !c.types.length || c.types.includes(o.type);
  const sansAuto = !villeOk && c.transport === "pied-velo";
  return compatible && typeOk && !sansAuto;
}

// ---- Courriel ----
const esc = (s: string) => String(s ?? "").replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]!));
const lienOffre = (o: any) => `${SITE}/o/${o.id}?${UTM}`;
const lienSite = `${SITE}/?${UTM}#offres`;
function courriel(c: any, offres: any[], premier = false) {
  const n = offres.length, montrees = offres.slice(0, MAX_OFFRES), reste = n - montrees.length;
  const desabo = `${SITE}/desabonnement.html?j=${c.jeton_desabo}`;
  const sujet = n === 1 ? `Nouvelle offre qui va avec ton horaire : ${offres[0].titre}` : `${n} ${premier ? "offres" : "nouvelles offres"} qui vont avec ton horaire`;
  const intro = premier
    ? (n === 1 ? "Voici une offre en ce moment qui va avec tes disponibilités :" : `Voici ${n} offres en ce moment qui vont avec tes disponibilités :`)
    : (n === 1 ? "Une nouvelle offre va avec tes disponibilités :" : `${n} nouvelles offres vont avec tes disponibilités :`);
  const ligne = (o: any) => `${o.titre} · ${o.employeur} (${o.ville})${o.salaire ? " · " + o.salaire : ""}`;
  const texte = [
    `Bonjour ${c.prenom},`, "",
    intro, "",
    ...montrees.flatMap((o) => [`• ${ligne(o)}`, `  ${lienOffre(o)}`, ""]),
    reste > 0 ? `Et ${reste} autre${reste > 1 ? "s" : ""} sur ${lienSite}` : "", "",
    "Pour postuler, ouvre l'offre et touche « Postuler via PremierJob ».", "",
    "PremierJob Saguenay · premierjob.ca@gmail.com",
    "Tu reçois ce courriel parce que tu t'es inscrit(e) aux alertes sur premierjob.ca.",
    `Te désabonner : ${desabo}`,
  ].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:560px">
<p>Bonjour ${esc(c.prenom)},</p>
<p>${esc(intro)}</p>
${montrees.map((o) => `<p style="margin:0 0 14px"><a href="${lienOffre(o)}" style="color:#1a56db;font-weight:bold">${esc(o.titre)}</a><br>${esc(o.employeur)} · ${esc(o.ville)}${o.salaire ? " · " + esc(o.salaire) : ""}</p>`).join("\n")}
${reste > 0 ? `<p>Et ${reste} autre${reste > 1 ? "s" : ""} sur <a href="${lienSite}" style="color:#1a56db">premierjob.ca</a>.</p>` : ""}
<p>Pour postuler, ouvre l'offre et touche « Postuler via PremierJob ».</p>
<p style="font-size:12px;color:#666;margin-top:28px">PremierJob Saguenay · premierjob.ca@gmail.com<br>Tu reçois ce courriel parce que tu t'es inscrit(e) aux alertes sur premierjob.ca.<br><a href="${desabo}" style="color:#666">Te désabonner</a></p></div>`;
  return { sujet, texte, html, desabo };
}

async function envoyer(de: string, a: string, m: { sujet: string; texte: string; html: string; desabo: string }, oneClick: string, repondreA: string) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: de, to: [a], subject: m.sujet, text: m.texte, html: m.html, reply_to: repondreA,
      headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    }),
  });
  return { ok: r.ok, statut: r.status, detail: r.ok ? "" : (await r.text()).slice(0, 200) };
}

async function calculer() {
  const cands = await toutLire("candidats?actif=eq.true&select=id,prenom,courriel,dispos,types,ville,transport,consenti_le,jeton_desabo&order=id");
  const depuis = new Date(Date.now() - FENETRE_JOURS * 864e5).toISOString();
  const offres = (await rest(`offres?statut=eq.published&publiee_le=gte.${depuis}&select=id,titre,employeur,ville,salaire,type,horaires,creneaux_obligatoires,creneaux_souhaites,publiee_le&order=publiee_le.desc`)).data ?? [];
  const journal = await toutLire("alertes_journal?select=candidat_id,offre_id&order=candidat_id,offre_id");
  const postulees = await toutLire(`candidatures?select=id,courriel,offre_id&created_at=gte.${depuis}&order=id`);
  const deja = new Set(journal.map((j: any) => j.candidat_id + "|" + j.offre_id));
  const dejaRecu = new Set(journal.map((j: any) => j.candidat_id));
  const post = new Set(postulees.map((p: any) => String(p.courriel).toLowerCase() + "|" + p.offre_id));
  return cands.map((c: any) => {
    const premier = !dejaRecu.has(c.id);
    return {
      c, premier,
      offres: offres.filter((o: any) =>
        (premier || new Date(o.publiee_le) > new Date(c.consenti_le)) &&
        !deja.has(c.id + "|" + o.id) &&
        !post.has(String(c.courriel).toLowerCase() + "|" + o.id) &&
        convient(o, c)),
    };
  }).filter((x: any) => x.offres.length > 0);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ erreur: "Méthode non permise" }, 405);
  const url = new URL(req.url);

  // Désabonnement (page du site ou bouton « se désabonner » de Gmail)
  const desabo = url.searchParams.get("desabo");
  if (desabo !== null) {
    if (!/^[0-9a-f-]{36}$/i.test(desabo)) return json({ ok: false, erreur: "Lien invalide." }, 400);
    const r = await rest(`candidats?jeton_desabo=eq.${desabo}&actif=eq.true`, {
      method: "PATCH", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ actif: false, desabonne_le: new Date().toISOString() }),
    });
    return json({ ok: true, deja: !(Array.isArray(r.data) && r.data.length) });
  }

  const corps = await req.json().catch(() => ({}));
  const mode = corps?.mode ?? "envoi";
  const admin = corps?.jeton ? (await sha(corps.jeton)) === EMPREINTE_ADMIN : false;
  if (mode !== "envoi" && !admin) return json({ erreur: "Non autorisé" }, 403);

  const lots = await calculer();

  if (mode === "apercu") {
    return json({ personnes: lots.length, details: lots.map((x: any) => ({ prenom: x.c.prenom, premier: x.premier, offres: x.offres.map((o: any) => `${o.titre} · ${o.employeur}`) })) });
  }

  const admins: string[] = ((await rest("admins?select=email")).data ?? []).map((x: any) => x.email);

  if (mode === "test") {
    const x = lots[0];
    if (!x) return json({ ok: true, note: "Aucune offre à envoyer en ce moment : rien à montrer." });
    const m = courriel({ ...x.c, jeton_desabo: "00000000-0000-0000-0000-000000000000" }, x.offres, x.premier);
    const r = await envoyer(DOMAINE_PRET ? EXPEDITEUR : "PremierJob <onboarding@resend.dev>", admins[0], { ...m, sujet: "[TEST] " + m.sujet }, `${url.origin}${url.pathname}?desabo=00000000-0000-0000-0000-000000000000`, admins[0]);
    return json({ ok: r.ok, a: "admin", exemple_pour: x.c.prenom, detail: r.detail });
  }

  // Envoi réel
  if (!DOMAINE_PRET || !ENVOI_ACTIF) return json({ ok: true, note: "Envoi réel pas encore activé : aucun courriel envoyé.", en_attente: lots.length });
  const bilan = { envoyes: 0, echecs: 0, premiers: 0 };
  for (const x of lots) {
    const m = courriel(x.c, x.offres, x.premier);
    const r = await envoyer(EXPEDITEUR, x.c.courriel, m, `${url.origin}${url.pathname}?desabo=${x.c.jeton_desabo}`, admins[0]);
    if (r.ok) {
      bilan.envoyes++;
      if (x.premier) bilan.premiers++;
      // Seules les offres montrées dans le courriel sont notées : les autres pourront partir le lendemain.
      await rest("alertes_journal", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify(x.offres.slice(0, MAX_OFFRES).map((o: any) => ({ candidat_id: x.c.id, offre_id: o.id }))) });
    } else bilan.echecs++;
    await new Promise((r) => setTimeout(r, 600)); // Resend : 2 envois par seconde au plus
  }
  return json({ ok: true, ...bilan });
});
