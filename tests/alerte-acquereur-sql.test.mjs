// Alerte « nouvel acquéreur » de bout en bout : la vraie fonction notifications sur les vraies fonctions SQL (Postgres local PGlite).
// Les fichiers SQL vivent HORS du dépôt (dossier privé « sql-a-relire ») : lus là, ou dans PRIVENCY_SQL_DIR. Absents : test ignoré, sans échec.
// Données entièrement inventées. Resend est simulé : aucun e-mail réel.
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';
import { handle } from '../supabase/functions/notifications/handler.js';

const dossier = process.env.PRIVENCY_SQL_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../Privency-donnees-privees/sql-a-relire');
const lire = f => fs.readFileSync(path.join(dossier, f), 'utf8');
if (!fs.existsSync(path.join(dossier, '10-alertes-acquereurs.sql'))) { console.log('Fichiers SQL privés introuvables (' + dossier + ') : test alerte acquéreur (SQL) ignoré.'); process.exit(0); }

const A = '11111111-1111-1111-1111-111111111111';   // agent avec adresse active
const B = '22222222-2222-2222-2222-222222222222';   // second agent avec adresse active
const C = '33333333-3333-3333-3333-333333333333';   // adresse désactivée
const D = '44444444-4444-4444-4444-444444444444';   // aucune adresse
const ADMIN = 'admin-test@example.test';
const db = new PGlite();
await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
  create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  create table auth.users(id uuid primary key, email text);
  insert into auth.users values ('${A}', 'agent-a@example.test'), ('${B}', 'agent-b@example.test'), ('${C}', 'agent-c@example.test'), ('${D}', 'agent-d@example.test');
  grant usage on schema public, auth to anon, authenticated, service_role;`);
for (const f of ['01-structure-existante-20261110165857.sql', '02-ajouts-capture-acquereurs.sql', '07-traitement-mails-lot2.sql']) await db.exec(lire(f));
await db.exec(`insert into public.mail_adresses (agent_user_id, adresse, actif) values
  ('${A}', 'test-a@in.privency.fr', true), ('${B}', 'test-b@in.privency.fr', true), ('${C}', 'test-c@in.privency.fr', false)`);
const sql10 = lire('10-alertes-acquereurs.sql');
await db.exec(sql10);
const depuis = async () => (await db.query('select depuis from public.mail_alertes_reglage')).rows[0].depuis.getTime();
const d0 = await depuis();
await db.exec(sql10);
assert.strictEqual(await depuis(), d0, 'relancer le fichier ne déplace pas la date de mise en service');
await db.exec(lire('11-declenchement-alertes-acquereurs.sql'));   // base sans pg_cron : ne programme rien, ne plante pas

const q = async (s, p = []) => (await db.query(s, p)).rows;
let n = 0;
async function mail(agent, statut, { erreur = null, minutes = 0, sujet = 'SUJET-SECRET', corps = 'CORPS-SECRET' } = {}) {
  n++;
  return (await q(`insert into public.mail_bruts (agent_user_id, message_id, expediteur, sujet, corps_texte, recu_le, statut, erreur)
    values ($1, $2, 'portail@example.test', $3, $4, now() - ($5 || ' minutes')::interval, $6, $7) returning id`,
    [agent, 'mid-' + n, sujet, corps, String(minutes), statut, erreur]))[0].id;
}
// Un vrai passage de lecture : le mail passe en « parse » par la fonction du lot 2.
async function demande(agent, contact, ref = 'REF-1234') {
  const id = await mail(agent, 'a_parser');
  const r = await q(`select public.traiter_mail_lot2($1, $2, 'parse', null, 'seloger', null, 80, null, $3::jsonb, $4::jsonb, null) as r`,
    [id, agent, JSON.stringify(contact), JSON.stringify({ bien_reference: ref, message: 'MESSAGE-SECRET' })]);
  assert.strictEqual(r[0].r, 'ok');
  return id;
}
const CAMILLE = { prenom: 'Camille', nom: 'Exemple', email: 'acquereur@example.test', telephone: '0600000000' };

let sent = [], panne = null;
const deps = {
  env: { RESEND_API_KEY: 'k', SERVICE_ROLE_KEY: 's', ALERTE_SANTE_DEST: ADMIN }, pause: async () => {},
  db: { rpc: async (fn, a) => {
    await db.exec('set role service_role');
    try {
      if (fn === 'mail_alertes_prendre') return { data: await q('select * from public.mail_alertes_prendre($1, $2)', [a.p_agent, a.p_limite]) };
      if (fn === 'mail_alertes_marque') { await q('select public.mail_alertes_marque($1, $2, $3, $4)', [a.p_mail, a.p_destinataire, a.p_ok, a.p_code]); return { data: null }; }
      return { error: { code: 'inconnu' } };
    } catch (e) { return { error: { code: e.code, message: e.message } }; }
    finally { await db.exec('reset role'); }
  } },
  fetch: async (u, o) => { if (panne && panne(JSON.parse(o.body))) return { ok: false, status: 500 }; sent.push(JSON.parse(o.body)); return { ok: true, status: 200 }; }
};
async function passage(extra = {}) {
  sent = [];
  const res = await handle(new Request('https://x', { method: 'POST', headers: { authorization: 'Bearer s' }, body: JSON.stringify({ mode: 'nouveaux-acquereurs', ...extra }) }), deps);
  assert.strictEqual(res.status, 200);
  return sent;
}
const vers = adresse => sent.filter(m => m.to[0] === adresse);
const suivi = (id, dest) => q('select * from public.mail_alertes where mail_brut_id = $1 and destinataire = $2', [id, dest]).then(r => r[0]);
const expirer = () => db.exec(`update public.mail_alertes set reserve_jusqu_au = now() - interval '1 second' where reserve_jusqu_au is not null`);
const vider = () => db.exec('delete from public.mail_bruts; delete from public.demandes; delete from public.acquereurs;');

// ── cas 1 : fiche créée, puis nouvelle demande du même acquéreur
await demande(A, CAMILLE);
await passage();
assert.strictEqual(sent.length, 1, 'un seul e-mail : rien à l\'acquéreur, rien à l\'administrateur');
assert.deepStrictEqual(sent[0].to, ['agent-a@example.test']);
assert.strictEqual(sent[0].subject, 'Nouvel acquéreur : Camille Exemple');
assert(/0600000000/.test(sent[0].html) && /SeLoger/.test(sent[0].html) && /REF-1234/.test(sent[0].html) && !/déjà dans vos contacts/.test(sent[0].html));
assert(!/SECRET/.test(sent[0].subject + sent[0].html), 'ni objet, ni corps, ni message du mail');
await demande(A, CAMILLE, 'REF-5678');
await passage();
assert(sent.length === 1 && /déjà dans vos contacts/.test(sent[0].html) && /REF-5678/.test(sent[0].html), 'acquéreur existant : « nouvelle demande »');

// ── doublon
assert.strictEqual((await passage()).length, 0, 'passage suivant : rien');

// ── cas 2 : mail à vérifier
const av = await mail(A, 'a_verifier', { erreur: 'format_inconnu' });
await passage();
assert.strictEqual(sent.length, 2);
assert(/la fiche n’a pas pu être créée/.test(vers('agent-a@example.test')[0].html));
assert(vers(ADMIN)[0].html.includes(av) && /format_inconnu/.test(vers(ADMIN)[0].html));
assert(!/SECRET|portail@|agent-a@/.test(sent.map(m => m.subject + m.html).join()), 'aucun contenu');
assert.strictEqual((await passage()).length, 0);

// ── jamais d'alerte : confirmation Gmail, ignoré, erreur, pas encore lu, ancien
await vider();
await mail(A, 'a_verifier', { erreur: 'confirmation_transfert_gmail' });
await mail(A, 'a_verifier', { erreur: 'texte_tronque;confirmation_transfert_gmail' });
await mail(A, 'ignore');
await mail(A, 'erreur');
await mail(A, 'a_parser');
assert.strictEqual((await passage()).length, 0, 'confirmation Gmail, ignoré, erreur, à analyser : rien');
await mail(A, 'a_verifier', { erreur: 'format_inconnu', minutes: 60 });
await mail(A, 'parse', { minutes: 60 * 24 * 10 });
assert.strictEqual((await passage()).length, 0, 'mails reçus avant la mise en service : jamais');
assert.strictEqual((await q('select count(*)::int n from public.mail_alertes'))[0].n, 0);

// ── agent sans adresse active
await vider();
await demande(C, { ...CAMILLE, email: 'c@example.test' });
await demande(D, { ...CAMILLE, email: 'd@example.test' });
await mail(C, 'a_verifier', { erreur: 'sans_nom' });
await passage();
assert(sent.length === 1 && sent[0].to[0] === ADMIN, 'adresse désactivée ou absente : rien à l\'agent, l\'administrateur reste informé');

// ── deux passages qui se chevauchent
await vider();
const chevauche = await demande(A, CAMILLE);
const p1 = (await deps.db.rpc('mail_alertes_prendre', { p_agent: null, p_limite: 20 })).data;
const p2 = (await deps.db.rpc('mail_alertes_prendre', { p_agent: null, p_limite: 20 })).data;
assert(p1.length === 1 && p2.length === 0, 'une alerte réservée n\'est pas reprise par un autre passage');

// ── PRÉCISION 2 : plantage après réservation, avant envoi (p1 ci-dessus n'envoie rien et ne note rien)
assert.strictEqual((await passage()).length, 0, 'pendant 10 minutes : réservée');
const reserve = await suivi(chevauche, 'agent');
const duree = (reserve.reserve_jusqu_au.getTime() - Date.now()) / 60000;
assert(duree > 8 && duree <= 10.1, 'la réservation expire au bout de 10 minutes');
await expirer();
await passage();
assert(sent.length === 1 && (await suivi(chevauche, 'agent')).envoye_at, 'réservation expirée : alerte reprise et envoyée');
assert.strictEqual((await passage()).length, 0);

// ── échec d'envoi : nouvel essai au passage suivant
await vider();
const echec = await demande(A, CAMILLE);
panne = () => true;
await passage();
let s = await suivi(echec, 'agent');
assert(s.essais === 1 && !s.envoye_at && s.dernier_code === 'resend_500' && s.reserve_jusqu_au === null);
panne = null;
await passage();
assert(sent.length === 1 && (await suivi(echec, 'agent')).essais === 2);

// ── PRÉCISION 3 : 5 échecs, l'administrateur est prévenu
await vider();
const perdu = await demande(A, CAMILLE);
panne = m => m.to[0] !== ADMIN;
for (let i = 1; i <= 5; i++) { await passage(); assert.strictEqual(sent.length, 0, 'essai ' + i); }
await passage();
assert(sent.length === 1 && sent[0].to[0] === ADMIN, '5 essais ratés : un message à l\'administrateur');
assert(sent[0].html.includes(perdu) && /resend_500/.test(sent[0].html) && /\d{2}\/\d{2}\/\d{4}/.test(sent[0].html));
assert(!/Camille|Exemple|0600000000|agent-a@|acquereur@|REF-1234|SECRET/.test(sent[0].subject + sent[0].html), 'identifiant, code et date seulement');
assert.strictEqual((await suivi(perdu, 'agent')).essais, 5, 'pas de sixième essai vers l\'agent');
panne = null;
assert.strictEqual((await passage()).length, 0, 'prévenu une seule fois');

// même si le message à l'administrateur échoue : retenté une heure plus tard, sans limite
await vider();
const perdu2 = await demande(A, CAMILLE);
panne = () => true;
for (let i = 0; i < 6; i++) await passage();
for (let i = 0; i < 7; i++) { await expirer(); await passage(); }
panne = null;
assert.strictEqual((await passage()).length, 0, 'attend une heure entre deux essais');
await expirer();
await passage();
assert(sent.length === 1 && sent[0].to[0] === ADMIN && sent[0].html.includes(perdu2));

// plantage au 5e essai : signalé aussi
await vider();
const plante = await demande(A, CAMILLE);
for (let i = 0; i < 5; i++) { await deps.db.rpc('mail_alertes_prendre', { p_agent: null, p_limite: 20 }); await expirer(); }
await passage();
assert(sent.length === 1 && sent[0].to[0] === ADMIN && sent[0].html.includes(plante) && /interrompu/.test(sent[0].html));

// ── PRÉCISION 1 : le mode essai ne touche pas aux mails des autres agents
await vider();
const deA = await demande(A, CAMILLE);
const deB = await demande(B, { ...CAMILLE, prenom: 'Sacha', email: 'sacha@example.test' });
const deBverif = await mail(B, 'a_verifier', { erreur: 'sans_nom' });
await passage({ essai_agent: A });
assert(sent.length === 1 && sent[0].to[0] === 'agent-a@example.test', 'essai : seul mon compte');
assert.strictEqual((await q('select count(*)::int n from public.mail_alertes where mail_brut_id in ($1, $2)', [deB, deBverif]))[0].n, 0, 'mails des autres : rien de noté');
await passage();   // ouverture du service
assert.strictEqual(vers('agent-b@example.test').length, 2, 'à l\'ouverture, l\'autre agent est alerté');
assert.strictEqual(vers(ADMIN).length, 1);
assert.strictEqual(vers('agent-a@example.test').length, 0, 'pas de doublon pour moi');
assert((await suivi(deA, 'agent')).envoye_at);

// ── HTML piégé passé par la base
await vider();
await demande(A, { prenom: '<script>alert(1)</script>', nom: 'X\r\nBcc: p@mechant.example', telephone: '0600000000' }, '<a href="http://mechant.example">clic</a>');
await passage();
assert(!/<script|href="http:\/\/mechant|mechant\.example/.test(sent[0].subject + sent[0].html) && !/[\r\n]/.test(sent[0].subject));

// ── droits : service_role seulement
for (const role of ['anon', 'authenticated']) {
  await db.exec('set role ' + role);
  for (const r of ['select * from public.mail_alertes', 'select * from public.mail_alertes_reglage', 'select * from public.mail_alertes_prendre(null, 1)', `select public.mail_alertes_marque('${A}', 'agent', true, null)`])
    await assert.rejects(db.query(r), /permission denied/i, role + ' : ' + r);
  await db.exec('reset role');
}
const rls = await q(`select relname, relrowsecurity, (select count(*)::int from pg_policy p where p.polrelid = c.oid) politiques from pg_class c where relname in ('mail_alertes', 'mail_alertes_reglage')`);
assert(rls.length === 2 && rls.every(t => t.relrowsecurity && t.politiques === 0), 'RLS activée, aucune politique');
assert(!/cron\.schedule\(/.test(sql10.replace(/^\s*--.*$/gm, '')), 'le fichier 10 ne programme aucune tâche');

console.log('OK alerte acquéreur (SQL, bout en bout)');
