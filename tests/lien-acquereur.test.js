// Lien « Voir ses réponses dans Privency » : adresse de l'e-mail, retour après connexion, ouverture de la fiche.
// Vrai code (api/formulaire.js, login.html, app.html, acquereurs-ecran.js). Personnes inventées uniquement.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { JSDOM } = require('jsdom');

const RACINE = path.join(__dirname, '..');
const lire = f => fs.readFileSync(path.join(RACINE, f), 'utf8').replace(/\r\n/g, '\n');
const { lienApp, mailAgent } = require('../api/formulaire.js').__test;

let echecs = 0;
const ok = (c, m) => { if (!c) { console.log('FAIL', m); echecs++; } else console.log('ok', m); };
const stable = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };

const A = 'aaaaaaaa-0000-0000-0000-000000000001';
const B = 'bbbbbbbb-0000-0000-0000-000000000002';
const MIEN = '00000000-0000-4000-8000-000000000001';
const AUTRE = '00000000-0000-4000-8000-000000000002';
const INCONNU = '00000000-0000-4000-8000-000000000099';
const PROD = 'https://app.privency.fr/app.html#acquereurs';

(async () => {
  // ───── adresse mise dans l'e-mail ─────
  const avant = Object.assign({}, process.env);
  const env = o => { delete process.env.VERCEL_ENV; delete process.env.VERCEL_URL; delete process.env.VERCEL_BRANCH_URL; Object.assign(process.env, o); };
  env({});
  ok(lienApp(MIEN) === PROD + '/' + MIEN, 'sans variable Vercel : app.privency.fr');
  env({ VERCEL_ENV: 'production', VERCEL_URL: 'expertimo-abc123.vercel.app', VERCEL_BRANCH_URL: 'expertimo-git-main-x.vercel.app' });
  ok(lienApp(MIEN) === PROD + '/' + MIEN, 'en production (branche main) : app.privency.fr, même si Vercel fournit une adresse .vercel.app');
  ok(!/vercel\.app/.test(mailAgent({ acquereur_id: MIEN, prenom: 'Lea', nom: 'Test', reponses: {} }).html), 'en production : aucune adresse d\'aperçu dans tout l\'e-mail');
  env({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'expertimo-git-essai-x.vercel.app' });
  ok(lienApp(MIEN) === 'https://expertimo-git-essai-x.vercel.app/app.html#acquereurs/' + MIEN, 'sur un aperçu seulement : l\'adresse de l\'aperçu');
  env({ VERCEL_ENV: 'preview', VERCEL_URL: 'evil.example.test' });
  ok(lienApp(MIEN) === PROD + '/' + MIEN, 'adresse d\'aperçu inattendue : app.privency.fr');
  env({});
  ok(lienApp(undefined) === PROD && lienApp('x"><script>') === PROD && lienApp('nom@example.test') === PROD, 'identifiant absent ou non technique : l\'onglet seul');
  Object.assign(process.env, avant);

  // ───── retour après connexion (liste blanche de login.html) ─────
  const source = /function destApresConnexion\(\)[^\n]*/.exec(lire('login.html'))[0];
  const dest = next => vm.runInNewContext(source + '; destApresConnexion()', { window: { location: { search: next == null ? '' : '?next=' + encodeURIComponent(next) } }, URLSearchParams });
  ok(dest('/app.html#acquereurs/' + MIEN) === '/app.html#acquereurs/' + MIEN && dest('/app.html#acquereurs') === '/app.html#acquereurs', 'connexion : retour vers la fiche ou l\'onglet');
  ['https://evil.example.test/app.html#acquereurs', '//evil.example.test#acquereurs', '/app.html#acquereurs/x', '/app.html#acquereurs/' + MIEN + '/x', '/app.html?x=1#acquereurs', 'javascript:alert(1)', null]
    .forEach(x => ok(dest(x) === '/app.html', 'connexion : destination refusée : ' + x));

  // ───── garde de connexion de app.html ─────
  const app = lire('app.html');
  const garde = app.slice(app.indexOf('<script>\n(function () {\n  // Client du compte actif')).split('<script>\n')[1].split('</script>')[0];
  async function passerGarde(hash) {
    const vu = { remplace: null, historique: null };
    const window = { location: { hash, pathname: '/app.html', search: '', replace: u => { vu.remplace = u; } } };
    const client = { auth: { onAuthStateChange() {}, getSession: () => Promise.resolve({ data: { session: null } }) } };
    vm.runInNewContext(garde, { window, document: { addEventListener() {} }, history: { replaceState: (a, b, u) => { vu.historique = u; } },
      PrivencyAuth: { getClient: () => client }, setTimeout: () => 0 });
    await stable();
    vu.cible = window._lienDirect;
    return vu;
  }
  let v = await passerGarde('#acquereurs/' + MIEN);
  ok(v.remplace === '/login.html?next=' + encodeURIComponent('/app.html#acquereurs/' + MIEN), 'pas connecté : connexion, en retenant la fiche demandée');
  ok(v.cible && v.cible.id === MIEN && v.historique === '/app.html', 'l\'identifiant est retenu en mémoire et retiré de la barre d\'adresse');
  v = await passerGarde('');
  ok(v.remplace === '/login.html' && !v.cible, 'sans lien : connexion comme avant');
  ok(/if \(window\._lienDirect\) goToStep\(11\);/.test(app) && /if \(!lienDirect\) goToStep\(6\)/.test(app), 'l\'onglet « Mes acquéreurs » s\'ouvre, même en lecture seule, sans double ouverture');

  // ───── application déjà ouverte : le lien arrive sans rechargement de la page ─────
  const debut = app.indexOf('<script>\n// Lien reçu par e-mail');
  const script = app.slice(debut + 9, app.indexOf('</script>', debut));
  function dejaOuverte() {
    const vu = { onglets: [], historique: null, ecoute: null };
    const window = { _lienDirect: undefined, location: { hash: '', pathname: '/app.html', search: '' }, addEventListener: (n, f) => { if (n === 'hashchange') vu.ecoute = f; } };
    vm.runInNewContext(script, { window, history: { replaceState: (a, b, u) => { vu.historique = u; } }, goToStep: n => vu.onglets.push([n, window._lienDirect && window._lienDirect.id]) });
    vu.aller = hash => { window.location.hash = hash; vu.ecoute(); };
    return vu;
  }
  let o = dejaOuverte();
  o.aller('#acquereurs/' + MIEN);
  ok(o.onglets.length === 1 && o.onglets[0][0] === 11 && o.onglets[0][1] === MIEN && o.historique === '/app.html', 'application déjà ouverte : l\'onglet et la fiche s\'ouvrent');
  o = dejaOuverte();
  o.aller('#acquereurs'); o.aller('#autre'); o.aller('#acquereurs/x');
  ok(o.onglets.length === 1 && o.onglets[0][1] === null, 'application déjà ouverte : « #acquereurs » ouvre l\'onglet, le reste est ignoré');

  // ───── ouverture de la fiche dans l'écran ─────
  const js = lire('acquereurs-ecran.js');
  const contact = (id, agent, nom) => ({ id, agent_user_id: agent, prenom: 'Test', nom, telephone: null, telephone_normalise: null, email: null,
    ville: null, source_portail: null, bien_reference: null, cree_le: '2026-01-01T10:00:00Z', desinscrit_at: null });
  const contacts = [contact(MIEN, A, 'Alpha'), contact(AUTRE, B, 'Secretdautrui')];
  for (let i = 10; i < 70; i++) contacts.push(Object.assign(contact('00000000-0000-4000-8000-0000000001' + i, A, 'Liste' + i), { cree_le: '2026-02-01T10:00:00Z' }));
  async function ouvrir(cible, fuite) {
    const dom = new JSDOM('<body><div id="r"></div></body>', { runScripts: 'outside-only', url: 'https://app.privency.fr/' });
    dom.window.eval(js);
    const journal = [];
    const client = { from(table) {
      const eqs = {};
      const api = { select: () => api, eq: (c, x) => { eqs[c] = x; return api; }, order: () => api,
        range: (a, b) => { journal.push({ table, eqs }); const rows = (table === 'acquereurs' ? contacts : [])
          .filter(r => fuite || Object.keys(eqs).every(k => r[k] === eqs[k])); return Promise.resolve({ data: rows.slice(a, b + 1), error: null }); } };
      return api;
    } };
    const ecran = dom.window.AcquereursEcran.monter({ racine: dom.window.document.getElementById('r'), getClient: () => client, getUserId: async () => A });
    if (cible) ecran.viser(cible);
    await ecran.ouvrir();
    const d = dom.window.document;
    return { d, ecran, journal, titre: () => { const t = d.querySelector('.acq-detail-titre'); return t ? t.textContent : null; } };
  }
  let s = await ouvrir(MIEN);
  ok(/Alpha/.test(s.titre()), 'sa propre fiche s\'ouvre, même loin dans la liste');
  await s.ecran.ouvrir();
  ok(s.titre() === null, 'le lien ne sert qu\'une fois');
  for (const [id, quoi] of [[AUTRE, 'un autre agent'], [INCONNU, 'personne']]) {
    s = await ouvrir(id);
    ok(s.titre() === null && !/Secretdautrui/.test(s.d.body.innerHTML) && s.d.querySelectorAll('.acq-item').length > 0, 'identifiant de ' + quoi + ' : la liste seule, aucune fiche ouverte');
    ok(s.journal.filter(j => j.table === 'acquereurs').every(j => j.eqs.agent_user_id === A && !('id' in j.eqs)), 'identifiant de ' + quoi + ' : lecture limitée à ses contacts, jamais de recherche par identifiant');
  }
  s = await ouvrir(AUTRE, true);
  ok(s.titre() === null && !/Secretdautrui/.test(s.d.body.innerHTML), 'même si la base renvoyait trop de lignes, la fiche d\'autrui n\'est pas affichée');

  // le formulaire renvoie vers la politique de confidentialité, dans un nouvel onglet, sans transmettre son adresse
  const page = lire('formulaire-page.js');
  ok(page.includes("pol.href = '/politique-confidentialite.html#formulaire'; pol.target = '_blank'; pol.rel = 'noopener noreferrer';"), 'formulaire : lien vers la politique de confidentialité');

  // le texte de la politique ne doit pas s'écarter de ce que fait le code
  const politique = lire('politique-confidentialite.html');
  const debutSection = politique.indexOf('<h2 id="formulaire">');
  const section = politique.slice(debutSection, politique.indexOf('<h2>Modification de la politique</h2>'));
  ok(debutSection > 0 && section.length > 500, 'politique : partie « formulaire » présente, à l\'adresse visée par le lien');
  const serveur = lire('api/formulaire.js');
  ok(/limite\('ip:' \+ ip, 40\)/.test(serveur) && /TTL = 10 \* 60 \* 1000/.test(serveur) && section.includes('40 demandes au plus par période de 10 minutes'), 'politique : la limite par adresse IP est celle du code');
  ok(section.split('contact@privency.fr').length === 3 && !section.includes('[ADRESSE'), 'politique : adresse de contact Privency pour l\'effacement et les droits');
  ok(!section.includes('olivier.loison'), 'politique : pas l\'adresse personnelle dans la partie formulaire');

  ok(!politique.includes('Note pour Olivier'), 'politique : aucune note interne sur la page publique');
  ok(section.includes('conservées au maximum 3 ans après le dernier contact avec votre conseiller, puis supprimées'), 'politique : durée de conservation annoncée (effacement automatique : lot SQL 15 à activer)');

  ok(!politique.includes('olivier.loison@'), 'politique : une seule adresse de contact, contact@privency.fr');
  ok(politique.includes('<strong>Resend</strong>') && !politique.includes('les transferts de données sont encadrés'), 'politique : Resend listé, pas d\'affirmation générale sur les transferts');
  ok(section.includes('sauf si vous êtes devenu client') && politique.includes('sauf pour les personnes devenues clientes'), 'politique : exception des clients annoncée aux deux endroits');

  console.log(echecs ? echecs + ' échec(s)' : 'Tout passe.');
  process.exit(echecs ? 1 : 0);
})().catch(e => { console.error('ERREUR', e); process.exit(1); });
