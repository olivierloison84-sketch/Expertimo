// Réponse automatique : texte du mail, envoi, interrupteur. Aucun réseau, aucun envoi réel.
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { composer, decrireBien, nomExpediteur, adresse } from '../supabase/functions/reponse-auto/mail.js';
import { handle } from '../supabase/functions/reponse-auto/handler.js';

assert.strictEqual(decrireBien('Maison 4 pièces 65 m²'), 'maison de 4 pièces, 65 m²');
assert.strictEqual(decrireBien('Maison 5p 80m² 325000€ Massy 91300'), 'maison de 5 pièces, 80 m², à Massy');
for (const r of ['2425_113837', '', null, 'Local commercial 40 m2', 'cliquez www.pirate.fr']) assert.strictEqual(decrireBien(r), '', String(r));
assert.ok(!decrireBien('maison www.pirate.fr 3 pièces').includes('pirate'));

const m = composer({ portailSource: 'seloger', bienReference: '2425_113837', agentNom: 'Olivier Loison', agentReseau: 'Expertimo', lien: 'https://app.privency.fr/formulaire.html#abc' });
assert.strictEqual(m.objet, 'Votre demande au sujet d\'un bien');
assert.match(m.texte, /agent commercial\) chez Expertimo/);
assert.match(m.texte, /via SeLoger/);
assert.match(m.texte, /#abc/);
assert.match(m.texte, /« stop »/);
assert.doesNotMatch(m.texte, /2425|confidentialite/);
assert.strictEqual(nomExpediteur('Eve <x@y.fr>, "z"'), 'Eve xy.fr z');
assert.strictEqual(adresse('a@b.fr, c@d.fr'), '');

const contact = { programme_id: 'p1', agent_user_id: 'a', acquereur_id: 'c', email: 'acq@example.com', portail: 'SeLoger', bien_reference: null, agent_nom: 'Olivier Loison', agent_reseau: 'Expertimo', agent_email: 'agent@example.com' };
function faux({ contacts = [contact], lien = { resultat: 'ok', jeton: 'j' }, status = 200 } = {}) {
  const envois = [], notes = [];
  return { envois, notes, deps: {
    env: { SECRET: 's'.repeat(30), RESEND: 'r' }, jeton: () => 'x',
    store: { reserver: async () => contacts, lien: async () => lien, terminer: async (...a) => notes.push(a) },
    fetch: async (u, o) => { envois.push(JSON.parse(o.body)); return { ok: status === 200, status }; }
  } };
}
const appel = (deps, secret = 's'.repeat(30)) => handle(new Request('http://x', { method: 'POST', headers: { 'x-reponse-secret': secret } }), deps);
const journal = console.error; console.error = () => {};

let f = faux();
assert.strictEqual((await appel(f.deps, 'faux')).status, 401);
assert.strictEqual(f.envois.length, 0);
assert.strictEqual((await appel(f.deps)).status, 200);
assert.deepStrictEqual(f.envois[0].to, ['acq@example.com']);
assert.strictEqual(f.envois[0].from, 'Olivier Loison <reponse@privency.fr>');
assert.strictEqual(f.envois[0].reply_to, 'agent@example.com');
assert.deepStrictEqual(f.notes[0], ['p1', true, null]);

f = faux({ lien: { resultat: 'desinscrit' } }); await appel(f.deps);
assert.strictEqual(f.envois.length, 0); assert.deepStrictEqual(f.notes[0], ['p1', false, 'lien_desinscrit']);
f = faux({ status: 422 }); await appel(f.deps);
assert.deepStrictEqual(f.notes[0], ['p1', false, 'resend_http_422']);
console.error = journal;

// Interrupteur : invisible sans ligne, réglable avec.
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const R = require('../reponse-auto-reglage.js');
const attendre = () => new Promise(r => setTimeout(r, 10));
for (const ligne of [null, { actif: false }]) {
  const doc = new JSDOM('<div id="r"></div>').window.document;
  const ecrits = [];
  const q = { select: () => q, eq: () => q, update: v => { ecrits.push(v); ligne.actif = v.actif; return q; }, maybeSingle: async () => ({ data: ligne, error: null }) };
  const bloc = R.monter({ racine: doc.getElementById('r'), getClient: () => ({ from: () => q }), getUserId: async () => 'u' });
  await bloc.ouvrir();
  const coche = doc.querySelector('input');
  if (!ligne) { assert.strictEqual(coche, null); continue; }
  assert.strictEqual(coche.checked, false);
  coche.checked = true; coche.dispatchEvent(new doc.defaultView.Event('change')); await attendre();
  assert.deepStrictEqual(ecrits, [{ actif: true }]);
  assert.match(doc.body.textContent, /Activée/);
  bloc.surSession(null);
  assert.strictEqual(doc.querySelector('input'), null);
}
console.log('reponse-auto : OK');
