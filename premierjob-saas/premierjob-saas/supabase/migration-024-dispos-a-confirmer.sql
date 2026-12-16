-- =====================================================================
-- PremierJob — migration 024 : « Disponibilités à confirmer avec l'employeur »
--
-- Quand l'annonce ne précise pas les horaires, l'équipe coche cette case au lieu de remplir
-- la grille des quarts. Le site affiche alors « Les disponibilités recherchées sont à
-- confirmer avec l'employeur. » et ne calcule aucune compatibilité pour cette offre.
--
-- Ajout seulement : une colonne à false par défaut. Les offres existantes gardent
-- exactement leur comportement actuel. Le public peut la lire (comme les quarts),
-- mais seule l'équipe peut la modifier (aucun droit d'insertion pour anon).
-- =====================================================================

alter table public.offres
  add column if not exists dispos_a_confirmer boolean not null default false;

grant select (dispos_a_confirmer) on public.offres to anon;
