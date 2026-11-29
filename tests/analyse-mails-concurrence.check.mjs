// LOT 2 : VRAIE concurrence (plusieurs connexions en parallèle) sur un Postgres local réel, pour la fonction traiter_mail_lot2.
// Facultatif : demande deux paquets de test qui ne sont PAS ajoutés au dépôt :
//   cd tests && npm install --no-save embedded-postgres pg
// Sans eux (ou sans les fichiers SQL privés), le contrôle le dit et s'arrête sans échec. Données inventées.
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { traiterPassage } from '../supabase/functions/analyse-mails/handler.js';
import * as F from './analyse-mails-fixtures.mjs';

const dossier = process.env.PRIVENCY_SQL_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../Privency-donnees-privees/sql-a-relire');
let EmbeddedPostgres, pg;
try { EmbeddedPostgres = (await import('embedded-postgres')).default; pg = (await import('pg')).default; }
catch (e) { console.log('Contrôle de concurrence ignoré (embedded-postgres / pg non installés : cd tests && npm install --no-save embedded-postgres pg).'); process.exit(0); }
if (!fs.existsSync(path.join(dossier, '07-traitement-mails-lot2.sql'))) { console.log('Fichiers SQL privés introuvables : contrôle de concurrence ignoré.'); process.exit(0); }
const lire = f => fs.readFileSync(path.join(dossier, f), 'utf8');

