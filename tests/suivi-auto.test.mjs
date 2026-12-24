// Séquence après accord : textes, envoi, garde-fous SQL sur Postgres local jetable. Aucun réseau.
import assert from 'node:assert';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { composer, composerRappel, resumer } from '../supabase/functions/suivi-auto/mails.js';
import { handle } from '../supabase/functions/suivi-auto/handler.js';

const rep = { type: ['Maison', 'www.pirate.fr'], budget: '250 000', depend_vente: 'Oui', secteurs: 'www.pirate.fr', commentaire: 'www.pirate.fr' };
assert.strictEqual(resumer(rep), 'maison, budget de 250 000 €');
for (const etape of [1, 2, 3, 4]) {
  const m = composer({ etape, reponses: rep, agentNom: 'Ana Test', agentReseau: 'R', lienStop: 'https://x/#j' });
  assert.ok(m.objet && m.texte.includes('https://x/#j'));
  assert.ok(!m.texte.includes('pirate'));
}
assert.strictEqual(composer({ etape: 5, agentNom: 'A' }), null);

const envois = [], notes = [];
const deps = { env: { SECRET: 's'.repeat(30), RESEND: 'r' }, fetch: async (u, o) => { envois.push(JSON.parse(o.body)); return { ok: true, status: 200 }; },
  store: { reserver: async () => [{ programme_id: 'p', etape: 1, email: 'a@b.fr', jeton: 'j', reponses: rep, agent_nom: 'Ana', agent_email: 'ana@b.fr' }], reserverRappels: async () => [{ programme_id: 'r', etape: 1, email: 'c@d.fr', jeton: 'k', agent_nom: 'Ana', agent_email: 'ana@b.fr' }], terminer: async (...a) => notes.push(a) } };
