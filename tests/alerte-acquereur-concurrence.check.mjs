// Alerte « nouvel acquéreur » : VRAIE concurrence (plusieurs connexions en parallèle) sur un Postgres local réel.
// Facultatif : cd tests && npm install --no-save embedded-postgres pg. Sans eux (ou sans les SQL privés) : ignoré sans échec. Données inventées.
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const dossier = process.env.PRIVENCY_SQL_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../Privency-donnees-privees/sql-a-relire');
let EmbeddedPostgres, pg;
try { EmbeddedPostgres = (await import('embedded-postgres')).default; pg = (await import('pg')).default; }
catch (e) { console.log('Contrôle de concurrence ignoré (embedded-postgres / pg non installés).'); process.exit(0); }
if (!fs.existsSync(path.join(dossier, '10-alertes-acquereurs.sql'))) { console.log('Fichiers SQL privés introuvables : contrôle ignoré.'); process.exit(0); }
const lire = f => fs.readFileSync(path.join(dossier, f), 'utf8');

const rep = fs.mkdtempSync(path.join(os.tmpdir(), 'alertes-pg-'));
const PORT = 54331;
const serveur = new EmbeddedPostgres({ databaseDir: path.join(rep, 'data'), user: 'postgres', password: 'test', port: PORT, persistent: false, onLog: () => {}, onError: () => {} });
const A = '11111111-1111-1111-1111-111111111111';
const clients = [];
const connecter = async role => { const c = new pg.Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'test', database: 'postgres' }); await c.connect(); if (role) await c.query('set role ' + role); clients.push(c); return c; };
let echec = null;
try {
  await serveur.initialise(); await serveur.start();
  const admin = await connecter();
  await admin.query(`create schema auth; create role anon; create role authenticated; create role service_role;
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$; create table auth.users(id uuid primary key, email text); insert into auth.users values ('${A}', 'agent@example.test');
    grant usage on schema public, auth to anon, authenticated, service_role;`);
  for (const f of ['01-structure-existante-20261110165857.sql', '02-ajouts-capture-acquereurs.sql', '10-alertes-acquereurs.sql']) await admin.query(lire(f));
  await admin.query(`insert into public.mail_adresses (agent_user_id, adresse) values ('${A}', 'test@in.privency.fr')`);
  const cs = []; for (let i = 0; i < 6; i++) cs.push(await connecter('service_role'));
  for (let tour = 0; tour < 10; tour++) {
    await admin.query(`insert into public.mail_bruts (agent_user_id, message_id, recu_le, statut) select '${A}', 'm-${tour}-' || g, now(), 'parse' from generate_series(1, 15) g`);
    const prises = (await Promise.all(cs.map(c => c.query('select mail_brut_id, destinataire from public.mail_alertes_prendre(null, 50)')))).flatMap(r => r.rows);
    assert.strictEqual(prises.length, 15, 'chaque alerte prise une fois');
    assert.strictEqual(new Set(prises.map(p => p.mail_brut_id)).size, 15);
  }
  console.log('OK concurrence réelle : 6 passages simultanés, 10 fois, 150 alertes prises une seule fois chacune.');
} catch (e) { echec = e; }
for (const c of clients) { try { await c.end(); } catch (e) {} }
try { await serveur.stop(); } catch (e) {}
try { fs.rmSync(rep, { recursive: true, force: true }); } catch (e) {}
if (echec) { console.error('ÉCHEC concurrence :', String(echec && echec.message || echec).split('\n')[0]); process.exit(1); }
