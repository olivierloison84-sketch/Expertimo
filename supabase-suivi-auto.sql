-- Séquence d'e-mails après l'accord de l'acquéreur (étape 2). NON APPLIQUÉ sans accord d'Olivier.
-- 4 mails : J+3, J+14, J+30, J+60 après l'accord, puis plus rien. Désactivée tant qu'aucune ligne suivi_auto n'est active.
create table if not exists public.suivi_auto (
  agent_user_id uuid primary key references auth.users(id) on delete cascade,
  actif boolean not null default false,
  active_depuis timestamptz,
  plafond_jour integer not null default 20 check (plafond_jour between 0 and 100),
  adresse_test text
);
alter table public.suivi_auto enable row level security;
drop policy if exists "agent lit son suivi auto" on public.suivi_auto;
create policy "agent lit son suivi auto" on public.suivi_auto for select to authenticated using (agent_user_id = auth.uid());
drop policy if exists "agent regle son suivi auto" on public.suivi_auto;
create policy "agent regle son suivi auto" on public.suivi_auto for update to authenticated
  using (agent_user_id = auth.uid()) with check (agent_user_id = auth.uid());
revoke all on public.suivi_auto from anon, authenticated;
grant select on public.suivi_auto to authenticated;
grant update (actif) on public.suivi_auto to authenticated;

create or replace function public.suivi_auto_dater() returns trigger language plpgsql set search_path to '' as $$
begin
  if not new.actif then new.active_depuis := null;
  elsif tg_op = 'INSERT' or not old.actif then new.active_depuis := now();
  else new.active_depuis := old.active_depuis;
  end if;
  return new;
end $$;
drop trigger if exists suivi_auto_dater on public.suivi_auto;
create trigger suivi_auto_dater before insert or update on public.suivi_auto
  for each row execute function public.suivi_auto_dater();

-- Choisit ET réserve les mails dus. Une étape réservée n'est jamais reprise ; l'étape suivante attend que la
-- précédente soit partie, avec au moins 3 jours d'écart. Seuls les accords donnés APRÈS l'activation comptent.
create or replace function public.suivi_auto_reserver(p_limite integer default 10)
returns table (programme_id uuid, etape integer, email text, jeton text, reponses jsonb,
               agent_nom text, agent_reseau text, agent_email text)
language plpgsql security definer set search_path to '' as $$
#variable_conflict use_column
declare
  r record;
  v_id uuid;
  v_nb integer := 0;
  v_jour integer;
  delais constant integer[] := array[3, 14, 30, 60];
  v_etape integer;
  v_dernier timestamptz;
  v_statut text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('suivi_auto', 0)) then return; end if;

  for r in
    select a.id as acq, a.agent_user_id as agent, lower(btrim(a.email)) as email, a.consentement_at as accord,
           f.jeton, f.reponses, c.plafond_jour, p.reseau,
           btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')) as nom,
           coalesce(nullif(btrim(p.email), ''), g.email) as agent_email
      from public.suivi_auto c
      join public.agents g on g.id = c.agent_user_id and g.subscription_status in ('active', 'past_due')
      join public.agent_profiles p on p.user_id = c.agent_user_id
      join public.acquereurs a on a.agent_user_id = c.agent_user_id
      join lateral (select x.jeton, x.reponses from public.formulaires_acquereur x
                     where x.acquereur_id = a.id and x.rempli_at is not null
                     order by x.rempli_at desc limit 1) f on true
     where c.actif and c.active_depuis is not null
       and a.consentement_at >= c.active_depuis
       and a.desinscrit_at is null and a.statut not in ('desinscrit', 'signe', 'client', 'perdu')
       and nullif(btrim(a.email), '') is not null
       and (c.adresse_test is null or lower(btrim(a.email)) = lower(btrim(c.adresse_test)))
       and not public.suppression_connue(a.agent_user_id, a.email, a.telephone)
     order by a.consentement_at
  loop
    exit when v_nb >= greatest(least(p_limite, 20), 0);
    continue when r.nom = '' or nullif(btrim(r.agent_email), '') is null;

    v_etape := 0; v_dernier := null; v_statut := null;
    select q.etape, coalesce(q.envoye_at, q.envoyer_le), q.statut into v_etape, v_dernier, v_statut
      from public.mails_programmes q where q.acquereur_id = r.acq and q.sequence = 'suivi' order by q.etape desc limit 1;
    v_etape := coalesce(v_etape, 0) + 1;
    continue when v_etape > 4;
    continue when v_statut is not null and v_statut <> 'envoye';
    continue when now() < r.accord + make_interval(days => delais[v_etape]);
    continue when v_dernier is not null and now() < v_dernier + interval '3 days';

    select count(*) into v_jour from public.mails_programmes q
     where q.agent_user_id = r.agent and q.sequence in ('suivi', 'rappel') and q.envoyer_le > now() - interval '24 hours';
    continue when v_jour >= r.plafond_jour;

    v_id := null;
    insert into public.mails_programmes (acquereur_id, agent_user_id, sequence, etape, envoyer_le, statut)
    values (r.acq, r.agent, 'suivi', v_etape, now(), 'en_attente')
    on conflict (acquereur_id, sequence, etape) do nothing
    returning id into v_id;
    continue when v_id is null;

    v_nb := v_nb + 1;
    return query select v_id, v_etape, r.email, r.jeton::text, r.reponses, r.nom::text, r.reseau::text, r.agent_email::text;
  end loop;
