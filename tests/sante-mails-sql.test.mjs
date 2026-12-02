// Surveillance du suivi des mails : fonctions SQL (mail_sante, mail_sante_etat_lire, mail_sante_marque) sur un vrai Postgres local (PGlite).
// Les fichiers SQL vivent HORS du dépôt (dossier privé « sql-a-relire ») : le test les lit là, ou dans PRIVENCY_SQL_DIR.
// S'ils sont absents (ex. intégration continue), le test le dit et s'arrête sans échec. Données entièrement inventées.
// NON testable ici : la programmation pg_cron, pg_net et l'envoi Resend réels (absents de PGlite). Les schémas cron / net sont simulés.
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';

const dossier = process.env.PRIVENCY_SQL_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../Privency-donnees-privees/sql-a-relire');
const lire = f => fs.readFileSync(path.join(dossier, f), 'utf8');
if (!fs.existsSync(path.join(dossier, '09-sante-mails.sql'))) { console.log('Fichiers SQL privés introuvables (' + dossier + ') : test santé des mails (SQL) ignoré.'); process.exit(0); }

const A = '11111111-1111-1111-1111-111111111111';
const db = new PGlite();
await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid', true),'')::uuid $$;
  create table auth.users(id uuid primary key); insert into auth.users values ('${A}');
  grant usage on schema public, auth to anon, authenticated, service_role;
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text, active boolean not null default true);
  create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, return_message text, start_time timestamptz not null default now());
  create schema net;
  create table net._http_response (id bigserial primary key, status_code integer, created timestamptz not null default now());`);
await db.exec(lire('01-structure-existante-20261110165857.sql'));
await db.exec(lire('02-ajouts-capture-acquereurs.sql'));
const sql09 = lire('09-sante-mails.sql');
await db.exec(sql09);
await db.exec(sql09);   // relançable sans erreur ni doublon

const job = async (nom, actif = true) => (await db.query('insert into cron.job (jobname, active) values ($1, $2) returning jobid', [nom, actif])).rows[0].jobid;
const run = (jobid, statut, minutes) => db.query(`insert into cron.job_run_details (jobid, status, start_time) values ($1, $2, now() - ($3 || ' minutes')::interval)`, [jobid, statut, String(minutes)]);
const http = (code, minutes) => db.query(`insert into net._http_response (status_code, created) values ($1, now() - ($2 || ' minutes')::interval)`, [code, String(minutes)]);
const mail = (mid, statut, minutes) => db.query(
  `insert into public.mail_bruts (agent_user_id, message_id, recu_le, statut) values ($1, $2, now() - ($3 || ' minutes')::interval, $4)`, [A, mid, String(minutes), statut]);
const sante = async () => Object.fromEntries((await db.query('select * from public.mail_sante()')).rows.map(r => [r.cle, r]));
const reset = async () => { await db.exec('delete from cron.job_run_details; delete from cron.job; delete from net._http_response; delete from public.mail_bruts;'); await db.exec(`update public.mail_sante_etat set en_panne = false, derniere_alerte_at = null, premier_vu_at = now()`); };

// ── tout va bien
await reset();
let ja = await job('analyse-mails'), jp = await job('purge-mails-90-jours');
await run(ja, 'succeeded', 3); await run(ja, 'succeeded', 8); await run(jp, 'succeeded', 5 * 60);
await http(200, 3);
let s = await sante();
assert.deepStrictEqual(Object.keys(s).sort(), ['analyse_taches', 'mails_a_analyser', 'mails_en_erreur', 'purge'], 'quatre contrôles');
assert(Object.values(s).every(r => r.ko === false), 'tout va bien : aucun contrôle en panne');

// ── analyse
await reset(); ja = await job('analyse-mails'); jp = await job('purge-mails-90-jours'); await run(jp, 'succeeded', 60);
s = await sante(); assert(s.analyse_taches.ko && s.analyse_taches.motif === 'aucune_execution', 'tâche sans exécution récente');
await run(ja, 'succeeded', 3); s = await sante(); assert(!s.analyse_taches.ko, 'exécution récente réussie : ok');
await run(ja, 'failed', 20); s = await sante(); assert(s.analyse_taches.ko && s.analyse_taches.motif === 'executions_en_echec' && s.analyse_taches.n1 === 1, 'exécution en échec dans les 30 min');
await reset(); ja = await job('analyse-mails'); jp = await job('purge-mails-90-jours'); await run(jp, 'succeeded', 60);
await run(ja, 'succeeded', 3); await run(ja, 'failed', 45);
s = await sante(); assert(!s.analyse_taches.ko, 'échec vieux de 45 min : ignoré');
await http(200, 2); await http(null, 100); s = await sante(); assert(!s.analyse_taches.ko, 'réponse 200 ou ancienne : ignorée');
await http(500, 4); s = await sante(); assert(s.analyse_taches.ko && s.analyse_taches.motif === 'reponses_http_non_200' && s.analyse_taches.n2 === 1, 'réponse HTTP non 200 récente');
await db.exec(`update cron.job set active = false where jobname = 'analyse-mails'`);
s = await sante(); assert(s.analyse_taches.ko && s.analyse_taches.motif === 'tache_absente', 'tâche désactivée');
await db.exec(`delete from cron.job where jobname = 'analyse-mails'`);
s = await sante(); assert(s.analyse_taches.ko && s.analyse_taches.motif === 'tache_absente', 'tâche absente');

// ── mails bloqués / en erreur
await reset(); ja = await job('analyse-mails'); jp = await job('purge-mails-90-jours'); await run(ja, 'succeeded', 3); await run(jp, 'succeeded', 60);
await mail('m1', 'a_parser', 10); await mail('m2', 'parse', 600); await mail('m3', 'ignore', 600);
s = await sante(); assert(!s.mails_a_analyser.ko && !s.mails_en_erreur.ko, 'mail en attente depuis 10 min, autres états : rien');
await mail('m4', 'a_parser', 20); await mail('m5', 'a_parser', 95);
s = await sante(); assert(s.mails_a_analyser.ko && s.mails_a_analyser.n1 === 2 && s.mails_a_analyser.age_min >= 95, 'mails à analyser depuis plus de 15 min : nombre et âge du plus ancien');
await mail('m6', 'erreur', 5); await mail('m7', 'erreur', 3000);
s = await sante(); assert(s.mails_en_erreur.ko && s.mails_en_erreur.n1 === 2, 'mails en erreur : leur nombre');

// ── purge
await reset(); jp = await job('purge-mails-90-jours');
s = await sante(); assert(!s.purge.ko, 'purge jamais exécutée mais installée à l\'instant : délai de grâce de 26 h');
await db.exec(`update public.mail_sante_etat set premier_vu_at = now() - interval '27 hours' where cle = 'purge'`);
s = await sante(); assert(s.purge.ko && s.purge.motif === 'pas_d_execution_reussie' && s.purge.n1 >= 27, 'aucune exécution depuis plus de 26 h');
await run(jp, 'succeeded', 25 * 60); s = await sante(); assert(!s.purge.ko, 'dernière réussite il y a 25 h : ok');
await db.exec('delete from cron.job_run_details'); await run(jp, 'succeeded', 27 * 60);
s = await sante(); assert(s.purge.ko && s.purge.motif === 'pas_d_execution_reussie', 'dernière réussite il y a 27 h : en retard');
await db.exec('delete from cron.job_run_details'); await run(jp, 'succeeded', 26 * 60 + 5 - 24 * 60); await run(jp, 'failed', 30);
s = await sante(); assert(s.purge.ko && s.purge.motif === 'derniere_execution_en_echec', 'dernière exécution en échec');
await db.exec(`delete from cron.job where jobname = 'purge-mails-90-jours'`);
s = await sante(); assert(s.purge.ko && s.purge.motif === 'tache_absente', 'tâche de purge absente');

// ── lecture seule
const avant = JSON.stringify((await db.query('select * from public.mail_sante_etat order by cle')).rows);
await sante();
assert.strictEqual(JSON.stringify((await db.query('select * from public.mail_sante_etat order by cle')).rows), avant, 'mail_sante() n\'écrit rien');
assert.strictEqual((await db.query(`select provolatile from pg_proc where proname = 'mail_sante'`)).rows[0].provolatile, 's', 'mail_sante() est déclarée lecture seule (stable)');

// ── état et marquage
await db.exec(`select public.mail_sante_marque('mails_en_erreur', true, true)`);
let e = (await db.query(`select * from public.mail_sante_etat_lire() where cle = 'mails_en_erreur'`)).rows[0];
assert(e.en_panne === true && e.derniere_alerte_at, 'alerte envoyée : en panne + date notée');
await db.exec(`select public.mail_sante_marque('mails_en_erreur', true, false)`);
assert.strictEqual((await db.query(`select derniere_alerte_at from public.mail_sante_etat where cle = 'mails_en_erreur'`)).rows[0].derniere_alerte_at.getTime(), e.derniere_alerte_at.getTime(), 'p_alerte = false : la date de la dernière alerte est conservée');
await db.exec(`select public.mail_sante_marque('mails_en_erreur', false, false)`);
e = (await db.query(`select * from public.mail_sante_etat_lire() where cle = 'mails_en_erreur'`)).rows[0];
assert(e.en_panne === false && e.derniere_alerte_at === null, 'rétabli : état remis à zéro');
await assert.rejects(db.query(`select public.mail_sante_marque('nimporte-quoi', true, true)`), /inconnu/, 'contrôle inconnu refusé');
await assert.rejects(db.query(`insert into public.mail_sante_etat (cle) values ('autre')`), /check|violates/i, 'la table n\'accepte que les 4 contrôles');

// ── droits : service_role seulement
for (const role of ['anon', 'authenticated']) {
  await db.exec(`set role ${role}`);
  for (const q of ['select * from public.mail_sante()', 'select * from public.mail_sante_etat_lire()', `select public.mail_sante_marque('purge', true, true)`, 'select * from public.mail_sante_etat'])
    await assert.rejects(db.query(q), /permission denied/i, role + ' refusé : ' + q);
  await db.exec('reset role');
}
await db.exec('set role service_role');
await db.query('select * from public.mail_sante()'); await db.query('select * from public.mail_sante_etat_lire()'); await db.query(`select public.mail_sante_marque('purge', false, false)`);
await db.exec('reset role');

// ── le fichier ne contient ni secret ni adresse
assert(!/eyJ[A-Za-z0-9_-]{10,}|sk_(live|test)|re_[A-Za-z0-9]{10,}|[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(sql09), 'aucun secret ni adresse e-mail dans le fichier SQL');
assert(/'\*\/10 \* \* \* \*'/.test(sql09) && /'sante-mails'/.test(sql09), 'tâche sante-mails toutes les 10 minutes');

console.log('OK santé des mails (SQL)');