const rep = fs.mkdtempSync(path.join(os.tmpdir(), 'lot2-pg-'));
const PORT = 54329;
const serveur = new EmbeddedPostgres({ databaseDir: path.join(rep, 'data'), user: 'postgres', password: 'test', port: PORT, persistent: false, onLog: () => {}, onError: () => {} });
const A1 = '11111111-1111-1111-1111-111111111111';
const clients = [];
const connecter = async role => { const c = new pg.Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'test', database: 'postgres' }); await c.connect(); if (role) await c.query('set role ' + role); clients.push(c); return c; };
let echec = null;
try {
  await serveur.initialise(); await serveur.start();
  const admin = await connecter();
  await admin.query(`create schema auth; create role anon; create role authenticated; create role service_role bypassrls;
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$; create table auth.users(id uuid primary key); insert into auth.users values ('${A1}');
    grant usage on schema public, auth to anon, authenticated, service_role;`);
  for (const f of ['01-structure-existante-20261110165857.sql', '02-ajouts-capture-acquereurs.sql', '03-verrou-consentement.sql', '06-formats-portails.sql', '07-traitement-mails-lot2.sql']) await admin.query(lire(f));
  await admin.query('grant all on all tables in schema public to service_role');
  let n = 0; const uid = () => '88888888-0000-4000-8000-' + String(++n).padStart(12, '0');
  const ajoute = async (m, email) => { const id = uid(); await admin.query(`insert into public.mail_bruts (id, agent_user_id, message_id, expediteur, sujet, corps_texte, corps_html, message_brut, recu_le) values ($1, $2, $3, $4, $5, $6, $7, $8, now() - interval '1 day')`,
    [id, A1, 'mid-' + id, m.expediteur, m.sujet, m.corps_texte || null, m.corps_html || null, F.brut({ To: F.AGENT })]); return id; };
  const appel = (c, id, email) => c.query(`select public.traiter_mail_lot2($1::uuid, $2::uuid, 'parse', null, 'seloger', null, 80, null, $3::jsonb, $4::jsonb, null) as r`, [id, A1, JSON.stringify({ nom: 'Test Concurrent', email }), JSON.stringify({ message: 'm' })]).then(r => r.rows[0].r, e => 'ERR:' + e.code);
  const un = async (sql, p = []) => (await admin.query(sql, p)).rows;

  // 1. Le MÊME mail traité par 6 connexions en même temps : une seule écriture.
  const ids1 = []; for (let i = 0; i < 20; i++) ids1.push(await ajoute(F.seloger(), null));
  const cs = []; for (let i = 0; i < 6; i++) cs.push(await connecter('service_role'));
  for (const id of ids1) { const r = await Promise.all(cs.map(c => appel(c, id, `solo-${id.slice(-4)}@example.test`)));
    assert.strictEqual(r.filter(x => x === 'ok').length, 1, 'un seul « ok » : ' + r.join(',')); assert.ok(r.every(x => ['ok', 'deja_traite', 'occupe_ou_absent'].includes(x)), r.join(',')); }
  assert.strictEqual((await un('select count(*)::int n from public.demandes'))[0].n, 20, 'une demande par mail'); assert.strictEqual((await un('select count(*)::int n from public.acquereurs'))[0].n, 20);

  // 2. DIX mails portant le même e-mail, traités en même temps par 10 connexions : un seul contact, dix demandes.
  const ids2 = []; for (let i = 0; i < 10; i++) ids2.push(await ajoute(F.seloger(), null));
  const c10 = []; for (let i = 0; i < 10; i++) c10.push(await connecter('service_role'));
  let r2 = await Promise.all(ids2.map((id, i) => appel(c10[i], id, 'Meme.Email@Example.test')));
  for (let tour = 0; tour < 3 && r2.some(x => x === 'a_reessayer'); tour++) { const reste = r2.map((x, i) => (x === 'a_reessayer' ? i : -1)).filter(i => i >= 0); const r = await Promise.all(reste.map(i => appel(c10[i], ids2[i], 'Meme.Email@Example.test'))); reste.forEach((i, k) => { r2[i] = r[k]; }); }
  assert.ok(r2.every(x => x === 'ok'), r2.join(','));
  assert.strictEqual((await un(`select count(*)::int n from public.acquereurs where lower(email) = 'meme.email@example.test'`))[0].n, 1, 'un seul contact pour cet e-mail');
  assert.strictEqual((await un(`select count(*)::int n from public.demandes d join public.acquereurs a on a.id = d.acquereur_id where lower(a.email) = 'meme.email@example.test'`))[0].n, 10);

  // 3. Deux PASSAGES complets en même temps sur 30 mails dont 15 partagent un e-mail : chaque mail traité une seule fois.
  const ids3 = []; for (let i = 0; i < 30; i++) ids3.push(await ajoute(i % 2 ? F.seloger({ email: 'commun.passages@example.test' }) : F.figaro({ email: `p${i}@example.test`, nom: 'Un Autre' }), null));
  const store = async () => { const c = await connecter('service_role'); const q = async (s, p = []) => (await c.query(s, p)).rows;
    return { formats: () => q('select * from public.parser_formats where actif'),
      mails: (depuis, limite, exclure) => q(`select id, agent_user_id, expediteur, sujet, corps_texte, corps_html, recu_le from public.mail_bruts where statut = 'a_parser' and recu_le >= $1 and not (id::text = any($2)) order by recu_le limit $3`, [depuis, exclure, limite]),
      brut: async id => (await q('select message_brut from public.mail_bruts where id = $1', [id]))[0]?.message_brut ?? null, contacts: a => q('select id, nom, prenom, email, telephone, telephone_normalise from public.acquereurs where agent_user_id = $1', [a]), emailAgent: async () => F.AGENT,
      appliquer: async a => { try { const r = await c.query(`select public.traiter_mail_lot2($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11) as r`, [a.p_mail_id, a.p_agent, a.p_resultat, a.p_format_id, a.p_portail, a.p_reseau, a.p_score, a.p_note, a.p_contact && JSON.stringify(a.p_contact), a.p_demande && JSON.stringify(a.p_demande), a.p_rattacher]); return { data: r.rows[0].r }; } catch (e) { return { error: { code: e.code || '' } }; } } }; };
  const [sa, sb] = await Promise.all([traiterPassage({ store: await store() }), traiterPassage({ store: await store() })]);
  let reste = (await un(`select count(*)::int n from public.mail_bruts where statut = 'a_parser' and id = any($1)`, [ids3]))[0].n;
  if (reste) { await traiterPassage({ store: await store() }); reste = (await un(`select count(*)::int n from public.mail_bruts where statut = 'a_parser' and id = any($1)`, [ids3]))[0].n; }
  assert.strictEqual(reste, 0, 'tous traités');
  assert.strictEqual((await un('select count(*)::int n from public.demandes where mail_brut_id = any($1)', [ids3]))[0].n, 30, 'exactement une demande par mail');
  assert.strictEqual((await un(`select count(*)::int n from public.acquereurs where email = 'commun.passages@example.test'`))[0].n, 1, 'un seul contact pour l\'e-mail commun');
  assert.strictEqual((await un('select count(*)::int n from (select mail_brut_id from public.demandes group by 1 having count(*) > 1) x'))[0].n, 0);
  assert.strictEqual(sa.erreurs + sb.erreurs, 0, 'aucune erreur');
  console.log('OK concurrence réelle : mêmes mails à 6 connexions, 10 mails du même e-mail, 2 passages simultanés (' + (sa.parse + sb.parse) + ' traités).');
} catch (e) { echec = e; }
for (const c of clients) { try { await c.end(); } catch (e) {} }
try { await serveur.stop(); } catch (e) {}
try { fs.rmSync(rep, { recursive: true, force: true }); } catch (e) {}
if (echec) { console.error('ÉCHEC concurrence :', String(echec && echec.message || echec).split('\n')[0]); process.exit(1); }
