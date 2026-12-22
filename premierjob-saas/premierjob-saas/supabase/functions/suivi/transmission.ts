// PremierJob — transmission automatique des candidatures à l'employeur (appelée par « suivi », chaque heure).
// Décision de Jehiel (19 déc. 2026) : chaque nouvelle candidature part toute seule chez le contact de l'offre,
// pour tous les employeurs (y compris les offres publiques reprises sans accord).
//
// Envoyé : candidature « Reçue », faite sur PremierJob (canal interne), avec consentement, créée après DEBUT
//          et depuis au moins 10 minutes (le temps de corriger un doublon). Une offre = un seul courriel,
//          avec tous ses nouveaux candidats, les CV en pièces jointes et le lien « Donner un suivi ».
// Pas envoyé (reste dans l'admin) : offre inactive, sans courriel de contact, ou « formulaire de l'employeur »
//          (candidature_externe : le signalement au gérant reste manuel).
// Les réponses de l'employeur reviennent à l'adresse PremierJob (reply_to) ; l'équipe est en copie cachée.
// Anti-doublon : une ligne notifications « transmission_auto » par candidature. En cas d'échec d'envoi,
//          la réservation est retirée pour réessayer à l'heure suivante.
import { rest, admins } from "./candidat.ts";

const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";
const EXPEDITEUR = Deno.env.get("EXPEDITEUR") ?? "PremierJob <candidatures@premierjob.ca>";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
// Seules les candidatures arrivées après la mise en service partent seules (les anciennes restent à traiter à la main).
export const DEBUT = "2026-12-19T17:00:00Z";
const MAX_PJ = 15 * 1024 * 1024; // au-delà, le CV est signalé « à demander » plutôt que joint

const JOURS: Record<string, string> = { lun: "Lun", mar: "Mar", mer: "Mer", jeu: "Jeu", ven: "Ven", sam: "Sam", dim: "Dim" };
const PERIODES: Record<string, string> = { jour: "jour", soir: "soir", nuit: "nuit" };
const TRANSPORTS: Record<string, string> = { auto: "J'ai une auto", autobus: "Autobus", "pied-velo": "À pied ou à vélo" };
export const nomCreneau = (k: string) => { const [j, p] = k.split("-"); return `${JOURS[j] ?? j} ${PERIODES[p] ?? p}`; };

// Même texte que le bouton « Transmettre » de l'admin, plus une ligne pour les offres publiques.
export function texteTransmission(o: any, ps: any[], jetons: Record<string, string>, avecCV: Set<string>) {
  const blocs = ps.map((p, i) => {
    const nom = `${p.prenom} ${p.nom ?? ""}`.trim();
    const D = new Set<string>(p.dispos ?? []);
    const manquants = o.dispos_a_confirmer || !D.size ? [] : (o.creneaux_obligatoires ?? []).filter((c: string) => !D.has(c));
    const cv = !p.cv_path ? "pas de CV" : avecCV.has(p.id) ? "en pièce jointe" : "à demander (fichier trop lourd)";
    return `${i + 1}. ${nom} · ${[p.telephone, p.courriel].filter(Boolean).join(" · ")}\n   ${p.ville || ""}${p.transport ? " · " + (TRANSPORTS[p.transport] ?? p.transport) : ""}`
      + `\n   Disponible : ${(p.dispos ?? []).map(nomCreneau).join(", ") || "non indiqué"}`
      + (manquants.length ? `\n   Attention, pas libre : ${manquants.map(nomCreneau).join(", ")}` : "")
      + `\n   CV : ${cv}`
      + (p.message ? `\n   Sa présentation : ${String(p.message).trim().replace(/\s*\n+\s*/g, " / ")}` : "")
      + (jetons[p.id] ? `\n   Donner un suivi (30 secondes) : https://premierjob.ca/reponse.html?j=${jetons[p.id]}` : "");
  });
  const n = ps.length;
  const sujet = `PremierJob · ${n} candidat${n > 1 ? "s" : ""} pour « ${o.titre} »`;
  const corps = [
    `Bonjour ${o.contact_nom || ""},`.replace(" ,", ","), "",
    `Voici ${n > 1 ? n + " candidatures" : "une candidature"} pour le poste « ${o.titre} ». Chaque personne a accepté que sa candidature vous soit transmise.`,
    ...(o.offre_publique ? ["", "PremierJob est un site gratuit et local qui aide les débutants de Saguenay et d'Alma à trouver un premier emploi. Votre annonce y est affichée à partir de votre offre publique ; si vous préférez que nous la retirions, répondez simplement à ce courriel."] : []),
    "", blocs.join("\n\n"), "",
    "Vous pouvez les appeler directement pour fixer une entrevue. Le lien « Donner un suivi » sous chaque nom nous dit où en est la candidature, même si ce n'est pas retenu : la personne a ainsi une réponse. Vous pouvez aussi simplement répondre à ce courriel.",
    "", "Merci!", "L'équipe PremierJob Saguenay",
  ].join("\n");
  return { sujet, corps };
}

