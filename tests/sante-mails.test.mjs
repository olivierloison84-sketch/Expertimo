// Surveillance du suivi des mails : décisions, textes et mode « sante-mails » de l'Edge Function notifications. Sans réseau.
// Données entièrement inventées (destinataire en example.test).
import assert from 'assert';
import { handle } from '../supabase/functions/notifications/handler.js';
import { decider, buildSante, buildTest, CONTROLES, RAPPEL_MS } from '../supabase/functions/notifications/sante.js';

const DEST = 'alerte-test@example.test';
const jwt = role => 'Bearer x.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.y';
const req = (body, auth = jwt('service_role')) => new Request('https://x/functions/v1/notifications', { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const T0 = new Date('2026-12-02T10:00:00Z');
const apres = (ms) => new Date(T0.getTime() + ms);
const H = 3600 * 1000;

const ok = (cle, extra) => Object.assign({ cle, ko: false, n1: 0, n2: 0, age_min: null, motif: null }, extra);
const tousOk = () => CONTROLES.map(c => ok(c));
const etatsVides = () => CONTROLES.map(c => ({ cle: c, en_panne: false, derniere_alerte_at: null }));

// ───── décisions ─────
assert.deepStrictEqual(decider(tousOk(), etatsVides(), T0), [], 'tout va bien : aucune alerte');
{
  const l = tousOk(); l[0] = ok('analyse_taches', { ko: true, n1: 3, n2: 1, motif: 'executions_en_echec' });
  const e = decider(l, etatsVides(), T0);
  assert(e.length === 1 && e[0].cle === 'analyse_taches' && e[0].type === 'panne', 'échec d\'analyse : une alerte');
}
{
  const l = tousOk(); l[1] = ok('mails_a_analyser', { ko: true, n1: 4, age_min: 42 });
  const e = decider(l, etatsVides(), T0);
  assert(e.length === 1 && e[0].cle === 'mails_a_analyser', 'mail bloqué : une alerte');
}
{
  const l = tousOk(); l[3] = ok('purge', { ko: true, n1: 30, motif: 'pas_d_execution_reussie' });
  const e = decider(l, etatsVides(), T0);
  assert(e.length === 1 && e[0].cle === 'purge', 'purge en retard : une alerte');
}
{
  const l = CONTROLES.map(c => ok(c, { ko: true }));
  assert.strictEqual(decider(l, etatsVides(), T0).length, 4, 'quatre pannes : quatre alertes séparées (une par problème)');
}
// pas de doublon
{
  const l = tousOk(); l[2] = ok('mails_en_erreur', { ko: true, n1: 2 });
  const etats = etatsVides().map(e => e.cle === 'mails_en_erreur' ? { cle: e.cle, en_panne: true, derniere_alerte_at: T0.toISOString() } : e);
  assert.strictEqual(decider(l, etats, apres(10 * 60 * 1000)).length, 0, 'panne déjà signalée il y a 10 min : pas de doublon');
  assert.strictEqual(decider(l, etats, apres(RAPPEL_MS - 1)).length, 0, 'juste avant 6 h : toujours pas de doublon');
  const e6 = decider(l, etats, apres(RAPPEL_MS));
  assert(e6.length === 1 && e6[0].type === 'panne', 'à 6 h : l\'alerte est renvoyée tant que le problème dure');
}
// rétabli, une seule fois
{
  const etats = etatsVides().map(e => e.cle === 'purge' ? { cle: e.cle, en_panne: true, derniere_alerte_at: T0.toISOString() } : e);
  const e = decider(tousOk(), etats, apres(H));
  assert(e.length === 1 && e[0].cle === 'purge' && e[0].type === 'retabli', 'problème disparu : un message « rétabli »');
  const apresMarque = etatsVides();   // l'état est remis à zéro par mail_sante_marque
  assert.strictEqual(decider(tousOk(), apresMarque, apres(2 * H)).length, 0, 'après le « rétabli » : plus rien (une seule fois)');
}
// en panne dont la date d'alerte est perdue : renvoyée (jamais de silence)
assert.strictEqual(decider([ok('purge', { ko: true })], [{ cle: 'purge', en_panne: true, derniere_alerte_at: null }], T0).length, 1, 'date d\'alerte absente : renvoyée');
// données inattendues ignorées
assert.strictEqual(decider([{ cle: 'inconnu', ko: true }, null, ok('purge', { ko: true }), ok('purge', { ko: true })], [], T0).length, 1, 'contrôle inconnu ignoré, doublon de ligne ignoré');
assert.strictEqual(decider([{ cle: 'purge', ko: null }], [{ cle: 'purge', en_panne: true }], T0).length, 0, 'résultat indéterminé : ni alerte ni « rétabli »');

// ───── textes : compteurs et heures seulement ─────
{
  const poison = { cle: 'mails_a_analyser', ko: true, n1: '3', n2: null, age_min: '42', motif: 'pas-un-motif<script>', email: 'acq@example.test', corps: 'texte du mail', lien: 'https://mail-settings.google.com/mail/vf-x', cle_api: 'sk_test_123' };
  const m = buildSante({ cle: 'mails_a_analyser', type: 'panne', ligne: poison }, T0);
  assert(/3 mails attendent/.test(m.html) && /42 min/.test(m.html), 'compteurs affichés');
  assert(!/acq@|texte du mail|mail-settings|sk_test|<script|pas-un-motif/.test(m.subject + m.html), 'aucune donnée personnelle, lien, clé ni motif inconnu dans l\'alerte');
  const pire = buildSante({ cle: 'mails_en_erreur', type: 'panne', ligne: { n1: 'jean@example.test' } }, T0);
  assert(!/jean@/.test(pire.html), 'un compteur qui n\'est pas un nombre n\'est jamais affiché');
  assert(/Rétabli/.test(buildSante({ cle: 'purge', type: 'retabli', ligne: {} }, T0).subject), 'sujet « Rétabli »');
  assert.strictEqual(buildSante({ cle: 'autre', type: 'panne' }, T0), null, 'contrôle inconnu : pas de texte');
  assert(/02\/12\/2026/.test(m.html), 'date de détection (heure de Paris) dans le texte');
  for (const c of CONTROLES) assert(buildSante({ cle: c, type: 'panne', ligne: ok(c, { ko: true, n1: 2, n2: 1, age_min: 20, motif: 'tache_absente' }) }, T0).subject.startsWith('[Privency] Alerte'), 'sujet de ' + c);
}

// ───── fonction notifications, mode sante-mails ─────
function deps({ lignes = tousOk(), etats = etatsVides(), resendOk = true, dest = DEST, marqueKo = false, rpcKo = false } = {}) {
  const sent = [], rpcs = [];
  return { sent, rpcs, env: { RESEND_API_KEY: 'k', ALERTE_SANTE_DEST: dest, SERVICE_ROLE_KEY: jwt('service_role').slice(7) }, now: () => T0,
    db: { rpc: async (fn, args) => {
      rpcs.push([fn, args]);
      if (rpcKo) return { error: { message: 'x' } };
      if (fn === 'mail_sante') return { data: lignes };
      if (fn === 'mail_sante_etat_lire') return { data: etats };
      if (fn === 'mail_sante_marque') return marqueKo ? { error: { message: 'x' } } : { data: null };
      return { data: null };
    } },
    fetch: async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: resendOk }; } };
}
const mode = { mode: 'sante-mails' };
let d = deps();
assert.strictEqual((await handle(req(mode, jwt('anon')), d)).status, 403, 'clé anon refusée');
assert.strictEqual((await handle(req(mode, jwt('authenticated')), d)).status, 403, 'agent connecté refusé');
assert.strictEqual(d.sent.length + d.rpcs.length, 0, 'appel refusé : aucun effet');
d = deps({ dest: null });
assert.strictEqual((await handle(req(mode), d)).status, 500, 'ALERTE_SANTE_DEST absente : erreur claire, rien d\'envoyé');
d = deps({ dest: 'pas un email' });
assert.strictEqual((await handle(req(mode), d)).status, 500, 'ALERTE_SANTE_DEST invalide : erreur');
assert.strictEqual(d.sent.length, 0, 'aucun envoi sans destinataire valide');

