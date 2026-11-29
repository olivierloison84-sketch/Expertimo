// LOT 2 : fonction SQL traiter_mail_lot2 + formats de départ + passage complet, sur un vrai Postgres local (PGlite). Données inventées.
// Les fichiers SQL vivent HORS du dépôt (dossier privé « sql-a-relire ») : lus là, ou dans PRIVENCY_SQL_DIR. Absents : test ignoré, sans échec.
// NON testable ici : pg_cron / pg_net / vault (déclenchement, fichier 08) et la vraie concurrence entre deux connexions (voir tests/analyse-mails-concurrence.check.mjs).
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';
import { traiterPassage } from '../supabase/functions/analyse-mails/handler.js';
import { FORMATS_DEPART } from '../supabase/functions/analyse-mails/formats-depart.js';
import * as F from './analyse-mails-fixtures.mjs';

const dossier = process.env.PRIVENCY_SQL_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../Privency-donnees-privees/sql-a-relire');
const lire = f => fs.readFileSync(path.join(dossier, f), 'utf8');
if (!fs.existsSync(path.join(dossier, '07-traitement-mails-lot2.sql'))) { console.log('Fichiers SQL privés introuvables (' + dossier + ') : test SQL du lot 2 ignoré.'); process.exit(0); }

const A1 = '11111111-1111-1111-1111-111111111111', A2 = '22222222-2222-2222-2222-222222222222';
const db = new PGlite();
await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role bypassrls;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid', true),'')::uuid $$;
  create table auth.users(id uuid primary key); insert into auth.users values ('${A1}'), ('${A2}');
  grant usage on schema public, auth to anon, authenticated, service_role;`);
for (const f of ['01-structure-existante-20261110165857.sql', '02-ajouts-capture-acquereurs.sql', '03-verrou-consentement.sql', '06-formats-portails.sql', '07-traitement-mails-lot2.sql'])
  await db.exec(lire(f));
await db.exec('grant all on all tables in schema public to service_role');   // comme sur Supabase

const un = async (sql, p = []) => (await db.query(sql, p)).rows;
let ok = 0; const echecs = [];
const test = async (nom, f) => { try { await f(); ok++; } catch (e) { echecs.push(nom + ' : ' + String(e && e.message || e).split('\n')[0]); } };

// ───────── 06 : formats de départ ─────────
await test('06 : 5 formats, identiques à formats-depart.js, rejouable sans doublon', async () => {
  await db.exec(lire('06-formats-portails.sql'));
  const lignes = await un('select code, reseau, portail, motif_expediteur, motif_sujet, marqueur_corps, regles_extraction from public.parser_formats order by code');
  assert.deepStrictEqual(lignes, [...FORMATS_DEPART].sort((a, b) => (a.code < b.code ? -1 : 1)).map(f => ({ ...f }))); });

// ───────── 07 : droits ─────────
const SIG = 'public.traiter_mail_lot2(uuid,uuid,text,uuid,text,text,integer,text,jsonb,jsonb,uuid)';
await test('07 : exécution réservée à service_role', async () => {
  const [r] = await un(`select has_function_privilege('anon', '${SIG}', 'execute') a, has_function_privilege('authenticated', '${SIG}', 'execute') b, has_function_privilege('service_role', '${SIG}', 'execute') c`);
  assert.deepStrictEqual([r.a, r.b, r.c], [false, false, true]);
  for (const role of ['anon', 'authenticated']) { await db.exec('set role ' + role); await assert.rejects(() => db.query(`select ${SIG.replace('(uuid,uuid,text,uuid,text,text,integer,text,jsonb,jsonb,uuid)', '')}(null,null,'ignore',null,null,null,null,null,null,null,null)`), /permission denied/); await db.exec('reset role'); }
  const [{ prosecdef, proconfig }] = await un(`select prosecdef, proconfig from pg_proc where proname = 'traiter_mail_lot2'`); assert.strictEqual(prosecdef, false); assert.ok(proconfig.some(c => c.startsWith('search_path='))); });

// ───────── Outils ─────────
const formatIds = Object.fromEntries((await un('select id, code from public.parser_formats')).map(r => [r.code, r.id]));
const uuidDe = (() => { let n = 0; return () => '99999999-0000-4000-8000-' + String(++n).padStart(12, '0'); })();
async function ajouteMail(m, { agent = A1, jours = 1, brut = F.brut({ To: F.AGENT }) } = {}) {
  const id = uuidDe();
  await db.query(`insert into public.mail_bruts (id, agent_user_id, message_id, expediteur, sujet, corps_texte, corps_html, message_brut, recu_le)
    values ($1::uuid, $2, $9, $3, $4, $5, $6, $7, now() - ($8 || ' days')::interval)`, [id, agent, m.expediteur, m.sujet, m.corps_texte || null, m.corps_html || null, brut, String(jours), 'mid-' + id]);
  return id;
}
const storePG = () => ({
  formats: async () => un('select * from public.parser_formats where actif'),
  mails: async (depuis, limite, exclure) => un(`select id, agent_user_id, expediteur, sujet, corps_texte, corps_html, recu_le from public.mail_bruts where statut = 'a_parser' and recu_le >= $1 and not (id::text = any($2)) order by recu_le limit $3`, [depuis, exclure, limite]),
  brut: async id => (await un('select message_brut from public.mail_bruts where id = $1', [id]))[0]?.message_brut ?? null,
  contacts: async agent => un('select id, nom, prenom, email, telephone, telephone_normalise from public.acquereurs where agent_user_id = $1', [agent]),
  emailAgent: async () => F.AGENT,
  appliquer: async a => { try { await db.exec('set role service_role'); const r = await db.query(`select public.traiter_mail_lot2($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11) as r`,
      [a.p_mail_id, a.p_agent, a.p_resultat, a.p_format_id, a.p_portail, a.p_reseau, a.p_score, a.p_note, a.p_contact && JSON.stringify(a.p_contact), a.p_demande && JSON.stringify(a.p_demande), a.p_rattacher]); return { data: r.rows[0].r }; }
    catch (e) { return { error: { code: e.code || '' } }; } finally { await db.exec('reset role'); } }
});
const passage = () => traiterPassage({ store: storePG() });
const contacts = (agent = A1) => un('select * from public.acquereurs where agent_user_id = $1 order by cree_le, id', [agent]);
const mailStatut = async id => (await un('select statut, erreur, portail, parser_format_id, score_confiance, parse_le from public.mail_bruts where id = $1', [id]))[0];
const compte = async t => (await un(`select count(*)::int n from public.${t}`))[0].n;

// ───────── Passage complet : un mail par format ─────────
await test('passage complet : contacts, demandes, liens, statuts renseignés pour chaque format', async () => {
  const ids = []; for (const m of [F.leboncoin(), F.seloger(), F.bienici(), F.figaro(), F.avendrealouer(), F.leboncoinFavori()]) ids.push(await ajouteMail(m));
  const s = await passage(); assert.deepStrictEqual([s.lus, s.parse, s.a_verifier, s.erreurs], [6, 5, 1, 0]);
  assert.strictEqual((await contacts()).length, 5); assert.strictEqual(await compte('demandes'), 5); assert.strictEqual(await compte('acquereur_mails_sources'), 5);
  for (const id of ids.slice(0, 5)) { const m = await mailStatut(id); assert.strictEqual(m.statut, 'parse'); assert.ok(m.portail && m.parser_format_id && m.score_confiance >= 50 && m.parse_le); }
  assert.strictEqual((await mailStatut(ids[5])).statut, 'a_verifier'); assert.strictEqual((await mailStatut(ids[5])).erreur, 'sans_nom');
  const [c] = await un(`select * from public.acquereurs where lower(email) = 'dominique.exemple@example.test'`);
  assert.strictEqual(c.statut, 'nouveau'); assert.strictEqual(c.consentement_at, null); assert.strictEqual(c.desinscrit_at, null); assert.strictEqual(c.cycle_vie, 'acquereur');
  assert.strictEqual(c.source_portail, 'seloger'); assert.strictEqual(c.telephone_normalise, '+33687654321'); assert.ok(c.parser_format_id && c.score_confiance);
  const f = await un(`select code, nb_succes, nb_echecs, dernier_succes_at from public.parser_formats where code = 'leboncoin-v1'`); assert.strictEqual(f[0].nb_succes, 1); assert.strictEqual(f[0].nb_echecs, 1); });
await test('relance : aucun doublon, aucune ligne modifiée', async () => {
  const avant = [await compte('acquereurs'), await compte('demandes'), await compte('acquereur_mails_sources')]; const s = await passage();
  assert.strictEqual(s.lus, 0); assert.deepStrictEqual([await compte('acquereurs'), await compte('demandes'), await compte('acquereur_mails_sources')], avant); });

// ───────── Contacts existants : jamais écrasés ─────────
await test('contact existant (e-mail, majuscules différentes) : rattaché, rien d\'écrasé, champs vides remplis, statut/consentement/désinscription intacts', async () => {
  const [{ id }] = await un(`insert into public.acquereurs (agent_user_id, nom, email, statut, consentement_at, desinscrit_at, etiquettes, a_retirer, telephone)
    values ($1, 'Nom Historique', 'Gens.Connus@Example.test', 'client', '2026-01-02T03:04:05Z', null, '{vip}', true, '0600000000') returning id`, [A1]);
  const [avant] = await un('select * from public.acquereurs where id = $1', [id]);
  await ajouteMail({ ...F.seloger({ nom: 'Autre Prenom', email: 'gens.connus@example.test', tel: '0611111111', ref: '9999_1' }) });
  const s = await passage(); assert.strictEqual(s.parse, 1);
  const [apres] = await un('select * from public.acquereurs where id = $1', [id]);
  for (const c of ['nom', 'email', 'telephone', 'statut', 'consentement_at', 'desinscrit_at', 'etiquettes', 'a_retirer', 'cycle_vie', 'cree_le']) assert.deepStrictEqual(apres[c], avant[c], 'inchangé : ' + c);
  assert.strictEqual(apres.bien_reference, '9999_1', 'champ vide rempli'); assert.strictEqual(apres.source_portail, 'seloger'); assert.strictEqual(apres.prenom, 'Autre');
  assert.strictEqual((await un(`select count(*)::int n from public.acquereurs where lower(email) = 'gens.connus@example.test'`))[0].n, 1, 'un seul contact par e-mail'); });
await test('contact désinscrit : la demande est rattachée, le statut reste désinscrit', async () => {
  const [{ id }] = await un(`insert into public.acquereurs (agent_user_id, nom, email, statut, desinscrit_at) values ($1, 'Pas De Mails', 'stop@example.test', 'desinscrit', '2026-05-05T00:00:00Z') returning id`, [A1]);
  await ajouteMail(F.seloger({ email: 'stop@example.test' })); await passage();
  const [c] = await un('select statut, desinscrit_at, consentement_at from public.acquereurs where id = $1', [id]); assert.strictEqual(c.statut, 'desinscrit'); assert.ok(c.desinscrit_at); assert.strictEqual(c.consentement_at, null); });
await test('même e-mail chez deux agents : deux contacts distincts (cloisonnement)', async () => {
  await ajouteMail(F.figaro({ email: 'partage@example.test' }), { agent: A1 }); await ajouteMail({ ...F.figaro({ email: 'partage@example.test' }) }, { agent: A2 }); await passage();
  assert.strictEqual((await un(`select count(distinct agent_user_id)::int n from public.acquereurs where email = 'partage@example.test'`))[0].n, 2); });
await test('deux mails du même e-mail (même passage) : un contact, deux demandes', async () => {
  await ajouteMail(F.seloger({ email: 'double@example.test', ref: '1_1' })); await ajouteMail(F.figaro({ email: 'double@example.test' })); const s = await passage(); assert.strictEqual(s.parse, 2);
  assert.strictEqual((await un(`select count(*)::int n from public.acquereurs where email = 'double@example.test'`))[0].n, 1);
  assert.strictEqual((await un(`select count(*)::int n from public.demandes d join public.acquereurs a on a.id = d.acquereur_id where a.email = 'double@example.test'`))[0].n, 2); });

// ───────── Règles téléphone (D2) avec la vraie base ─────────
await test('téléphone : rattaché si noms compatibles ; à vérifier sinon ; plusieurs contacts = à vérifier ; autre e-mail = nouveau contact + note', async () => {
  const ajoute = (nom, email, tel) => un('insert into public.acquereurs (agent_user_id, nom, email, telephone) values ($1, $2, $3, $4) returning id', [A1, nom, email, tel]);
  const [{ id: idCompat }] = await ajoute('Claire Tel', null, '07 11 22 33 44');
  await ajoute('Paul Tel', null, '07.55.66.77.88'); await ajoute('Jean Un', null, '07 99 00 11 22'); await ajoute('Jean Deux', 'jeandeux@example.test', '0799001122'); await ajoute('Zoé Mail', 'zoe@example.test', '0766554433');
  const n0 = await compte('acquereurs');
  const idA = await ajouteMail(F.leboncoin({ prenom: 'Claire', nom: 'Tel', email: false, tel: '0711223344' }));            // sans e-mail, noms compatibles -> rattaché
  const idB = await ajouteMail(F.leboncoin({ prenom: 'Autre', nom: 'Personne', email: false, tel: '0755667788' }));          // sans e-mail, noms différents -> à vérifier
  const idC = await ajouteMail(F.leboncoin({ prenom: 'Jean', nom: 'Un', email: false, tel: '0799001122' }));                 // deux contacts avec ce numéro -> à vérifier
  const idD = await ajouteMail(F.leboncoin({ prenom: 'Zoé', nom: 'Neuf', email: 'nouvelle.adresse@example.test', tel: '0766554433' })); // autre e-mail -> nouveau + note
  const idE = await ajouteMail(F.leboncoin({ prenom: 'Claire', nom: 'Tel', email: 'claire.tel@example.test', tel: '0711223344' })); // contact sans e-mail, noms compatibles -> rattaché + e-mail rempli
  const idF = await ajouteMail(F.leboncoin({ prenom: 'Quelqu', nom: 'Un', email: 'autre.nom@example.test', tel: '0755667788' }));   // contact sans e-mail, noms différents -> à vérifier, pas de nouveau contact
  await passage();
  assert.strictEqual((await mailStatut(idA)).statut, 'parse'); assert.strictEqual((await mailStatut(idB)).erreur, 'telephone_connu_nom_different'); assert.strictEqual((await mailStatut(idC)).erreur, 'telephone_ambigu');
  assert.strictEqual((await mailStatut(idD)).statut, 'parse'); assert.strictEqual((await mailStatut(idD)).erreur, 'doublon_possible_telephone'); assert.strictEqual((await mailStatut(idE)).statut, 'parse');
  assert.strictEqual((await mailStatut(idF)).erreur, 'telephone_connu_nom_different');
  assert.strictEqual(await compte('acquereurs') - n0, 1, 'un seul nouveau contact (cas D)');
  const [c] = await un('select email, nom, telephone from public.acquereurs where id = $1', [idCompat]); assert.strictEqual(c.email, 'claire.tel@example.test'); assert.strictEqual(c.nom, 'Claire Tel', 'nom jamais écrasé');
  assert.strictEqual((await un(`select count(*)::int n from public.acquereurs where email = 'autre.nom@example.test'`))[0].n, 0, 'aucun contact créé quand c\'est à vérifier'); });

// ───────── La fonction SQL elle-même ─────────
const appel = (o = {}) => storePG().appliquer({ p_mail_id: null, p_agent: A1, p_resultat: 'parse', p_format_id: null, p_portail: 'seloger', p_reseau: null, p_score: 80, p_note: null,
  p_contact: { nom: 'Direct Appel', email: 'direct@example.test', telephone: null, telephone_normalise: null }, p_demande: { message: 'm' }, p_rattacher: null, ...o });
await test('SQL : verrouillage et contrôles (bon agent, encore a_parser, non vidé, moins de 90 jours, résultat valide)', async () => {
  const id = await ajouteMail(F.seloger({ email: 'sql.un@example.test' }));
  assert.strictEqual((await appel({ p_mail_id: id, p_agent: A2 })).data, 'agent_different'); assert.strictEqual((await mailStatut(id)).statut, 'a_parser');
  assert.strictEqual((await appel({ p_mail_id: uuidDe() })).data, 'occupe_ou_absent');
  assert.strictEqual((await appel({ p_mail_id: id })).data, 'ok'); assert.strictEqual((await appel({ p_mail_id: id })).data, 'deja_traite', 'deux traitements du même mail : le second ne fait rien');
  assert.strictEqual((await un(`select count(*)::int n from public.acquereurs where email = 'direct@example.test'`))[0].n, 1); assert.strictEqual((await un('select count(*)::int n from public.demandes where mail_brut_id = $1', [id]))[0].n, 1);
  const vieux = await ajouteMail(F.seloger(), { jours: 95 }); assert.strictEqual((await appel({ p_mail_id: vieux })).data, 'vide');
  const purge = await ajouteMail(F.seloger()); await db.query('update public.mail_bruts set sujet = null, expediteur = null, corps_texte = null, corps_html = null, message_brut = null where id = $1', [purge]);
  assert.strictEqual((await appel({ p_mail_id: purge })).data, 'vide'); assert.strictEqual((await mailStatut(purge)).statut, 'a_parser');
  const id2 = await ajouteMail(F.seloger()); assert.ok((await appel({ p_mail_id: id2, p_resultat: 'inconnu' })).error, 'résultat invalide refusé');
  assert.ok((await appel({ p_mail_id: id2, p_contact: { nom: 'X' } })).error, 'ni e-mail ni téléphone refusé'); });
await test('SQL : tout ou rien (une contrainte refuse la demande : le contact n\'est pas créé, le mail reste a_parser)', async () => {
  const id = await ajouteMail(F.seloger({ email: 'atomique@example.test' })); const n = await compte('acquereurs');
  const r = await appel({ p_mail_id: id, p_contact: { nom: 'Atomique', email: 'atomique@example.test' }, p_demande: { message: 'x'.repeat(10001) } });
  assert.ok(r.error && /^23/.test(r.error.code), JSON.stringify(r)); assert.strictEqual(await compte('acquereurs'), n); assert.strictEqual((await mailStatut(id)).statut, 'a_parser'); });
await test('SQL : contact désigné d\'un autre agent refusé ; e-mail déjà pris par un autre contact : à réessayer', async () => {
  const [{ id: autreAgent }] = await un(`insert into public.acquereurs (agent_user_id, nom, telephone) values ($1, 'Autre Agent', '0600000001') returning id`, [A2]);
  const [{ id: sansMail }] = await un(`insert into public.acquereurs (agent_user_id, nom, telephone) values ($1, 'Sans Mail', '0600000002') returning id`, [A1]);
  await un(`insert into public.acquereurs (agent_user_id, nom, email) values ($1, 'Porteur', 'porteur@example.test') returning id`, [A1]);
  const id = await ajouteMail(F.seloger());
  assert.strictEqual((await appel({ p_mail_id: id, p_rattacher: autreAgent })).data, 'contact_introuvable');
  assert.strictEqual((await appel({ p_mail_id: id, p_rattacher: sansMail, p_contact: { nom: 'x', email: 'porteur@example.test' } })).data, 'a_reessayer');
  assert.strictEqual((await mailStatut(id)).statut, 'a_parser'); });
await test('SQL : e-mail identique à la casse près = même contact (index unique conservé)', async () => {
  await assert.rejects(() => db.query(`insert into public.acquereurs (agent_user_id, email) values ($1, 'PORTEUR@example.test')`, [A1]), /unique/i); });
await test('SQL : un mail vidé (purge) n\'est plus traité ni rempli par le passage', async () => {
  const id = await ajouteMail(F.seloger({ email: 'purge.lot2@example.test' })); await db.query('update public.mail_bruts set sujet = null, expediteur = null, corps_texte = null, corps_html = null, message_brut = null where id = $1', [id]);
  const s = await passage(); assert.ok(s.vides >= 1); assert.strictEqual((await un(`select count(*)::int n from public.acquereurs where email = 'purge.lot2@example.test'`))[0].n, 0); assert.strictEqual((await mailStatut(id)).statut, 'a_parser');
  assert.deepStrictEqual((await un('select sujet, expediteur, corps_texte, corps_html, message_brut from public.mail_bruts where id = $1', [id]))[0], { sujet: null, expediteur: null, corps_texte: null, corps_html: null, message_brut: null }); });
await test('SQL : les contacts réels existants (simulés) ne sont pas touchés par un passage sans lien avec eux', async () => {
  const avant = await un(`select id, nom, email, telephone, statut, consentement_at, desinscrit_at, etiquettes, maj_le from public.acquereurs where nom in ('Pas De Mails', 'Autre Agent') order by id`);
  await ajouteMail(F.avendrealouer({ email: 'sans.lien@example.test', nom: 'Sans Lien' })); await passage();
  assert.deepStrictEqual(await un(`select id, nom, email, telephone, statut, consentement_at, desinscrit_at, etiquettes, maj_le from public.acquereurs where nom in ('Pas De Mails', 'Autre Agent') order by id`), avant); });

console.log(echecs.length ? 'ÉCHECS (' + echecs.length + ') :\n - ' + echecs.join('\n - ') : 'OK ' + ok + ' tests SQL lot 2');
process.exit(echecs.length ? 1 : 0);
