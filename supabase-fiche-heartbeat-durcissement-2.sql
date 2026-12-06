-- Durée de visite (heartbeat) : durcissement n° 2. À EXÉCUTER après validation, dans le SQL Editor Supabase. Rejouable.
-- Remplace fiche_heartbeat() (version de supabase-fiche-sessions.sql, identique à la base au 2026-12-06). Même signature :
-- les fiches déjà publiées n'ont rien à changer.
--   1) La fiche doit être inscrite dans agent_fiches (ou être la version anglaise d'une fiche inscrite) ; sinon rien.
--   2) p_agent (fourni par le visiteur) est ignoré : l'agent enregistré est celui qui a publié la fiche.
--   3) Au plus 60 nouvelles sessions par fiche et par heure (pic observé : 10). Les sessions déjà ouvertes continuent.
--   4) Durée plafonnée au temps écoulé depuis l'ouverture de la session, plus 60 s de marge (le navigateur envoie
--      sa première mesure après 15 s) ; chaque rubrique est plafonnée à cette même durée.
--   5) Purge automatique des sessions de plus de 12 mois (comme questions, documents et retours).

create or replace function public.fiche_heartbeat(
  p_session text, p_path text, p_client text, p_adresse text, p_agent uuid, p_duree integer, p_onglets jsonb
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_path    text := left(p_path, 300);
  v_agent   uuid;
  v_debut   timestamptz;
  v_max     integer;
  d         integer;
  o         jsonb := '{}'::jsonb;
  k text; v jsonb;
begin
  if p_session is null or char_length(p_session) not between 8 and 64 then return; end if;
  if p_path is null or p_path not like '/fiches/%' then return; end if;

  -- 1 et 2 : la fiche (ou sa version anglaise) doit être inscrite ; l'agent est lu en base
  select af.agent_user_id into v_agent from public.agent_fiches af
   where v_path in ('/fiches/' || af.filename,
                    '/fiches/' || case when af.filename ~ '-FINAL\.html$' then regexp_replace(af.filename, '-FINAL\.html$', '-EN-FINAL.html')
                                       else regexp_replace(af.filename, '\.html$', '-EN.html') end)
   limit 1;
  if v_agent is null then return; end if;

  -- 4 : durée maximale crédible pour cette session
  select s.started_at into v_debut from public.fiche_sessions s where s.session_id = p_session;
  if v_debut is null then
    -- 3 : nouvelle session, plafond par fiche et par heure
    if (select count(*) from public.fiche_sessions s where s.fiche_path = v_path and s.started_at > now() - interval '1 hour') >= 60 then return; end if;
    v_max := 60;
  else
    v_max := least(14400, floor(extract(epoch from (now() - v_debut)))::integer + 60);
  end if;
  d := greatest(0, least(coalesce(p_duree, 0), v_max));

  -- rubriques : durées numériques seulement, nom court, 30 au plus, chacune plafonnée à la durée de la session
  if p_onglets is not null and jsonb_typeof(p_onglets) = 'object' then
    for k, v in select * from jsonb_each(p_onglets) limit 30 loop
      if jsonb_typeof(v) = 'number' and char_length(k) <= 30 then
        o := o || jsonb_build_object(k, greatest(0, least((v)::text::numeric, v_max))::integer);
      end if;
    end loop;
  end if;

  insert into public.fiche_sessions (session_id, fiche_path, client_nom, bien_adresse, agent_id, duree_sec, onglets)
  values (p_session, v_path, left(p_client,200), left(p_adresse,300), v_agent, d, o)
  on conflict (session_id) do update
    set last_seen_at = now(),
        duree_sec = greatest(public.fiche_sessions.duree_sec, excluded.duree_sec),
        onglets = case when excluded.duree_sec >= public.fiche_sessions.duree_sec then excluded.onglets else public.fiche_sessions.onglets end
    where public.fiche_sessions.fiche_path = excluded.fiche_path;
end $$;
revoke all on function public.fiche_heartbeat(text,text,text,text,uuid,integer,jsonb) from public;
grant execute on function public.fiche_heartbeat(text,text,text,text,uuid,integer,jsonb) to anon, authenticated;

-- Le plafond horaire s'appuie sur l'index existant fiche_sessions_path_hash_idx (supabase-vendeur.sql).

-- Rétention : suppression automatique après 12 mois (pg_cron déjà utilisé par le projet).
create extension if not exists pg_cron with schema extensions;
select cron.unschedule('purge-fiche-sessions') where exists (select 1 from cron.job where jobname = 'purge-fiche-sessions');
select cron.schedule('purge-fiche-sessions', '55 3 * * *', $$delete from public.fiche_sessions where started_at < now() - interval '12 months'$$);
