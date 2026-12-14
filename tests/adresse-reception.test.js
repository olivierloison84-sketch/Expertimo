// Bloc « Mon adresse de réception » : exécute le VRAI code (adresse-reception.js, celui chargé par app.html) dans jsdom.
// Données inventées uniquement : adresses en example.test, jetons de lien fictifs. Aucun vrai lien.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');

const RACINE = path.join(__dirname, '..');
const lire = (f) => fs.readFileSync(path.join(RACINE, f), 'utf8');
const jsRec = lire('adresse-reception.js'), jsEcran = lire('acquereurs-ecran.js'), app = lire('app.html');

let echecs = 0;
const ok = (c, m) => { if (!c) { console.log('FAIL', m); echecs++; } else console.log('ok', m); };
const attendre = (ms) => new Promise(r => setTimeout(r, ms));
async function stable() { for (let i = 0; i < 25; i++) await attendre(0); }

const A = 'aaaaaaaa-0000-0000-0000-000000000001';
const B = 'bbbbbbbb-0000-0000-0000-000000000002';
const EXP_GMAIL = 'Équipe Gmail <forwarding-noreply@google.com>';
const LIEN = 'https://mail-settings.google.com/mail/vf-%5BFAKEtoken%5D-abc123';
const LIEN2 = 'https://mail-settings.google.com/mail/vf-%5BAUTREtoken%5D-def456';
const LIEN_ANNUL = 'https://mail-settings.google.com/mail/uf-%5BFAKEtoken%5D-zzz999';
const SUJET_FR = '(Cabinet Exemple) Confirmation de transfert – Recevez les messages de demandeur@example.test';
const SUJET_EN = '(Example Org) Gmail Forwarding Confirmation - Receive Mail from demandeur@example.test';
const CORPS = (lien, extra) => 'CORPS-SECRET-XYZ\ndemandeur@example.test a demandé à transférer ses mails vers cette adresse.\nPour confirmer, cliquez sur le lien : ' + lien +
  '\nPour refuser : ' + LIEN_ANNUL + '\nAide : https://support.google.com/mail/answer/0000\n' + (extra || '');

let seq = 0;
const uuid = () => '00000000-0000-4000-8000-' + String(++seq).padStart(12, '0');
const adr = (agent, a, actif) => ({ id: uuid(), agent_user_id: agent, adresse: a, actif: actif !== false });
const mail = (agent, o) => Object.assign({ id: uuid(), agent_user_id: agent, recu_le: '2026-03-01T10:00:00Z', erreur: null, expediteur: 'x@example.test',
  sujet: 'Sujet', corps_texte: 'corps', corps_html: '<b>HTML-SECRET</b>', message_brut: 'BRUT-SECRET' }, o);
const confirmation = (agent, o) => mail(agent, Object.assign({ erreur: 'confirmation_transfert_gmail', expediteur: EXP_GMAIL, sujet: SUJET_FR, corps_texte: CORPS(LIEN) }, o));

// faux Supabase : eq / like / or / order / limit, projection des colonnes demandées
function fauxClient(tables, opts) {
  opts = opts || {};
  const journal = [];
  return {
    journal,
    from(table) {
      const q = { table, cols: '', eqs: {}, ou: null, like: null, ordre: null, asc: true, limite: null, plage: null };
      const api = {
        select(c) { q.cols = c; return api; },
        eq(c, v) { q.eqs[c] = v; return api; },
        like(c, p) { q.like = [c, p]; return api; },
        or(f) { q.ou = f; return api; },
        order(c, o) { q.ordre = c; q.asc = !(o && o.ascending === false); return api; },
        limit(n) { q.limite = n; return api; },
        range(a, b) { q.plage = [a, b]; return api; },
        then(res, rej) {
          journal.push({ table, cols: q.cols, eqs: Object.assign({}, q.eqs), like: q.like, ou: q.ou, ordre: q.ordre, asc: q.asc, limite: q.limite });
          const p = (async () => {
            if (opts.erreur && opts.erreur(table, q)) return { data: null, error: { message: 'boom' } };
            if (opts.attente) await opts.attente(table, q);
            let rows = (tables[table] || []).filter(r => Object.keys(q.eqs).every(k => r[k] === q.eqs[k]));
            if (q.like) rows = rows.filter(r => String(r[q.like[0]] || '').includes(q.like[1].replace(/%/g, '')));
            if (q.ou) {
              // seule forme utilisée : « colonne vide, ou ne contenant pas le marqueur »
              const m = /^(\w+)\.is\.null,\1\.not\.like\.\*(\w+)\*$/.exec(q.ou);
              if (!m) return { data: null, error: { message: 'filtre inconnu' } };
              rows = rows.filter(r => r[m[1]] == null || !String(r[m[1]]).includes(m[2]));
            }
            if (q.ordre) rows = rows.slice().sort((x, y) => (x[q.ordre] < y[q.ordre] ? -1 : x[q.ordre] > y[q.ordre] ? 1 : 0) * (q.asc ? 1 : -1));
            if (q.plage) rows = rows.slice(q.plage[0], q.plage[1] + 1);
            if (q.limite != null && !opts.ignorerLimite) rows = rows.slice(0, q.limite);
            const cols = q.cols.split(',').map(c => c.trim()).filter(Boolean);
            return { data: rows.map(r => Object.fromEntries(cols.map(c => [c, r[c]]))), error: null };
          })();
          return p.then(res, rej);
        }
      };
      return api;
    }
  };
}