end $$;

create or replace function public.suivi_auto_terminer(p_programme uuid, p_envoye boolean, p_motif text default null)
returns void language sql security definer set search_path to '' as $$
  update public.mails_programmes
     set statut = case when p_envoye then 'envoye' else 'erreur' end,
         envoye_at = case when p_envoye then now() end,
         motif_annulation = case when p_envoye then null else left(p_motif, 60) end
   where id = p_programme and sequence in ('suivi', 'rappel') and statut = 'en_attente'
$$;

-- Rappels à ceux qui n'ont pas rempli le formulaire : 4, 10 et 21 jours après le 1er mail, puis abandon.
-- Seuls les 1ers mails notés APRÈS l'activation comptent. Même interrupteur et même plafond que le suivi.
create or replace function public.rappel_reserver(p_limite integer default 10)
returns table (programme_id uuid, etape integer, email text, jeton text,
               agent_nom text, agent_reseau text, agent_email text)
language plpgsql security definer set search_path to '' as $$
#variable_conflict use_column
declare
  r record;
  v_id uuid;
  v_nb integer := 0;
  v_jour integer;
  delais constant integer[] := array[4, 10, 21];
  v_etape integer;
  v_dernier timestamptz;
  v_statut text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('suivi_auto', 0)) then return; end if;

  for r in
    select a.id as acq, a.agent_user_id as agent, lower(btrim(a.email)) as email, s.premier,
           f.jeton, c.plafond_jour, p.reseau,
           btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')) as nom,
           coalesce(nullif(btrim(p.email), ''), g.email) as agent_email
      from public.suivi_auto c
      join public.agents g on g.id = c.agent_user_id and g.subscription_status in ('active', 'past_due')
      join public.agent_profiles p on p.user_id = c.agent_user_id
      join public.acquereurs a on a.agent_user_id = c.agent_user_id
      join lateral (select min(x.envoye_le) as premier from public.suivi_contacts x
                     where x.acquereur_id = a.id and x.type_mail = 'relance') s on s.premier is not null
      join lateral (select y.jeton from public.formulaires_acquereur y
                     where y.acquereur_id = a.id and y.rempli_at is null and y.expire_le > now() + interval '7 days'
                     order by y.expire_le desc limit 1) f on true
     where c.actif and c.active_depuis is not null
       and s.premier >= c.active_depuis
       and a.consentement_at is null and a.desinscrit_at is null
       and a.statut in ('nouveau', 'contacte')
       and not exists (select 1 from public.formulaires_acquereur z where z.acquereur_id = a.id and z.rempli_at is not null)
       and nullif(btrim(a.email), '') is not null
       and (c.adresse_test is null or lower(btrim(a.email)) = lower(btrim(c.adresse_test)))
       and not public.suppression_connue(a.agent_user_id, a.email, a.telephone)
     order by s.premier
  loop
    exit when v_nb >= greatest(least(p_limite, 20), 0);
    continue when r.nom = '' or nullif(btrim(r.agent_email), '') is null;

    v_etape := 0; v_dernier := null; v_statut := null;
    select q.etape, coalesce(q.envoye_at, q.envoyer_le), q.statut into v_etape, v_dernier, v_statut
      from public.mails_programmes q where q.acquereur_id = r.acq and q.sequence = 'rappel' order by q.etape desc limit 1;
    v_etape := coalesce(v_etape, 0) + 1;
    continue when v_etape > 3;
    continue when v_statut is not null and v_statut <> 'envoye';
    continue when now() < r.premier + make_interval(days => delais[v_etape]);
    continue when v_dernier is not null and now() < v_dernier + interval '3 days';

    select count(*) into v_jour from public.mails_programmes q
     where q.agent_user_id = r.agent and q.sequence in ('suivi', 'rappel') and q.envoyer_le > now() - interval '24 hours';
    continue when v_jour >= r.plafond_jour;

    v_id := null;
    insert into public.mails_programmes (acquereur_id, agent_user_id, sequence, etape, envoyer_le, statut)
    values (r.acq, r.agent, 'rappel', v_etape, now(), 'en_attente')
    on conflict (acquereur_id, sequence, etape) do nothing
    returning id into v_id;
    continue when v_id is null;

    v_nb := v_nb + 1;
    return query select v_id, v_etape, r.email, r.jeton::text, r.nom::text, r.reseau::text, r.agent_email::text;
  end loop;
