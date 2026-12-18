// « Signé / client » : jamais effacé à 3 ans. Vrai code de l'API (api/acquereur-statut.js) avec une fausse base,
// et vrai code de l'écran (acquereurs-ecran.js) dans jsdom. Personnes inventées uniquement.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const handler = require('../api/acquereur-statut.js');

const RACINE = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(RACINE, 'acquereurs-ecran.js'), 'utf8');
const app = fs.readFileSync(path.join(RACINE, 'app.html'), 'utf8');
let echecs = 0;
const ok = (c, m) => { if (!c) { console.log('FAIL', m); echecs++; } else console.log('ok', m); };
const stable = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };

const AGENT = '00000000-0000-4000-8000-0000000000a1';
const ACQ = '00000000-0000-4000-8000-0000000000b1';
process.env.SUPABASE_SECRET_KEY = 'faux';

function appeler(body, o) {
  o = o || {};
  const rpcs = [];
  handler.__test.setDeps({ base: () => ({
    auth: { getUser: async () => (o.sansUtilisateur ? { data: {}, error: { message: 'x' } } : { data: { user: { id: AGENT } }, error: null }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { subscription_status: o.abo || 'active' }, error: null }) }) }) }),
    rpc: async (fn, a) => { rpcs.push({ fn, a }); return o.rpcErreur ? { data: null, error: { code: 'X' } } : { data: o.resultat || 'ok', error: null }; }
  }) });
  const res = { code: 0, json: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(j) { this.corps = j; return this; }, end() { return this; } };
  const req = { method: 'POST', headers: Object.assign({ origin: 'https://app.privency.fr', authorization: 'Bearer jwt' }, o.entetes), body };
  return handler(req, res).then(() => ({ res, rpcs }));
}

