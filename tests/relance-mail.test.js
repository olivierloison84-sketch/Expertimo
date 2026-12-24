// Mail de relance et choix des fiches. Données entièrement inventées, aucun réseau.
const assert = require('assert');
const R = require('../relance-mail.js');
require('../contacter-acquereur.js');
const Contacter = globalThis.ContacterAcquereur;

const AUJOURDHUI = new Date(2026, 11, 23);
const LIEN = 'https://app.privency.fr/formulaire.html#jeton-invente';
const ok = t => console.log('ok ' + t);
const fiche = o => Object.assign({
  id: 'f1', email: 'camille@example.test', statut: 'nouveau', desinscrit_at: null, a_retirer: false,
  source_portail: 'seloger', bien_reference: 'Maison 4 pièces 65 m²', ville: 'Villetest', dernier_contact_le: '2026-03-15'
}, o);
const mail = (o, opts) => R.composer(fiche(o), Object.assign({ agentNom: 'Alex Exemple', agentReseau: 'Réseau Test', lien: LIEN, aujourdhui: AUJOURDHUI }, opts));
const nb = (texte, motif) => texte.split(motif).length - 1;

// texte complet, mot pour mot
const m = mail();
assert.strictEqual(m.objet, "Votre recherche immobilière est-elle toujours d'actualité ?");
assert.strictEqual(m.corps, `Bonjour,

Je suis Alex Exemple, conseiller immobilier indépendant (agent commercial) chez Réseau Test.

Vous m'avez contacté en mars via SeLoger au sujet d'un bien que j'avais à vendre : maison de 4 pièces, 65 m², à Villetest. Pour la plupart des personnes à qui j'écris, cette demande remonte à plusieurs mois.

Aujourd'hui, trouver et acheter prend de plus en plus de temps. Je voulais donc simplement savoir si vous cherchez toujours, et si je peux vous aider.

Si c'est le cas, prenez quelques minutes pour me dire ce que vous cherchez : je pourrai ainsi vous proposer les biens qui vous correspondent, et non tout le reste.
${LIEN}

Sans réponse de votre part, je me permettrai de vous le rappeler, trois fois au maximum.

Je ne vous vends rien avec ce message et il n'y a rien à payer.

Si vous ne cherchez plus, répondez « stop » : je ne vous écrirai plus.

Bien à vous,
Alex Exemple`);
ok('texte exact');

assert.strictEqual(nb(m.corps, 'SeLoger'), 1);
assert(!/politique|confidentialite/i.test(m.corps));
assert(mail({}, { agentReseau: '' }).corps.includes('Je suis Alex Exemple, conseiller immobilier.'));
const avl = mail({ source_portail: 'avendrealouer' }).corps;
assert.strictEqual(nb(avl, 'A Vendre A Louer'), 1);
assert(!/\[|\]/.test(avl));
assert(mail({ source_portail: 'autre' }).erreur && mail({ source_portail: null }).erreur);
// les cinq écritures présentes en base
for (const [ecrit, attendu] of [['Leboncoin', 'Leboncoin'], ['SeLoger', 'SeLoger'], ["Bien'ici", "Bien'ici"],
  ['Figaro Immobilier', 'Figaro Immobilier'], ['AVendreALouer', 'A Vendre A Louer']]) {
  assert.strictEqual(nb(mail({ source_portail: ecrit }).corps, attendu), 1, ecrit);
}
ok('[portail] repris dans la première phrase ; portail inconnu : aucun mail');

assert(mail({ bien_reference: 'Appartement 3 pièces 58 m²', ville: null }).corps.includes(': appartement de 3 pièces, 58 m². Pour'));
ok('bien sans ville');

assert(mail({ bien_reference: 'Maison 4 pièces 65 m² | Appartement 3 pièces 58 m²' }).corps
  .includes(': maison de 4 pièces, 65 m², et appartement de 3 pièces, 58 m², à Villetest.'));
ok('deux biens');

const rech = mail({ bien_reference: 'recherche maison 3 pièces' }).corps;
assert(rech.includes('via SeLoger au sujet de votre recherche immobilière. Pour'));
assert(!rech.includes('à vendre'));
ok('« recherche … »');

const annonce = mail({ bien_reference: 'annonce 1883_069875 · Longjumeau', ville: null, source_portail: 'bienici' }).corps;
assert(annonce.includes(': un bien à Longjumeau.'));
assert(!/1883|069875|annonce/.test(annonce));
assert(mail({ bien_reference: 'annonce 1883_069875', ville: null }).erreur);
ok('référence d’annonce seule : jamais le numéro');

for (const ref of ['Inconnu 100 m² Draveil', 'Local commercial 40 m²', 'Fonds de commerce', '', null]) {
  assert(mail({ bien_reference: ref }).erreur, 'écarté : ' + ref);
}
const force = mail({ bien_reference: 'Inconnu 100 m² Villetest' }, { malgreTout: true }).corps;
assert(force.includes(': un bien à Villetest.') && !/inconnu|100/i.test(force));
ok('« Inconnu », local, fonds de commerce : écartés sauf décision de l’agent');

const sansDate = mail({ dernier_contact_le: null }).corps;
assert(sansDate.includes('Vous m\'avez contacté via SeLoger'));
assert(mail({ dernier_contact_le: '2025-03-02' }).corps.includes('contacté en mars 2025 via'));
ok('date vide : pas de « en [mois] » ; année écrite seulement si différente');

