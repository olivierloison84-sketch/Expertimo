// Écran « Mes acquéreurs » : exécute le VRAI code d'affichage (acquereurs-ecran.js, celui chargé par app.html)
// dans jsdom, avec un faux client Supabase. Personnes inventées uniquement (example.test).
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');

const RACINE = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(RACINE, 'acquereurs-ecran.js'), 'utf8');
const app = fs.readFileSync(path.join(RACINE, 'app.html'), 'utf8');
const sw = fs.readFileSync(path.join(RACINE, 'service-worker.js'), 'utf8');

let echecs = 0;
const ok = (c, m) => { if (!c) { console.log('FAIL', m); echecs++; } else console.log('ok', m); };
const attendre = (ms) => new Promise(r => setTimeout(r, ms));
async function stable() { for (let i = 0; i < 20; i++) await attendre(0); }

function nouvelEcran() {
  const dom = new JSDOM('<body><div id="r"></div></body>', { runScripts: 'outside-only', url: 'https://app.privency.fr/' });
  dom.window.eval(js);
  return dom;
}

// Faux Supabase : filtre eq(), order('id'), range(a,b) plafonné par `plafond` lignes par page.
function fauxClient(tables, opts) {
  opts = opts || {};
  const journal = [];
  return {
    journal,
    from(table) {
      const q = { table, eqs: {}, ordre: null, a: 0, b: 0 };
      const api = {
        select() { return api; },
        eq(c, v) { q.eqs[c] = v; return api; },
        order(c) { q.ordre = c; return api; },
        range(a, b) { q.a = a; q.b = b; return api; },
        then(res, rej) {
          journal.push({ table, eqs: Object.assign({}, q.eqs), ordre: q.ordre, a: q.a, b: q.b });
          const p = (async () => {
            if (opts.erreur && opts.erreur(table, q)) return { data: null, error: { message: 'boom' } };
            if (opts.attente) await opts.attente(table, q);
            let rows = (tables[table] || []).filter(r => Object.keys(q.eqs).every(k => r[k] === q.eqs[k]));
            rows = rows.slice().sort((x, y) => (x.id < y.id ? -1 : 1));
            const fin = Math.min(q.b, q.a + (opts.plafond || 1000) - 1);
            return { data: rows.slice(q.a, fin + 1), error: null };
          })();
          return p.then(res, rej);
        }
      };
      return api;
    }
  };
}

const A = 'aaaaaaaa-0000-0000-0000-000000000001';
const B = 'bbbbbbbb-0000-0000-0000-000000000002';
let seq = 0;
const uuid = () => '00000000-0000-4000-8000-' + String(++seq).padStart(12, '0');
function contact(agent, o) {
  return Object.assign({ id: uuid(), agent_user_id: agent, prenom: null, nom: null, telephone: null, telephone_normalise: null,
    email: null, ville: null, source_portail: null, bien_reference: null, cree_le: '2026-01-01T10:00:00Z', desinscrit_at: null }, o);
}
function demande(agent, acq, o) {
  return Object.assign({ id: uuid(), agent_user_id: agent, acquereur_id: acq, date_demande: '2026-02-01T10:00:00Z',
    portail: 'seloger', bien_reference: 'REF1', message: 'Bonjour' }, o);
}

async function monterEtOuvrir(tables, opts, uid) {
  const dom = nouvelEcran();
  const client = fauxClient(tables, opts);
  const ecran = dom.window.AcquereursEcran.monter({
    racine: dom.window.document.getElementById('r'),
    getClient: () => client,
    getUserId: async () => (uid === undefined ? A : uid),
    ouvrirUrl: (opts && opts.ouvrirUrl) || undefined
  });
  await ecran.ouvrir();
  await stable();
  return { dom, d: dom.window.document, client, ecran };
}
const noms = (d) => [...d.querySelectorAll('.acq-nom')].map(n => n.textContent);
const taper = (dom, d, v) => { const i = d.querySelector('.acq-recherche'); i.value = v; i.dispatchEvent(new dom.window.Event('input')); };