end $$;

-- « Il a répondu » : l'agent arrête les rappels sans désinscrire la personne.
create or replace function public.rappel_arreter(p_acquereur uuid)
returns boolean language plpgsql security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.acquereurs where id = p_acquereur and agent_user_id = auth.uid()) then return false; end if;
  insert into public.mails_programmes (acquereur_id, agent_user_id, sequence, etape, envoyer_le, statut, motif_annulation)
  select p_acquereur, auth.uid(), 'rappel', n, now(), 'annule', 'a_repondu' from generate_series(1, 3) n
  on conflict (acquereur_id, sequence, etape) do update
    set statut = 'annule', motif_annulation = 'a_repondu'
    where public.mails_programmes.statut <> 'envoye';
  return true;
end $$;
revoke all on function public.rappel_reserver(integer) from public, anon, authenticated;
revoke all on function public.rappel_arreter(uuid) from public, anon;
grant execute on function public.rappel_reserver(integer) to service_role;
grant execute on function public.rappel_arreter(uuid) to authenticated;

-- Désinscription par le lien des mails. Le jeton est celui du formulaire (rempli ou non) ; il reste valable après expiration.
create or replace function public.desinscrire_par_jeton(p_jeton text)
returns boolean language plpgsql security definer set search_path to '' as $$
declare v_acq uuid;
begin
  select acquereur_id into v_acq from public.formulaires_acquereur where jeton = p_jeton;
  if v_acq is null then return false; end if;
  update public.acquereurs set statut = 'desinscrit', desinscrit_at = coalesce(desinscrit_at, now()), maj_le = now() where id = v_acq;
  return found;
end $$;

revoke all on function public.suivi_auto_reserver(integer) from public, anon, authenticated;
revoke all on function public.suivi_auto_terminer(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.desinscrire_par_jeton(text) from public, anon, authenticated;
grant execute on function public.suivi_auto_reserver(integer) to service_role;
grant execute on function public.suivi_auto_terminer(uuid, boolean, text) to service_role;
grant execute on function public.desinscrire_par_jeton(text) to service_role;
