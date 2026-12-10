// Alerte « nouvel acquéreur » : textes des e-mails et mode « nouveaux-acquereurs » de la fonction notifications. Sans réseau ni base.
// Données entièrement inventées (adresses en example.test). Les règles tenues par la base sont dans alerte-acquereur-sql.test.mjs.
import assert from 'assert';
import { handle } from '../supabase/functions/notifications/handler.js';
import { buildAlerteAcquereur, buildNouvelAcquereur } from '../supabase/functions/notifications/acquereurs.js';

const ID = '99999999-0000-4000-8000-000000000001';
const AGENT = 'agent-test@example.test', ADMIN = 'admin-test@example.test';
const base = { mail_brut_id: ID, destinataire: 'agent', agent_email: AGENT, statut: 'parse', recu_le: '2026-12-10T09:30:00Z',
  prenom: 'Camille', nom: 'Exemple', telephone: '06 00 00 00 00', portail: 'seloger', bien_reference: 'REF-1234', deja_connu: false };

// ───── fiche créée / demande ajoutée ─────
{
  const m = buildAlerteAcquereur(base);
  assert.strictEqual(m.subject, 'Nouvel acquéreur : Camille Exemple');
  for (const t of ['Camille Exemple', '06 00 00 00 00', 'SeLoger', 'REF-1234', 'Pensez à l’appeler', 'href="https://app.privency.fr"']) assert(m.html.includes(t), 'contient ' + t);
  assert(!/déjà dans vos contacts/.test(m.html), 'nouvel acquéreur : pas de mention « déjà connu »');
  assert(/Nouvelle demande d’un acquéreur déjà dans vos contacts/.test(buildAlerteAcquereur({ ...base, deja_connu: true }).html), 'acquéreur existant : dit « nouvelle demande »');
  const vide = buildAlerteAcquereur({ ...base, prenom: null, nom: null, telephone: null, portail: null, bien_reference: null });
  assert.strictEqual(vide.subject, 'Nouvel acquéreur');
  assert(/non indiqué/.test(vide.html) && !/null|undefined/.test(vide.html));
}
// ───── mail à vérifier : aucun contenu ─────
{
  const m = buildAlerteAcquereur({ ...base, statut: 'a_verifier' });
  assert(/Une demande est arrivée mais la fiche n’a pas pu être créée : regardez votre boîte mail\./.test(m.html));
  assert(!/Camille|Exemple|06 00|REF-1234|SeLoger|href=/.test(m.subject + m.html), 'ni nom, ni coordonnées, ni référence, ni lien');
}
// ───── administrateur : identifiant, code, date ─────
for (const destinataire of ['admin', 'echec_agent', 'echec_admin']) {
  const m = buildAlerteAcquereur({ ...base, destinataire, statut: 'a_verifier', code_erreur: 'format_inconnu' });
  assert(m.html.includes(ID) && m.html.includes('format_inconnu') && m.html.includes('10/12/2026'), destinataire + ' : identifiant, code, date');
  assert(!/Camille|Exemple|06 00|REF-1234|agent-test|href=/.test(m.subject + m.html), destinataire + ' : aucune donnée personnelle');
}
assert(!/jean|<b>x/.test(buildAlerteAcquereur({ ...base, destinataire: 'admin', code_erreur: 'jean@example.test <b>x' }).html), 'code inattendu jamais recopié');