function nouveauDom() {
  const dom = new JSDOM('<body><div id="rec"></div><div id="r"></div></body>', { runScripts: 'outside-only', url: 'https://app.privency.fr/' });
  dom.window.eval(jsRec); dom.window.eval(jsEcran);
  return dom;
}
async function monter(tables, o) {
  o = o || {};
  const dom = nouveauDom(), d = dom.window.document;
  const client = fauxClient(tables, o.client);
  const ouverts = [], signaux = [];
  let uid = o.uid === undefined ? A : o.uid;
  const bloc = dom.window.AdresseReception.monter({
    racine: d.getElementById('rec'), getClient: () => client, getUserId: async () => uid,
    ouvrirFenetre: o.vraiOpen ? undefined : (u => ouverts.push(u)),
    onChangement: v => { signaux.push(v); if (liste) liste.definirReceptionActive(v); }
  });
  const liste = dom.window.AcquereursEcran.monter({ racine: d.getElementById('r'), getClient: () => client, getUserId: async () => uid });
  const api = { dom, d, client, bloc, liste, ouverts, signaux, setUid: v => { uid = v; },
    ouvrir: async () => { bloc.ouvrir(); liste.ouvrir(); await stable(); } };
  if (!o.sansOuvrir) await api.ouvrir();
  return api;
}
const texteDe = (d) => d.getElementById('rec').textContent;
// bloc replié (réception configurée) : ouvre les détails
const deplier = (s) => s.d.querySelector('.acq-rec-details').click();
const attributs = (d) => [...d.querySelectorAll('*')].flatMap(e => [...e.attributes].map(a => a.name + '=' + a.value)).join(' | ');
const contact = (agent, o) => Object.assign({ id: uuid(), agent_user_id: agent, prenom: 'Test', nom: 'Contact', telephone: null, telephone_normalise: null,
  email: null, ville: null, source_portail: null, bien_reference: null, cree_le: '2026-01-01T10:00:00Z', desinscrit_at: null }, o);

