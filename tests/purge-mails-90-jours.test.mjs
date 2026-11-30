// Purge à 90 jours du contenu des mails (mail_bruts) : test sur un vrai Postgres local (PGlite). Données entièrement inventées.
// Les fichiers SQL vivent HORS du dépôt (dossier privé « sql-a-relire ») : le test les lit là, ou dans PRIVENCY_SQL_DIR.
// S'ils sont absents (ex. intégration continue), le test le dit et s'arrête sans échec.
// NON testable ici : la programmation pg_cron (absente de PGlite). Voir LISEZMOI-purge-mails.md.
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';

const dossier = process.env.PRIVENCY_SQL_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../Privency-donnees-privees/sql-a-relire');
const lire = f => fs.readFileSync(path.join(dossier, f), 'utf8');
if (!fs.existsSync(path.join(dossier, '05-purge-mails-90-jours.sql'))) { console.log('Fichiers SQL privés introuvables (' + dossier + ') : test purge ignoré.'); process.exit(0); }

const A = '11111111-1111-1111-1111-111111111111';
const db = new PGlite();
await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid', true),'')::uuid $$;
  create table auth.users(id uuid primary key); insert into auth.users values ('${A}');
  grant usage on schema public, auth to anon, authenticated;`);
await db.exec(lire('01-structure-existante-20261110165857.sql'));
await db.exec(lire('02-ajouts-capture-acquereurs.sql'));
await db.exec(lire('05-purge-mails-90-jours.sql'));

const ajoute = (mid, jours, statut = 'a_parser') => db.query(
  `insert into public.mail_bruts (agent_user_id, message_id, recu_le, statut, erreur, portail, expediteur, sujet, corps_texte, corps_html, message_brut)
   values ($1, $2, now() - ($3 || ' hours')::interval, $4, 'texte_tronque', 'seloger', 'Exp <x@example.invalid>', 'Sujet inventé', 'texte inventé', '<p>html inventé</p>', 'brut inventé') returning id`,
  [A, mid, String(jours * 24), statut]);
const ligne = async mid => (await db.query('select * from public.mail_bruts where message_id = $1', [mid])).rows[0];
const vide = l => ['message_brut', 'corps_texte', 'corps_html', 'sujet', 'expediteur'].every(c => l[c] === null);
const rempli = l => ['message_brut', 'corps_texte', 'corps_html', 'sujet', 'expediteur'].every(c => l[c] !== null);

// 89 jours conservé, 91 jours vidé, pile 90 jours + 1 heure vidé, 90 jours - 1 heure conservé
await ajoute('m89', 89); await ajoute('m91', 91); await ajoute('m90moins', 90 - 1 / 24); await ajoute('m90plus', 90 + 1 / 24);
// Tous les statuts sont concernés
for (const s of ['a_parser', 'parse', 'a_verifier', 'ignore', 'erreur']) await ajoute('s-' + s, 200, s);
// Liens avec les demandes : doivent survivre
const idLie = (await ajoute('lie', 120, 'parse')).rows[0].id;
const acq = (await db.query(`insert into public.acquereurs (agent_user_id, nom, email) values ($1, 'Test Inventé', 'a@example.invalid') returning id`, [A])).rows[0].id;
await db.query('insert into public.acquereur_mails_sources (mail_brut_id, acquereur_id) values ($1, $2)', [idLie, acq]);
await db.query(`insert into public.demandes (agent_user_id, acquereur_id, mail_brut_id, message) values ($1, $2, $3, 'message inventé')`, [A, acq, idLie]);
const avant = await ligne('m91');

const n1 = (await db.query('select public.purger_mails_90_jours() as n')).rows[0].n;
assert.strictEqual(n1, 2 + 5 + 1, 'm91, m90plus, 5 statuts, lie');
assert.ok(rempli(await ligne('m89')), '89 jours : conservé');
assert.ok(rempli(await ligne('m90moins')), '90 jours moins 1 heure : conservé');
assert.ok(vide(await ligne('m91')), '91 jours : vidé');
assert.ok(vide(await ligne('m90plus')), '90 jours plus 1 heure : vidé');
for (const s of ['a_parser', 'parse', 'a_verifier', 'ignore', 'erreur']) { const l = await ligne('s-' + s); assert.ok(vide(l), 'vidé : ' + s); assert.strictEqual(l.statut, s, 'statut inchangé : ' + s); }

// La ligne reste, avec ses identifiants, dates, statut, erreur, portail
const apres = await ligne('m91');
for (const c of ['id', 'agent_user_id', 'message_id', 'recu_le', 'statut', 'erreur', 'portail']) assert.deepStrictEqual(apres[c], avant[c], 'colonne gardée : ' + c);
// Les liens survivent
assert.strictEqual((await db.query('select count(*)::int n from public.acquereur_mails_sources where mail_brut_id = $1', [idLie])).rows[0].n, 1);
assert.strictEqual((await db.query('select count(*)::int n from public.demandes where mail_brut_id = $1', [idLie])).rows[0].n, 1);

// Relance : sans effet
assert.strictEqual((await db.query('select public.purger_mails_90_jours() as n')).rows[0].n, 0, 'relance : 0 ligne');
assert.ok(rempli(await ligne('m89')));

// Une ligne vidée n'est pas re-remplie par l'écriture du lot 1 (insertion qui ignore les doublons)
await db.query(`insert into public.mail_bruts (agent_user_id, message_id, recu_le, corps_texte, sujet) values ($1, 'm91', now(), 'revenu', 'revenu') on conflict (agent_user_id, message_id) do nothing`, [A]);
assert.ok(vide(await ligne('m91')), 'doublon ignoré : pas re-rempli');

// Droits : ni anon, ni un agent connecté ne peuvent l'appeler
for (const role of ['anon', 'authenticated']) {
  await db.exec('set role ' + role);
  await assert.rejects(() => db.query('select public.purger_mails_90_jours()'), /permission denied/, 'refusé pour ' + role);
  await db.exec('reset role');
}
// Rejouer le fichier entier : sans erreur, sans effet (le bloc pg_cron est ignoré faute d'extension)
await db.exec(lire('05-purge-mails-90-jours.sql'));
assert.ok(rempli(await ligne('m89')));
console.log('OK purge à 90 jours');
