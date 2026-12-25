// Écran « Relance » : le VRAI code (relance-ecran.js) dans jsdom, faux client Supabase. Personnes inventées.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const lire = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = lire('app.html');
const AGENT = 'agent-invente';
const ok = t => console.log('ok ' + t);
const stable = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 0)); };

async function monter(tables, opts = {}) {
  const dom = new JSDOM('<body><div id="r"></div></body>', { runScripts: 'outside-only', url: 'https://app.privency.fr/' });
  for (const f of ['contacter-acquereur.js', 'acquereurs-ecran.js', 'relance-mail.js', 'relance-ecran.js']) dom.window.eval(lire(f));
  const ecritures = [], ouverts = [];
  const client = { from(table) {
    const q = { eqs: {}, a: 0, b: 1e9, action: 'select' };
    const api = {
      select() { return api; }, order() { return api; }, range(a, b) { q.a = a; q.b = b; return api; },
      eq(c, v) { q.eqs[c] = v; return api; },
      insert(l) { q.action = 'insert'; ecritures.push([table, l]); return api; },
      update(l) { q.action = 'update'; ecritures.push([table, l]); return api; },
      then(res, rej) {
        let r;
        if (opts.panne === table) r = { data: null, error: { message: 'panne' } };
        else if (q.action === 'update') r = { data: [{ desinscrit_at: '2026-12-24T10:00:00Z' }], error: null };
        else r = { data: (tables[table] || []).filter(x => Object.keys(q.eqs).every(k => x[k] === q.eqs[k])).slice(q.a, q.b + 1), error: null };
        return Promise.resolve(r).then(res, rej);
      }
    };
    return api;
  } };
  const racine = dom.window.document.getElementById('r');
  const ecran = dom.window.RelanceEcran.monter({
    racine, getClient: () => client, getUserId: async () => AGENT,
    getAgent: async () => ({ prenom: 'Alex', nom: 'Exemple' }),
    creerLien: async () => ({ url: 'https://app.privency.fr/formulaire.html#invente' }),
    ouvrirGmail: u => { ouverts.push(u); return true; }, ouvrirUrl: u => ouverts.push(u)
  });
  ecran.ouvrir(); await stable();
  const boutons = t => [...racine.querySelectorAll('button')].filter(b => b.textContent === t);
  const clic = async t => { assert(boutons(t).length, 'bouton « ' + t + ' »'); boutons(t)[0].click(); await stable(); };
  const compteurs = () => [...racine.querySelectorAll('.rel-compteur strong')].map(e => +e.textContent);
  return { racine, ecran, ecritures, ouverts, boutons, clic, compteurs, texte: () => racine.textContent };
}
let n = 0;
const fiche = o => Object.assign({ id: 'f' + String(++n).padStart(3, '0'), agent_user_id: AGENT, prenom: 'Camille', nom: 'Exemple' + n,
  email: 'p' + n + '@example.test', ville: 'Villetest', source_portail: 'SeLoger', bien_reference: 'Maison 4 pièces 65 m²',
  statut: 'nouveau', desinscrit_at: null, a_retirer: false, dernier_contact_le: '2026-03-15' }, o);

