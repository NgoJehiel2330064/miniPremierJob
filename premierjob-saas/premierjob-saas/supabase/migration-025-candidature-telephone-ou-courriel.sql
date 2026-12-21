-- =====================================================================
-- PremierJob — migration 025 : candidature avec téléphone OU courriel, et clics vers le site d'un employeur
--
-- 1. Une candidature faite sur PremierJob demande maintenant un téléphone OU un courriel (un seul suffit).
--    - candidatures.courriel devient facultatif ;
--    - la règle « téléphone obligatoire » (canal interne) devient « téléphone ou courriel » ;
--    - une candidature déclarée (canal externe) garde son courriel obligatoire, comme avant ;
--    - sans courriel, le doublon est repéré par le téléphone (mêmes chiffres, même offre).
--    Les candidatures existantes respectent déjà ces règles : rien n'est modifié dans les données.
--    À appliquer APRÈS le déploiement des fonctions notifier, suivi et reponse qui savent
--    traiter une candidature sans courriel (aucun courriel n'est alors envoyé au candidat).
--
-- 2. Table clics_externes : chaque clic sur « Postuler sur le site de … » (offre « formulaire de
--    l'employeur ») est compté comme une candidature externe, de façon anonyme : l'offre, la date,
--    la provenance. Aucun nom, aucun courriel, aucun identifiant d'appareil.
--    Le public peut seulement en ajouter (offre publiée qui passe par le site de l'employeur) ;
--    seule l'équipe peut les lire.
-- =====================================================================

-- 1. Téléphone ou courriel
alter table public.candidatures alter column courriel drop not null;

alter table public.candidatures drop constraint if exists candidatures_tel_interne_check;
alter table public.candidatures add constraint candidatures_contact_check check (
  (canal = 'externe' and courriel is not null)
  or (canal = 'interne' and (telephone is not null or courriel is not null))
);

create unique index if not exists candidatures_une_par_offre_tel
  on public.candidatures (offre_id, regexp_replace(telephone, '\D', '', 'g'))
  where courriel is null and telephone is not null;

-- 2. Clics vers le site de l'employeur
create table if not exists public.clics_externes (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  jour date not null default ((now() at time zone 'America/Toronto')::date),
  offre_id uuid not null references public.offres(id) on delete cascade,
  provenance text not null default 'direct' check (public.pj_slug_ok(provenance)),
  campagne text check (public.pj_slug_ok(campagne)),
  page text not null default 'accueil' check (page in ('accueil', 'offre'))
);
create index if not exists clics_externes_jour on public.clics_externes (jour desc);
create index if not exists clics_externes_offre on public.clics_externes (offre_id);

alter table public.clics_externes enable row level security;

drop policy if exists "public compte un clic externe" on public.clics_externes;
create policy "public compte un clic externe" on public.clics_externes
  for insert to anon, authenticated
  with check (exists (select 1 from public.offres o
                      where o.id = clics_externes.offre_id and o.statut = 'published' and o.candidature_externe));

drop policy if exists "admin lit les clics externes" on public.clics_externes;
create policy "admin lit les clics externes" on public.clics_externes
  for select to authenticated using (public.is_admin());

revoke all on public.clics_externes from anon, authenticated;
grant insert (offre_id, provenance, campagne, page) on public.clics_externes to anon, authenticated;
grant select on public.clics_externes to authenticated;

-- Pas plus de 60 clics par minute en tout (protège contre un robot qui gonflerait les chiffres)
create or replace function public.pj_limite_clics() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.clics_externes where created_at > now() - interval '1 minute') >= 60 then
    return null; -- ignoré sans erreur
  end if;
  return new;
end $$;
drop trigger if exists pj_limite_clics on public.clics_externes;
create trigger pj_limite_clics before insert on public.clics_externes for each row execute function public.pj_limite_clics();