(async () => {
  let r = await appeler({ acquereur_id: ACQ, statut: 'client' });
  ok(r.res.code === 200 && r.rpcs.length === 1 && r.rpcs[0].fn === 'acquereur_marquer', 'agent connecté : la fiche est marquée client');
  ok(r.rpcs[0].a.p_agent === AGENT && r.rpcs[0].a.p_statut === 'client', 'l\'agent vient du jeton de connexion, jamais du corps de la requête');
  r = await appeler({ acquereur_id: ACQ, statut: 'en_suivi', p_agent: 'autre' });
  ok(r.res.code === 200 && r.rpcs[0].a.p_agent === AGENT, 'retrait du marquage accepté, agent imposé par le serveur');
  for (const s of ['desinscrit', 'perdu', 'nouveau', '', undefined]) {
    r = await appeler({ acquereur_id: ACQ, statut: s });
    ok(r.res.code === 400 && r.rpcs.length === 0, 'statut refusé avant la base : ' + s);
  }
  r = await appeler({ acquereur_id: 'pas-un-uuid', statut: 'signe' });
  ok(r.res.code === 400 && r.rpcs.length === 0, 'identifiant invalide refusé');
  r = await appeler({ acquereur_id: ACQ, statut: 'signe' }, { abo: 'inactive' });
  ok(r.res.code === 403 && r.rpcs.length === 0, 'abonnement inactif : lecture seule, rien n\'est modifié');
  r = await appeler({ acquereur_id: ACQ, statut: 'signe' }, { entetes: { authorization: '' } });
  ok(r.res.code === 401 && r.rpcs.length === 0, 'sans connexion : refusé');
  r = await appeler({ acquereur_id: ACQ, statut: 'signe' }, { entetes: { origin: 'https://evil.example.test' } });
  ok(r.res.code === 403 && r.rpcs.length === 0, 'origine inconnue : refusé');
  r = await appeler({ acquereur_id: ACQ, statut: 'signe' }, { resultat: 'introuvable' });
  ok(r.res.code === 404, 'fiche d\'un autre agent ou inconnue : 404');
  r = await appeler({ acquereur_id: ACQ, statut: 'signe' }, { resultat: 'desinscrit' });
  ok(r.res.code === 409 && r.res.corps.code === 'desinscrit', 'personne désinscrite : refusé');
  r = await appeler({ acquereur_id: ACQ, statut: 'en_suivi' }, { resultat: 'invalide' });
  ok(r.res.code === 409, 'retrait sur une fiche non marquée : refusé');
  r = await appeler({ acquereur_id: ACQ, statut: 'signe' }, { rpcErreur: true });
  ok(r.res.code === 500 && !/X/.test(JSON.stringify(r.res.corps)), 'erreur de base : message neutre');

  // ───── écran ─────
  function monter(contact, changerStatut) {
    const dom = new JSDOM('<body><div id="r"></div></body>', { runScripts: 'outside-only', url: 'https://app.privency.fr/' });
    dom.window.eval(js);
    const tables = { acquereurs: [contact], demandes: [], formulaires_acquereur: [] };
    const client = { from(t) { let a = 0, b = 0; const api = { select() { return api; }, eq() { return api; }, order() { return api; }, range(x, y) { a = x; b = y; return api; },
      then(res, rej) { return Promise.resolve({ data: (tables[t] || []).slice(a, b + 1), error: null }).then(res, rej); } }; return api; } };
    const ecran = dom.window.AcquereursEcran.monter({ racine: dom.window.document.getElementById('r'), getClient: () => client, getUserId: async () => AGENT, changerStatut });
    return ecran.ouvrir().then(stable).then(() => ({ dom, d: dom.window.document }));
  }
  const base = { id: ACQ, agent_user_id: AGENT, prenom: 'Camille', nom: 'Test', cree_le: '2026-01-01T10:00:00Z', desinscrit_at: null, statut: 'nouveau' };
  const boutons = d => [...d.querySelectorAll('.acq-copier')].map(b => b.textContent);
  const ouvrirFiche = async d => { d.querySelector('.acq-item').click(); await stable(); };

  const appels = [];
  let { d } = await monter(Object.assign({}, base), async (id, st) => { appels.push([id, st]); });
  await ouvrirFiche(d);
  ok(boutons(d).includes('Marquer comme client') && boutons(d).includes('Marquer comme signé'), 'fiche ordinaire : deux boutons de marquage');
  [...d.querySelectorAll('.acq-copier')].find(b => b.textContent === 'Marquer comme client').click(); await stable();
  ok(appels.length === 1 && appels[0][0] === ACQ && appels[0][1] === 'client', 'clic : demande « client » envoyée pour cette fiche');
  ok(boutons(d).join('|') === 'Retirer le marquage' && /Client/.test(d.body.textContent), 'après succès : statut Client affiché, bouton pour retirer');
  [...d.querySelectorAll('.acq-copier')].find(b => b.textContent === 'Retirer le marquage').click(); await stable();
  ok(appels[1][1] === 'en_suivi' && boutons(d).includes('Marquer comme signé'), 'retrait : retour aux deux boutons');

  ({ d } = await monter(Object.assign({}, base, { statut: 'signe' }), async () => {}));
  await ouvrirFiche(d);
  ok(/Signé/.test(d.body.textContent) && /jamais effacée/.test(d.body.textContent), 'fiche signée : statut visible et mention « jamais effacée »');

  ({ d } = await monter(Object.assign({}, base), async () => { throw new Error('Votre abonnement n\'est plus actif'); }));
  await ouvrirFiche(d);
  d.querySelector('.acq-copier').click(); await stable();
  ok(/abonnement/.test(d.querySelector('.acq-detail') ? d.querySelector('.acq-detail').textContent : d.body.textContent) && boutons(d).length === 2, 'échec : message affiché, boutons de nouveau actifs, statut inchangé');

  ({ d } = await monter(Object.assign({}, base, { desinscrit_at: '2026-02-01T00:00:00Z', statut: 'desinscrit' }), async () => {}));
  await ouvrirFiche(d);
  ok(boutons(d).length === 0, 'personne désinscrite : aucun bouton de marquage');
  ({ d } = await monter(Object.assign({}, base), undefined));
  await ouvrirFiche(d);
  ok(!/Relation/.test(d.body.textContent), 'sans fonction de marquage fournie : bloc absent');

  ok(/changerStatut:\s*_acqChangerStatut/.test(app) && /\/api\/acquereur-statut/.test(app), 'app.html branche l\'écran sur /api/acquereur-statut');
  console.log(echecs ? echecs + ' échec(s)' : 'Tout est bon');
  process.exit(echecs ? 1 : 0);
})().catch(e => { console.log('ERREUR', e && e.stack || e); process.exit(1); });
