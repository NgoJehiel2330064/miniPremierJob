-- =====================================================================
-- PremierJob — migration 023 : espace employeur (comptes Supabase Auth)
--
-- Principe : un employeur crée un compte (courriel + mot de passe). Une fois son courriel
-- VÉRIFIÉ, il voit les offres dont le courriel de contact est le sien, et les candidats
-- de ces offres. Rien d'autre.
--
-- Aucune politique RLS n'est ouverte sur les tables offres ou candidatures : l'employeur
-- passe uniquement par les fonctions ci-dessous (security definer), qui vérifient à chaque
-- appel que l'offre lui appartient. Seule nouveauté RLS : la lecture des CV de ses candidats
-- dans le stockage « cvs ».
--
-- Ajout seulement : aucune table, colonne ou donnée existante n'est modifiée ni supprimée.
-- =====================================================================

-- 1. Courriel vérifié de l'utilisateur connecté (null si non connecté ou non vérifié).
create or replace function public.pj_emp_courriel()
returns text language sql stable security definer set search_path = public, auth as $$
  select lower(trim(u.email))
  from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
$$;

-- 2. L'offre appartient-elle à l'employeur connecté ?
create or replace function public.pj_emp_possede(p_offre uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.offres o
    where o.id = p_offre
      and public.pj_emp_courriel() is not null
      and lower(trim(coalesce(o.contact_courriel, ''))) = public.pj_emp_courriel()
  )
$$;

