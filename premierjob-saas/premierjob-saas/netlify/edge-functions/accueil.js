// PremierJob — accueil (/) avec la liste des offres déjà dans le HTML (Vercel : middleware.js).
// La page statique index.html est lue telle quelle, puis :
//   - la liste des offres publiées remplace les cartes de chargement (entre <!--PJ:LISTE--> et <!--/PJ:LISTE-->) :
//     visible tout de suite sur téléphone, lisible par Google, et chaque carte mène à /o/<id> ;
//   - « dernière offre ajoutée le … » est rempli avec la vraie date (<!--PJ:MAJ-->).
// Le JavaScript de la page remplace ensuite cette liste par la version interactive (filtres, swipe…).
// En cas de problème (base lente, page introuvable), on ne renvoie rien : la page statique est servie
// normalement, avec ses cartes de chargement. Utilise seulement la clé publique.
import { versSiteOfficiel } from "./offre.js";

const SUPABASE_URL = "https://hejkousthfnfckblwkqw.supabase.co";
const CLE_PUBLIQUE = "sb_publishable_rgYHtZv4yq6S39nzOAhVKQ_RptFXlad";
const COLONNES = "id,titre,employeur,ville,salaire,horaires,publiee_le,verifie_le,date_limite,offre_publique,dispos_a_confirmer";
const DELAI_MS = 1500; // au-delà, on sert la page statique
const MAX_CARTES = 40; // le reste arrive avec le JavaScript

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const HOR = { jour: "Jour", soirs: "Soir", nuit: "Nuit", fds: "Fin de sem.", flexible: "Flexible" };
const auj = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const fmtDate = (d) => new Date(d + "T12:00:00").toLocaleDateString("fr-CA", { day: "numeric", month: "long", year: "numeric" });
export const derniereMaj = (offres) => offres.flatMap((o) => [o.verifie_le, String(o.publiee_le || "").slice(0, 10)]).filter(Boolean).sort().pop() || "";

export function carte(o) {
  const h = (o.horaires || []).map((x) => HOR[x] || x);
  return `<a class="row carte" href="/o/${esc(o.id)}">
      <span class="c-haut"><span class="c-emp"><span class="c-e">${esc(o.employeur)}</span><span class="c-v">${esc(o.ville)}</span></span></span>
      <span class="c-t">${esc(o.titre)}</span>
      <span class="c-sal${o.salaire ? "" : " vide"}">${o.salaire ? esc(o.salaire) : "Salaire non affiché"}</span>
      <span class="c-v">Horaire : ${esc(o.dispos_a_confirmer || !h.length ? "à confirmer" : h.join(", "))}</span>
      <span class="c-bas"><span class="c-tag">${o.offre_publique ? "Offre publique" : "✓ Vérifiée"}</span></span>
    </a>`;
}

export function remplir(page, offres) {
  const a = page.indexOf("<!--PJ:LISTE-->"), b = page.indexOf("<!--/PJ:LISTE-->");
  if (a < 0 || b < a) return null;
  const visibles = offres.filter((o) => !o.date_limite || o.date_limite >= auj());
  if (!visibles.length) return null;
  const liste = visibles.slice(0, MAX_CARTES).map(carte).join("")
    + (visibles.length > MAX_CARTES ? `<a class="btn ghost" href="/emplois" style="margin:6px">Voir les ${visibles.length} offres</a>` : "");
  let html = page.slice(0, a) + "<!--PJ:LISTE-->" + liste + page.slice(b);
  const d = derniereMaj(visibles);
  if (d) html = html.replace("<!--PJ:MAJ-->", `dernière offre ajoutée le <b>${esc(fmtDate(d))}</b>`);
  return html;
}

export default async (request) => {
  const url = new URL(request.url);
  const ancien = versSiteOfficiel(url);
  if (ancien) return ancien;
  if (request.method !== "GET") return;
  try {
    const ctrl = new AbortController(), minuterie = setTimeout(() => ctrl.abort(), DELAI_MS);
    const [rp, ro] = await Promise.all([
      fetch(new URL("/index.html", url.origin), { headers: { "x-pj-accueil": "1" }, redirect: "manual", signal: ctrl.signal }),
      fetch(`${SUPABASE_URL}/rest/v1/offres?statut=eq.published&select=${COLONNES}&order=publiee_le.desc.nullslast&limit=300`, {
        headers: { apikey: CLE_PUBLIQUE, Authorization: `Bearer ${CLE_PUBLIQUE}` }, signal: ctrl.signal,
      }),
    ]);
    clearTimeout(minuterie);
    if (rp.status !== 200 || !ro.ok) return;
    const html = remplir(await rp.text(), await ro.json());
    if (!html) return;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate" } });
  } catch (e) {
    return; // page statique
  }
};
