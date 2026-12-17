// Formulaire acquéreur de bout en bout : les vraies fonctions api/ sur les vraies fonctions SQL (Postgres local PGlite).
// Les fichiers SQL vivent HORS du dépôt (dossier privé « sql-a-relire ») : lus là, ou dans PRIVENCY_SQL_DIR. Absents : test ignoré.
// Données entièrement inventées. Aucun réseau : Resend et la photo sont simulés.
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ici = path.dirname(fileURLToPath(import.meta.url));
const dossier = process.env.PRIVENCY_SQL_DIR || [path.resolve(ici, '../../Privency-donnees-privees/sql-a-relire')].find(d => fs.existsSync(d)) || '';
if (!dossier || !fs.existsSync(path.join(dossier, '12-formulaire-acquereur.sql'))) {
  console.log('Fichiers SQL privés introuvables : test formulaire acquéreur ignoré.'); process.exit(0);
}
const lire = f => fs.readFileSync(path.join(dossier, f), 'utf8');
const require = createRequire(import.meta.url);
const apiForm = require('../api/formulaire.js');
const apiLien = require('../api/formulaire-lien.js');

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema auth; create schema vault; create role anon; create role authenticated; create role service_role bypassrls;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table auth.users(id uuid primary key, email text);
  insert into auth.users values ('${A}', 'agent-a@example.test'), ('${B}', 'agent-b@example.test');
  create table vault.decrypted_secrets(name text, decrypted_secret text);
  grant usage on schema public, auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
await db.exec(fs.readFileSync(path.join(ici, '..', 'supabase-agent-profiles.sql'), 'utf8'));
for (const f of ['01-structure-existante-20261110165857.sql', '02-ajouts-capture-acquereurs.sql']) await db.exec(lire(f));
// politiques décrites en commentaire dans le fichier 01 (elles existent en production)
await db.exec(`create policy "agent gere ses acquereurs" on public.acquereurs for all to authenticated using (agent_user_id = auth.uid()) with check (agent_user_id = auth.uid());
  create policy "agent lit ses formulaires" on public.formulaires_acquereur for select to authenticated
    using (exists (select 1 from public.acquereurs a where a.id = acquereur_id and a.agent_user_id = auth.uid()));`);
for (const f of ['03-verrou-consentement.sql', '07-traitement-mails-lot2.sql', '10-alertes-acquereurs.sql']) await db.exec(lire(f));

const q = async (s, p = []) => (await db.query(s, p)).rows;
const un = async (s, p = []) => (await q(s, p))[0];
let n = 0;
const Q = createRequire(import.meta.url)('../formulaire-questions.js');
const ok = m => { n++; console.log('ok ' + m); };

// ── le fichier 12 refuse de s'exécuter sans le secret
const sql12 = lire('12-formulaire-acquereur.sql');
await assert.rejects(db.exec(sql12), /suppressions_hmac/);
await db.exec('rollback');
assert.strictEqual((await un(`select to_regclass('public.consentements') as t`)).t, null);
ok('sans le secret, le fichier SQL 12 s\'arrête et ne crée rien');
await db.exec(`insert into vault.decrypted_secrets values ('suppressions_hmac', 'secret-de-test-uniquement-0123456789abcdef')`);
await db.exec(sql12);
await db.exec(sql12);
ok('avec le secret, il s\'exécute, et peut être relancé');

await db.exec(`insert into public.agent_profiles (user_id, prenom, nom, reseau, tel, email, secteur, color_primary, photo_url) values
  ('${A}', 'Alex', 'Conseil', 'Réseau Test', '06 00 00 00 01', 'alex@example.test', 'Ville-Test', '#0C8A5F', 'https://res.cloudinary.com/demo/image/upload/v1/photo.jpg')`);