const appel = s => handle(new Request('http://x', { method: 'POST', headers: { 'x-suivi-secret': s } }), deps);
assert.strictEqual((await appel('faux')).status, 401);
assert.strictEqual(envois.length, 0);
await appel('s'.repeat(30));
assert.deepStrictEqual(notes[0], ['p', true, null]);
assert.match(envois[0].text, /desinscription\.html#j/);
assert.match(envois[1].text, /formulaire\.html#k/);
assert.match(envois[1].text, /desinscription\.html#k/);
for (const etape of [1, 2, 3]) assert.ok(composerRappel({ etape, agentNom: 'A', lienFormulaire: 'F', lienStop: 'S' }).texte.includes('F'));
assert.strictEqual(composerRappel({ etape: 4 }), null);

const A = '11111111-1111-1111-1111-111111111111';
const db = new PGlite();
await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role bypassrls;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table auth.users(id uuid primary key); insert into auth.users values ('${A}');
  create table agents(id uuid primary key, email text, subscription_status text);
  create table agent_profiles(user_id uuid primary key, prenom text, nom text, reseau text, email text);
  create table suivi_contacts(acquereur_id uuid, type_mail text, envoye_le timestamptz);
  create table acquereurs(id uuid primary key default gen_random_uuid(), agent_user_id uuid, email text, telephone text, statut text default 'formulaire_rempli',
    desinscrit_at timestamptz, consentement_at timestamptz, maj_le timestamptz);
  create table mails_programmes(id uuid primary key default gen_random_uuid(), acquereur_id uuid, agent_user_id uuid, sequence text, etape int,
    envoyer_le timestamptz, statut text, motif_annulation text, envoye_at timestamptz, unique (acquereur_id, sequence, etape));
  create table formulaires_acquereur(acquereur_id uuid, jeton text, reponses jsonb, rempli_at timestamptz, expire_le timestamptz default now() + interval '60 days');
  create function suppression_connue(uuid, text, text) returns boolean language sql as $$ select false $$;
  insert into agents values ('${A}', 'agent@example.test', 'active');
  insert into agent_profiles values ('${A}', 'Ana', 'Test', 'R', null);`);
const sql = fs.readFileSync(new URL('../supabase-suivi-auto.sql', import.meta.url), 'utf8');
await db.exec(sql); await db.exec(sql);
const q = async (s, p = []) => (await db.query(s, p)).rows;
const reserver = () => q('select * from suivi_auto_reserver(10)');
const activer = async () => {
  await db.exec(`alter table suivi_auto disable trigger suivi_auto_dater; update suivi_auto set actif = true, active_depuis = now() - interval '200 days'; alter table suivi_auto enable trigger suivi_auto_dater`);
};
const vieillir = j => q(`update mails_programmes set envoye_at = now() - interval '${j} days', envoyer_le = now() - interval '${j} days'`);
const acq = (await q(`insert into acquereurs (agent_user_id, email, consentement_at) values ($1, 'x@example.test', now() - interval '1 day') returning id`, [A]))[0].id;
await q(`insert into formulaires_acquereur values ($1, 'jeton1', '{}', now())`, [acq]);
await q('insert into suivi_auto (agent_user_id) values ($1)', [A]);
assert.strictEqual((await reserver()).length, 0, 'désactivé');
await activer();
assert.strictEqual((await reserver()).length, 0, 'trop tôt');
await q(`update acquereurs set consentement_at = now() - interval '100 days'`);
for (const etape of [1, 2, 3, 4]) {
  const r = await reserver();
  assert.deepStrictEqual(r.map(x => x.etape), [etape]);
  assert.strictEqual((await reserver()).length, 0, 'jamais deux fois');
  await q('select suivi_auto_terminer($1, true)', [r[0].programme_id]);
  assert.strictEqual((await reserver()).length, 0, '3 jours d\'écart');
  await vieillir(4);
}
assert.strictEqual((await reserver()).length, 0, 'fin après 4');
await q('delete from mails_programmes');
await q(`update acquereurs set statut = 'perdu'`);
assert.strictEqual((await reserver()).length, 0, 'fiche close');
await q(`update acquereurs set statut = 'formulaire_rempli'`);
assert.strictEqual((await q(`select desinscrire_par_jeton('inconnu') d`))[0].d, false);
assert.strictEqual((await q(`select desinscrire_par_jeton('jeton1') d`))[0].d, true);
assert.strictEqual((await reserver()).length, 0, 'désinscrit');
// Rappels aux non-répondants
await q('delete from mails_programmes');
const n = (await q(`insert into acquereurs (agent_user_id, email, statut) values ($1, 'n@example.test', 'contacte') returning id`, [A]))[0].id;
await q(`insert into formulaires_acquereur (acquereur_id, jeton) values ($1, 'jeton2')`, [n]);
await q(`insert into suivi_contacts values ($1, 'relance', now() - interval '1 day')`, [n]);
const rappels = () => q('select * from rappel_reserver(10)');
assert.strictEqual((await rappels()).length, 0, 'trop tôt');
await q(`update suivi_contacts set envoye_le = now() - interval '30 days'`);
for (const etape of [1, 2, 3]) {
  const r = await rappels();
  assert.deepStrictEqual(r.map(x => [x.etape, x.jeton]), [[etape, 'jeton2']]);
  assert.strictEqual((await rappels()).length, 0);
  await q('select suivi_auto_terminer($1, true)', [r[0].programme_id]);
  await vieillir(4);
}
assert.strictEqual((await rappels()).length, 0, 'abandon après 3');
await q('delete from mails_programmes');
await db.exec(`create schema if not exists auth; grant usage on schema public, auth to authenticated; grant execute on function auth.uid() to authenticated; set test.uid = '${A}'; set role authenticated`);
assert.strictEqual((await q('select rappel_arreter($1) x', [n]))[0].x, true);
await db.exec(`reset role; set test.uid = ''`);
assert.strictEqual((await rappels()).length, 0, 'a répondu');
await q('delete from mails_programmes');
await q(`update formulaires_acquereur set rempli_at = now() where jeton = 'jeton2'`);
assert.strictEqual((await rappels()).length, 0, 'formulaire rempli');
await db.exec(`set role authenticated`);
await assert.rejects(q(`select desinscrire_par_jeton('jeton1')`), /permission denied/);
await assert.rejects(q('select * from suivi_auto_reserver(1)'), /permission denied/);
await db.close();
console.log('suivi-auto : OK');
