// Bouton « Contacter » : exécute le VRAI écran (acquereurs-ecran.js + contacter-acquereur.js) dans jsdom.
// Personnes inventées uniquement (example.test). Aucun réseau : les ouvertures de messagerie sont interceptées.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');

const RACINE = path.join(__dirname, '..');
const lire = f => fs.readFileSync(path.join(RACINE, f), 'utf8');
const sources = ['formulaire-questions.js', 'contacter-acquereur.js', 'acquereurs-ecran.js'].map(lire);
const app = lire('app.html');

let echecs = 0;
const ok = (c, m) => { if (!c) { console.log('FAIL', m); echecs++; } else console.log('ok', m); };
const stable = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };

const A = 'aaaaaaaa-0000-0000-0000-000000000001';
let seq = 0;
const contact = o => Object.assign({ id: 'c' + (++seq), agent_user_id: A, prenom: 'Camille', nom: 'Exemple', telephone: '06 00 00 00 02',
  telephone_normalise: null, email: 'camille@example.test', ville: null, source_portail: 'seloger', bien_reference: 'REF-1234',
  cree_le: '2026-12-01T10:00:00Z', statut: 'nouveau', consentement_at: null, desinscrit_at: null }, o);
const LIEN = 'https://app.privency.fr/formulaire.html#' + 'a'.repeat(64);

function fauxClient(tables, journal, opts) {
  return {
    from(table) {
      const q = { table, eqs: {}, a: 0, action: 'lire', valeurs: null };
      const api = {
        select() { return api; },
        eq(c, v) { q.eqs[c] = v; return api; },
        order() { return api; },
        range(a) { q.a = a; return api; },
        insert(v) { q.action = 'insert'; q.valeurs = v; return api; },
        update(v) { q.action = 'update'; q.valeurs = v; return api; },
        then(res, rej) {
          let r;
          if (q.action === 'lire') r = { data: (tables[table] || []).slice(q.a), error: null };
          else {
            journal.push(q);
            r = opts.panne && opts.panne(q) ? { data: null, error: { message: 'x' } }
              : { data: q.action === 'update' ? [{ desinscrit_at: '2026-12-11T10:00:00Z' }] : null, error: null };
          }
          return Promise.resolve(r).then(res, rej);
        }
      };
      return api;
    }
  };
}

async function ouvrir(c, opts = {}) {
  const dom = new JSDOM('<body><div id="r"></div></body>', { runScripts: 'outside-only', url: 'https://app.privency.fr/' });
  sources.forEach(s => dom.window.eval(s));
  const ecritures = [], gmail = [], urls = [], liens = [];
  const client = fauxClient({ acquereurs: [c], demandes: opts.demandes || [], suivi_contacts: opts.suivi || [], formulaires_acquereur: [] }, ecritures, opts);
  const ecran = dom.window.AcquereursEcran.monter({
    racine: dom.window.document.getElementById('r'), getClient: () => client, getUserId: async () => A,
    creerLien: async id => { liens.push(id); if (opts.erreurLien) throw new Error(opts.erreurLien); return { url: LIEN }; },
    getAgent: async () => opts.agent || { prenom: 'Alex', nom: 'Conseil', tel: '0600000001', reseau: 'Réseau Test' },
    ouvrirGmail: u => { gmail.push(u); return opts.gmailBloque ? false : true; },
    ouvrirUrl: u => urls.push(u)
  });
  await ecran.ouvrir(); await stable();
  const d = dom.window.document;
  d.querySelector('.acq-item').click(); await stable();
  const zone = () => d.querySelector('.acq-contacter');
  const cliquer = async libelle => {
    const b = [...zone().querySelectorAll('button')].find(x => x.textContent === libelle);
    if (!b) throw new Error('bouton absent : ' + libelle + ' | ' + zone().textContent);
    b.click(); await stable();
  };
  const saisir = (type, v) => { const i = zone().querySelector('input[type="' + type + '"]'); i.value = v; i.dispatchEvent(new dom.window.Event('input')); };
  return { dom, d, ecran, zone, cliquer, saisir, ecritures, gmail, urls, liens, texte: () => zone().textContent };
}
const mailDe = u => { const p = new URL(u).searchParams; return { a: p.get('to'), objet: p.get('su'), corps: p.get('body') }; };

