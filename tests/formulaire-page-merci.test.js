// Page du formulaire acquéreur : numéro de l'agent écrit par paires, et pastilles de « Merci » lisibles dans le texte copié.
// Exécute le VRAI formulaire-page.js dans jsdom. Personnes et numéros inventés ; aucun réseau (fetch simulé).
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');

const RACINE = path.join(__dirname, '..');
const lire = f => fs.readFileSync(path.join(RACINE, f), 'utf8');
const questions = lire('formulaire-questions.js'), page = lire('formulaire-page.js'), html = lire('formulaire.html');
const JETON = 'a'.repeat(64);

let echecs = 0;
const ok = (c, m) => { if (!c) { console.log('FAIL', m); echecs++; } else console.log('ok', m); };
const attendre = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };

// ── la fonction partagée
const Q = require('../formulaire-questions.js');
const cas = {
  '0612345678': '06 12 34 56 78', '06 12 34 56 78': '06 12 34 56 78', '06.12.34.56.78': '06 12 34 56 78',
  '+33612345678': '06 12 34 56 78', '+33 6 12 34 56 78': '06 12 34 56 78', '0033612345678': '06 12 34 56 78',
  '': '', '06 12 34': '06 12 34', '+44 20 7946 0958': '+44 20 7946 0958', '012345678901': '012345678901'
};
for (const [entree, attendu] of Object.entries(cas)) ok(Q.telPaires(entree) === attendu, 'telPaires(« ' + entree + ' ») = « ' + attendu + ' »');
ok(Q.telPaires(null) === '' && Q.telPaires(undefined) === '' && Q.telPaires(612345678) === '', 'telPaires : une valeur qui n\'est pas du texte donne du vide, sans erreur');

function ouvrir(reponsesApi, corpsEnvoi) {
  const dom = new JSDOM(html.replace(/<script src[^>]*><\/script>/g, ''), {
    url: 'https://app.privency.fr/formulaire.html#' + JETON, runScripts: 'outside-only', pretendToBeVisual: true
  });
  const w = dom.window;
  w.scrollTo = () => {};
  w.fetch = async (u, o) => {
    const b = JSON.parse(o.body);
    const r = b.action === 'envoyer' ? { status: 200, corps: { ok: true } } : reponsesApi;
    if (b.action === 'envoyer' && corpsEnvoi) corpsEnvoi.push(b);
    return { status: r.status, json: async () => r.corps };
  };
  w.eval(questions); w.eval(page);
  return w;
}

(async () => {
  const agent = { prenom: 'Alex', nom: 'Conseil', reseau: 'Réseau Test', secteur: 'Ville-Test', tel: '0612345678', email: 'alex@example.test', couleur: null, photo: null };

  // ── formulaire ouvert : l'en-tête
  const ouvert = { status: 200, corps: {
    agent, contact: { prenom: 'Camille', nom: 'Exemple', email: 'camille@example.test', telephone: '06 00 00 09 98', ville: '' },
    demande: { portail: 'seloger', reference: 'REF-1', aMessage: false }, consentement: null } };
  const w = ouvrir(ouvert);
  await attendre();
  const d = w.document;
  const lien = d.querySelector('a.tel');
  ok(lien && lien.textContent === '06 12 34 56 78', 'en-tête : le numéro de l\'agent est écrit par paires');
  ok(lien && lien.getAttribute('href') === 'tel:0612345678', 'en-tête : le lien « tel: » garde les chiffres, sans espace');

  // ── remplissage jusqu'à « Merci » : Appartement + Maison cochés, secteur 92, budget
  const envois = [];
  const w2 = ouvrir(ouvert, envois);
  await attendre();
  const d2 = w2.document;
  const choisir = (q, valeur) => {
    const i = [...d2.querySelectorAll('fieldset[data-q="' + q + '"] input')].find(x => x.value === valeur);
    if (i && !i.checked) { i.checked = true; i.dispatchEvent(new w2.Event('change', { bubbles: true })); }
  };
  const saisir = (id, v) => {
    const c = d2.getElementById(id);
    if (c && !c.value) { c.value = v; c.dispatchEvent(new w2.Event('input', { bubbles: true })); }
  };
  for (let n = 0; n < 12 && !d2.querySelector('.thanks'); n++) {
    choisir('proprietaire', 'Non'); choisir('depend_vente', 'Non');
    choisir('type', 'Appartement'); choisir('type', 'Maison');
    saisir('q-secteurs', '92'); saisir('q-budget', '250000');
    const suite = d2.getElementById('suite');
    if (!suite) break;
    suite.click();
    await attendre();
  }
  ok(!!d2.querySelector('.thanks') && envois.length === 1, 'le formulaire va jusqu\'à la page « Merci »');
  const merci = d2.querySelector('.thanks');
  const texte = merci ? merci.textContent : '';
  const pastilles = [...d2.querySelectorAll('.recap span')].map(s => s.textContent);
  ok(pastilles.length >= 2 && pastilles[0] === 'Maison ou Appartement' && pastilles[1] === '92', 'pastilles : « Maison ou Appartement », « 92 » (' + pastilles.join(' | ') + ')');
  ok(/Maison ou Appartement 92 250.000.€/.test(texte) && !/Appartement92/.test(texte), 'texte copié : un espace sépare les pastilles');
  ok(/Appelez-moi : 06 12 34 56 78/.test(texte), '« Merci » : le numéro est écrit par paires');
  const lienMerci = [...d2.querySelectorAll('.thanks a')].find(a => a.getAttribute('href') === 'tel:0612345678');
  ok(!!lienMerci, '« Merci » : le lien « tel: » garde les chiffres');
  ok(/À très vite, Alex$/.test((d2.querySelector('.sign') || {}).textContent || ''), '« Merci » : la signature reste « À très vite, <prénom> »');

  // ── lien expiré : le numéro de l'agent y est aussi par paires
  const perime = ouvrir({ status: 410, corps: { code: 'expire', agent } });
  await attendre();
  ok(/Alex Conseil : 06 12 34 56 78/.test(perime.document.querySelector('.thanks').textContent), 'lien expiré : numéro par paires');

  // ── numéro de l'agent absent ou incomplet : rien n'est inventé
  const sans = ouvrir({ status: 200, corps: Object.assign({}, ouvert.corps, { agent: Object.assign({}, agent, { tel: '' }) }) });
  await attendre();
  ok(!sans.document.querySelector('a.tel'), 'sans numéro : pas de lien de téléphone');
  const court = ouvrir({ status: 200, corps: Object.assign({}, ouvert.corps, { agent: Object.assign({}, agent, { tel: '06 12 34' }) }) });
  await attendre();
  ok(court.document.querySelector('a.tel').textContent === '06 12 34', 'numéro incomplet : affiché tel quel');

  console.log(echecs ? '\n' + echecs + ' échec(s).' : '\nTous les tests passent.');
  process.exit(echecs ? 1 : 0);
})();
