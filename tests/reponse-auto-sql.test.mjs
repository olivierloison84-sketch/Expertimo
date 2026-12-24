// Garde-fous de la réponse automatique, sur un Postgres local jetable (PGlite). Structure réduite, données inventées.
import assert from 'node:assert';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const A = '11111111-1111-1111-1111-111111111111';
const db = new PGlite();
await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role bypassrls;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema public, auth to authenticated, service_role; grant execute on function auth.uid() to authenticated;
  create table auth.users(id uuid primary key);
  insert into auth.users values ('${A}');
  create table agents(id uuid primary key, email text, subscription_status text);
  create table agent_profiles(user_id uuid primary key, prenom text, nom text, reseau text, email text);
  create table acquereurs(id uuid primary key default gen_random_uuid(), agent_user_id uuid, email text, telephone text, statut text default 'nouveau',
    desinscrit_at timestamptz, consentement_at timestamptz, bien_reference text, cree_le timestamptz default now(), maj_le timestamptz);
  create table mail_bruts(id uuid primary key default gen_random_uuid(), agent_user_id uuid, recu_le timestamptz);
  create table demandes(acquereur_id uuid, mail_brut_id uuid, portail text, bien_reference text);
  create table mails_programmes(id uuid primary key default gen_random_uuid(), acquereur_id uuid references acquereurs(id) on delete cascade, agent_user_id uuid,
    sequence text, etape int, envoyer_le timestamptz, statut text check (statut in ('en_attente','envoye','annule','erreur')), motif_annulation text, envoye_at timestamptz,
    unique (acquereur_id, sequence, etape));
  create table suivi_contacts(agent_user_id uuid, acquereur_id uuid, type_mail text);
  create table formulaires_acquereur(acquereur_id uuid);
  create table stop(email text);
  create function suppression_connue(uuid, p text, text) returns boolean language sql as $$ select exists(select 1 from public.stop where email = p) $$;
  insert into agents values ('${A}', 'agent@example.test', 'active');
  insert into agent_profiles values ('${A}', 'Ana', 'Test', 'Reseau', null);`);
const sql = fs.readFileSync(new URL('../supabase-reponse-auto.sql', import.meta.url), 'utf8');
await db.exec(sql); await db.exec(sql);   // rejouable

const q = async (s, p = []) => (await db.query(s, p)).rows;
async function contact(email, { age = '1 minute', statut = 'nouveau', mail = true } = {}) {
  const id = (await q(`insert into acquereurs (agent_user_id, email, statut, cree_le) values ($1, $2, $3, now() - $4::interval) returning id`, [A, email, statut, age]))[0].id;
  if (mail) {
    const m = (await q(`insert into mail_bruts (agent_user_id, recu_le) values ($1, now() - $2::interval) returning id`, [A, age]))[0].id;
    await q(`insert into demandes values ($1, $2, 'SeLoger', 'Maison')`, [id, m]);
  }
  return id;
}
const reserver = async () => (await q('select * from reponse_auto_reserver(10)')).map(r => r.email).sort();
const activer = async (depuis = '2 days') => {   // recule la date d'activation pour le test
  await q('update reponse_auto set actif = true');
  await db.exec(`alter table reponse_auto disable trigger reponse_auto_dater; update reponse_auto set active_depuis = now() - interval '${depuis}'; alter table reponse_auto enable trigger reponse_auto_dater`);
};
async function enAgent(f) {
  await db.exec(`set test.uid = '${A}'; set role authenticated`);
  try { return await f(); } finally { await db.exec(`reset role; set test.uid = ''`); }
}

await contact('neuf@example.test');
assert.deepStrictEqual(await reserver(), [], 'sans ligne : rien');
await q('insert into reponse_auto (agent_user_id) values ($1)', [A]);
assert.deepStrictEqual(await reserver(), [], 'désactivée par défaut');

await enAgent(() => q('update reponse_auto set actif = true'));
assert.deepStrictEqual(await reserver(), [], 'demande reçue avant l\'activation');
await assert.rejects(enAgent(() => q(`update reponse_auto set active_depuis = now() - interval '1 year'`)), /permission denied/);
await assert.rejects(enAgent(() => q('update reponse_auto set plafond_jour = 100')), /permission denied/);
await assert.rejects(enAgent(() => q('select * from reponse_auto_reserver(10)')), /permission denied/);

await activer();
await contact('vieux@example.test', { age: '30 hours' });
await contact('manuel@example.test', { mail: false });
await contact('traite@example.test', { statut: 'contacte' });
await contact('stop@example.test'); await q(`insert into stop values ('stop@example.test')`);
await contact('agent@example.test');
const suivi = await contact('suivi@example.test'); await q(`insert into suivi_contacts values ($1, $2, 'A')`, [A, suivi]);
const lien = await contact('lien@example.test'); await q('insert into formulaires_acquereur values ($1)', [lien]);
const r1 = await q('select * from reponse_auto_reserver(10)');
assert.deepStrictEqual(r1.map(r => r.email), ['neuf@example.test']);
assert.strictEqual(r1[0].agent_email, 'agent@example.test');
assert.deepStrictEqual(await reserver(), [], 'jamais deux fois');

await q('select reponse_auto_terminer($1, true)', [r1[0].programme_id]);
assert.strictEqual((await q('select statut from acquereurs where id = $1', [r1[0].acquereur_id]))[0].statut, 'contacte');
assert.strictEqual((await q('select count(*)::int c from suivi_contacts where acquereur_id = $1', [r1[0].acquereur_id]))[0].c, 1);

await contact('essai@example.test'); await contact('autre@example.test');
await q(`update reponse_auto set adresse_test = 'ESSAI@example.test'`);
assert.deepStrictEqual(await reserver(), ['essai@example.test'], 'mode essai');
await q('update reponse_auto set adresse_test = null, plafond_jour = 2');
assert.deepStrictEqual(await reserver(), [], 'plafond du jour atteint');
await q('update reponse_auto set plafond_jour = 20');
await q(`update agents set subscription_status = 'inactive'`);
assert.deepStrictEqual(await reserver(), [], 'abonnement inactif');
await q(`update agents set subscription_status = 'active'`);
assert.deepStrictEqual(await reserver(), ['autre@example.test']);
console.log('reponse-auto-sql : OK');
await db.close();
