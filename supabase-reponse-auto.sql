-- Réponse automatique aux nouvelles demandes reçues des portails (étape 1). NON APPLIQUÉ sans accord d'Olivier.
-- Désactivée pour tout le monde : il faut une ligne reponse_auto avec actif = true.
-- File d'envoi : table existante mails_programmes (sequence 'reponse_auto', etape 1), unique par contact.

create table if not exists public.reponse_auto (
  agent_user_id uuid primary key references auth.users(id) on delete cascade,
  actif boolean not null default false,
  active_depuis timestamptz,
  plafond_jour integer not null default 20 check (plafond_jour between 0 and 100),
  adresse_test text          -- si remplie : seul un contact portant cette adresse peut recevoir la réponse
);
alter table public.reponse_auto enable row level security;
drop policy if exists "agent lit sa reponse auto" on public.reponse_auto;
create policy "agent lit sa reponse auto" on public.reponse_auto for select to authenticated using (agent_user_id = auth.uid());
drop policy if exists "agent regle sa reponse auto" on public.reponse_auto;
create policy "agent regle sa reponse auto" on public.reponse_auto for update to authenticated
  using (agent_user_id = auth.uid()) with check (agent_user_id = auth.uid());
-- Seuls les agents à qui l'on a ouvert la fonction ont une ligne (créée à la main, jamais par l'app).
-- L'agent ne règle que l'interrupteur : la date d'activation, le plafond et l'adresse d'essai lui échappent.
revoke all on public.reponse_auto from anon, authenticated;
grant select on public.reponse_auto to authenticated;
grant update (actif) on public.reponse_auto to authenticated;

create or replace function public.reponse_auto_dater() returns trigger language plpgsql set search_path to '' as $$
begin
  if not new.actif then new.active_depuis := null;
  elsif tg_op = 'INSERT' or not old.actif then new.active_depuis := now();
  else new.active_depuis := old.active_depuis;
  end if;
  return new;
end $$;
drop trigger if exists reponse_auto_dater on public.reponse_auto;
create trigger reponse_auto_dater before insert or update on public.reponse_auto
  for each row execute function public.reponse_auto_dater();

-- Choisit ET réserve en une fois les réponses à envoyer. Une ligne réservée n'est jamais reprise : au pire un
-- mail ne part pas, jamais deux fois.
create or replace function public.reponse_auto_reserver(p_limite integer default 10)
returns table (programme_id uuid, agent_user_id uuid, acquereur_id uuid, email text, portail text,
               bien_reference text, agent_nom text, agent_reseau text, agent_email text)
language plpgsql security definer set search_path to '' as $$
#variable_conflict use_column
declare
  r record;
  v_id uuid;
  v_nb integer := 0;
  v_jour integer;
begin
  -- un seul passage à la fois, pour que le plafond du jour soit exact
  if not pg_try_advisory_xact_lock(hashtextextended('reponse_auto', 0)) then return; end if;

  for r in
    select a.id as acq, a.agent_user_id as agent, lower(btrim(a.email)) as email,
           d.portail, coalesce(d.bien_reference, a.bien_reference) as ref,
           btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')) as nom, p.reseau,
           coalesce(nullif(btrim(p.email), ''), g.email) as agent_email, c.plafond_jour
      from public.reponse_auto c
      join public.agents g on g.id = c.agent_user_id and g.subscription_status in ('active', 'past_due')
      join public.agent_profiles p on p.user_id = c.agent_user_id
      join public.acquereurs a on a.agent_user_id = c.agent_user_id
      join lateral (
        -- la demande doit venir d'un mail de portail reçu APRÈS l'activation et depuis moins de 24 h
        select x.portail, x.bien_reference
          from public.demandes x
          join public.mail_bruts m on m.id = x.mail_brut_id and m.agent_user_id = a.agent_user_id
         where x.acquereur_id = a.id
           and m.recu_le >= c.active_depuis and m.recu_le > now() - interval '24 hours'
         order by m.recu_le desc limit 1
      ) d on true
     where c.actif and c.active_depuis is not null
       and a.cree_le >= c.active_depuis
       and a.statut = 'nouveau' and a.desinscrit_at is null and a.consentement_at is null
       and nullif(btrim(a.email), '') is not null
       and (c.adresse_test is null or lower(btrim(a.email)) = lower(btrim(c.adresse_test)))
       and lower(btrim(a.email)) <> lower(g.email)
       and not public.suppression_connue(a.agent_user_id, a.email, a.telephone)
       and not exists (select 1 from public.mails_programmes q where q.acquereur_id = a.id and q.sequence = 'reponse_auto')
       and not exists (select 1 from public.suivi_contacts s where s.acquereur_id = a.id)
       and not exists (select 1 from public.formulaires_acquereur f where f.acquereur_id = a.id)
     order by a.cree_le
  loop
    exit when v_nb >= greatest(least(p_limite, 20), 0);
    continue when r.nom = '' or nullif(btrim(r.agent_email), '') is null;
    select count(*) into v_jour from public.mails_programmes q
     where q.agent_user_id = r.agent and q.sequence = 'reponse_auto' and q.envoyer_le > now() - interval '24 hours';
    continue when v_jour >= r.plafond_jour;

    v_id := null;
    insert into public.mails_programmes (acquereur_id, agent_user_id, sequence, etape, envoyer_le, statut)
    values (r.acq, r.agent, 'reponse_auto', 1, now(), 'en_attente')
    on conflict (acquereur_id, sequence, etape) do nothing
    returning id into v_id;
    continue when v_id is null;

    v_nb := v_nb + 1;
    return query select v_id, r.agent, r.acq, r.email, r.portail::text, r.ref::text, r.nom::text, r.reseau::text, r.agent_email::text;
  end loop;
end $$;

-- Note le résultat. Envoyé : la fiche passe « contactée » et l'envoi apparaît dans son suivi.
create or replace function public.reponse_auto_terminer(p_programme uuid, p_envoye boolean, p_motif text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare q public.mails_programmes%rowtype;
begin
  update public.mails_programmes m
     set statut = case when p_envoye then 'envoye' else 'erreur' end,
         envoye_at = case when p_envoye then now() end,
         motif_annulation = case when p_envoye then null else left(p_motif, 60) end
   where m.id = p_programme and m.sequence = 'reponse_auto' and m.statut = 'en_attente'
   returning * into q;
  if not found or not p_envoye then return; end if;
  insert into public.suivi_contacts (agent_user_id, acquereur_id, type_mail) values (q.agent_user_id, q.acquereur_id, 'A');
  update public.acquereurs set statut = 'contacte', maj_le = now() where id = q.acquereur_id and statut = 'nouveau';
end $$;

revoke all on function public.reponse_auto_reserver(integer) from public, anon, authenticated;
revoke all on function public.reponse_auto_terminer(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.reponse_auto_reserver(integer) to service_role;
grant execute on function public.reponse_auto_terminer(uuid, boolean, text) to service_role;

-- La tâche planifiée (toutes les 5 minutes) se crée à la mise en service : voir supabase/functions/reponse-auto/LISEZMOI.md.