d = deps();
let r = await (await handle(req(mode), d)).json();
assert(r.ok && r.sent === 0 && d.sent.length === 0, 'tout va bien : aucun mail');
assert(!d.rpcs.some(x => x[0] === 'mail_sante_marque'), 'tout va bien : aucune écriture d\'état');

const lignesPanne = tousOk(); lignesPanne[1] = ok('mails_a_analyser', { ko: true, n1: 5, age_min: 30 });
d = deps({ lignes: lignesPanne });
r = await (await handle(req(mode), d)).json();
assert(r.ok && r.sent === 1 && d.sent.length === 1 && d.sent[0].to.length === 1 && d.sent[0].to[0] === DEST, 'panne : un mail, uniquement au destinataire configuré');
const marque = d.rpcs.find(x => x[0] === 'mail_sante_marque');
assert(marque && marque[1].p_cle === 'mails_a_analyser' && marque[1].p_en_panne === true && marque[1].p_alerte === true, 'panne : état noté après l\'envoi');

d = deps({ lignes: lignesPanne, resendOk: false });
r = await (await handle(req(mode), d)).json();
assert(r.sent === 0 && r.failed === 1 && !d.rpcs.some(x => x[0] === 'mail_sante_marque'), 'échec Resend : non noté, nouvel essai au prochain passage');