async function enService(f) { await db.exec('set role service_role'); try { return await f(); } finally { await db.exec('reset role'); } }
async function enAgent(uid, f) {
  await db.exec(`set test.uid = '${uid}'; set role authenticated`);
  try { return await f(); } finally { await db.exec(`reset role; set test.uid = ''`); }
}
let abonnement = 'active';
const base = {
  rpc: (fn, a) => enService(async () => {
    try {
      if (fn === 'formulaire_ouvrir') return { data: (await un('select public.formulaire_ouvrir($1) as r', [a.p_jeton])).r };
      if (fn === 'formulaire_lien') return { data: await q('select * from public.formulaire_lien($1, $2, $3)', [a.p_agent, a.p_acquereur, a.p_jeton]) };
      if (fn === 'formulaire_enregistrer') return { data: await q('select * from public.formulaire_enregistrer($1, $2::jsonb, $3, $4)', [a.p_jeton, JSON.stringify(a.p_reponses), a.p_consentement, a.p_texte]) };
      return { error: { code: 'inconnu' } };
    } catch (e) { return { error: { code: e.code, message: e.message } }; }
  }),
  auth: {
    getUser: async jwt => jwt === 'jwt-a' ? { data: { user: { id: A } } } : jwt === 'jwt-b' ? { data: { user: { id: B } } } : { data: {}, error: {} },
    admin: { getUserById: async id => ({ data: { user: { email: id === A ? 'compte-a@example.test' : 'compte-b@example.test' } } }) }
  },
  from: table => table !== 'acquereurs'
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { subscription_status: abonnement } }) }) }) }
    : { select: () => ({ eq: (c1, id) => ({ eq: (c2, agent) => ({ maybeSingle: async () => {
        if (panneLecture) return { data: null, error: { message: 'boom' } };
        return { data: (await un('select consentement_at, desinscrit_at from public.acquereurs where id = $1 and agent_user_id = $2', [id, agent])) || null };
      } }) }) }) }
};
let envois = [], appels = [], panneMail = false, panneLecture = false;
const faux = async (url, o) => {
  appels.push(String(url));
  if (String(url).startsWith('https://res.cloudinary.com/')) {
    return { ok: true, headers: { get: h => h === 'content-type' ? 'image/jpeg' : null }, arrayBuffer: async () => new Uint8Array([255, 216, 255, 1, 2]).buffer };
  }
  if (panneMail) return { ok: false, status: 500 };
  envois.push(JSON.parse(o.body));
  return { ok: true, status: 200 };
};
process.env.SUPABASE_SECRET_KEY = 'cle-factice';
process.env.RESEND_API_KEY = 'cle-factice';
apiForm.__test.setDeps({ base: () => base, fetch: faux });
apiLien.__test.setDeps({ base: () => base });
const journal = [];
const vraiErreur = console.error;
console.error = (...a) => journal.push(a.join(' '));

async function appel(api, body, headers = {}) {
  const res = { code: 200, corps: null, entetes: {}, setHeader(k, v) { this.entetes[k] = v; }, status(c) { this.code = c; return this; }, json(j) { this.corps = j; return this; }, end() { return this; } };
  await api({ method: 'POST', headers, body }, res);
  return res;
}
let ip = 0;
const form = body => appel(apiForm, body, { 'x-forwarded-for': '10.0.' + Math.floor(ip / 250) + '.' + (ip++ % 250) });
const lien = (acq, jwt = 'jwt-a') => appel(apiLien, { acquereur_id: acq }, { origin: 'https://app.privency.fr', authorization: 'Bearer ' + jwt });
let seq = 0;
async function acquereur(o = {}) {
  seq++;
  const c = Object.assign({ agent: A, prenom: 'Camille', nom: 'Exemple' + seq, email: 'acq' + seq + '@example.test', tel: '06 11 22 33 ' + String(seq).padStart(2, '0') }, o);
  return (await un(`insert into public.acquereurs (agent_user_id, prenom, nom, email, telephone, source_portail, bien_reference)
    values ($1, $2, $3, $4, $5, 'seloger', 'REF-1') returning *`, [c.agent, c.prenom, c.nom, c.email, c.tel]));
}
const fiche = id => un('select * from public.acquereurs where id = $1', [id]);
const jetonDe = r => r.corps.url.split('#')[1];
async function nouveau(o) { const a = await acquereur(o); const r = await lien(a.id); assert.strictEqual(r.code, 200, JSON.stringify(r.corps)); return { a, jeton: jetonDe(r) }; }
const reponses = (a, plus = {}) => Object.assign({ proprietaire: 'Non', depend_vente: 'Non', prenom: a.prenom, nom: a.nom, email: a.email, telephone: a.telephone }, plus);
const envoyer = (jeton, r, consentement = false) => form({ action: 'envoyer', jeton, reponses: r, consentement });