const piege = mail({
  bien_reference: 'Maison 4 pièces 65 m² 250 000 € 91300 réf. AB123 EXCLUSIVITÉ <img src=x>\r\nBcc: pirate@example.test https://mechant.example',
  ville: '<a href="https://mechant.example">Massy</a>'
}).corps;
assert(piege.includes(': maison de 4 pièces, 65 m². Pour'));
assert(!/250|91300|AB123|EXCLU|<|Bcc|pirate|mechant/i.test(piege));
assert(mail({ ville: '91300 MASSY' }).corps.includes('à Massy.'));
ok('texte piégé : seuls le type, les pièces, la surface et une ville propre sont repris');

const tri = (contacts, suivi, formulaires) => R.selectionner(contacts, suivi, formulaires, AUJOURDHUI);
const ids = l => l.map(e => e.contact.id);

let s = tri([fiche({ id: 'd', desinscrit_at: '2026-05-01T00:00:00Z', statut: 'desinscrit' }), fiche({ id: 'e' })]);
assert.deepStrictEqual([ids(s.aEnvoyer), ids(s.retires).sort()], [[], ['d', 'e']]);
ok('désinscrit : retiré, y compris l’autre fiche portant la même adresse');

s = tri([fiche({ id: 'vieux', dernier_contact_le: '2026-01-10' }), fiche({ id: 'recent', email: 'CAMILLE@example.test', dernier_contact_le: '2026-09-01' })]);
assert.deepStrictEqual(ids(s.aEnvoyer), ['recent']);
s = tri([fiche({ id: 'a' }), fiche({ id: 'b' })], [{ acquereur_id: 'b', type_mail: 'relance', envoye_le: '2026-12-20T10:00:00Z' }]);
assert.deepStrictEqual([ids(s.aEnvoyer), ids(s.envoyes)], [[], ['b']]);
assert(/Déjà relancé le 2026-12-20/.test(R.avertissement(s.envoyes[0], d => d.slice(0, 10))));
ok('double envoi à la même adresse impossible');

s = tri([fiche({ id: 'c', statut: 'contacte' }), fiche({ id: 'n', email: 'sam@example.test' })]);
assert(/Déjà contacté/.test(R.avertissement(s.aEnvoyer.find(e => e.contact.id === 'c'))));
assert.strictEqual(R.avertissement(s.aEnvoyer.find(e => e.contact.id === 'n')), '');
ok('« contacte » : avertissement « déjà contacté »');

const exclus = ['perdu', 'signe', 'client', 'formulaire_rempli'].map(st => fiche({ id: st, statut: st, email: st + '@example.test' }))
  .concat(fiche({ id: 'ar', a_retirer: true, email: 'ar@example.test' }), fiche({ id: 'sm', email: null }),
    fiche({ id: 'inj', email: 'a@example.test,pirate@example.test' }), fiche({ id: 'fr', email: 'fr@example.test' }),
    fiche({ id: 'age', email: 'age@example.test', dernier_contact_le: '2023-12-01' }));
s = tri(exclus, [], [{ acquereur_id: 'fr', rempli_at: '2026-12-01T00:00:00Z' }]);
assert.deepStrictEqual(Object.values(s).map(l => l.length), [0, 0, 0, 0]);
ok('exclusions : clos, formulaire rempli, à retirer, sans adresse valide, plus de 3 ans');

s = tri([fiche({ id: 'i', bien_reference: 'Inconnu 100 m² Draveil' }), fiche({ id: 's', email: 's@example.test', dernier_contact_le: null }),
  fiche({ id: 'r', email: 'r@example.test' })]);
assert.deepStrictEqual([ids(s.signales), ids(s.aEnvoyer)], [['i'], ['r', 's']]);
assert.deepStrictEqual(R.blocs(Array(45).fill(0), 50).map(b => b.length), [20, 20, 5]);
ok('signalés à part ; les plus récents d’abord, sans date à la fin ; blocs de 20 au maximum');

(async () => {
  const ecritures = [];
  const client = { from: table => ({
    insert: ligne => { ecritures.push([table, ligne]); return { error: null }; },
    update: () => ({ eq: () => ({ eq: () => ({ error: null }) }) })
  }) };
  await Contacter.noterEnvoi(client, 'agent-invente', fiche(), { acquereur_id: 'f1', type_mail: 'relance' });
  assert.deepStrictEqual(ecritures, [['suivi_contacts', { agent_user_id: 'agent-invente', acquereur_id: 'f1', type_mail: 'relance', envoye_le: ecritures[0][1].envoye_le }]]);
  ok('relance notée dans suivi_contacts avec type_mail = relance');
})().catch(e => { console.error(e); process.exit(1); });

// Numéro de l'agent sous la signature
{
  const M = require('../relance-mail.js');
  const c = { source_portail: 'seloger', bien_reference: 'Maison 4 pièces' };
  const o = { agentNom: 'Ana Test', lien: 'https://x.test/#a' };
  const fin = x => M.composer(c, Object.assign({}, o, x)).corps.split('\n').pop();
  const a = require('assert');
  a.strictEqual(fin({ agentTel: '0685684613' }), '+33 6 85 68 46 13');
  a.strictEqual(fin({ agentTel: '06 85 68 46 13', whatsappSeul: true }), '+33 6 85 68 46 13 (uniquement sur WhatsApp)');
  a.strictEqual(fin({ agentTel: 'www.pirate.fr', whatsappSeul: true }), 'Ana Test');
  a.strictEqual(fin({}), 'Ana Test');
}
