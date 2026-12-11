-- Migration 022 : mesurer d'où viennent les visites, les inscriptions aux alertes et les candidatures (11 déc. 2026)
--   1. Table « visites » : une ligne par visite (une par onglet ouvert), avec seulement la provenance
--      (facebook, google, alertes, direct…), la campagne (utm_campaign) et le type de page.
--      Aucun identifiant, aucune adresse IP, aucun cookie.
--   2. Colonnes « provenance » et « campagne » sur candidats (alertes) et candidatures.
--   3. Fonction pj_stats_provenance (admin seulement) : le tableau « D'où viennent les gens » de l'admin.
-- Aucune donnée existante n'est modifiée. Les inscriptions et candidatures d'avant cette migration
-- n'ont pas de provenance (« inconnue »).

-- Texte court et sûr : minuscules, chiffres, point, tiret, soulignement.
create or replace function public.pj_slug_ok(t text) returns boolean
language sql immutable set search_path = public as $$
  select t is null or t ~ '^[a-z0-9][a-z0-9._-]{0,59}$'
$$;

-- 1. Visites
create table if not exists public.visites (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  jour date not null default (now() at time zone 'America/Toronto')::date,
  provenance text not null default 'direct' check (public.pj_slug_ok(provenance)),
  campagne text check (public.pj_slug_ok(campagne)),
  page text not null default 'autre' check (page in ('accueil','offre','ville','etudiant','emplois','employeur','autre'))
);
create index if not exists visites_jour_idx on public.visites (jour);
alter table public.visites enable row level security;

drop policy if exists "public compte une visite" on public.visites;
create policy "public compte une visite" on public.visites for insert to anon, authenticated
  with check (true);
drop policy if exists "admin lit les visites" on public.visites;
create policy "admin lit les visites" on public.visites for select to authenticated
  using (public.is_admin());

revoke all on public.visites from anon, authenticated;
grant insert (provenance, campagne, page) on public.visites to anon, authenticated;
grant select on public.visites to authenticated;

-- 2. Provenance des inscriptions et des candidatures
alter table public.candidats add column if not exists provenance text check (public.pj_slug_ok(provenance));
alter table public.candidats add column if not exists campagne text check (public.pj_slug_ok(campagne));
alter table public.candidatures add column if not exists provenance text check (public.pj_slug_ok(provenance));
alter table public.candidatures add column if not exists campagne text check (public.pj_slug_ok(campagne));
grant insert (provenance, campagne) on public.candidats to anon, authenticated;
grant insert (provenance, campagne) on public.candidatures to anon, authenticated;

-- 3. Chiffres par provenance depuis une date (admin seulement)
create or replace function public.pj_stats_provenance(p_depuis date)
returns table (provenance text, visites bigint, inscriptions bigint, candidatures bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'PJ_ADMIN: réservé à l''admin'; end if;
  return query
  with v as (select coalesce(x.provenance, 'inconnue') p, count(*) n from public.visites x where x.jour >= p_depuis group by 1),
       i as (select coalesce(x.provenance, 'inconnue') p, count(*) n from public.candidats x where (x.created_at at time zone 'America/Toronto')::date >= p_depuis group by 1),
       c as (select coalesce(x.provenance, 'inconnue') p, count(*) n from public.candidatures x where (x.created_at at time zone 'America/Toronto')::date >= p_depuis group by 1),
       tout as (select p from v union select p from i union select p from c)
  select tout.p, coalesce(v.n, 0), coalesce(i.n, 0), coalesce(c.n, 0)
  from tout left join v using (p) left join i using (p) left join c using (p)
  order by coalesce(v.n, 0) + 10 * coalesce(i.n, 0) + 10 * coalesce(c.n, 0) desc;
end $$;
revoke all on function public.pj_stats_provenance(date) from public;
grant execute on function public.pj_stats_provenance(date) to authenticated;

-- Même chose par campagne (publications Facebook, alertes…), pour comparer les publications entre elles.
create or replace function public.pj_stats_campagnes(p_depuis date)
returns table (provenance text, campagne text, visites bigint, inscriptions bigint, candidatures bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'PJ_ADMIN: réservé à l''admin'; end if;
  return query
  with v as (select x.provenance p, x.campagne k, count(*) n from public.visites x where x.jour >= p_depuis and x.campagne is not null group by 1, 2),
       i as (select x.provenance p, x.campagne k, count(*) n from public.candidats x where (x.created_at at time zone 'America/Toronto')::date >= p_depuis and x.campagne is not null group by 1, 2),
       c as (select x.provenance p, x.campagne k, count(*) n from public.candidatures x where (x.created_at at time zone 'America/Toronto')::date >= p_depuis and x.campagne is not null group by 1, 2),
       tout as (select p, k from v union select p, k from i union select p, k from c)
  select tout.p, tout.k, coalesce(v.n, 0), coalesce(i.n, 0), coalesce(c.n, 0)
  from tout left join v using (p, k) left join i using (p, k) left join c using (p, k)
  order by 3 desc, 1, 2;
end $$;
revoke all on function public.pj_stats_campagnes(date) from public;
grant execute on function public.pj_stats_campagnes(date) to authenticated;
