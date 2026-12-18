// Règles d'accès de la table suivi_contacts (Postgres local PGlite). SQL lu HORS du dépôt ; absent : test ignoré.
// Données entièrement inventées.
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ici = path.dirname(fileURLToPath(import.meta.url));
const dossier = process.env.PRIVENCY_SQL_DIR || path.resolve(ici, '../../Privency-donnees-privees/sql-a-relire');
if (!fs.existsSync(path.join(dossier, '13-suivi-contacts.sql'))) { console.log('Fichiers SQL privés introuvables : test suivi des contacts ignoré.'); process.exit(0); }
const lire = f => fs.readFileSync(path.join(dossier, f), 'utf8');

const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema auth; create schema vault; create role anon; create role authenticated; create role service_role bypassrls;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table auth.users(id uuid primary key, email text);
  insert into auth.users values ('${A}', 'a@example.test'), ('${B}', 'b@example.test');
  create table vault.decrypted_secrets(name text, decrypted_secret text);
  insert into vault.decrypted_secrets values ('suppressions_hmac', 'secret-de-test-uniquement-0123456789abcdef');
  grant usage on schema public, auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
await db.exec(fs.readFileSync(path.join(ici, '..', 'supabase-agent-profiles.sql'), 'utf8'));
for (const f of ['01-structure-existante-20261110165857.sql', '02-ajouts-capture-acquereurs.sql']) await db.exec(lire(f));
await db.exec(`create policy "agent gere ses acquereurs" on public.acquereurs for all to authenticated using (agent_user_id = auth.uid()) with check (agent_user_id = auth.uid())`);
for (const f of ['03-verrou-consentement.sql', '12-formulaire-acquereur.sql', '13-suivi-contacts.sql', '13-suivi-contacts.sql']) await db.exec(lire(f));

const q = async (s, p = []) => (await db.query(s, p)).rows;
const creer = async (agent, email) => (await q('insert into public.acquereurs (agent_user_id, nom, email) values ($1, $2, $3) returning id', [agent, 'Test', email]))[0].id;
async function enAgent(uid, f) {
  await db.exec(`set test.uid = '${uid}'; set role authenticated`);
  try { return await f(); } finally { await db.exec(`reset role; set test.uid = ''`); }
}
const noter = (agent, acq, type = 'A') => db.query(
  `insert into public.suivi_contacts (agent_user_id, acquereur_id, type_mail, joint_au_telephone, visite_fixee, visite_date, visite_heure) values ($1, $2, $3, true, true, '2026-12-15', '14:30')`, [agent, acq, type]);

const a1 = await creer(A, 'un@example.test'), b1 = await creer(B, 'deux@example.test');
await enAgent(A, () => noter(A, a1));
await enAgent(A, () => noter(A, a1, 'relance'));
console.log('ok l\'agent note ses envois (le type « relance » est prévu)');
await assert.rejects(enAgent(A, () => noter(A, a1, 'Z')), /check/);
await assert.rejects(enAgent(A, () => noter(A, b1)), /row-level security/);
await assert.rejects(enAgent(A, () => noter(B, b1)), /row-level security/);
assert.strictEqual((await enAgent(B, () => q('select * from public.suivi_contacts'))).length, 0);
console.log('ok impossible d\'écrire ou de lire chez un autre agent');
await assert.rejects(enAgent(A, () => db.query('delete from public.suivi_contacts')), /permission denied/);
await assert.rejects(enAgent(A, () => db.query(`update public.suivi_contacts set type_mail = 'B'`)), /permission denied/);
console.log('ok l\'historique ne se modifie pas');
// « Ne souhaite plus être contacté » : exactement ce que fait le bouton
const r = await enAgent(A, () => q(`update public.acquereurs set statut = 'desinscrit', maj_le = now() where id = $1 and agent_user_id = $2 returning desinscrit_at`, [a1, A]));
assert(r[0].desinscrit_at);
assert.strictEqual((await q('select count(*)::int as c from public.suppressions'))[0].c, 1);
await assert.rejects(enAgent(A, () => noter(A, a1)), /row-level security/);
console.log('ok désinscription datée, mémorisée, et plus aucun envoi ne peut être noté');
await db.close();