-- 3. Mes offres (toutes, sauf celles refusées par l'équipe).
create or replace function public.pj_emp_mes_offres()
returns table (id uuid, titre text, employeur text, ville text, lieu text, statut text, created_at timestamptz,
               salaire text, description text, horaires text[], nb_postes smallint, date_limite date,
               qualification text, offre_publique boolean, nb_candidats bigint)
language sql stable security definer set search_path = public as $$
  select o.id, o.titre, o.employeur, o.ville, o.lieu, o.statut, o.created_at,
         o.salaire, o.description, o.horaires, o.nb_postes, o.date_limite, o.qualification, o.offre_publique,
         (select count(*) from public.candidatures c
           where c.offre_id = o.id and c.canal = 'interne' and c.consentement
             and c.statut not in ('withdrawn'))
  from public.offres o
  where public.pj_emp_courriel() is not null
    and lower(trim(coalesce(o.contact_courriel, ''))) = public.pj_emp_courriel()
    and o.statut <> 'rejected'
  order by o.created_at desc
$$;

-- 4. Les candidats d'une de mes offres.
--    Seules les candidatures faites par PremierJob (canal interne), avec consentement à la
--    transmission, et non retirées par le candidat. Les voir dans l'espace équivaut à une
--    transmission : une candidature « reçue » passe à « transmise » si l'offre est active.
create or replace function public.pj_emp_candidats(p_offre uuid)
returns table (id uuid, created_at timestamptz, prenom text, nom text, telephone text, courriel text,
               ville text, transport text, dispos text[], message text, a_cv boolean, cv_path text, statut text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.pj_emp_possede(p_offre) then
    raise exception 'PJ_ACCES: offre introuvable.';
  end if;

  update public.candidatures c
     set statut = 'forwarded', statut_par = 'employeur',
         notes_admin = trim(both from coalesce(c.notes_admin, '') || ' Vue dans l''espace employeur le '
                       || to_char(now() at time zone 'America/Toronto', 'YYYY-MM-DD') || '.')
   where c.offre_id = p_offre and c.statut = 'received' and c.canal = 'interne' and c.consentement
     and exists (select 1 from public.offres o where o.id = p_offre and o.statut in ('published','paused'));

  return query
    select c.id, c.created_at, c.prenom, c.nom, c.telephone, c.courriel, c.ville, c.transport,
           c.dispos, c.message, c.cv_path is not null, c.cv_path, c.statut
    from public.candidatures c
    where c.offre_id = p_offre and c.canal = 'interne' and c.consentement and c.statut <> 'withdrawn'
    order by c.created_at desc;
end $$;

-- 5. Jeton « Donner un suivi » d'un de mes candidats (créé au besoin).
--    La réponse passe ensuite par la fonction « reponse » existante : mêmes règles,
--    même avis à l'admin et au candidat que le lien du courriel.
create or replace function public.pj_emp_jeton(p_candidature uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare o uuid; j uuid;
begin
  select offre_id into o from public.candidatures where id = p_candidature and canal = 'interne' and consentement;
  if o is null or not public.pj_emp_possede(o) then
    raise exception 'PJ_ACCES: candidature introuvable.';
  end if;
  select jeton into j from public.reponses_employeur where candidature_id = p_candidature order by created_at limit 1;
  if j is null then
    insert into public.reponses_employeur (candidature_id) values (p_candidature) returning jeton into j;
  end if;
  return j;
end $$;

-- 6. Fermer une de mes offres (poste comblé ou offre retirée). Effet immédiat sur le site.
create or replace function public.pj_emp_fermer_offre(p_offre uuid, p_motif text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pj_emp_possede(p_offre) then
    raise exception 'PJ_ACCES: offre introuvable.';
  end if;
  if p_motif not in ('comble', 'retire') then
    raise exception 'PJ_REQUETE: motif inconnu.';
  end if;
  update public.offres
     set statut = 'closed', prospection = 'plus_disponible',
         notes_admin = trim(both from coalesce(notes_admin, '') || ' '
                       || to_char(now() at time zone 'America/Toronto', 'YYYY-MM-DD') || ' : '
                       || case p_motif when 'comble' then 'poste comblé' else 'offre retirée' end
                       || ' par l''employeur (espace employeur).')
   where id = p_offre and statut in ('published', 'paused', 'pending');
end $$;

-- 7. Modifier une de mes offres. Les changements repassent par la validation de l'équipe :
--    l'offre redevient « à valider » (pending) et disparaît du site jusqu'à la validation.
create or replace function public.pj_emp_modifier_offre(p_offre uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_desc text := nullif(trim(coalesce(p->>'description', '')), '');
begin
  if not public.pj_emp_possede(p_offre) then
    raise exception 'PJ_ACCES: offre introuvable.';
  end if;
  if (select statut from public.offres where id = p_offre) not in ('published', 'paused', 'pending') then
    raise exception 'PJ_REQUETE: cette offre est fermée. Publiez une nouvelle offre.';
  end if;
  if v_desc is not null and char_length(v_desc) < 15 then
    raise exception 'PJ_REQUETE: la description est trop courte.';
  end if;
  update public.offres set
    titre         = coalesce(nullif(trim(p->>'titre'), ''), titre),
    description   = coalesce(v_desc, description),
    salaire       = coalesce(nullif(trim(p->>'salaire'), ''), salaire),
    lieu          = coalesce(nullif(trim(p->>'lieu'), ''), lieu),
    qualification = case when p ? 'qualification' then nullif(trim(p->>'qualification'), '') else qualification end,
    nb_postes     = coalesce(nullif(p->>'nb_postes', '')::smallint, nb_postes),
    date_limite   = case when p ? 'date_limite' then nullif(p->>'date_limite', '')::date else date_limite end,
    statut        = 'pending',
    notes_admin   = trim(both from coalesce(notes_admin, '') || ' '
                    || to_char(now() at time zone 'America/Toronto', 'YYYY-MM-DD')
                    || ' : modifiée par l''employeur (espace employeur), à revalider.')
  where id = p_offre;
end $$;

-- 8. Droits d'exécution : seulement les utilisateurs connectés.
revoke all on function public.pj_emp_courriel(), public.pj_emp_possede(uuid), public.pj_emp_mes_offres(),
  public.pj_emp_candidats(uuid), public.pj_emp_jeton(uuid), public.pj_emp_fermer_offre(uuid, text),
  public.pj_emp_modifier_offre(uuid, jsonb) from public, anon;
grant execute on function public.pj_emp_courriel(), public.pj_emp_possede(uuid), public.pj_emp_mes_offres(),
  public.pj_emp_candidats(uuid), public.pj_emp_jeton(uuid), public.pj_emp_fermer_offre(uuid, text),
  public.pj_emp_modifier_offre(uuid, jsonb) to authenticated;

-- 9. CV : l'employeur peut lire (lien signé) le CV d'un candidat de ses offres, et rien d'autre.
create or replace function public.pj_emp_peut_lire_cv(p_nom text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.candidatures c
    where c.cv_path = p_nom and c.canal = 'interne' and c.consentement and c.statut <> 'withdrawn'
      and public.pj_emp_possede(c.offre_id)
  )
$$;
revoke all on function public.pj_emp_peut_lire_cv(text) from public, anon;
grant execute on function public.pj_emp_peut_lire_cv(text) to authenticated;

drop policy if exists "employeur lit les CV de ses candidats" on storage.objects;
create policy "employeur lit les CV de ses candidats" on storage.objects
  for select to authenticated
  using (bucket_id = 'cvs' and public.pj_emp_peut_lire_cv(name));

-- 10. Le contrôle des offres bloquait toute mise à jour d'une « offre publique » hors admin.
--     Avant cette migration, seul l'admin pouvait modifier une offre (RLS) : la règle visait
--     en fait l'ajout. On la limite à l'ajout et au passage en offre publique, pour que
--     l'employeur puisse fermer ou modifier l'offre reprise de son site. Le reste est inchangé.
create or replace function public.pj_offre_controle()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare texte text; exige text; tous text[]; admin boolean := public.is_admin();
begin
  texte := concat_ws(' ', new.titre, new.description, new.qualification);
  exige := public.pj_experience_exigee(texte);
  new.alerte_experience := case
    when exige is not null then 'Exigence d''expérience détectée : « ' || exige || ' »'
    when public.pj_experience_mentionnee(texte) then 'Le texte mentionne l''expérience : vérifier qu''elle n''est pas exigée'
    else null end;

  tous := new.creneaux_obligatoires || new.creneaux_souhaites;
  if cardinality(tous) > 0 then
    new.horaires := array_remove(array[
      case when exists (select 1 from unnest(tous) c where c ~ '^(lun|mar|mer|jeu|ven)-jour$') then 'jour' end,
      case when exists (select 1 from unnest(tous) c where c ~ '^(lun|mar|mer|jeu|ven)-soir$') then 'soirs' end,
      case when exists (select 1 from unnest(tous) c where c ~ '-nuit$') then 'nuit' end,
      case when exists (select 1 from unnest(tous) c where c ~ '^(sam|dim)-') then 'fds' end
    ]::text[], null);
  end if;

  if new.offre_publique and not admin
     and (tg_op = 'INSERT' or not coalesce(old.offre_publique, false)) then
    raise exception 'PJ_ACCES: seule l''équipe PremierJob peut ajouter une offre publique.';
  end if;

  if tg_op = 'INSERT' and not admin then
    if not new.aucune_experience_confirmee then
      raise exception 'PJ_EXPERIENCE: confirmez qu''aucune expérience professionnelle préalable n''est exigée.';
    end if;
    if exige is not null then
      raise exception 'PJ_EXPERIENCE: le texte exige de l''expérience (« % »). PremierJob accepte seulement les postes sans expérience exigée.', exige;
    end if;
    if cardinality(tous) = 0 then
      raise exception 'PJ_HORAIRE: indiquez au moins un créneau de travail.';
    end if;
  end if;

  if new.statut = 'published' then
    if exige is not null then
      raise exception 'PJ_PUBLICATION: impossible de publier, le texte exige de l''expérience (« % »).', exige;
    end if;
    if new.offre_publique then
      if not new.aucune_experience_confirmee then
        raise exception 'PJ_PUBLICATION: cochez les vérifications (l''annonce n''exige aucune expérience) avant de publier.';
      end if;
    elsif not new.aucune_experience_confirmee or not new.confirme then
      raise exception 'PJ_PUBLICATION: cochez les vérifications (aucune expérience exigée, confirmée avec l''employeur) avant de publier.';
    end if;
  end if;

  if tg_op = 'INSERT' or new.statut is distinct from old.statut then
    new.statut_le := now();
    if new.statut = 'published' then
      new.publiee_le := coalesce(new.publiee_le, now());
      if not new.offre_publique then new.verifie_le := coalesce(new.verifie_le, current_date); end if;
    end if;
    if new.statut = 'closed' then new.fermee_le := now(); end if;
  end if;
  if new.offre_publique then new.verifie_le := null; end if;
  if tg_op = 'UPDATE' and old.offre_publique and not new.offre_publique and new.statut = 'published' then
    new.verifie_le := coalesce(new.verifie_le, current_date);
  end if;
  return new;
end $function$;