(async () => {
  const dom0 = nouveauDom(); const R = dom0.window.AdresseReception;

  // ───── logique pure : expéditeur ─────
  ok(R.expediteurGmailValide(EXP_GMAIL) && R.expediteurGmailValide('forwarding-noreply@google.com') && R.expediteurGmailValide('Forwarding-NoReply@Google.com'), 'expéditeur réel accepté (chevrons, nu, casse)');
  ['"forwarding-noreply@google.com" <evil@example.test>', 'forwarding-noreply@google.com <evil@example.test>', '<forwarding-noreply@google.com> <evil@example.test>',
   'forwarding-noreply@google.com.example.test', 'xforwarding-noreply@google.com', 'forwarding-noreply@google.co', 'Gmail forwarding-noreply@google.com', '', null,
   'forwarding-noreply@google.com, evil@example.test'].forEach(x =>
    ok(!R.expediteurGmailValide(x), 'faux expéditeur refusé : ' + String(x)));

  // ───── logique pure : liens ─────
  [
    'https://evil.example.test/mail/vf-abc', 'https://mail-settings.google.com.example.test/mail/vf-abc', 'https://xmail-settings.google.com/mail/vf-abc',
    'https://evil.mail-settings.google.com/mail/vf-abc', 'http://mail-settings.google.com/mail/vf-abc', 'https://user:pw@mail-settings.google.com/mail/vf-abc',
    'https://mail-settings.google.com@evil.example.test/mail/vf-abc', 'https://mail-settings.google.com:8443/mail/vf-abc', 'https://mail-settings.google.com:443/mail/vf-abc',
    LIEN_ANNUL, 'https://support.google.com/mail/answer/0000', 'javascript:alert(1)', 'https://mail-settings.google.com/mail/vfx', 'https://mail-settings.google.com/other/mail/vf-abc',
    'https://mail-settings.google.com\\@evil.example.test/mail/vf-abc', 'ftp://mail-settings.google.com/mail/vf-abc', '//mail-settings.google.com/mail/vf-abc'
  ].forEach(x => ok(R.lienConfirmationValide(x) === null, 'lien piégé refusé : ' + x));
  ['', '.', ')', '>', ');', '.)'].forEach(fin => ok(R.lienConfirmationValide(LIEN + fin) === LIEN, 'lien suivi de « ' + fin + ' » accepté'));
  ok(R.chercherLien('voir (' + LIEN + ') ou <' + LIEN + '>.').etat === 'ok', 'même lien cité deux fois : un seul lien');
  ok(R.chercherLien('voir <' + LIEN + '>, puis ' + LIEN2 + '.').etat === 'ambigu', 'deux liens vf- différents : ambigu');
  ok(R.chercherLien('rien ' + LIEN_ANNUL).etat === 'aucun', 'seulement /mail/uf- : aucun lien');
  ok(R.chercherLien('x https://evil.example.test/?u=' + LIEN + ' y').etat === 'aucun' && R.chercherLien('http://mail-settings.google.com/mail/vf-a').etat === 'aucun', 'lien imbriqué dans une autre URL ou en http : aucun');

  // ───── logique pure : objet et code ─────
  ok(R.adresseDemandeuse(SUJET_FR) === 'demandeur@example.test', 'objet français avec préfixe entre parenthèses et tiret long');
  ok(R.adresseDemandeuse(SUJET_EN) === 'demandeur@example.test', 'objet anglais');
  ok(R.adresseDemandeuse('Confirmation de transfert - Recevez les messages de a.b@example.test.') === 'a.b@example.test', 'objet sans préfixe, tiret court, point final');
  ok(R.adresseDemandeuse('Bonjour, recevez les messages de a@example.test') === null && R.adresseDemandeuse('Confirmation de transfert') === null && R.adresseDemandeuse(null) === null, 'adresse non extraite : null');
  ok(R.adresseDemandeuse('Confirmation de transfert – Recevez les messages de pas-une-adresse') === null, 'adresse invalide : null');
  ok(R.chercherCode('Votre code de confirmation : 123456') === '123456' && R.chercherCode('Confirmation code: 987654.') === '987654', 'code près du mot « code »');
  ok(R.chercherCode('code 111111 puis code 222222') === null && R.chercherCode('numéro 123456 sans le mot') === null && R.chercherCode('code : 12') === null, 'code ambigu ou absent : rien');
  ok(R.chercherCode('lien ' + LIEN + ' code de confirmation 445566') === '445566', 'les chiffres du lien ne sont pas pris pour un code');

  // ───── compte sans adresse ─────
  {
    const t = { mail_adresses: [adr(A, 'inactive@in.example.test', false), adr(B, 'autre@in.example.test')], mail_bruts: [mail(A, {})], acquereurs: [], demandes: [] };
    const s = await monter(t);
    ok(!s.d.querySelector('.acq-rec') && s.d.getElementById('rec').children.length === 0, 'sans adresse active : aucun bloc');
    ok(s.signaux[s.signaux.length - 1] === false, 'le bloc signale « pas de réception »');
    ok(/La réception automatique n'est pas encore activée sur votre compte\./.test(s.d.getElementById('r').textContent), 'liste vide : message « réception pas encore activée »');
    ok(!s.client.journal.some(j => j.table === 'mail_bruts'), 'sans adresse : mail_bruts n\'est pas interrogé');
    const t2 = Object.assign({}, t, { acquereurs: [contact(A, { prenom: 'Lea', nom: 'Test' })] });
    const s2 = await monter(t2);
    ok(s2.d.querySelectorAll('.acq-item').length === 1 && !s2.d.querySelector('.acq-rec'), 'sans adresse mais avec contacts : la liste reste affichée normalement');
  }

  // ───── avec adresse : affichage, copie, dernier mail ─────
  {
    const t = { mail_adresses: [adr(A, 'b-agent1@in.example.test'), adr(A, 'a-agent2@in.example.test'), adr(A, 'vieille@in.example.test', false), adr(B, 'autre@in.example.test')],
      mail_bruts: [mail(A, { recu_le: '2026-02-01T08:00:00Z' }), mail(A, { recu_le: '2026-03-05T14:30:00Z' }), mail(B, { recu_le: '2027-01-01T00:00:00Z' })], acquereurs: [], demandes: [] };
    const s = await monter(t);
    deplier(s);
    const txt = texteDe(s.d);
    ok(/a-agent2@in\.example\.test/.test(txt) && /b-agent1@in\.example\.test/.test(txt) && !/vieille|autre@/.test(txt), 'toutes les adresses actives de l\'agent, et seulement elles');
    ok(/Dernier mail reçu le 05\/03\/2026/.test(txt), '« Dernier mail reçu le … » : le plus récent de l\'agent seulement');
    // formulaires_acquereur n'a pas de colonne agent : la base filtre par ses règles d'accès.
    ok(s.client.journal.every(j => j.table === 'formulaires_acquereur' || j.eqs.agent_user_id === A), 'toutes les requêtes filtrent sur agent_user_id');
    const jAdr = s.client.journal.find(j => j.table === 'mail_adresses');
    ok(jAdr.eqs.actif === true && jAdr.cols === 'adresse, actif', 'mail_adresses : actif = true, colonnes minimales');
    ok(s.client.journal.filter(j => j.table === 'mail_bruts').every(j => !/corps_html|message_brut|\*/.test(j.cols)), 'corps_html et message_brut ne sont jamais demandés');
    const jDer = s.client.journal.find(j => j.table === 'mail_bruts' && !j.like && !j.ou);
    ok(jDer.cols === 'recu_le' && jDer.limite === 1 && jDer.asc === false, 'dernier mail : recu_le seul, le plus récent');
    const jConf = s.client.journal.find(j => j.like);
    ok(jConf.cols === 'expediteur, sujet, corps_texte, recu_le' && jConf.limite === 30 && /confirmation_transfert_gmail/.test(jConf.like[1]), 'confirmation : 4 colonnes, 30 mails marqués au maximum');
    ok(s.signaux[s.signaux.length - 1] === true, 'le bloc signale « réception active »');

    // copie
    const boutons = [...s.d.querySelectorAll('#rec .acq-rec-adresse .acq-copier')];
    let copie = null;
    Object.defineProperty(s.dom.window.navigator, 'clipboard', { value: { writeText: async v => { copie = v; } }, configurable: true });
    boutons[0].click(); await stable();
    ok(copie === 'a-agent2@in.example.test' && /Copié/.test(boutons[0].textContent), 'bouton Copier : adresse copiée');
    Object.defineProperty(s.dom.window.navigator, 'clipboard', { value: { writeText: async () => { throw new Error('refusé'); } }, configurable: true });
    s.d.execCommand = () => true;
    boutons[1].click(); await stable();
    ok(/Copié/.test(boutons[1].textContent) && !s.d.querySelector('textarea'), 'presse-papiers refusé : repli par commande de copie, zone temporaire retirée');
    s.d.execCommand = () => false;
    boutons[1].click(); await stable();
    ok(/Copie impossible/.test(boutons[1].textContent), 'repli impossible : message de copie manuelle');
    const filtre = [...s.d.querySelectorAll('.acq-rec-aide .acq-copier')][0];
    Object.defineProperty(s.dom.window.navigator, 'clipboard', { value: { writeText: async v => { copie = v; } }, configurable: true });
    filtre.click(); await stable();
    ok(copie === 'messagerie.leboncoin.fr OR lead.seloger.com OR bienici.com OR immobilier.lefigaro.fr OR site.avendrealouer.fr', 'texte du filtre copié, domaines séparés par OR, sans has:');
    const aide = s.d.querySelector('details.acq-rec-aide');
    ok(aide && !aide.hasAttribute('open') && /Transfert et POP\/IMAP/.test(aide.textContent) && /Ajouter une adresse de transfert/.test(aide.textContent) && /Transférer à/.test(aide.textContent), 'mode d\'emploi replié avec les étapes Gmail');
    ok(/N'activez PAS le transfert de tous vos mails/.test(aide.textContent), 'avertissement : ne pas transférer tous les mails');

    const vide = await monter({ mail_adresses: [adr(A, 'solo@in.example.test')], mail_bruts: [], acquereurs: [], demandes: [] });
    ok(/Aucun mail reçu pour le moment/.test(texteDe(vide.d)) && !/Confirmation de transfert Gmail/.test(texteDe(vide.d)), 'aucun mail : message dédié, pas de confirmation');
  }

  // ───── confirmation Gmail ─────
  {
    const base = (mails) => ({ mail_adresses: [adr(A, 'solo@in.example.test')], mail_bruts: mails, acquereurs: [], demandes: [] });
    const verifierSansLien = (s, msg) => {
      const tout = s.d.documentElement.outerHTML + attributs(s.d);
      ok(!/mail-settings|vf-|FAKEtoken|AUTREtoken|abc123|def456|uf-|support\.google/.test(tout) && !/CORPS-SECRET|HTML-SECRET|BRUT-SECRET/.test(tout), msg);
    };
    // cas nominal
    let s = await monter(base([confirmation(A, { corps_texte: CORPS(LIEN, 'Votre code de confirmation : 314159') })]));
    ok(/demandeur@example\.test/.test(texteDe(s.d)) && /Confirmez uniquement si cette adresse est la vôtre\./.test(texteDe(s.d)), 'adresse demandeuse et avertissement affichés');
    ok(/Reçue le 01\/03\/2026/.test(texteDe(s.d)), 'date de la confirmation affichée');
    const bo = s.d.querySelector('.acq-ouvrir-confirmation');
    ok(!!bo && bo.tagName === 'BUTTON', 'bouton d\'ouverture présent');
    bo.click();
    ok(s.ouverts.length === 1 && s.ouverts[0] === LIEN, 'au clic : le bon lien est ouvert depuis une variable');
    verifierSansLien(s, 'le lien n\'apparaît ni en texte ni en attribut, et le corps n\'est pas affiché');
    ok(/314159/.test(texteDe(s.d)) && [...s.d.querySelectorAll('.acq-rec-code .acq-copier')].length === 1, 'code non ambigu affiché avec « Copier »');
    ok(!/demandeur@example\.test|314159|solo@in\.example\.test/.test(attributs(s.d)), 'adresses et code en texte seulement, jamais dans un attribut');
    // vrai window.open : noopener, retour null non interprété comme un blocage
    s = await monter(base([confirmation(A, {})]), { vraiOpen: true });
    const appels = [];
    s.dom.window.open = (...a) => { appels.push(a); return null; };
    s.d.querySelector('.acq-ouvrir-confirmation').click(); await stable();
    ok(appels.length === 1 && appels[0][0] === LIEN && appels[0][1] === '_blank' && appels[0][2] === 'noopener,noreferrer', 'window.open avec _blank et noopener,noreferrer');
    ok(!/popup|fenêtre|Impossible d.ouvrir|navigateur/i.test(texteDe(s.d)) && !/Copie impossible/.test(texteDe(s.d)), "window.open → null n'est pas interprété comme un blocage");
    // sans code
    s = await monter(base([confirmation(A, {})]));
    ok(!s.d.querySelector('.acq-rec-code'), 'pas de code : rien d\'affiché');
    s = await monter(base([confirmation(A, { corps_texte: CORPS(LIEN, 'code 111111 et code 222222') })]));
    ok(!s.d.querySelector('.acq-rec-code'), 'codes ambigus : rien d\'affiché');
    // objet anglais
    s = await monter(base([confirmation(A, { sujet: SUJET_EN })]));
    ok(!!s.d.querySelector('.acq-ouvrir-confirmation') && /demandeur@example\.test/.test(texteDe(s.d)), 'objet anglais géré');
    // faux expéditeurs
    for (const faux of ['"forwarding-noreply@google.com" <evil@example.test>', 'evil@example.test', 'forwarding-noreply@google.com.example.test']) {
      s = await monter(base([confirmation(A, { expediteur: faux })]));
      ok(!s.d.querySelector('.acq-ouvrir-confirmation') && /expéditeur n'a pas pu être vérifié/.test(texteDe(s.d)), 'faux expéditeur ignoré : ' + faux);
      verifierSansLien(s, 'faux expéditeur : aucun lien dans le DOM');
    }
    // faux expéditeur plus récent, vrai plus ancien : le vrai est choisi
    s = await monter(base([confirmation(A, { expediteur: 'evil@example.test', recu_le: '2026-03-09T10:00:00Z', corps_texte: CORPS(LIEN2) }), confirmation(A, { recu_le: '2026-03-02T10:00:00Z' })]));
    s.d.querySelector('.acq-ouvrir-confirmation').click();
    ok(s.ouverts[0] === LIEN, 'le plus récent mail à l\'expéditeur vérifié est retenu');
    // liens piégés dans un mail d'expéditeur valide
    for (const piege of ['https://evil.example.test/mail/vf-abc', 'https://mail-settings.google.com.example.test/mail/vf-abc', 'http://mail-settings.google.com/mail/vf-abc',
      'https://user@mail-settings.google.com/mail/vf-abc', 'https://mail-settings.google.com:444/mail/vf-abc', LIEN_ANNUL, 'javascript:alert(1)']) {
      s = await monter(base([confirmation(A, { corps_texte: 'Voir ' + piege })]));
      ok(!s.d.querySelector('.acq-ouvrir-confirmation') && /Aucun lien de confirmation fiable/.test(texteDe(s.d)), 'lien piégé : aucun bouton (' + piege + ')');
    }
    s = await monter(base([confirmation(A, { corps_texte: CORPS(LIEN) + '\n' + LIEN2 })]));
    ok(!s.d.querySelector('.acq-ouvrir-confirmation') && /plusieurs liens de confirmation différents/.test(texteDe(s.d)), 'plusieurs liens vf- différents : pas de bouton, expliqué');
    s = await monter(base([confirmation(A, { corps_texte: '(' + LIEN + ').' })]));
    ok(!!s.d.querySelector('.acq-ouvrir-confirmation'), 'lien entre parenthèses suivi d\'un point : accepté');
    s = await monter(base([confirmation(A, { sujet: 'Confirmation de transfert' })]));
    ok(!s.d.querySelector('.acq-ouvrir-confirmation') && /n'a pas pu être lue/.test(texteDe(s.d)), 'adresse non extraite : dit, pas de bouton');
    verifierSansLien(s, 'adresse non extraite : aucun lien dans le DOM');
    // borne à 30 mails marqués (le client ignore la limite)
    const beaucoup = [];
    for (let i = 0; i < 40; i++) beaucoup.push(confirmation(A, { expediteur: 'evil@example.test', recu_le: new Date(Date.UTC(2026, 4, 1) + i * 60000).toISOString() }));
    beaucoup.push(confirmation(A, { recu_le: '2026-01-01T00:00:00Z' }));   // le vrai, le plus ancien : au-delà de 30
    s = await monter(base(beaucoup), { client: { ignorerLimite: true } });
    ok(!s.d.querySelector('.acq-ouvrir-confirmation'), 'au plus 30 mails marqués examinés (le 41e n\'est pas lu)');
    // mails non marqués jamais utilisés
    s = await monter(base([mail(A, { expediteur: EXP_GMAIL, sujet: SUJET_FR, corps_texte: CORPS(LIEN), erreur: null })]));
    ok(!s.d.querySelector('.acq-ouvrir-confirmation'), 'un mail non marqué n\'est pas une confirmation');
  }

  // ───── réception configurée : bloc replié ─────
  {
    const base = (mails) => ({ mail_adresses: [adr(A, 'solo@in.example.test')], mail_bruts: mails, acquereurs: [], demandes: [] });
    const entier = (s) => !s.d.querySelector('.acq-rec-details') && !/Réception configurée/.test(texteDe(s.d)) && /solo@in/.test(texteDe(s.d)) && !!s.d.querySelector('details.acq-rec-aide');
    let s = await monter(base([]));
    ok(entier(s), 'aucun mail : bloc entier');
    s = await monter(base([confirmation(A, {})]));
    ok(entier(s) && !!s.d.querySelector('.acq-ouvrir-confirmation'), 'seulement la demande de confirmation : bloc entier, bouton proposé');
    s = await monter(base([confirmation(A, {}), mail(B, {})]));
    ok(entier(s), 'le mail d\'un autre agent ne compte pas');
    s = await monter(base([confirmation(A, { corps_texte: CORPS(LIEN, 'code de confirmation 314159') }), mail(A, {})]));
    let b = s.d.querySelector('.acq-rec-details');
    ok(/Réception configurée/.test(texteDe(s.d)) && !!b && b.textContent === 'Afficher les détails' && b.getAttribute('aria-expanded') === 'false', 'un mail après la confirmation : une ligne « Réception configurée » et son bouton');
    ok(!/solo@in|314159|Dernier mail|demandeur/.test(texteDe(s.d)) && !s.d.querySelector('.acq-ouvrir-confirmation') && !s.d.querySelector('details.acq-rec-aide'), 'replié : rien d\'autre à l\'écran');
    b.click();
    b = s.d.querySelector('.acq-rec-details');
    ok(b.textContent === 'Masquer les détails' && b.getAttribute('aria-expanded') === 'true', 'déplié : le bouton permet de masquer');
    ok(/solo@in/.test(texteDe(s.d)) && /314159/.test(texteDe(s.d)) && /demandeur@example\.test/.test(texteDe(s.d)) && /Dernier mail reçu/.test(texteDe(s.d)) && !!s.d.querySelector('details.acq-rec-aide'), 'détails : adresse, dernier mail, confirmation, code et mode d\'emploi, rien de supprimé');
    ok(!s.d.querySelector('.acq-ouvrir-confirmation') && !/Aucun lien de confirmation|plusieurs liens/.test(texteDe(s.d)) && !/mail-settings|vf-/.test(s.d.documentElement.outerHTML), 'confirmation faite : plus de bouton « Ouvrir la confirmation Gmail »');
    b.click();
    ok(!/solo@in/.test(texteDe(s.d)), 'on peut replier de nouveau');
    deplier(s); await s.ouvrir();
    ok(!/solo@in/.test(texteDe(s.d)) && !!s.d.querySelector('.acq-rec-details'), 'à la réouverture de l\'onglet : replié');
    s = await monter(base([mail(A, {})]));
    ok(/Réception configurée/.test(texteDe(s.d)), 'un premier mail reçu, sans confirmation : replié');
    s = await monter(base([mail(A, { erreur: 'insertion_refusee_23505' })]));
    ok(/Réception configurée/.test(texteDe(s.d)), 'un mail reçu avec une autre remarque compte');
    const sc = await monter(base([mail(A, {})]), { client: { erreur: (tb, q) => tb === 'mail_bruts' && !!q.ou } });
    ok(!!sc.d.querySelector('#rec .acq-erreur') && !/Réception configurée/.test(texteDe(sc.d)), 'vérification impossible : erreur, jamais « configurée »');
  }

  // ───── échec de chargement ─────
  {
    let casse = true;
    const t = { mail_adresses: [adr(A, 'solo@in.example.test')], mail_bruts: [mail(A, {})], acquereurs: [contact(A, { prenom: 'Lea', nom: 'Test' })], demandes: [] };
    const s = await monter(t, { client: { erreur: (tb, q) => casse && tb === 'mail_bruts' && !q.like } });
    ok(!!s.d.querySelector('#rec .acq-erreur') && !!s.d.querySelector('.acq-rec-reessayer'), 'échec du bloc : message propre et « Réessayer »');
    ok(!/Aucun mail reçu|solo@in/.test(texteDe(s.d)), 'échec : jamais présenté comme « aucun mail » ni adresse partielle');
    ok(s.d.querySelectorAll('.acq-item').length === 1, 'l\'échec du bloc ne bloque pas la liste');
    ok(!/La réception automatique n'est pas encore activée/.test(s.d.getElementById('r').textContent), 'échec : la liste ne prétend pas que la réception est désactivée');
    casse = false;
    s.d.querySelector('.acq-rec-reessayer').click(); await stable();
    deplier(s);
    ok(!s.d.querySelector('#rec .acq-erreur') && /solo@in\.example\.test/.test(texteDe(s.d)), 'Réessayer recharge le bloc');
    const s2 = await monter(t, { client: { erreur: (tb) => tb === 'mail_adresses' } });
    ok(!!s2.d.querySelector('#rec .acq-erreur') && s2.d.querySelectorAll('.acq-item').length === 1, 'échec sur les adresses : erreur du bloc, liste intacte');
    const s3 = await monter(t, { uid: null });
    ok(!!s3.d.querySelector('#rec .acq-erreur'), 'pas de session : erreur, pas de bloc');
  }

  // ───── changement de compte, réponses tardives, rechargement ─────
  {
    const t = { mail_adresses: [adr(A, 'alice@in.example.test'), adr(B, 'bruno@in.example.test')], mail_bruts: [confirmation(A, {}), mail(B, { recu_le: '2026-06-06T06:00:00Z' })], acquereurs: [], demandes: [] };
    const s = await monter(t);
    ok(/alice@in/.test(texteDe(s.d)) && !!s.d.querySelector('.acq-ouvrir-confirmation'), 'compte A : son bloc');
    s.bloc.surSession(B);
    ok(texteDe(s.d) === '' && s.bloc.enMemoire() === 0 && !/alice|demandeur/.test(s.d.documentElement.outerHTML), 'changement de compte : plus rien de A à l\'écran ni en mémoire');
    s.setUid(B); await s.ouvrir();
    deplier(s);
    ok(/bruno@in/.test(texteDe(s.d)) && !/alice|demandeur@/.test(texteDe(s.d)), 'compte B : uniquement ses données');
    s.bloc.surSession(null);
    ok(texteDe(s.d) === '' && s.bloc.enMemoire() === 0, 'déconnexion : bloc vidé');
    // réponse tardive
    let libere; const porte = new Promise(r => { libere = r; });
    const tard = await monter(t, { sansOuvrir: true, client: { attente: () => porte } });
    const enVol = tard.bloc.ouvrir(); await stable();
    tard.bloc.surSession(B);
    libere(); await enVol; await stable();
    ok(texteDe(tard.d) === '' && tard.bloc.enMemoire() === 0, 'réponse tardive de A ignorée après un changement de compte');
    // rechargement à chaque ouverture
    const n1 = s.client.journal.filter(j => j.table === 'mail_adresses').length;
    await s.ouvrir();
    ok(s.client.journal.filter(j => j.table === 'mail_adresses').length === n1 + 1, 'rechargé à chaque ouverture');
    // même compte : la liste reste
    s.bloc.surSession(B);
    ok(s.bloc.enMemoire() > 0, 'même compte : le bloc reste');
  }

  // ───── aucune coordonnée dans le DOM (liste + bloc) ─────
  {
    const cs = [contact(A, { prenom: 'Camille', nom: 'Test', email: 'camille.test@example.test', telephone: '06 12 34 56 78', telephone_normalise: '+33612345678' })];
    const s = await monter({ mail_adresses: [adr(A, 'solo@in.example.test')], mail_bruts: [confirmation(A, { corps_texte: CORPS(LIEN, 'code de confirmation 271828') })], acquereurs: cs, demandes: [] });
    s.d.querySelector('.acq-item').click(); await stable();
    const attrs = attributs(s.d), html = s.d.documentElement.outerHTML;
    ok(!/camille\.test|33612345678|0612345678|06 12 34 56 78|solo@in|demandeur@example|271828|tel:|mailto:|mail-settings|vf-/.test(attrs), 'aucune coordonnée, adresse, code ni lien dans un attribut');
    ok(!/mail-settings|vf-%5B|FAKEtoken/.test(html), 'le lien n\'apparaît nulle part dans le DOM');
    ok(!s.d.querySelector('a[href]') && !s.d.querySelector('[href]'), 'aucun attribut href dans l\'écran');
  }

  // ───── câblage app.html et règles de code ─────
  {
    const page = app.slice(app.indexOf('<div class="page" id="page-11"'));
    const bloc = page.slice(0, page.indexOf('<div class="toast"'));
    ok(/data-clarity-mask="true"/.test(bloc.slice(0, 80)) && bloc.indexOf('id="acq-reception"') > 0 && bloc.indexOf('id="acq-reception"') < bloc.indexOf('id="acq-racine"'), '#acq-reception est dans #page-11 (masqué Clarity), au-dessus de la liste');
    ok(/<script src="\/adresse-reception\.js"><\/script>/.test(app), 'module chargé par app.html');
    const script = app.slice(app.indexOf('Écran « Mes acquéreurs » : montage'), app.indexOf('<script src="/aide-flottante.js">'));
    const ecoute = script.slice(script.indexOf('onAuthStateChange(function'));
    ok(/_acqReception\.surSession/.test(ecoute) && !/\.from\(|getSession|await|fetch|\.rpc\(/.test(ecoute), 'écoute de session : synchrone, aucun appel Supabase, vide aussi le bloc');
    const ligne = app.slice(app.indexOf('Signal principal : onAuthStateChange'), app.indexOf('Fallback : getSession()'));
    ok(!/acq|Reception/i.test(ligne), 'le contrôle de connexion existant n\'est pas modifié');
    ok(/var pret = r \? r\.ouvrir\(\) : null;/.test(script) && /else if \(e\) e\.ouvrir\(\);/.test(script), 'bloc et liste rechargés à chaque ouverture de l\'onglet');
    ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(jsRec), 'bloc : aucun innerHTML ni équivalent');
    ok(!/localStorage|sessionStorage|console\.|history\.|location\.|caches|indexedDB|document\.cookie|sendBeacon|fetch\(|XMLHttpRequest|clarity/i.test(jsRec), 'bloc : ni stockage, ni console, ni URL, ni cache, ni réseau direct, ni Clarity');
    ok(!/\.(insert|update|delete|upsert|rpc)\(/.test(jsRec), 'bloc : lecture seule');
    ok(!/setAttribute\('(href|src|action|formaction|data-lien)'/.test(jsRec) && !/\.href\s*=/.test(jsRec) && (jsRec.match(/\.open\(/g) || []).length === 1, 'bloc : aucun attribut href/src, une seule ouverture (window.open)');
    ok(!/\.body\b|document\./.test(jsRec.replace(/doc\./g, '')), 'bloc : n\'écrit que dans sa racine');
    const attrs = [...jsRec.matchAll(/setAttribute\('([^']+)'/g)].map(m => m[1]);
    ok(attrs.every(a => ['role', 'readonly', 'data-libelle', 'aria-expanded'].includes(a)), 'bloc : seuls role / readonly / data-libelle / aria-expanded sont posés en attribut (' + [...new Set(attrs)].join(', ') + ')');
    ok(!/innerHTML/.test(jsEcran) && !/setAttribute\('href'/.test(jsEcran), 'liste : toujours aucun innerHTML ni href');
  }

  console.log(echecs ? '\n' + echecs + ' ÉCHEC(S)' : '\nTous les tests passent.');
  process.exit(echecs ? 1 : 0);
})().catch(e => { console.log('ERREUR', e && e.stack || e); process.exit(1); });