d = deps({ lignes: lignesPanne, etats: etatsVides().map(e => e.cle === 'mails_a_analyser' ? { cle: e.cle, en_panne: true, derniere_alerte_at: apres(-10 * 60 * 1000).toISOString() } : e) });
r = await (await handle(req(mode), d)).json();
assert(r.sent === 0 && d.sent.length === 0, 'même panne 10 min plus tard : pas de doublon');

d = deps({ etats: etatsVides().map(e => e.cle === 'purge' ? { cle: e.cle, en_panne: true, derniere_alerte_at: apres(-7 * H).toISOString() } : e) });
r = await (await handle(req(mode), d)).json();
const mq = d.rpcs.find(x => x[0] === 'mail_sante_marque');
assert(r.sent === 1 && /Rétabli/.test(d.sent[0].subject) && mq[1].p_cle === 'purge' && mq[1].p_en_panne === false, 'message « rétabli » et état remis à zéro');

d = deps({ rpcKo: true });
assert.strictEqual((await handle(req(mode), d)).status, 500, 'lecture des contrôles impossible : erreur (visible dans les journaux)');
d = deps({ lignes: lignesPanne, marqueKo: true });
r = await (await handle(req(mode), d)).json();
assert(r.failed === 1 && r.sent === 0, 'échec du marquage : compté en échec');

// ───── message de test ─────
d = deps({ lignes: lignesPanne });
r = await (await handle(req({ mode: 'sante-mails', test: true }), d)).json();
assert(r.ok && r.test === true && r.sent === 1 && d.sent.length === 1 && d.sent[0].to[0] === DEST && /Test/.test(d.sent[0].subject), 'test : une vraie alerte de test envoyée');
assert.strictEqual(d.rpcs.length, 0, 'test : aucune lecture ni écriture en base (pas de fausse panne)');
d = deps({ resendOk: false });
assert.strictEqual((await handle(req({ mode: 'sante-mails', test: true }), d)).status, 502, 'test : échec Resend visible (502)');
assert(!/alerte-test@|example\.test/.test(buildTest(T0).html), 'le message de test ne contient pas l\'adresse');
d = deps({ lignes: lignesPanne });
await handle(req({ mode: 'sante-mails', test: 'oui' }), d);
assert(d.rpcs.length > 0, 'seul test:true (booléen) déclenche le mode test');

console.log('OK surveillance du suivi des mails');