(async () => {
  // ───── les trois mails, mot pour mot (parcours du 10/12/2026) ─────
  {
    const s = await ouvrir(contact());
    await s.cliquer('Contacter');
    ok(/Avez-vous pu le joindre au téléphone \?/.test(s.texte()), 'première question');
    await s.cliquer('Oui');
    ok(/Une visite est-elle fixée \?/.test(s.texte()), 'joint : question sur la visite');
    await s.cliquer('Oui');
    ok(/Envoyer le formulaire \?/.test(s.texte()), 'puis « Envoyer le formulaire ? »');
    s.saisir('date', '2026-12-15'); s.saisir('time', '14:30');
    await s.cliquer('Oui, préparer le mail');
    ok(s.gmail.length === 0 && s.urls.length === 0, 'rien ne s\'ouvre sans clic de l\'agent');
    ok(!s.d.body.innerHTML.includes('mail.google.com') && !s.d.body.innerHTML.includes('mailto:') && ![...s.d.querySelectorAll('*')].some(e => [...e.attributes].some(a => a.value.includes('camille@'))),
      'aucune coordonnée de l\'acquéreur dans les attributs de la page');
    await s.cliquer('Ouvrir dans Gmail');
    const m = mailDe(s.gmail[0]);
    ok(s.gmail[0].startsWith('https://mail.google.com/mail/?view=cm&fs=1&'), 'ouverture dans Gmail');
    ok(m.a === 'camille@example.test' && m.objet === 'Pour préparer notre visite', 'mail A : destinataire et objet');
    ok(m.corps === ['Bonjour Camille,',
      'Merci pour notre échange. Notre visite est prévue le mardi 15 décembre à 14h30 pour le bien vu sur SeLoger (réf. REF-1234).',
      'Pour la préparer et mieux comprendre vos besoins, pouvez-vous remplir ce formulaire ? Il prend quelques minutes : ' + LIEN,
      'À la fin, vous choisissez si vous souhaitez recevoir mes prochains messages.',
      'À bientôt,', 'Alex Conseil', 'Conseiller Réseau Test', '06 00 00 00 01'].join('\n'), 'mail A à l\'identique');
    ok(/Mail envoyé \?/.test(s.texte()) && s.ecritures.length === 0, '« Mail envoyé ? » : rien n\'est noté avant la réponse');
    await s.cliquer('Oui, envoyé');
    const e = s.ecritures[0];
    ok(e.table === 'suivi_contacts' && e.valeurs.type_mail === 'A' && e.valeurs.joint_au_telephone === true && e.valeurs.visite_fixee === true
      && e.valeurs.visite_date === '2026-12-15' && e.valeurs.visite_heure === '14:30' && e.valeurs.agent_user_id === A, 'appel, visite et mail notés');
    ok(s.ecritures[1].table === 'acquereurs' && s.ecritures[1].valeurs.statut === 'contacte', 'le contact passe en « contacté »');
    ok(/Vos envois \(1\)/.test(s.d.body.textContent) && /C’est noté/.test(s.texte()), 'l\'envoi apparaît sur la fiche');
    await s.cliquer('Contacter');
    ok(/Vous lui avez déjà envoyé un mail « visite »/.test(s.texte()), 'avertissement avant un second envoi');
    await s.cliquer('Annuler');
    ok(s.ecritures.length === 2, 'annuler n\'écrit rien');
  }
  {
    const s = await ouvrir(contact());
    for (const b of ['Contacter', 'Oui', 'Non', 'Oui, préparer le mail', 'Ouvrir dans Gmail']) await s.cliquer(b);
    const m = mailDe(s.gmail[0]);
    ok(m.objet === 'Votre projet immobilier' && m.corps === ['Bonjour Camille,',
      'Merci pour notre échange au sujet du bien vu sur SeLoger (réf. REF-1234).',
      'Ce formulaire me servira à mieux comprendre vos besoins, vos envies et votre projet, pour vous proposer des biens qui vous correspondent : ' + LIEN,
      'À la fin, vous choisissez si vous souhaitez recevoir mes prochains messages.',
      'À bientôt,', 'Alex Conseil', 'Conseiller Réseau Test', '06 00 00 00 01'].join('\n'), 'mail B à l\'identique (joint, pas de visite)');
    await s.cliquer('Non');
    ok(s.ecritures.length === 0, '« Mail envoyé ? Non » : rien n\'est noté');
  }
  {
    const s = await ouvrir(contact(), { gmailBloque: true });
    for (const b of ['Contacter', 'Non', 'Ouvrir dans Gmail']) await s.cliquer(b);
    const m = mailDe(s.gmail[0]);
    ok(m.objet === 'J’ai essayé de vous joindre' && m.corps === ['Bonjour Camille,',
      'Vous avez demandé des informations sur le bien vu sur SeLoger (réf. REF-1234). J’ai essayé de vous appeler, sans succès.',
      'Vous pouvez me rappeler au 06 00 00 00 01 pour fixer une visite.',
      'Ce formulaire m’aidera aussi à mieux comprendre votre projet : ' + LIEN,
      'À la fin, vous choisissez si vous souhaitez recevoir mes prochains messages.',
      'À bientôt,', 'Alex Conseil', 'Conseiller Réseau Test', '06 00 00 00 01'].join('\n'), 'mail C à l\'identique (pas joint)');
    ok(s.urls.length === 1 && s.urls[0].startsWith('mailto:camille@example.test?subject='), 'Gmail bloqué : repli sur mailto');
    await s.cliquer('Oui, envoyé');
    ok(s.ecritures[0].valeurs.type_mail === 'C' && s.ecritures[0].valeurs.joint_au_telephone === false && s.ecritures[0].valeurs.visite_fixee === null, 'noté : pas joint');
  }
  // ───── copier le mail, quand la messagerie ne s'ouvre pas ─────
  {
    const s = await ouvrir(contact());
    const copies = [];
    Object.defineProperty(s.dom.window.navigator, 'clipboard', { value: { writeText: async t => { copies.push(t); } } });
    for (const b of ['Contacter', 'Non', 'Copier le mail']) await s.cliquer(b);
    ok(copies.length === 1 && copies[0].startsWith('À : camille@example.test\nObjet : J’ai essayé de vous joindre\n\nBonjour Camille,\n') && copies[0].includes(LIEN),
      'copie : adresse, objet et texte');
    ok(/Mail copié/.test(s.texte()) && /Mail envoyé \?/.test(s.texte()) && s.gmail.length === 0 && s.urls.length === 0 && s.ecritures.length === 0,
      'copie : rien ne s\'ouvre, rien n\'est noté avant la réponse');
    await s.cliquer('Oui, envoyé');
    ok(s.ecritures[0].valeurs.type_mail === 'C', 'après copie, l\'envoi peut être noté');
  }
  {
    const s = await ouvrir(contact());   // jsdom n'a pas de presse-papiers : la copie échoue
    for (const b of ['Contacter', 'Non', 'Copier le mail']) await s.cliquer(b);
    const bloc = s.zone().querySelector('textarea');
    ok(bloc && bloc.value.startsWith('À : camille@example.test\nObjet : ') && bloc.value.includes(LIEN) && /n’a pas marché/.test(s.texte()),
      'copie refusée : le texte s\'affiche pour être copié à la main');
    ok(![...s.d.querySelectorAll('*')].some(e => [...e.attributes].some(a => a.value.includes('camille@'))), 'toujours aucune coordonnée dans les attributs');
  }
  // ───── date facultative, informations manquantes, contenu piégé ─────
  {
    const s = await ouvrir(contact());
    for (const b of ['Contacter', 'Oui', 'Oui', 'Oui, préparer le mail', 'Autre messagerie']) await s.cliquer(b);
    ok(decodeURIComponent(s.urls[0]).includes('Merci pour notre échange. Notre visite concernera le bien vu sur SeLoger (réf. REF-1234).'), 'mail A sans date : phrase adaptée');
    ok(s.gmail.length === 0, '« Autre messagerie » n\'ouvre pas Gmail');
  }
  {
    const s = await ouvrir(contact({ prenom: null, source_portail: 'autre', bien_reference: null }));
    for (const b of ['Contacter', 'Non', 'Ouvrir dans Gmail']) await s.cliquer(b);
    const m = mailDe(s.gmail[0]);
    ok(m.corps.startsWith('Bonjour,\nVous avez demandé des informations sur le bien qui vous intéresse. '), 'ni prénom, ni portail, ni référence : pas de trou dans le texte');
  }
  {
    const s = await ouvrir(contact({ prenom: 'Eve\r\nBcc: pirate@example.test', bien_reference: '<img src=x>&to=pirate@example.test', email: 'eve@example.test' }));
    for (const b of ['Contacter', 'Non', 'Ouvrir dans Gmail']) await s.cliquer(b);
    const u = new URL(s.gmail[0]);
    ok(u.searchParams.getAll('to').join() === 'eve@example.test' && !u.searchParams.has('bcc') && u.searchParams.get('body').split('\n')[0] === 'Bonjour Eve Bcc: pirate@example.test,',
      'contenu piégé : ni destinataire ajouté, ni ligne injectée');
    ok(!s.d.querySelector('img'), 'aucun HTML interprété');
  }
  // ───── pas encore appelé ─────
  {
    const s = await ouvrir(contact());
    await s.cliquer('Contacter'); await s.cliquer('Pas encore appelé');
    ok(/Appelez-le d’abord/.test(s.texte()) && /06 00 00 00 02/.test(s.texte()), 'numéro affiché, « appelez-le d\'abord »');
    await s.cliquer('06 00 00 00 02');
    ok(s.urls[0] === 'tel:0600000002' && s.liens.length === 0 && s.ecritures.length === 0, 'appel au clic, aucun lien créé, rien noté');
  }
  // ───── bouton désactivé, avec la raison ─────
  for (const [o, raison, cas] of [
    [{ email: null }, /Pas d’adresse e-mail/, 'sans e-mail'],
    [{ email: 'pas-une-adresse' }, /Pas d’adresse e-mail/, 'e-mail invalide'],
    [{ desinscrit_at: '2026-12-02T10:00:00Z' }, /ne souhaite plus être contactée/, 'désinscrit'],
    [{ statut: 'desinscrit' }, /ne souhaite plus être contactée/, 'statut désinscrit'],
    [{ statut: 'perdu' }, /fiche est close/, 'fiche close']
  ]) {
    const s = await ouvrir(contact(o));
    const b = s.zone().querySelector('button');
    b.click(); await stable();
    ok(b.disabled && raison.test(s.texte()) && s.zone().querySelectorAll('button').length === 1, cas + ' : bouton désactivé avec la raison');
  }
  // ───── envoi précédent déjà en base ─────
  {
    const c = contact();
    const s = await ouvrir(c, { suivi: [{ id: 's1', agent_user_id: A, acquereur_id: c.id, type_mail: 'B', envoye_le: '2026-12-05T10:00:00Z' }] });
    ok(/Dernier envoi le 05\/12\/2026/.test(s.texte()), 'date du dernier envoi affichée');
    await s.cliquer('Contacter');
    ok(/déjà envoyé un mail « votre projet » le 05\/12\/2026/.test(s.texte()), 'double envoi : avertissement après rechargement');
    await s.cliquer('Oui, continuer');
    ok(/Avez-vous pu le joindre/.test(s.texte()), 'l\'agent peut continuer');
  }
  // ───── ne souhaite plus être contacté ─────
  {
    const s = await ouvrir(contact());
    await s.cliquer('Contacter'); await s.cliquer('Il ne souhaite plus être contacté');
    ok(/ne s’annule pas/.test(s.texte()) && s.ecritures.length === 0, 'confirmation demandée avant de fermer');
    await s.cliquer('Oui, ne plus le contacter');
    const e = s.ecritures[0];
    ok(e.table === 'acquereurs' && e.valeurs.statut === 'desinscrit' && e.eqs.agent_user_id === A && s.ecritures.length === 1, 'fiche désinscrite');
    ok(s.zone().querySelector('button').disabled && /Désinscrit/.test(s.d.body.textContent) && s.gmail.length === 0, 'plus aucun envoi possible');
  }
  {
    const s = await ouvrir(contact(), { panne: q => q.table === 'acquereurs' });
    for (const b of ['Contacter', 'Il ne souhaite plus être contacté', 'Oui, ne plus le contacter']) await s.cliquer(b);
    ok(/n’a pas pu être fermée/.test(s.texte()), 'échec de fermeture : dit clairement');
  }
  // ───── erreurs ─────
  {
    const s = await ouvrir(contact(), { erreurLien: 'Votre abonnement n\'est plus actif.' });
    await s.cliquer('Contacter'); await s.cliquer('Non');
    ok(/abonnement n'est plus actif/.test(s.texte()) && s.gmail.length === 0, 'lien refusé : message, aucun mail préparé');
  }
  {
    const s = await ouvrir(contact(), { agent: { prenom: '', nom: '', tel: '0600000001' } });
    await s.cliquer('Contacter'); await s.cliquer('Non');
    ok(/Ajoutez votre nom dans votre profil/.test(s.texte()), 'profil sans nom : on le demande');
  }
  {
    const s = await ouvrir(contact(), { agent: { prenom: 'Alex', nom: 'Conseil', tel: '', reseau: 'Réseau Test' } });
    for (const x of ['Contacter', 'Oui', 'Non', 'Oui, préparer le mail', 'Ouvrir dans Gmail']) await s.cliquer(x);
    ok(mailDe(s.gmail[0]).corps.endsWith('À bientôt,\nAlex Conseil\nConseiller Réseau Test'), 'sans téléphone, mail B : la ligne est sautée, aucune ligne vide');
    await s.cliquer('Non'); await s.cliquer('Contacter'); await s.cliquer('Non');
    ok(/Ajoutez votre téléphone dans votre profil/.test(s.texte()), 'sans téléphone, mail C : on le demande, pas de phrase « rappeler au » vide');
  }
  {
    const s = await ouvrir(contact(), { agent: { prenom: 'Alex', nom: 'Conseil', tel: '+33 6 12 34 56 78', reseau: '' } });
    await s.cliquer('Contacter'); await s.cliquer('Non'); await s.cliquer('Ouvrir dans Gmail');
    ok(mailDe(s.gmail[0]).corps.endsWith('À bientôt,\nAlex Conseil\n06 12 34 56 78') && !/Conseiller/.test(mailDe(s.gmail[0]).corps), 'sans réseau : pas de ligne inventée ; numéro +33 écrit par paires');
  }
  {
    const s = await ouvrir(contact(), { panne: q => q.table === 'suivi_contacts' });
    for (const b of ['Contacter', 'Non', 'Ouvrir dans Gmail', 'Oui, envoyé']) await s.cliquer(b);
    ok(/n’a pas pu être noté/.test(s.texte()) && /Réessayer/.test(s.texte()), 'enregistrement raté : on peut réessayer');
  }
  // ───── numéro par paires : fonction partagée de formulaire-questions.js, avec repli ─────
  {
    const mail = Object.assign({ prenom: 'Camille', lien: LIEN, agentNom: 'Alex Conseil', agentTel: '0612345678', agentReseau: 'Réseau Test' });
    const avec = new JSDOM('<body></body>', { runScripts: 'outside-only' }).window;
    sources.slice(0, 2).forEach(s => avec.eval(s));
    const corps = avec.ContacterAcquereur.composer('C', mail).corps;
    ok(/rappeler au 06 12 34 56 78 pour/.test(corps) && corps.endsWith('Conseiller Réseau Test\n06 12 34 56 78'), 'mail C : phrase « rappeler au » et signature utilisent la fonction partagée');
    ok(!/function telPaires\([^)]*\) \{\s*var n = /.test(sources[1]), 'contacter-acquereur.js ne garde pas sa propre copie de telPaires');
    const sans = new JSDOM('<body></body>', { runScripts: 'outside-only' }).window;
    sans.eval(sources[1]);   // sans formulaire-questions.js : repli
    const repli = sans.ContacterAcquereur.composer('C', mail).corps;
    ok(/rappeler au 0612345678 pour/.test(repli) && repli.endsWith('0612345678'), 'sans la fonction partagée : le numéro reste tel que saisi, le mail se prépare quand même');
  }
  // ───── câblage ─────
  ok(/<script src="\/contacter-acquereur\.js"><\/script>/.test(app) && /getAgent: _acqAgent/.test(app), 'chargé et branché dans app.html');
  const code = sources[1];
  ok(!/innerHTML|localStorage|sessionStorage|console\.|fetch\(|XMLHttpRequest|sendBeacon|resend/i.test(code), 'module sans HTML injecté, sans stockage, sans aucun envoi réseau');

  console.log(echecs ? '\n' + echecs + ' ÉCHEC(S)' : '\nTous les tests passent.');
  process.exit(echecs ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