(async () => {
  // ───── 1. affichage sans injection ─────
  {
    const mal = '<img src=x onerror=alert(1)>';
    const cs = [
      contact(A, { prenom: mal, nom: '<script>alert(2)</script>', email: '"><b>x</b>@example.test', telephone: 'javascript:alert(3)', ville: '<i>Ville</i>' }),
      contact(A, { prenom: 'Camille', nom: 'Test', email: 'camille.test@example.test', telephone: '06 12 34 56 78', telephone_normalise: '+33612345678' })
    ];
    const ds = [demande(A, cs[0].id, { message: '<svg onload=alert(4)> `' + mal, bien_reference: '<u>r</u>' })];
    const ouverts = [];
    const { d } = await monterEtOuvrir({ acquereurs: cs, demandes: ds }, { ouvrirUrl: u => ouverts.push(u) });
    ok(!d.querySelector('img, script, svg, b, i, u'), 'aucun élément injecté dans la liste');
    const premier = [...d.querySelectorAll('.acq-item')].find(b => b.textContent.includes('onerror'));
    ok(!!premier && premier.textContent.includes(mal.slice(0, 5)), 'le contenu hostile est affiché comme texte');
    premier.click(); await stable();
    ok(!d.querySelector('img, script, svg, b, i, u'), 'aucun élément injecté dans le détail');
    ok(d.querySelector('.acq-demande-msg').textContent.includes('<svg onload=alert(4)>'), 'message de la demande affiché comme texte');
    ok(!d.querySelector('.acq-lien'), 'pas de bouton tel:/mailto: pour des valeurs invalides');
    ok(![...d.querySelectorAll('a')].some(a => /^javascript:/i.test(a.getAttribute('href'))), 'aucun lien javascript:');
    [...d.querySelectorAll('.acq-item')].find(b => b.textContent.includes('Camille')).click(); await stable();
    const liens = [...d.querySelectorAll('.acq-lien')];
    ok(liens.length === 2 && liens.every(b => b.tagName === 'BUTTON' && !b.hasAttribute('href')), 'téléphone et e-mail : boutons sans href');
    const toutesValeurs = [...d.querySelectorAll('*')].flatMap(e => [...e.attributes].map(a => a.name + '=' + a.value)).join(' ');
    ok(!/33612345678|0612345678|06 12 34 56 78|camille\.test@example\.test|tel:|mailto:/.test(toutesValeurs), 'aucune coordonnée dans un attribut du DOM');
    liens[0].click(); liens[1].click();
    ok(ouverts.join('|') === 'tel:+33612345678|mailto:camille.test@example.test', 'au clic : ouverture de tel: / mailto: depuis une variable');
    ok(liens[0].textContent === '06 12 34 56 78' && liens[1].textContent === 'camille.test@example.test', 'les coordonnées restent affichées en texte');
  }

  // ───── 2. tri ─────
  {
    const c1 = contact(A, { prenom: 'Ancien', nom: 'Sans', cree_le: '2026-01-01T00:00:00Z' });
    const c2 = contact(A, { prenom: 'Recent', nom: 'Cree', cree_le: '2026-03-01T00:00:00Z' });
    const c3 = contact(A, { prenom: 'Vieux', nom: 'MaisDemande', cree_le: '2025-01-01T00:00:00Z' });
    const c4 = contact(A, { prenom: 'Milieu', nom: 'Demande', cree_le: '2025-06-01T00:00:00Z' });
    const ds = [
      demande(A, c3.id, { date_demande: '2026-02-01T00:00:00Z' }),
      demande(A, c3.id, { date_demande: '2026-05-01T00:00:00Z' }),   // dernière demande de c3
      demande(A, c4.id, { date_demande: '2026-04-01T00:00:00Z' })
    ];
    const { d } = await monterEtOuvrir({ acquereurs: [c1, c2, c3, c4], demandes: ds });
    ok(noms(d).join('|') === 'Vieux MaisDemande|Milieu Demande|Recent Cree|Ancien Sans', 'tri : dernière demande, sinon date de création, du plus récent au plus ancien');
    [...d.querySelectorAll('.acq-item')][0].click(); await stable();
    const ent = [...d.querySelectorAll('.acq-demande-ent')].map(e => e.textContent);
    ok(ent.length === 2 && /05\/2026/.test(ent[0]) && /02\/2026/.test(ent[1]), 'demandes d\'un contact : de la plus récente à la plus ancienne');
  }

  // ───── 3. recherche ─────
  {
    const cs = [
      contact(A, { prenom: 'Élodie', nom: 'Dupont-Müller', email: 'elodie@example.test', telephone: '06.12.34.56.78', telephone_normalise: '+33612345678' }),
      contact(A, { prenom: 'Jean', nom: 'Martin', email: 'jm@example.test', telephone: '+33 7 11 22 33 44', telephone_normalise: '+33711223344' }),
      contact(A, { prenom: 'Zoé', nom: 'Autre', email: 'zoe@example.test', telephone: '0033 6 99 88 77 66' })
    ];
    const { dom, d } = await monterEtOuvrir({ acquereurs: cs, demandes: [] });
    const cherche = async (q) => { taper(dom, d, q); await stable(); return noms(d); };
    ok((await cherche('elodie')).join() === 'Élodie Dupont-Müller', 'recherche sans accent ni majuscule (prénom)');
    ok((await cherche('MULLER')).length === 1, 'recherche sur le nom sans accent');
    ok((await cherche('Dupont-Müller Élodie')).length === 1, '« nom prénom »');
    ok((await cherche('Élodie Dupont-Müller')).length === 1, '« prénom nom »');
    ok((await cherche('ELODIE@EXAMPLE.TEST')).length === 1, 'recherche par e-mail');
    ok((await cherche('+33 6 12 34 56 78')).length === 1, 'téléphone saisi en +33…');
    ok((await cherche('06 12 34 56 78')).length === 1 && (await cherche('06.12.34.56.78')).length === 1, 'téléphone saisi en 06… (espaces ou points)');
    ok((await cherche('0612345678')).join() === (await cherche('+33612345678')).join(), '06… et +33… trouvent le même contact');
    ok((await cherche('06 99 88 77 66')).join() === 'Zoé Autre', 'numéro stocké en 0033… sans forme normalisée');
    const zero = await cherche('zzzz');
    ok(zero.length === 0 && /Aucun résultat/.test(d.querySelector('.acq-statut').textContent), 'aucun résultat : message dédié');
    ok((await cherche('')).length === 3, 'recherche vidée : tous les contacts');
  }

  // ───── 4. pagination ─────
  {
    const cs = [], ds = [];
    for (let i = 0; i < 2500; i++) {
      const c = contact(A, { prenom: 'Prenom' + i, nom: 'Nom' + i, cree_le: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString() });
      cs.push(c);
      if (i % 2 === 0) ds.push(demande(A, c.id, { date_demande: new Date(Date.UTC(2026, 5, 1) + i * 60000).toISOString() }));
    }
    for (let i = 0; i < 1300; i++) ds.push(demande(A, cs[1].id, { date_demande: new Date(Date.UTC(2026, 6, 1) + i * 60000).toISOString() }));
    // le serveur plafonne à 700 lignes par page (≠ 1000) : rien ne doit être tronqué
    const { dom, d, client, ecran } = await monterEtOuvrir({ acquereurs: cs, demandes: ds }, { plafond: 700 });
    ok(ecran.enMemoire() === 2500, 'les 2500 contacts sont tous chargés (page serveur de 700)');
    ok(/2500 contacts/.test(d.querySelector('.acq-compteur').textContent), 'compteur total exact');
    ok(d.querySelectorAll('.acq-item').length === 50, '50 contacts affichés au départ');
    // formulaires_acquereur n'a pas de colonne agent : la base filtre par ses règles d'accès, l'écran par contact.
    ok(client.journal.every(j => j.table === 'formulaires_acquereur' || j.eqs.agent_user_id === A), 'chaque requête filtre sur agent_user_id');
    ok(client.journal.every(j => j.ordre === 'id'), 'ordre stable et unique (id) sur chaque page');
    ok(client.journal.filter(j => j.table === 'demandes').every(j => Object.keys(j.eqs).join() === 'agent_user_id'), 'demandes filtrées par agent_user_id seul (aucun identifiant de contact dans la requête)');
    const reqDem = client.journal.filter(j => j.table === 'demandes');
    ok(reqDem.length >= 3 && reqDem[reqDem.length - 1].a >= 2800 - 700, 'les demandes sont lues par pages jusqu\'à une page vide');
    d.querySelector('.acq-plus').click(); await stable();
    ok(d.querySelectorAll('.acq-item').length === 100, '« Afficher plus » ajoute 50 contacts');
    taper(dom, d, 'Nom2499'); await stable();
    ok(noms(d).join() === 'Prenom2499 Nom2499', 'la recherche porte sur tous les contacts, pas seulement les affichés');
    taper(dom, d, ''); await stable();
    ok(d.querySelectorAll('.acq-item').length === 50, 'la recherche remet l\'affichage à 50');
    const A_ = await dom.window.AcquereursEcran.chargerTout(async (a, b) => ({ data: a === 0 ? [{ id: 1 }, { id: 2 }] : [], error: null }), 1000);
    ok(A_.length === 2, 'chargerTout : s\'arrête sur une page vide, sans supposer 1000 lignes');
    let boucle = false;
    try { await dom.window.AcquereursEcran.chargerTout(async () => ({ data: [{ id: 1 }], error: null }), 1000); } catch (e) { boucle = true; }
    ok(boucle, 'chargerTout : une pagination incohérente échoue au lieu de boucler');
  }

  // ───── 5. erreur ≠ liste vide ─────
  {
    let casse = true;
    const cs = [contact(A, { prenom: 'Lea', nom: 'Test' })];
    const { dom, d, ecran } = await monterEtOuvrir({ acquereurs: cs, demandes: [] }, { erreur: (t) => casse && t === 'demandes' });
    ok(!!d.querySelector('.acq-erreur') && !!d.querySelector('.acq-reessayer'), 'erreur : message et bouton Réessayer');
    ok(!/Aucun acquéreur pour le moment/.test(d.body.textContent), 'erreur : jamais présentée comme une liste vide');
    ok(d.querySelectorAll('.acq-item').length === 0 && ecran.enMemoire() === 0, 'erreur : aucune liste partielle');
    casse = false;
    d.querySelector('.acq-reessayer').click(); await stable();
    ok(!d.querySelector('.acq-erreur') && noms(d).join() === 'Lea Test', 'Réessayer recharge la liste');
    const vide = await monterEtOuvrir({ acquereurs: [], demandes: [] });
    ok(/Aucun acquéreur pour le moment/.test(vide.d.body.textContent) && !vide.d.querySelector('.acq-erreur'), 'aucun contact : message dédié, sans erreur');
    const sansSession = await monterEtOuvrir({ acquereurs: cs, demandes: [] }, {}, null);
    ok(!!sansSession.d.querySelector('.acq-erreur') && sansSession.d.querySelectorAll('.acq-item').length === 0, 'pas de session : erreur, pas de liste');
    // état de chargement visible pendant l'attente
    let libere; const porte = new Promise(r => { libere = r; });
    const dom2 = nouvelEcran(); const cl = fauxClient({ acquereurs: cs, demandes: [] }, { attente: () => porte });
    const e2 = dom2.window.AcquereursEcran.monter({ racine: dom2.window.document.getElementById('r'), getClient: () => cl, getUserId: async () => A });
    const p = e2.ouvrir(); await stable();
    ok(/Chargement/.test(dom2.window.document.body.textContent), 'état de chargement affiché');
    libere(); await p; await stable();
    ok(dom2.window.document.querySelectorAll('.acq-item').length === 1, 'la liste remplace le chargement');
  }

  // ───── 6. changement de compte / déconnexion ─────
  {
    const cA = contact(A, { prenom: 'Alice', nom: 'DeA', email: 'alice@example.test' });
    const cB = contact(B, { prenom: 'Bruno', nom: 'DeB', email: 'bruno@example.test' });
    const tables = { acquereurs: [cA, cB], demandes: [demande(A, cA.id, { message: 'secret-A' }), demande(B, cB.id, { message: 'secret-B' })] };
    const dom = nouvelEcran();
    let uid = A;
    const client = fauxClient(tables);
    const ecran = dom.window.AcquereursEcran.monter({ racine: dom.window.document.getElementById('r'), getClient: () => client, getUserId: async () => uid });
    const d = dom.window.document;
    await ecran.ouvrir(); await stable();
    [...d.querySelectorAll('.acq-item')][0].click(); await stable();
    ok(d.body.textContent.includes('Alice') && d.body.textContent.includes('secret-A'), 'compte A : ses données affichées');
    ecran.surSession(B); // changement de compte
    ok(!/Alice|alice@|secret-A/.test(d.body.textContent) && ecran.enMemoire() === 0, 'changement de compte : plus rien de A à l\'écran ni en mémoire');
    uid = B; await ecran.ouvrir(); await stable();
    ok(noms(d).join() === 'Bruno DeB' && !/Alice/.test(d.body.textContent), 'compte B : uniquement ses données');
    ecran.surSession(null); // déconnexion
    ok(!/Bruno|bruno@/.test(d.body.textContent) && ecran.enMemoire() === 0 && d.querySelector('.acq-recherche').value === '', 'déconnexion : écran et mémoire vidés');

    // réponse tardive d'un chargement lancé avant le changement de compte
    let libere; const porte = new Promise(r => { libere = r; });
    const dom3 = nouvelEcran(); const d3 = dom3.window.document;
    uid = A;
    const e3 = dom3.window.AcquereursEcran.monter({ racine: d3.getElementById('r'),
      getClient: () => fauxClient(tables, { attente: () => porte }), getUserId: async () => uid });
    const enVol = e3.ouvrir(); await stable();
    e3.surSession(B);
    libere(); await enVol; await stable();
    ok(!/Alice|alice@/.test(d3.body.textContent) && e3.enMemoire() === 0, 'réponse tardive de A ignorée après un changement de compte');
    const memeCompte = fauxClient(tables);
    const e4 = nouvelEcran().window.AcquereursEcran.monter({ racine: nouvelEcran().window.document.getElementById('r'), getClient: () => memeCompte, getUserId: async () => A });
    await e4.ouvrir(); await stable(); e4.surSession(A);
    ok(e4.enMemoire() === 1, 'même compte (renouvellement de jeton) : la liste reste');
    // contenu d'un autre agent renvoyé par erreur : écarté côté client
    const dom5 = nouvelEcran();
    const mauvais = { from: () => ({ select() { return this; }, eq() { return this; }, order() { return this; }, range(a) { return Promise.resolve({ data: a === 0 ? [cB] : [], error: null }); } }) };
    const e5 = dom5.window.AcquereursEcran.monter({ racine: dom5.window.document.getElementById('r'), getClient: () => mauvais, getUserId: async () => A });
    await e5.ouvrir(); await stable();
    ok(e5.enMemoire() === 0 && !/Bruno/.test(dom5.window.document.body.textContent), 'ligne d\'un autre agent écartée côté client (en plus de la RLS)');
  }

  // ───── 6 bis. détail sous le contact cliqué ─────
  {
    const cs = [];
    for (let i = 0; i < 40; i++) cs.push(contact(A, { prenom: 'P' + i, nom: 'N' + i, cree_le: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString() }));
    const ds = cs.map(c => demande(A, c.id, { message: 'msg-' + c.prenom }));
    const { d } = await monterEtOuvrir({ acquereurs: cs, demandes: ds });
    const liste = d.querySelector('.acq-liste');
    const boutons = () => [...liste.querySelectorAll('.acq-item')];
    const avant = boutons().map(b => b.querySelector('.acq-nom').textContent);
    const trentieme = boutons()[29];
    const nom30 = trentieme.querySelector('.acq-nom').textContent;
    trentieme.click(); await stable();
    const det = d.querySelector('.acq-detail');
    ok(det && det.parentNode === liste && boutons()[29].nextElementSibling === det, 'le détail s\'insère juste sous le contact cliqué (30e)');
    ok(boutons().length === 40 && d.querySelectorAll('.acq-detail').length === 1, 'un seul détail, la liste est complète');
    boutons()[5].click(); await stable();
    ok(d.querySelector('.acq-detail').previousElementSibling === boutons()[5] && d.querySelectorAll('.acq-detail').length === 1, 'sélectionner un autre contact déplace le détail sous lui');
    boutons()[29].click(); await stable();
    d.querySelector('.acq-fermer').click(); await stable();
    ok(!d.querySelector('.acq-detail'), 'fermeture : le détail disparaît');
    ok(boutons().map(b => b.querySelector('.acq-nom').textContent).join() === avant.join(), 'fermeture : la liste garde le même ordre et la même position');
    ok(d.activeElement === boutons()[29] && boutons()[29].querySelector('.acq-nom').textContent === nom30, 'fermeture : le focus revient sur le contact (position conservée)');
    boutons()[29].click(); await stable(); boutons()[29].click(); await stable();
    ok(!d.querySelector('.acq-detail'), 'un second clic sur le contact referme le détail');
  }

  // ───── 3 bis. recherche : chiffres saisis tels quels ─────
  {
    const cs = [
      contact(A, { prenom: 'Fin', nom: 'Brute', telephone: '0600000142' }),
      contact(A, { prenom: 'Fin', nom: 'Normalisee', telephone: '06 00 00 02 42', telephone_normalise: '+33600000242' }),
      contact(A, { prenom: 'Autre', nom: 'Numero', telephone: '07 11 22 33 44', telephone_normalise: '+33711223344' })
    ];
    const { dom, d } = await monterEtOuvrir({ acquereurs: cs, demandes: [] });
    const cherche = async (q) => { taper(dom, d, q); await stable(); return noms(d).join(); };
    ok(await cherche('0142') === 'Fin Brute', '« 0142 » trouve 0600000142');
    ok(await cherche('00 01 42') === 'Fin Brute', 'chiffres du milieu avec espaces');
    ok(await cherche('0242') === 'Fin Normalisee', '« 0242 » trouve le numéro normalisé (chiffres tels que saisis)');
    ok(await cherche('+33 6 00 00 01 42') === 'Fin Brute', '+33 6… trouve toujours 06…');
    ok(await cherche('0033 6 00 00 01 42') === 'Fin Brute', '0033 6… trouve toujours 06…');
    ok(await cherche('06 00 00 01 42') === 'Fin Brute', '06… trouve toujours le même contact');
    ok(await cherche('07 11') === 'Autre Numero' && await cherche('+33711') === 'Autre Numero', '07… et +337… inchangés');
  }

  // ───── 6 ter. confidentialité (Clarity) ─────
  {
    const dom = nouvelEcran(); const d = dom.window.document;
    const cs = [contact(A, { prenom: 'Masque', nom: 'Test', email: 'm@example.test', telephone: '0600000001' }), contact(A, { prenom: 'Autre', nom: 'Test' })];
    const client = fauxClient({ acquereurs: cs, demandes: [demande(A, cs[0].id, { message: 'texte-confidentiel' })] });
    const ecran = dom.window.AcquereursEcran.monter({ racine: d.getElementById('r'), getClient: () => client, getUserId: async () => A });
    await ecran.ouvrir(); await stable();
    d.querySelector('.acq-item').click(); await stable();
    taper(dom, d, 'Masque'); await stable();
    const horsRacine = [...d.body.querySelectorAll('*')].filter(e => e.id !== 'r' && !d.getElementById('r').contains(e));
    ok(horsRacine.length === 0 && d.body.children.length === 1, 'aucun élément de l\'écran créé hors du bloc racine');
    const pg = app.slice(app.indexOf('<div class="page" id="page-11"'));
    ok(/^<div class="page" id="page-11" data-clarity-mask="true">/.test(pg), '#page-11 porte data-clarity-mask="true"');
    const fin = pg.indexOf('<div class="toast"');
    const bloc = pg.slice(0, fin);
    ok(bloc.includes('id="acq-racine"') && (bloc.match(/<div/g) || []).length === (bloc.match(/<\/div>/g) || []).length, 'le conteneur de l\'écran est entièrement dans #page-11 (div équilibrés)');
    ok(!/\.body\b|document\./.test(js.replace(/doc\./g, '')) , 'module : n\'écrit jamais ailleurs que dans sa racine (ni body ni document)');
    ok(!/clarity/i.test(js) && !/clarity\([^)]*(acq|contact)/i.test(app), 'aucun appel clarity() avec des données de contact');
    const scriptAcq = app.slice(app.indexOf('Écran « Mes acquéreurs » : montage'), app.indexOf('<script src="/aide-flottante.js">'));
    ok(!/clarity/i.test(scriptAcq) && !/showToast/.test(js + scriptAcq), 'ni Clarity ni toast (hors bloc masqué) dans le code de l\'écran');
  }

  // ───── 6 quater. styles propres à la page (design-system.css n'est pas chargé) ─────
  {
    ok(!/design-system\.css/.test(app), 'constat : app.html ne charge pas design-system.css');
    const style = app.slice(app.indexOf('<div class="page" id="page-11"'), app.indexOf('id="acq-racine"'));
    ok(/\.acq-badge\{[^}]*background:#fef3f2[^}]*color:#b42318/.test(style), 'mention « Désinscrit » stylée dans le bloc de style de la page');
    ok(/\.acq-erreur\{[^}]*color:#b42318/.test(style) && !/var\(--red\)/.test(style), 'message d\'erreur stylé sans variable non définie');
    ok(!/badge-red|class="badge|'badge /.test(js), 'module : plus de classe badge / badge-red');
    const vars = [...new Set((style.match(/var\(--[a-z-]+\)/g) || []))].map(v => v.slice(6, -1));
    const racineCss = app.slice(0, app.indexOf('</style>'));
    ok(vars.every(v => new RegExp('--' + v + '\s*:').test(app)), 'toutes les variables CSS utilisées par la page sont définies dans app.html : ' + vars.join(', '));
  }

  // ───── 7. câblage dans app.html, aucune fuite ─────
  {
    ok(/id="tab-11"[^>]*goToStep\(11\)/.test(app) && /Mes acquéreurs/.test(app), 'onglet « Mes acquéreurs » présent');
    const suivi = app.slice(app.indexOf('stepper-suivi'), app.indexOf('id="stepper-tools"'));
    ok(suivi.includes('id="tab-5"') && suivi.includes('id="tab-6"') && suivi.includes('id="tab-11"'), 'onglet dans le groupe « Mon suivi »');
    ok(/id="page-11"/.test(app), 'page 11 présente');
    ok((app.match(/\[1,2,3,4,5,6,7,8,9,10,11\]\.forEach/g) || []).length === 2, 'goToStep et updateStepperTabs connaissent la page 11');
    ok(/if \(n === 11\) \{\s*ouvrirMesAcquereurs\(\);/.test(app), 'liste rafraîchie à chaque ouverture de l\'onglet');
    ok(/<script src="\/acquereurs-ecran\.js"><\/script>/.test(app), 'module chargé par app.html');
    const ecoute = app.slice(app.indexOf('Écran « Mes acquéreurs » : montage'), app.indexOf('<script src="/aide-flottante.js">'));
    const corps = ecoute.slice(ecoute.indexOf('onAuthStateChange(function'));
    ok(/surSession/.test(corps) && !/\.from\(|getSession|await|fetch|\.rpc\(/.test(corps), 'écoute de session : synchrone, aucun appel Supabase');
    const ligne808 = app.slice(app.indexOf('Signal principal : onAuthStateChange'), app.indexOf('Fallback : getSession()'));
    ok(!/acq|Acquereurs/i.test(ligne808), 'le contrôle de connexion existant n\'est pas modifié');
    ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(js), 'module : aucun innerHTML ni équivalent');
    ok((js.match(/location\.href/g) || []).length === 1 && !/localStorage|sessionStorage|console\.|history\.|caches|indexedDB|document\.cookie|navigator\.sendBeacon|fetch\(|XMLHttpRequest/.test(js), 'module : ni stockage, ni console, ni URL, ni cache, ni réseau direct');
    ok(!/cache\.(put|add)|addAll|caches\.open|acquereur/i.test(sw), 'service-worker.js : rien de mis en cache, aucune référence aux contacts');
    ok(!/\.(insert|update|delete|upsert|rpc)\(/.test(js), 'module : lecture seule');
  }

  console.log(echecs ? '\n' + echecs + ' ÉCHEC(S)' : '\nTous les tests passent.');
  process.exit(echecs ? 1 : 0);
})().catch(e => { console.log('ERREUR', e && e.stack || e); process.exit(1); });