// ── lien
const un1 = await acquereur();
const l1 = await lien(un1.id);
assert.strictEqual(l1.code, 200);
assert(/^https:\/\/app\.privency\.fr\/formulaire\.html#[0-9a-f]{64}$/.test(l1.corps.url), 'jeton de 256 bits, après #');
const jours = (Date.parse(l1.corps.expire_le) - Date.now()) / 864e5;
assert(jours > 59.9 && jours <= 60.01);
assert.strictEqual((await lien(un1.id)).corps.url, l1.corps.url);
assert.strictEqual((await un('select count(*)::int as c from public.formulaires_acquereur where acquereur_id = $1', [un1.id])).c, 1);
ok('lien de 60 jours, après #, réutilisé tant qu\'il est valable');
assert.strictEqual((await lien(un1.id, 'jwt-b')).code, 404);
assert.strictEqual((await lien(un1.id, 'faux')).code, 401);
abonnement = 'inactive';
assert.strictEqual((await lien(un1.id)).code, 403);
abonnement = 'active';
ok('un autre agent, une session fausse ou un abonnement inactif n\'obtiennent pas de lien');
const depuis = (origin, host) => appel(apiLien, { acquereur_id: un1.id }, { origin, host, authorization: 'Bearer jwt-a' });
const essai = await depuis('https://essai-abc.vercel.app', 'essai-abc.vercel.app');
assert(essai.corps.url.startsWith('https://essai-abc.vercel.app/formulaire.html#'));
assert.strictEqual((await depuis('https://pirate.example.test', 'app.privency.fr')).code, 403);
assert.strictEqual((await depuis('https://pirate.vercel.app', 'app.privency.fr')).code, 403);
ok('aperçu Vercel : le lien pointe sur l\'aperçu ; un autre site est refusé');
const page = fs.readFileSync(path.join(ici, '..', 'formulaire-page.js'), 'utf8');
assert(/credentials: 'same-origin'/.test(page) && !/credentials: 'omit'/.test(page));
ok('aperçu Vercel : la page envoie son cookie à son propre site, sinon l\'aperçu refuse l\'appel');

// ── ouverture
const o1 = await form({ action: 'ouvrir', jeton: jetonDe(l1) });
assert.strictEqual(o1.code, 200);
assert.strictEqual(o1.corps.agent.prenom, 'Alex');
assert.strictEqual(o1.corps.contact.email, un1.email);
assert.strictEqual(o1.corps.consentement.texte, 'J’accepte de recevoir des e-mails de Alex Conseil au sujet de mon projet immobilier.');
assert(o1.corps.agent.photo.startsWith('data:image/jpeg;base64,'), 'photo relayée par le serveur');
assert(!JSON.stringify(o1.corps).includes('cloudinary') && !JSON.stringify(o1.corps).includes(A), 'ni adresse tierce ni identifiant interne');
assert.strictEqual(o1.entetes['Cache-Control'], 'no-store');
ok('ouverture : agent, coordonnées, texte du consentement, photo sans tiers');
assert.strictEqual(await apiForm.__test.photoAgent('https://evil.example.test/x.jpg'), null);
assert.strictEqual(await apiForm.__test.photoAgent('http://res.cloudinary.com/x.jpg'), null);
ok('photo : seul l\'hébergeur attendu est contacté');

// ── lien faux ou périmé
for (const jeton of ['', 'abc', 'f'.repeat(64), "' or 1=1 --", 'F'.repeat(64), { a: 1 }]) {
  const r = await form({ action: 'ouvrir', jeton });
  assert.strictEqual(r.code, 404);
  assert(!r.corps.contact && !r.corps.agent);
}
ok('lien faux : refusé, rien n\'est révélé');
const perime = await nouveau();
await db.query(`update public.formulaires_acquereur set expire_le = now() - interval '1 minute' where jeton = $1`, [perime.jeton]);
const op = await form({ action: 'ouvrir', jeton: perime.jeton });
assert.strictEqual(op.code, 410);
assert(!op.corps.contact && !JSON.stringify(op.corps).includes(perime.a.email));
assert.strictEqual((await envoyer(perime.jeton, reponses(perime.a), true)).code, 410);
assert.strictEqual((await fiche(perime.a.id)).consentement_at, null);
assert.notStrictEqual(jetonDe(await lien(perime.a.id)), perime.jeton);
ok('lien expiré : ni lecture ni envoi, un nouveau lien est créé à la demande');

// ── réponses obligatoires
const ob = await nouveau();
for (const champ of ['proprietaire', 'depend_vente', 'telephone', 'email']) {
  const r = reponses(ob.a); delete r[champ];
  const res = await envoyer(ob.jeton, r);
  assert.strictEqual(res.code, 400); assert.strictEqual(res.corps.champ, champ);
}
assert.strictEqual((await envoyer(ob.jeton, reponses(ob.a, { telephone: 'abc' }))).code, 400);
assert.strictEqual((await un('select rempli_at from public.formulaires_acquereur where jeton = $1', [ob.jeton])).rempli_at, null);
ok('propriétaire, achat lié à une vente, téléphone et e-mail sont obligatoires');

// ── contrôle serveur de la date et du budget
const db1 = await nouveau();
for (const [champ, valeur] of [['budget', 'beaucoup'], ['budget', '<b>1 €</b>'], ['budget', '999'], ['budget', '250000,50'], ['budget', 1e12], ['budget', ['250000']],
  ['debut_recherches', '2026-02-30'], ['debut_recherches', '01/09/2026'], ['debut_recherches', '1999-01-01'], ['debut_recherches', '2099-01-01'], ['debut_recherches', { a: 1 }]]) {
  const res = await envoyer(db1.jeton, reponses(db1.a, { [champ]: valeur }));
  assert.strictEqual(res.code, 400, champ + ' ' + JSON.stringify(valeur)); assert.strictEqual(res.corps.champ, champ);
}
assert.strictEqual((await un('select rempli_at from public.formulaires_acquereur where jeton = $1', [db1.jeton])).rempli_at, null);
for (const [saisi, attendu] of [['250 000', 250000], ['250.000 €', 250000], [320000, 320000]])
  assert.strictEqual(Q.valider(reponses(db1.a, { budget: saisi }), {}).reponses.budget, attendu);
assert(!('budget' in Q.valider(reponses(db1.a, { budget: '  ' }), {}).reponses));
ok('date et budget contrôlés par le serveur');

// ── questions conditionnelles, anciennes réponses sur la fiche
const cond = Q.valider(reponses(db1.a, { etude: 'Non', etude_organismes: ['LCL'], type: ['Maison'], etage: ['Peu importe'], bien_type: 'Maison' }), {}).reponses;
assert(!('etude_organismes' in cond) && !('etage' in cond) && !('bien_type' in cond));
const cond2 = Q.valider(reponses(db1.a, { etude: 'Oui', etude_organismes: ['LCL', 'Autre'], etude_organismes_autre: 'Ma banque', type: ['Appartement'], etage: ['3e à 5e'] }), {}).reponses;
assert.deepStrictEqual([cond2.etude_organismes, cond2.etude_organismes_autre, cond2.etage], [['LCL', 'Autre'], 'Ma banque', ['3e à 5e']]);
const lignes = r => Q.resumer(r).flatMap(x => x.lignes.map(l => l.join(' = ')));
const neuves = lignes(Object.assign({}, cond2, { budget: 250000, debut_recherches: '2026-09-01' }));
assert(neuves.includes('Budget = 250\u00a0000\u00a0€') && neuves.includes('Recherche depuis le = 01/09/2026') && neuves.includes('Auprès de = LCL, Autre : Ma banque'), neuves.join(' | '));
const ancienne = { statut: 'Oui, activement', budget: '250 à 300 000 €', surface: 'Autre', surface_autre: '75', atouts: ['Jardin'], delai: 'Dès que possible', avant_premiere: true, inconnu: 'x' };
const vues = Q.resumer(ancienne);
assert.strictEqual(vues[vues.length - 1].titre, 'Anciennes réponses');
assert(['Budget = 250 à 300 000 €', 'Surface habitable = Autre : 75', 'Ce qui compte = Jardin', 'Acheter = Dès que possible', 'Avant-première = Oui', 'Recherche = Oui, activement']
  .every(l => lignes(ancienne).includes(l)), lignes(ancienne).join(' | '));
assert(!lignes(ancienne).join().includes('inconnu'));
ok('conditions respectées ; nouvelles et anciennes réponses lisibles sur la fiche');

// ── choix qui s'excluent, DPE, commentaire
const proprio = plus => reponses(db1.a, Object.assign({ proprietaire: 'Oui' }, plus));
for (const paire of [['Très lumineux', 'Peu lumineux'], ['Mitoyen', 'Non mitoyen'], ['Sans vis-à-vis', 'Avec vis-à-vis']]) {
  const res = await envoyer(db1.jeton, proprio({ bien_environnement: paire }));
  assert.strictEqual(res.code, 400, paire.join()); assert.strictEqual(res.corps.champ, 'bien_environnement');
  assert.deepStrictEqual(Q.valider(proprio({ bien_environnement: [paire[1]] }), {}).reponses.bien_environnement, [paire[1]]);
}
assert.strictEqual((await un('select rempli_at from public.formulaires_acquereur where jeton = $1', [db1.jeton])).rempli_at, null);
assert.deepStrictEqual(Q.valider(proprio({ bien_environnement: ['Très lumineux', 'Non mitoyen', 'Avec vis-à-vis'] }), {}).reponses.bien_environnement,
  ['Très lumineux', 'Non mitoyen', 'Avec vis-à-vis']);
const bien = Q.ETAPES.find(e => e.id === 'monbien').questions;
const atouts = bien.find(q => q.id === 'bien_atouts').options;
assert(atouts.length === 29 && !atouts.includes('Dernier étage'));
assert.strictEqual(bien[bien.findIndex(q => q.id === 'bien_chambres') + 1].id, 'bien_dpe');
assert.strictEqual(Q.valider(proprio({ bien_dpe: 'D' }), {}).reponses.bien_dpe, 'D');
for (const v of [undefined, '', 'H']) { const x = Q.valider(proprio({ bien_dpe: v }), {}); assert(!x.erreur && !('bien_dpe' in x.reponses), 'DPE facultatif'); }
assert(!('bien_dpe' in Q.valider(reponses(db1.a, { bien_dpe: 'D' }), {}).reponses));
const posees = r => Q.etapesVisibles(r, {}).flatMap(e => Q.questionsVisibles(e, r, {})).map(q => q.id);
for (const r of [{ proprietaire: 'Non' }, { proprietaire: 'Oui' }]) {
  const ids = posees(r);
  assert.strictEqual(ids[ids.length - 1], 'commentaire'); assert.strictEqual(ids.filter(i => i === 'commentaire').length, 1);
}
for (const p of ['Non', 'Oui'])
  assert.strictEqual(Q.valider(reponses(db1.a, { proprietaire: p, commentaire: '  Bonjour\r\nà vous  ' }), {}).reponses.commentaire, 'Bonjour\nà vous');
assert.strictEqual(Q.valider(reponses(db1.a, { commentaire: 'x'.repeat(3000) }), {}).reponses.commentaire.length, 1000);
assert(!('commentaire' in Q.valider(reponses(db1.a, { commentaire: { a: 1 } }), {}).reponses));
const vu = Q.resumer({ commentaire: '<img src=x>' });
assert.deepStrictEqual(vu, [{ titre: 'Commentaire', lignes: [['Son commentaire', '<img src=x>']] }]);
envois = [];
const com = await nouveau();
assert.strictEqual((await envoyer(com.jeton, reponses(com.a, { commentaire: '<script>alert(1)</script>\n<a href="x">clic</a>' }))).code, 200);
assert(envois[0].html.includes('Son commentaire') && envois[0].html.includes('&lt;script&gt;alert(1)&lt;/script&gt;\n&lt;a href=&quot;x&quot;&gt;'), envois[0].html);
assert(!envois[0].html.includes('<script') && !envois[0].html.includes('<a href="x"'));
// le lien de l'e-mail ouvre la fiche de CET acquéreur, sur le site en ligne, sans donnée personnelle
assert.deepStrictEqual([...envois[0].html.matchAll(/href="([^"]*)"/g)].map(m => m[1]), ['https://app.privency.fr/app.html#acquereurs/' + com.a.id]);
ok('e-mail d\'alerte : un seul lien, vers la fiche de cet acquéreur sur app.privency.fr');
ok('paires exclusives refusées, 29 caractéristiques, DPE facultatif, commentaire en texte brut');

// ── envoi sans consentement, non propriétaire
envois = [];
const s = await nouveau();
const rs = await envoyer(s.jeton, reponses(s.a, { bien_type: 'Maison', estimation: 'Oui', budget: '250 000 €', debut_recherches: '2026-09-01' }));
assert.strictEqual(rs.code, 200, JSON.stringify(rs.corps));
let f = await fiche(s.a.id);
assert.strictEqual(f.consentement_at, null);
assert.strictEqual(f.statut, 'formulaire_rempli');
assert.strictEqual((await un('select count(*)::int as c from public.consentements where acquereur_id = $1', [s.a.id])).c, 0);
let rep = (await un('select reponses from public.formulaires_acquereur where jeton = $1', [s.jeton])).reponses;
assert.strictEqual(rep.budget, 250000);
assert.strictEqual(rep.debut_recherches, '2026-09-01');
assert(!('bien_type' in rep) && !('estimation' in rep), 'non propriétaire : pas de bloc « Votre bien »');
assert.strictEqual(envois.length, 1);
assert.deepStrictEqual(envois[0].to, ['compte-a@example.test'], 'un seul mail, à l\'agent');
assert.strictEqual(envois[0].subject, 'Camille ' + s.a.nom + ' a rempli votre formulaire');
ok('envoi sans la case : enregistré, aucun consentement, agent prévenu');

// ── double envoi
envois = [];
assert.strictEqual((await envoyer(s.jeton, reponses(s.a, { budget: '600 000' }), true)).code, 409);
assert.strictEqual((await form({ action: 'ouvrir', jeton: s.jeton })).code, 409);
assert.strictEqual((await un('select reponses from public.formulaires_acquereur where jeton = $1', [s.jeton])).reponses.budget, 250000);
assert.strictEqual((await fiche(s.a.id)).consentement_at, null);
assert.strictEqual(envois.length, 0);
const double = await nouveau();
const deux = await Promise.all([envoyer(double.jeton, reponses(double.a), true), envoyer(double.jeton, reponses(double.a), true)]);
assert.deepStrictEqual(deux.map(r => r.code).sort(), [200, 409]);
assert.strictEqual((await un('select count(*)::int as c from public.consentements where acquereur_id = $1', [double.a.id])).c, 1);
ok('double envoi : le second est refusé, rien n\'est écrasé, un seul consentement');

// ── propriétaire + estimation + consentement
envois = [];
const p = await nouveau();
assert.strictEqual((await envoyer(p.jeton, reponses(p.a, { proprietaire: 'Oui', depend_vente: 'Oui', bien_type: 'Maison', bien_adresse: '1 rue Inventée', estimation: 'Pourquoi pas' }), true)).code, 200);
rep = (await un('select reponses from public.formulaires_acquereur where jeton = $1', [p.jeton])).reponses;
assert.strictEqual(rep.bien_type, 'Maison');
assert.strictEqual(envois[0].subject, 'Camille ' + p.a.nom + ' demande une estimation');
f = await fiche(p.a.id);
assert(f.consentement_at);
const c = await un('select * from public.consentements where acquereur_id = $1', [p.a.id]);
assert.strictEqual(c.agent_user_id, A);
assert.strictEqual(c.texte, 'J’accepte de recevoir des e-mails de Alex Conseil au sujet de mon projet immobilier.');
assert(c.donne_le && c.reporte_sur_fiche);
ok('propriétaire : objet « demande une estimation », consentement daté avec texte exact et agent');

// ── un consentement existant n'est jamais effacé
const avant = f.consentement_at.getTime();
const re = jetonDe(await lien(p.a.id));
assert.notStrictEqual(re, p.jeton, 'formulaire déjà rempli : nouveau lien');
envois = [];
assert.strictEqual((await envoyer(re, reponses(p.a), false)).code, 200);
assert.strictEqual((await fiche(p.a.id)).consentement_at.getTime(), avant);
ok('un nouvel envoi sans la case ne retire pas le consentement');
const jour = new Date(avant).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
assert(envois[0].html.includes('Case non cochée cette fois (accord déjà donné le ' + jour + ')'), envois[0].html);
ok('e-mail : accord déjà donné rappelé avec sa date');
envois = []; panneLecture = true;
assert.strictEqual((await envoyer(jetonDe(await lien(p.a.id)), reponses(p.a), false)).code, 200);
panneLecture = false;
assert(envois[0].html.includes('>Case non cochée cette fois<') && !envois[0].html.includes('>Non<'), envois[0].html);
ok('e-mail : fiche illisible, ni « Non » ni date inventée');
envois = [];
const jamais = await nouveau();
assert.strictEqual((await envoyer(jamais.jeton, reponses(jamais.a), false)).code, 200);
assert(envois[0].html.includes('>Non<') && !envois[0].html.includes('accord déjà donné'), envois[0].html);
ok('e-mail : jamais d\'accord, toujours « Non »');

// ── autre adresse saisie
const au = await nouveau();
assert.strictEqual((await envoyer(au.jeton, reponses(au.a, { email: 'autre@example.test' }), true)).code, 200);
f = await fiche(au.a.id);
assert.strictEqual(f.consentement_at, null);
assert.strictEqual(f.email, au.a.email, 'la fiche n\'est pas écrasée');
assert.strictEqual((await un('select reporte_sur_fiche from public.consentements where acquereur_id = $1', [au.a.id])).reporte_sur_fiche, false);
ok('autre adresse saisie : gardé dans l\'historique, pas reporté sur la fiche');

// ── désinscription
const d = await nouveau({ tel: '06 99 88 77 66', email: 'Stop@Example.test' });
await enAgent(A, () => db.query(`update public.acquereurs set statut = 'desinscrit' where id = $1`, [d.a.id]));
f = await fiche(d.a.id);
assert(f.desinscrit_at, 'desinscrit_at rempli');
const empreintes = await q('select type, empreinte from public.suppressions order by type');
assert.deepStrictEqual(empreintes.map(x => x.type), ['email', 'telephone']);
assert(!JSON.stringify(empreintes).includes('example') && !JSON.stringify(empreintes).includes('99887766'));
ok('désinscription : desinscrit_at ET liste des désinscrits (empreintes seulement)');
const od = await form({ action: 'ouvrir', jeton: d.jeton });
assert.strictEqual(od.corps.consentement, null);
assert.strictEqual((await envoyer(d.jeton, reponses(d.a), true)).code, 200);
f = await fiche(d.a.id);
assert.strictEqual(f.consentement_at, null);
assert.strictEqual(f.statut, 'desinscrit');
assert.strictEqual(f.desinscrit_at.getTime() > 0, true);
assert.strictEqual((await un('select count(*)::int as c from public.consentements where acquereur_id = $1', [d.a.id])).c, 0);
assert.strictEqual((await lien(d.a.id)).code, 409);
ok('désinscrit : pas de case, aucun consentement même forcé, plus de nouveau lien');
await db.query('delete from public.acquereurs where id = $1', [d.a.id]);
const retour = await acquereur({ email: 'stop@example.test', tel: null });
assert(retour.statut === 'desinscrit' && retour.desinscrit_at);
const parTel = await acquereur({ email: 'nouvelle@example.test', tel: '+33 6 99 88 77 66' });
assert(parTel.desinscrit_at);
const parAgent = await enAgent(A, () => un(`insert into public.acquereurs (agent_user_id, nom, telephone) values ($1, 'Saisie', '0699887766') returning *`, [A]));
assert(parAgent.statut === 'desinscrit');
assert.strictEqual((await lien(retour.id)).code, 409);
ok('chez le même agent, fiche recréée ou importée (même e-mail ou même numéro) : elle reste désinscrite');

// ── le « stop » dit à l'agent A ne concerne pas l'agent B
const chezB = await acquereur({ agent: B, email: 'stop@example.test', tel: '06 99 88 77 66' });
assert(chezB.statut === 'nouveau' && chezB.desinscrit_at === null, 'B n\'est pas bloqué');
const lb = await lien(chezB.id, 'jwt-b');
assert.strictEqual(lb.code, 200, JSON.stringify(lb.corps));
assert((await form({ action: 'ouvrir', jeton: jetonDe(lb) })).corps.consentement, 'la case est proposée');
assert.strictEqual((await envoyer(jetonDe(lb), reponses(chezB), true)).code, 200);
assert((await fiche(chezB.id)).consentement_at, 'B peut recevoir un consentement');
assert.strictEqual((await lien(retour.id)).code, 409, 'A reste bloqué');
ok('chez un autre agent : fiche active, lien et consentement possibles');
await enAgent(B, () => db.query(`update public.acquereurs set statut = 'desinscrit' where id = $1`, [chezB.id]));
await db.query('delete from public.acquereurs where id = $1', [chezB.id]);
assert((await acquereur({ agent: B, email: 'stop@example.test', tel: null })).desinscrit_at);
assert.strictEqual((await un('select count(*)::int as c from public.suppressions where agent_origine_id = $1', [B])).c, 2, 'ses propres empreintes, distinctes de celles de A');
ok('si la personne dit aussi stop à B, B est bloqué à son tour, même après suppression de la fiche');
// l'import des mails continue de fonctionner pour une personne désinscrite
const mail = (await un(`insert into public.mail_bruts (agent_user_id, message_id, expediteur, sujet, corps_texte, statut) values ($1, 'mid-x', 'p@example.test', 's', 'c', 'a_parser') returning id`, [A])).id;
const traite = await enService(() => un(`select public.traiter_mail_lot2($1, $2, 'parse', null, 'seloger', null, 80, null, $3::jsonb, $4::jsonb, null) as r`,
  [mail, A, JSON.stringify({ prenom: 'Re', nom: 'Venu', telephone: '0699887766', email: 'encore@example.test' }), JSON.stringify({ bien_reference: 'REF-9' })]));
assert.strictEqual(traite.r, 'ok');
assert((await un(`select desinscrit_at from public.acquereurs where email = 'encore@example.test'`)).desinscrit_at);
ok('un mail de portail d\'une personne désinscrite crée sa fiche, désinscrite');
await assert.rejects(enAgent(A, () => db.query(`update public.acquereurs set statut = 'nouveau' where id = $1`, [retour.id])), /desinscrit/);
ok('le verrou existant empêche toujours la réinscription par l\'agent');

// ── droits
const droit = await nouveau();
await assert.rejects(enAgent(A, () => db.query(`select public.formulaire_enregistrer($1, '{}'::jsonb, true, 't')`, [droit.jeton])), /permission denied/);
await assert.rejects(enAgent(A, () => db.query('select public.formulaire_ouvrir($1)', [droit.jeton])), /permission denied/);
await assert.rejects(enAgent(A, () => db.query(`insert into public.consentements (agent_user_id, acquereur_id, texte, reporte_sur_fiche) values ($1, $2, 't', true)`, [A, droit.a.id])), /permission denied/);
await assert.rejects(enAgent(A, () => db.query('update public.acquereurs set consentement_at = now() where id = $1', [droit.a.id])), /permission denied/);
await assert.rejects(enAgent(A, () => db.query('select * from public.suppressions')), /permission denied/);
assert.strictEqual((await enAgent(B, () => q('select * from public.consentements'))).length, 0);
assert((await enAgent(A, () => q('select * from public.consentements'))).length > 0);
ok('droits : consentement écrit par le serveur seul, chaque agent ne lit que les siens');

// ── contenu piégé
envois = [];
const x = await nouveau();
const piege = '<img src=x onerror=alert(1)>\r\nBcc: pirate@example.test';
const rx = await envoyer(x.jeton, reponses(x.a, {
  prenom: piege, nom: '"><script>', proprietaire: 'Oui', bien_adresse: piege, estimation: 'Oui', secteurs: 'A'.repeat(5000),
  type: ['Maison', '<x>'], statut: { toString: 'x' }, inconnu: 'zzz', __proto__x: 1, consentement_at: '2020-01-01'
}), 'true');
assert.strictEqual(rx.code, 200);
rep = (await un('select reponses from public.formulaires_acquereur where jeton = $1', [x.jeton])).reponses;
assert(!('inconnu' in rep) && !('statut' in rep) && !('consentement_at' in rep));
assert.deepStrictEqual(rep.type, ['Maison']);
assert.strictEqual(rep.secteurs.length, 500);
assert(!/[\r\n]/.test(envois[0].subject));
assert(!envois[0].html.includes('<img') && !envois[0].html.includes('<script'));
assert.deepStrictEqual(envois[0].to, ['compte-a@example.test']);
assert.strictEqual((await fiche(x.a.id)).consentement_at, null, 'seule la valeur vraie coche la case');
ok('contenu piégé : champs inconnus rejetés, longueurs coupées, e-mail sans HTML injecté');
const gros = await nouveau();
assert.strictEqual((await envoyer(gros.jeton, reponses(gros.a, { libre: 'A'.repeat(50000) }))).code, 413);
assert.strictEqual((await appel(apiForm, 'pas du json', { 'x-forwarded-for': '10.9.9.9' })).code, 400);
assert.strictEqual((await appel(apiForm, '{"a":"' + 'x'.repeat(50000) + '"}', { 'x-forwarded-for': '10.9.9.8' })).code, 413);
let dernier;
for (let i = 0; i < 45; i++) dernier = await appel(apiForm, { action: 'ouvrir', jeton: 'e'.repeat(64) }, { 'x-forwarded-for': '10.8.8.8' });
assert.strictEqual(dernier.code, 429);
ok('envoi trop gros refusé, et essais répétés limités');

// ── panne de l'e-mail : les réponses sont quand même gardées
panneMail = true;
const pm = await nouveau();
assert.strictEqual((await envoyer(pm.jeton, reponses(pm.a))).code, 200);
assert((await un('select rempli_at from public.formulaires_acquereur where jeton = $1', [pm.jeton])).rempli_at);
panneMail = false;
ok('panne de l\'e-mail d\'alerte : la réponse est enregistrée');

const traces = journal.join('\n');
assert(!/[0-9a-f]{64}|example\.test/.test(traces), traces);
assert(appels.every(u => !/[0-9a-f]{64}/.test(u)));
ok('journaux sans jeton ni adresse');

// ── les alertes en service fonctionnent toujours avec le fichier 12
const { handle } = await import('../supabase/functions/notifications/handler.js');
await db.exec(`delete from public.mail_bruts; insert into public.mail_adresses (agent_user_id, adresse, actif) values ('${A}', 'test-a@in.privency.fr', true)`);
const m2 = (await un(`insert into public.mail_bruts (agent_user_id, message_id, expediteur, sujet, corps_texte, statut) values ($1, 'mid-y', 'p@example.test', 's', 'c', 'a_parser') returning id`, [A])).id;
await enService(() => db.query(`select public.traiter_mail_lot2($1, $2, 'parse', null, 'seloger', null, 80, null, $3::jsonb, $4::jsonb, null)`,
  [m2, A, JSON.stringify({ prenom: 'Dominique', nom: 'Essai', telephone: '0600000042', email: 'dominique@example.test' }), JSON.stringify({ bien_reference: 'REF-42' })]));
const recus = [];
const res = await handle(new Request('https://x', { method: 'POST', headers: { authorization: 'Bearer s' }, body: JSON.stringify({ mode: 'nouveaux-acquereurs' }) }), {
  env: { RESEND_API_KEY: 'k', SERVICE_ROLE_KEY: 's', ALERTE_SANTE_DEST: 'admin@example.test' }, pause: async () => {},
  db: { rpc: (fn, a) => enService(async () => {
    if (fn === 'mail_alertes_prendre') return { data: await q('select * from public.mail_alertes_prendre($1, $2)', [a.p_agent, a.p_limite]) };
    await q('select public.mail_alertes_marque($1, $2, $3, $4)', [a.p_mail, a.p_destinataire, a.p_ok, a.p_code]); return { data: null };
  }) },
  fetch: async (u, o) => { recus.push(JSON.parse(o.body)); return { ok: true, status: 200 }; }
});
assert.strictEqual(res.status, 200);
assert.strictEqual(recus.length, 1);
assert.strictEqual(recus[0].subject, 'Nouvel acquéreur : Dominique Essai');
ok('l\'alerte « nouvel acquéreur » part comme avant');

console.error = vraiErreur;
console.log('\n' + n + ' vérifications réussies.');
await db.close();