(async () => {
  let s = await monter({ acquereurs: Array.from({ length: 45 }, () => fiche()) });
  assert.deepStrictEqual(s.compteurs(), [45, 0, 0, 0]);
  assert.strictEqual(s.racine.querySelectorAll('.rel-ligne').length, 20);
  assert(s.texte().includes('Bloc 1 sur 3'));
  ok('blocs de 20, compteurs');

  // parcours complet d'un envoi
  s = await monter({ acquereurs: [fiche({ email: 'sam@example.test' })] });
  await s.clic('Préparer le mail');
  assert(s.texte().includes('À : sam@example.test') && s.texte().includes('Bien à vous,\nAlex Exemple'));
  assert.strictEqual(s.ouverts.length, 0);
  assert.strictEqual(s.ecritures.length, 0);
  await s.clic('Ouvrir dans Gmail');
  assert(s.ouverts[0].startsWith('https://mail.google.com/mail/?view=cm&fs=1&to=sam%40example.test&su='));
  assert(!/sam(@|%40)/.test(s.racine.innerHTML.replace(/>[^<]*</g, '><')), 'adresse dans aucun attribut');
  await s.clic('Oui, envoyé');
  const [table, ligne] = s.ecritures[0];
  assert.deepStrictEqual([table, ligne.type_mail, ligne.agent_user_id], ['suivi_contacts', 'relance', AGENT]);
  assert.deepStrictEqual(s.compteurs(), [0, 1, 0, 0]);
  assert(s.boutons('Préparer le mail').length === 0 && s.boutons('Écrire à nouveau').length >= 1);
  ok('aperçu, ouverture Gmail, « Mail envoyé ? », date notée');

  // second envoi : toujours un avertissement, même si l'envoi a été noté ailleurs entre-temps
  const tables = { acquereurs: [fiche()], suivi_contacts: [] };
  s = await monter(tables);
  tables.suivi_contacts.push({ agent_user_id: AGENT, acquereur_id: tables.acquereurs[0].id, type_mail: 'relance', envoye_le: '2026-12-23T10:00:00Z' });
  await s.clic('Préparer le mail');
  assert(s.texte().includes('Déjà relancé le 23 décembre 2026'));
  assert(!s.texte().includes('Objet :'));
  await s.clic('Oui, continuer');
  assert(s.texte().includes('Objet :'));
  ok('second envoi : avertissement avant l’aperçu');

  s = await monter({ acquereurs: [fiche({ statut: 'contacte' })] });
  await s.clic('Préparer le mail');
  assert(s.texte().includes('Vérifiez qu’un premier mail n’est pas déjà parti'));
  ok('« contacte » : avertissement « déjà contacté »');

  s = await monter({ acquereurs: [fiche()] });
  await s.clic('Ne plus contacter');
  assert.strictEqual(s.ecritures.length, 0);
  await s.clic('Oui, ne plus contacter');
  assert.strictEqual(s.ecritures[0][1].statut, 'desinscrit');
  assert.deepStrictEqual(s.compteurs(), [0, 0, 1, 0]);
  assert(s.boutons('Préparer le mail').length === 0);
  ok('« Ne plus contacter » : confirmation puis plus aucun envoi');

  s = await monter({ acquereurs: [fiche({ bien_reference: 'Inconnu 100 m² Villetest' }),
    fiche({ prenom: '<img src=x onerror=alert(1)>', desinscrit_at: null })] });
  assert.deepStrictEqual(s.compteurs(), [1, 0, 0, 1]);
  assert.strictEqual(s.racine.querySelector('img'), null);
  s.racine.querySelectorAll('.rel-compteur')[3].click(); await stable();
  await s.clic('Écrire quand même');
  assert(s.texte().includes('un bien à Villetest.'));
  ok('« À vérifier » à part ; contenu piégé affiché comme du texte');

  for (const panne of ['suivi_contacts', 'formulaires_acquereur', 'acquereurs']) {
    s = await monter({ acquereurs: [fiche()] }, { panne });
    assert(s.texte().includes('Aucun mail n’est proposé') && !s.boutons('Préparer le mail').length, panne);
  }
  ok('chargement incomplet : aucun mail proposé');

  // historique daté, rappels prévus, et mail préparé mais jamais confirmé
  const f1 = fiche(), f2 = fiche();
  s = await monter({ acquereurs: [f1, f2],
    suivi_contacts: [{ agent_user_id: AGENT, acquereur_id: f1.id, type_mail: 'relance', envoye_le: '2026-12-25T10:00:00Z' }],
    formulaires_acquereur: [{ acquereur_id: f2.id, rempli_at: null, cree_le: '2026-12-25T11:00:00Z' }],
    mails_programmes: [{ agent_user_id: AGENT, acquereur_id: f1.id, sequence: 'rappel', etape: 1, statut: 'envoye', envoye_at: '2026-12-29T09:00:00Z' }],
    suivi_auto: [{ agent_user_id: AGENT, actif: true, active_depuis: '2026-12-24T00:00:00Z' }] });
  assert(s.texte().includes('envoi non confirmé'));
  s.racine.querySelectorAll('.rel-compteur')[1].click(); await stable();
  for (const t of ['1er mail envoyé le 25 décembre à', 'Rappel 1 envoyé le 29 décembre à', 'Rappel 2 prévu le', 'Rappel 3 prévu le', 'En attente de sa réponse'])
    assert(s.texte().includes(t), t);
  assert(s.boutons('Il m’a répondu : arrêter les rappels').length === 1);
  s.racine.querySelectorAll('.rel-compteur')[0].click(); await stable();
  await s.clic('Oui, je l’ai envoyé');
  assert.deepStrictEqual([s.ecritures[0][0], s.ecritures[0][1].type_mail, s.ecritures[0][1].acquereur_id], ['suivi_contacts', 'relance', f2.id]);
  ok('historique daté et confirmation rattrapée');

  s.ecran.surSession(null);
  assert(!/Exemple/.test(s.texte()));
  ok('déconnexion : écran vidé');

  assert(/<script src="\/relance-mail\.js"><\/script>\s*<script src="\/relance-ecran\.js">/.test(app));
  assert(/onclick="ouvrirRelance\(\)"/.test(app) && /id="acq-relance" hidden/.test(app));
  assert(!/innerHTML|localStorage|sessionStorage|console\.|fetch\(/.test(lire('relance-ecran.js')));
  ok('branché dans app.html ; ni innerHTML, ni stockage, ni console');
  process.exit(0);
})().catch(e => { console.log('ÉCHEC', e && e.stack || e); process.exit(1); });