// ───── HTML piégé ─────
{
  const m = buildNouvelAcquereur({
    prenom: '<img src=x onerror=alert(1)>', nom: 'Dupont\r\nBcc: pirate@mechant.example\u2028fin',
    telephone: '<a href="https://mechant.example">06 11 22 33 44</a>', portail: '<script>', bien_reference: 'https://mechant.example/clic www.mechant.example'
  });
  assert(!/[\r\n\u2028\u2029]/.test(m.subject), 'objet sur une seule ligne');
  assert(!/[<>@]/.test(m.subject), 'objet sans chevrons ni adresse');
  assert(!/<img|<script|onerror=|<a href="https:\/\/mechant|pirate@/i.test(m.html), 'rien d\'exécutable ni d\'adresse');
  const liens = [...m.html.matchAll(/href="([^"]*)"/g)].map(x => x[1]);
  assert.deepStrictEqual(liens, ['https://app.privency.fr'], 'un seul lien : l\'application');
  assert(!/https?:\/\/mechant|www\.mechant|mechant\.example/.test(m.subject + m.html), 'aucune adresse web que la messagerie rendrait cliquable');
  assert(!/mechant\.example/.test(buildNouvelAcquereur({ prenom: 'www.mechant.example' }).subject), 'nom en forme de site : cassé');
}

// ───── fonction : accès, essai, échecs ─────
const KEY = 'cle-de-service-inventee';
const req = (body, auth = KEY) => new Request('https://x/functions/v1/notifications', { method: 'POST', headers: { authorization: 'Bearer ' + auth }, body: JSON.stringify(body) });
function deps({ lignes = [base], resend = { ok: true, status: 200 }, admin = ADMIN, reseauKo = false } = {}) {
  const sent = [], rpcs = [], entetes = [];
  return { sent, rpcs, entetes, pause: async () => {}, env: { RESEND_API_KEY: 'k', SERVICE_ROLE_KEY: KEY, ALERTE_SANTE_DEST: admin },
    db: { rpc: async (fn, args) => { rpcs.push([fn, args]); return fn === 'mail_alertes_prendre' ? { data: lignes } : { data: null }; } },
    fetch: async (u, o) => { if (reseauKo) throw new Error('coupure'); sent.push(JSON.parse(o.body)); entetes.push(o.headers); return resend; } };
}
const mode = { mode: 'nouveaux-acquereurs' };
const marques = d => d.rpcs.filter(x => x[0] === 'mail_alertes_marque').map(x => x[1]);

let d = deps();
assert.strictEqual((await handle(req(mode, 'cle-publique'), d)).status, 403, 'clé publique refusée');
assert.strictEqual(d.rpcs.length + d.sent.length, 0);
d = deps({ admin: '' });
assert.strictEqual((await handle(req(mode), d)).status, 500, 'ALERTE_SANTE_DEST absente');
assert.strictEqual(d.rpcs.length, 0, 'rien n\'est réservé');

d = deps();
let r = await (await handle(req(mode), d)).json();
assert(r.ok && r.sent === 1 && r.essai === false && d.rpcs[0][1].p_agent === null);
assert.deepStrictEqual(d.sent[0].to, [AGENT], 'envoyé à l\'agent seul');
assert.strictEqual(d.entetes[0]['Idempotency-Key'], 'privency-alerte/' + ID + '/agent', 'clé anti-doublon chez Resend');
assert.deepStrictEqual(marques(d)[0], { p_mail: ID, p_destinataire: 'agent', p_ok: true, p_code: null });

d = deps({ lignes: [{ ...base, destinataire: 'admin', statut: 'a_verifier', agent_email: null }] });
await handle(req(mode), d);
assert.deepStrictEqual(d.sent[0].to, [ADMIN]);

d = deps({ resend: { ok: false, status: 500 } });
r = await (await handle(req(mode), d)).json();
assert(r.failed === 1 && r.sent === 0 && marques(d)[0].p_ok === false && marques(d)[0].p_code === 'resend_500', 'échec d\'envoi noté avec son code');
d = deps({ reseauKo: true });
await handle(req(mode), d);
assert.strictEqual(marques(d)[0].p_code, 'reseau');
d = deps({ lignes: [{ ...base, agent_email: null }] });
await handle(req(mode), d);
assert(d.sent.length === 0 && marques(d)[0].p_code === 'adresse_invalide');

const AGENT_ID = '11111111-1111-1111-1111-111111111111';
d = deps();
r = await (await handle(req({ ...mode, essai_agent: AGENT_ID }), d)).json();
assert(r.essai === true && d.rpcs[0][1].p_agent === AGENT_ID, 'essai : limité à cet agent');
for (const mauvais of [null, '', 'moi', 42, undefined]) {
  d = deps();
  const corps = mauvais === undefined ? '{"mode":"nouveaux-acquereurs","essai_agent":null}' : JSON.stringify({ ...mode, essai_agent: mauvais });
  const res = await handle(new Request('https://x', { method: 'POST', headers: { authorization: 'Bearer ' + KEY }, body: corps }), d);
  assert(res.status === 400 && d.rpcs.length === 0 && d.sent.length === 0, 'essai mal écrit : rien, surtout pas un envoi à tous');
}

// journaux : identifiants techniques et codes seulement
{
  const lignes = [], ancien = console.error;
  console.error = (...a) => lignes.push(a.join(' '));
  await handle(req(mode), deps({ resend: { ok: false, status: 422, text: async () => AGENT } }));
  console.error = ancien;
  assert(lignes.length && !/example\.test|Camille|Exemple|06 00/.test(lignes.join('\n')), 'journaux sans donnée personnelle');
}

console.log('OK alerte acquéreur');