async function cvEnPieceJointe(p: any): Promise<{ filename: string; content: string; taille: number } | null> {
  if (!p.cv_path) return null;
  const f = await fetch(`${SUPABASE_URL}/storage/v1/object/cvs/${encodeURIComponent(p.cv_path)}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } });
  if (!f.ok) return null;
  const octets = new Uint8Array(await f.arrayBuffer());
  let bin = "";
  for (let i = 0; i < octets.length; i += 0x8000) bin += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  const ext = (p.cv_path.split(".").pop() ?? "pdf").toLowerCase().replace(/[^a-z0-9]/g, "");
  const nom = `CV - ${p.prenom} ${p.nom ?? ""}`.trim().replace(/[\\/:*?"<>|\r\n]/g, "") + "." + ext;
  return { filename: nom, content: btoa(bin), taille: octets.length };
}

export async function transmettre(essai: boolean) {
  const rapport: any[] = [];
  const il10min = new Date(Date.now() - 10 * 60e3).toISOString();
  const cs: any[] = (await rest(`candidatures?statut=eq.received&canal=eq.interne&consentement=is.true&created_at=gt.${DEBUT}&created_at=lt.${il10min}&select=id,prenom,nom,telephone,courriel,ville,transport,dispos,message,cv_path,offre_id&order=created_at.asc`)).data ?? [];
  if (!cs.length) return rapport;
  const deja = new Set(((await rest(`notifications?type=eq.transmission_auto&ref_id=in.(${cs.map((c) => c.id).join(",")})&select=ref_id`)).data ?? []).map((x: any) => x.ref_id));
  const parOffre = new Map<string, any[]>();
  for (const c of cs) if (!deja.has(c.id)) parOffre.set(c.offre_id, [...(parOffre.get(c.offre_id) ?? []), c]);
  const equipe = await admins();

  for (const [offreId, ps] of parOffre) {
    const o = ((await rest(`offres?id=eq.${offreId}&select=id,titre,employeur,statut,contact_nom,contact_courriel,offre_publique,candidature_externe,creneaux_obligatoires,dispos_a_confirmer`)).data ?? [])[0];
    const refs = ps.map((p) => String(p.id).slice(0, 8));
    if (!o || !["published", "paused"].includes(o.statut)) { rapport.push({ type: "transmission", offre: offreId.slice(0, 8), refs, res: "offre inactive : à traiter dans l'admin" }); continue; }
    if (o.candidature_externe) { rapport.push({ type: "transmission", offre: o.titre, refs, res: "formulaire de l'employeur : signalement manuel" }); continue; }
    const a = String(o.contact_courriel ?? "").trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a)) { rapport.push({ type: "transmission", offre: o.titre, refs, res: "pas de courriel de contact : à traiter dans l'admin" }); continue; }

    if (essai) {
      const { sujet } = texteTransmission(o, ps, {}, new Set(ps.filter((p) => p.cv_path).map((p) => p.id)));
      rapport.push({ type: "transmission", essai: true, a, sujet, refs, cv: ps.filter((p) => p.cv_path).length });
      continue;
    }
    // 1. Réserver (empêche un double envoi si deux exécutions se chevauchent)
    const res = await rest("notifications?on_conflict=type,ref_id,destinataire", {
      method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify(ps.map((p) => ({ type: "transmission_auto", ref_id: p.id, destinataire: a }))),
    });
    const reserves: any[] = Array.isArray(res.data) ? res.data : [];
    const ids = new Set(reserves.map((x) => x.ref_id));
    const lot = ps.filter((p) => ids.has(p.id));
    if (!lot.length) continue;
    const finir = async (statut: string, erreur?: string) => {
      for (const r of reserves) await rest(`notifications?id=eq.${r.id}`, { method: "PATCH", body: JSON.stringify({ statut, erreur: erreur ? erreur.slice(0, 300) : null }) });
    };
    if (!RESEND) { await finir("ignore", "RESEND_API_KEY absente"); continue; }
    // 2. Liens « Donner un suivi » (un jeton par candidature)
    await rest("reponses_employeur?on_conflict=candidature_id", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(lot.map((p) => ({ candidature_id: p.id }))) });
    const jetons: Record<string, string> = {};
    for (const x of ((await rest(`reponses_employeur?candidature_id=in.(${lot.map((p) => p.id).join(",")})&select=jeton,candidature_id`)).data ?? [])) jetons[x.candidature_id] = x.jeton;
    // 3. CV en pièces jointes (jamais de lien public)
    const pjs: any[] = [], avecCV = new Set<string>();
    let total = 0;
    for (const p of lot) {
      const f = await cvEnPieceJointe(p);
      if (f && total + f.taille <= MAX_PJ) { pjs.push({ filename: f.filename, content: f.content }); avecCV.add(p.id); total += f.taille; }
    }
    const { sujet, corps } = texteTransmission(o, lot, jetons, avecCV);
    // 4. Envoi
    let ok = false, err = "";
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: EXPEDITEUR, to: [a], bcc: equipe, reply_to: equipe[0], subject: sujet, text: corps, ...(pjs.length ? { attachments: pjs } : {}) }),
      });
      ok = r.ok; if (!ok) err = `${r.status} ${(await r.text()).slice(0, 250)}`;
    } catch (e) { err = (e as Error).message; }
    if (!ok) {
      // On retire la réservation : nouvel essai à l'heure suivante.
      for (const r of reserves) await rest(`notifications?id=eq.${r.id}`, { method: "DELETE" });
      rapport.push({ type: "transmission", offre: o.titre, refs, res: "echec", err });
      continue;
    }
    await finir("envoye");
    // 5. Statut « Transmise » (le déclencheur garde l'historique et la date)
    const echecs: string[] = [];
    for (const p of lot) {
      const u = await rest(`candidatures?id=eq.${p.id}&statut=eq.received`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ statut: "forwarded", statut_par: "admin" }) });
      if (!u.ok) echecs.push(String(p.id).slice(0, 8));
    }
    rapport.push({ type: "transmission", offre: o.titre, a, refs: lot.map((p) => String(p.id).slice(0, 8)), cv: avecCV.size, res: "envoye", ...(echecs.length ? { statut_non_change: echecs } : {}) });
  }
  return rapport;
}
