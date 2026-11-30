// LOT 2 : lecture des mails (analyse + passage), sans réseau ni base. Tous les exemples sont inventés (voir analyse-mails-fixtures.mjs).
import assert from 'assert';
import { analyserMail, expediteurReel, domaineAutorise, normaliserTelephone, nomsCompatibles, adressesAgentDepuisBrut, emailValide, extraireAdresses,
  nettoyerMessage, SEUIL_CONFIANCE } from '../supabase/functions/analyse-mails/analyse.js';
import { htmlEnTexte, lignes } from '../supabase/functions/analyse-mails/texte.js';
import { FORMATS_DEPART } from '../supabase/functions/analyse-mails/formats-depart.js';
import { handle, traiterPassage, planRattachement } from '../supabase/functions/analyse-mails/handler.js';
import * as F from './analyse-mails-fixtures.mjs';

const formats = FORMATS_DEPART.map(f => ({ ...f, id: 'fmt-' + f.code, actif: true }));
const analyser = (mail, brut) => analyserMail(mail, formats, { adressesExclues: adressesAgentDepuisBrut(brut || F.brut()) });
const SECRET = 'secret-de-test-inventé-0123456789abcdef';
let ok = 0; const echecs = [];
const test = async (nom, f) => { try { await f(); ok++; } catch (e) { echecs.push(nom + ' : ' + (e && e.message || e).toString().split('\n')[0]); } };
const fetchAvant = globalThis.fetch; let appelsReseau = 0; globalThis.fetch = () => { appelsReseau++; throw new Error('réseau interdit dans ces tests'); };

// ───────── Reconnaissance de l'expéditeur : adresse réelle, domaine exact ou sous-domaine, imitateurs refusés ─────────
await test('expediteurReel : nom affiché ignoré', () => {
  assert.strictEqual(expediteurReel('"SeLoger <contact@lead.seloger.com>" <pirate@evil.example>').domaine, 'evil.example');
  assert.strictEqual(expediteurReel('SeLoger <contact@lead.seloger.com>').domaine, 'lead.seloger.com');
  assert.strictEqual(expediteurReel('contact@lead.seloger.com').domaine, 'lead.seloger.com');
  assert.strictEqual(expediteurReel('(contact@lead.seloger.com) <pirate@evil.example>').domaine, 'evil.example');
  assert.strictEqual(expediteurReel('"x" <a@b.example> junk'), null);
  assert.strictEqual(expediteurReel('"non fermé <a@lead.seloger.com>'), null);
  assert.strictEqual(expediteurReel('a@b@lead.seloger.com'), null);
  assert.strictEqual(expediteurReel(''), null);
});
await test('domaineAutorise : égal ou sous-domaine, jamais « contient »', () => {
  assert.ok(domaineAutorise('lead.seloger.com', ['lead.seloger.com']));
  assert.ok(domaineAutorise('mail.lead.seloger.com', ['lead.seloger.com']));
  for (const d of ['lead.seloger.com.evil.example', 'xlead.seloger.com', 'seloger.com', 'lead-seloger.com', 'lead.seloger.com.', 'evil.example/lead.seloger.com'])
    assert.ok(!domaineAutorise(d, ['lead.seloger.com']), d);
});
await test('expéditeurs imitateurs : aucun format reconnu, aucun contact', () => {
  const imitateurs = ['"SeLoger <contact@lead.seloger.com>" <pirate@evil.example>', 'SeLoger <contact@lead.seloger.com.evil.example>', 'contact@evilseloger.com',
    'contact@xlead.seloger.com', '"lead.seloger.com" <a@evil.example>', 'contact@lead.seloger.com@evil.example', '(contact@lead.seloger.com) <pirate@evil.example>',
    '"Figaro Immobilier" <leads@immobilier.lefigaro.fr.evil.example>', '"AVendreALouer.fr" <x@avendrealouer.fr.evil.example>', '"Bien\'ici" <x@bienici.com.evil.example>',
    '"x via leboncoin" <x@messagerie.leboncoin.fr.evil.example>', '"x via leboncoin" <x@leboncoin.fr>'];
  for (const exp of imitateurs) { const r = analyser({ ...F.seloger(), expediteur: exp });
    assert.strictEqual(r.resultat, 'a_verifier', exp); assert.ok(!r.contact, 'pas de contact : ' + exp); assert.ok(['format_inconnu', 'expediteur_illisible'].includes(r.note), exp + ' -> ' + r.note); }
});
await test('sous-domaine légitime accepté', () => assert.strictEqual(analyser({ ...F.seloger(), expediteur: 'x@envoi.lead.seloger.com' }).resultat, 'parse'));

// ───────── Chaque format reconnu ─────────
const attendu = (r, o) => { assert.strictEqual(r.resultat, 'parse', JSON.stringify([r.note, r.score])); for (const [k, v] of Object.entries(o)) assert.strictEqual(r.contact[k], v, k); };
await test('Leboncoin (libellés)', () => { const r = analyser(F.leboncoin()); assert.strictEqual(r.portail, 'leboncoin');
  attendu(r, { prenom: 'Camille', nom: 'Exemple', email: 'camille.exemple@example.test', telephone: '0612345678', telephone_normalise: '+33612345678', ville: 'Villetest', bien_reference: '12345' }); });
await test('Leboncoin : prénom lu dans « prénom via leboncoin » quand il n\'y a pas de libellé', () => {
  const m = F.leboncoin({ nom: false }); m.corps_texte = m.corps_texte.replace('Prénom : Camille\n', ''); m.expediteur = '"Camille via leboncoin" <a@messagerie.leboncoin.fr>';
  const r = analyser(m); assert.strictEqual(r.contact.prenom, 'Camille'); assert.strictEqual(r.resultat, 'parse'); });
await test('Leboncoin « favori » (sans nom ni téléphone) : à vérifier, aucun contact', () => { const r = analyser(F.leboncoinFavori());
  assert.strictEqual(r.resultat, 'a_verifier'); assert.match(r.note, /sans_nom/); assert.strictEqual(r.contact.email, 'favori.exemple@example.test'); });
await test('SeLoger : le premier tel est celui de l\'acquéreur, pas celui du portail', () => { const r = analyser(F.seloger());
  attendu(r, { prenom: 'Dominique', nom: 'Exemple', email: 'dominique.exemple@example.test', telephone: '0687654321', bien_reference: '1234_56789' }); assert.strictEqual(r.portail, 'seloger'); });
await test('Bien\'ici : XML en commentaire HTML (e-mail, téléphone, ville, date) + nom visible', () => { const r = analyser(F.bienici());
  attendu(r, { prenom: 'Alex', nom: 'Exemple', email: 'alex.exemple@example.test', telephone: '0611223344', ville: 'Villetest', bien_reference: 'EX_00001' });
  assert.strictEqual(r.demande.date_demande, '2026-11-28T08:30:00.000Z'); assert.strictEqual(r.portail, 'bienici'); });
await test('Figaro : valeur sur la ligne suivante, message, référence dans l\'objet', () => { const r = analyser(F.figaro());
  attendu(r, { prenom: 'Sam', nom: 'Exemple', email: 'sam.exemple@example.test', telephone: '0699887766', bien_reference: 'EX_00002' });
  assert.match(r.demande.message, /visiter ce bien/); assert.ok(!/Conseil/.test(r.demande.message)); assert.strictEqual(r.portail, 'figaro'); });
await test('AVendreALouer : libellés sur la ligne, entités HTML dans le texte', () => { const r = analyser(F.avendrealouer());
  attendu(r, { prenom: 'Robin', nom: 'Exemple', email: 'robin.exemple@example.test', telephone: '0644556677' }); assert.match(r.demande.message, /disponible/); assert.strictEqual(r.portail, 'avendrealouer'); });
await test('score de confiance renseigné, seuil respecté', () => { for (const m of [F.leboncoin(), F.seloger(), F.bienici(), F.figaro(), F.avendrealouer()]) { const r = analyser(m); assert.ok(r.score >= SEUIL_CONFIANCE && r.score <= 100, r.format); } });

// ───────── Téléphone et e-mail : seulement le bloc des coordonnées de l'acquéreur, jamais le pied du mail ─────────
// Un acquéreur sans téléphone (ou sans e-mail) ne doit pas se voir attribuer le numéro (ou l'adresse) du pied : portail, agence, signature.
const PIED_TEL = 'Téléphone : 01 40 00 12 34', PIED_MAIL = 'E-mail : contact.pied@example.test';
const avecPied = (m, ...ls) => ({ ...m, corps_texte: m.corps_texte + '\n' + ls.join('\n') });
const sansCoordonnee = (r, quoi) => { assert.strictEqual(r.contact[quoi], null, quoi + ' du pied attribué à l\'acquéreur'); if (quoi === 'telephone') assert.strictEqual(r.contact.telephone_normalise, null); };
await test('téléphone : leboncoin, avec et sans téléphone acquéreur (numéro en pied)', () => {
  let r = analyser(avecPied(F.leboncoin(), PIED_TEL)); assert.strictEqual(r.contact.telephone, '0612345678', 'celui de l\'acquéreur, pas celui du pied');
  r = analyser(avecPied(F.leboncoin({ tel: false }), PIED_TEL)); sansCoordonnee(r, 'telephone'); assert.strictEqual(r.resultat, 'parse', 'l\'e-mail suffit');
  r = analyser(avecPied(F.leboncoin({ tel: false }), 'tel: 01 40 00 12 34', '01 40 00 12 34')); sansCoordonnee(r, 'telephone'); });
await test('téléphone : seloger, avec et sans téléphone acquéreur (second « tel: » en pied)', () => {
  let r = analyser(avecPied(F.seloger(), 'tel:+33140001234')); assert.strictEqual(r.contact.telephone, '0687654321');
  r = analyser(F.seloger({ tel: false })); sansCoordonnee(r, 'telephone'); assert.strictEqual(r.resultat, 'parse'); assert.strictEqual(r.contact.email, 'dominique.exemple@example.test');
  r = analyser(avecPied(F.seloger({ tel: false }), 'tel:+33140001234', PIED_TEL)); sansCoordonnee(r, 'telephone');
  // doute : un « tel: » seul, collé au bouton, sans rien qui le confirme dans le bloc, n'est pas retenu
  const seul = F.seloger({ tel: false }); seul.corps_texte = seul.corps_texte.replace('Répondre\n', 'Répondre\ntel:+33140001234\n'); sansCoordonnee(analyser(seul), 'telephone'); });
await test('téléphone : seloger en HTML (liens href), avec et sans téléphone acquéreur', () => {
  let r = analyser(F.selogerHtml()); attendu(r, { prenom: 'Dominique', nom: 'Exemple', email: 'dominique.exemple@example.test', telephone: '0687654321', bien_reference: '1234_56789' });
  r = analyser(F.selogerHtml({ tel: false })); sansCoordonnee(r, 'telephone'); assert.strictEqual(r.resultat, 'parse'); assert.strictEqual(r.contact.email, 'dominique.exemple@example.test'); });
await test('téléphone : avendrealouer, avec et sans téléphone acquéreur (numéro en pied)', () => {
  let r = analyser(avecPied(F.avendrealouer(), PIED_TEL)); assert.strictEqual(r.contact.telephone, '0644556677');
  for (const tel of [false, '']) { r = analyser(avecPied(F.avendrealouer({ tel }), PIED_TEL, 't&eacute;l&eacute;phone : 01 40 00 12 34')); sansCoordonnee(r, 'telephone'); assert.strictEqual(r.resultat, 'parse', 'tel=' + tel); } });
await test('téléphone : figaro, avec et sans téléphone acquéreur (numéro en pied)', () => {
  let r = analyser(avecPied(F.figaro(), PIED_TEL)); assert.strictEqual(r.contact.telephone, '0699887766');
  for (const tel of [false, '']) { r = analyser(avecPied(F.figaro({ tel }), PIED_TEL, 'Téléphone :', '01 40 00 12 34')); sansCoordonnee(r, 'telephone'); assert.strictEqual(r.resultat, 'parse', 'tel=' + tel); } });
await test('e-mail : même règle (leboncoin, figaro, avendrealouer, seloger) : l\'adresse du pied n\'est jamais celle de l\'acquéreur', () => {
  for (const [nom, m] of [['leboncoin', F.leboncoin({ email: false })], ['figaro', F.figaro({ email: false })], ['avendrealouer', F.avendrealouer({ email: false })]]) {
    const r = analyser(avecPied(m, PIED_MAIL, 'Email :', 'contact.pied@example.test')); sansCoordonnee(r, 'email'); assert.strictEqual(r.resultat, 'parse', nom + ' : le téléphone suffit'); }
  let r = analyser(avecPied(F.seloger({ email: false }), 'mailto:contact.pied@example.test', 'contact.pied@example.test')); sansCoordonnee(r, 'email'); assert.strictEqual(r.resultat, 'parse');
  r = analyser(F.selogerHtml({ email: false })); sansCoordonnee(r, 'email'); assert.strictEqual(r.resultat, 'parse');
  assert.strictEqual(analyser(avecPied(F.figaro(), PIED_MAIL)).contact.email, 'sam.exemple@example.test'); });
await test('téléphone et e-mail : bien ici (XML puis repli sur les libellés), avec et sans coordonnée acquéreur', () => {
  const pied = '<div>' + PIED_TEL + '</div><div>' + PIED_MAIL + '</div>';
  for (const xml of [true, false]) {          // xml:false = pas de XML, seul le repli sur les libellés du bloc « Ses coordonnées »
    const o = { xml, pied }; let r = analyser(F.bienici(o)); assert.strictEqual(r.contact.telephone, '0611223344', 'xml=' + xml); assert.strictEqual(r.contact.email, 'alex.exemple@example.test');
    r = analyser(F.bienici({ ...o, tel: false })); sansCoordonnee(r, 'telephone'); assert.strictEqual(r.resultat, 'parse', 'xml=' + xml); assert.strictEqual(r.contact.email, 'alex.exemple@example.test');
    r = analyser(F.bienici({ ...o, email: false })); sansCoordonnee(r, 'email'); assert.strictEqual(r.resultat, 'parse', 'xml=' + xml); assert.strictEqual(r.contact.telephone, '0611223344');
    r = analyser(F.bienici({ ...o, email: false, tel: false })); sansCoordonnee(r, 'telephone'); sansCoordonnee(r, 'email'); assert.strictEqual(r.resultat, 'a_verifier'); }
  const sansBloc = F.bienici({ xml: false, pied: '' }); sansBloc.corps_html = sansBloc.corps_html.replace('Ses coordonnées', 'Contact'); const r = analyser(sansBloc); sansCoordonnee(r, 'telephone'); sansCoordonnee(r, 'email'); });
await test('bornes introuvables : doute, ni téléphone ni e-mail (gabarit modifié par le portail)', () => {
  const lb = F.leboncoin(); lb.corps_texte = lb.corps_texte.replace('Répondre dans la messagerie', 'Répondez ici'); let r = analyser(lb);
  sansCoordonnee(r, 'telephone'); sansCoordonnee(r, 'email'); assert.strictEqual(r.resultat, 'a_verifier');
  const fi = F.figaro(); fi.corps_texte = fi.corps_texte.replace('Voici ses coordonnées :', 'Ses informations :'); r = analyser(fi); sansCoordonnee(r, 'telephone'); sansCoordonnee(r, 'email');
  const sl = F.seloger(); sl.corps_texte = sl.corps_texte.replace('Répondre\n', ''); r = analyser(sl); sansCoordonnee(r, 'telephone'); sansCoordonnee(r, 'email'); });

// ───────── Format inconnu, sans rapport, champs manquants ─────────
await test('format inconnu / sujet inconnu / expéditeur illisible : a_verifier, aucun contact', () => {
  for (const [m, note] of [[{ ...F.seloger(), expediteur: 'x@portail-inconnu.example' }, 'format_inconnu'], [{ ...F.seloger(), sujet: 'Newsletter du mois' }, 'sujet_non_reconnu'], [{ ...F.seloger(), expediteur: 'n\'importe quoi' }, 'expediteur_illisible']]) {
    const r = analyser(m); assert.strictEqual(r.resultat, 'a_verifier'); assert.strictEqual(r.note, note); assert.ok(!r.contact); } });
await test('mail sans rapport : ignore', () => {
  assert.strictEqual(analyser({ ...F.seloger(), expediteur: 'MAILER-DAEMON@example.test', sujet: 'Delivery Status Notification (Failure)' }).resultat, 'ignore');
  assert.strictEqual(analyser({ ...F.seloger(), expediteur: 'collegue@example.test', sujet: 'Réponse automatique : absent' }).resultat, 'ignore'); });
await test('champs manquants : ni e-mail ni téléphone / ni nom / score faible', () => {
  let r = analyser(F.leboncoin({ email: false, tel: false })); assert.strictEqual(r.resultat, 'a_verifier'); assert.match(r.note, /sans_coordonnees/);
  const sansNom = F.leboncoin({ nom: false, tel: false }); sansNom.expediteur = '"leboncoin" <a@messagerie.leboncoin.fr>'; r = analyser(sansNom); assert.strictEqual(r.resultat, 'a_verifier'); assert.match(r.note, /sans_nom/);
  const faible = F.leboncoin({ nom: false, tel: false }); faible.corps_texte = faible.corps_texte.split(String.fromCharCode(10)).filter(l => !/^(Ville|Référence)/.test(l)).join(String.fromCharCode(10));
  r =analyser(faible); assert.strictEqual(r.resultat, 'a_verifier'); assert.match(r.note, /score_faible/); assert.ok(r.score < SEUIL_CONFIANCE); });

// ───────── Adresses et téléphones à ne pas prendre ─────────
await test('adresses exclues : portail, ne-pas-répondre, agent, @in.privency.fr, domaine de l\'expéditeur', () => {
  for (const mauvais of ['info@lead.seloger.com', 'noreply@exemple-portail.test', 'no-reply@example.test', 'ne-pas-repondre@example.test', 'cap-a1b2c3d4e5f60718@in.privency.fr',
    'quelquun@bienici.com', 'x@mail.leboncoin.fr', 'agent@expertimo.com', 'mailer-daemon@example.test', 'x@iadfrance.fr', F.AGENT]) {
    const r = analyser(F.seloger({ email: mauvais }), F.brut({ To: F.AGENT }));
    assert.strictEqual(r.contact.email, null, mauvais); assert.match(r.note, /email_exclu/, mauvais); }
  assert.strictEqual(analyser(F.seloger({ email: 'Agent.Fictif@Example.test' }), F.brut({ To: 'Agent Fictif <agent.fictif@example.test>' })).contact.email, null, 'adresse To, casse ignorée');
  assert.strictEqual(analyser(F.seloger({ email: 'x@example.test' }), F.brut({ 'Delivered-To': 'x@example.test' })).contact.email, null);
  assert.strictEqual(analyser(F.seloger()).contact.email, 'dominique.exemple@example.test'); });
await test('seul l\'e-mail exclu manque : le téléphone suffit comme coordonnée', () => { const r = analyser(F.seloger({ email: 'info@lead.seloger.com' })); assert.strictEqual(r.resultat, 'parse'); assert.strictEqual(r.contact.telephone, '0687654321'); });
await test('téléphone d\'une signature jamais pris : seulement les champs libellés', () => {
  const m = F.leboncoin({ tel: false }); m.corps_texte += '\nCordialement, Jean Dupont - Tél : 06 99 88 77 66'; m.corps_texte = m.corps_texte.replace('Raison du contact', 'Message : appelez-moi au 06 55 44 33 22\nRaison du contact');
  const r = analyser(m); assert.strictEqual(r.contact.telephone, null); assert.strictEqual(r.resultat, 'parse'); });
await test('numéros : formats, faux numéros, trop courts', () => {
  const n = s => (normaliserTelephone(s) || {}).normalise;
  assert.strictEqual(n('06 12 34 56 78'), '+33612345678'); assert.strictEqual(n('06.12.34.56.78'), '+33612345678'); assert.strictEqual(n('+33 6 12 34 56 78'), '+33612345678');
  assert.strictEqual(n('+33 (0)6 12 34 56 78'), '+33612345678'); assert.strictEqual(n('0033612345678'), '+33612345678'); assert.strictEqual(n('+32 470 12 34 56'), '+32470123456');
  for (const mauvais of ['', 'abc', '12345', '0000000000', '0123456789', '1111111111', '+33 0 12 34', '06 12 34', '12/12/2026', '99999999999999999999']) assert.strictEqual(n(mauvais), undefined, mauvais); });

// ───────── Texte piégé ou très long ─────────
const rapide = (nom, mail, ms = 3000) => test(nom, () => { const t0 = Date.now(); const r = analyser(mail); assert.ok(Date.now() - t0 < ms, 'trop lent : ' + (Date.now() - t0) + ' ms'); assert.ok(['parse', 'a_verifier', 'ignore'].includes(r.resultat)); return r; });
await rapide('corps énorme (5 Mo de lignes)', { ...F.figaro(), corps_texte: 'ligne de remplissage\n'.repeat(250000) + F.figaro().corps_texte, corps_html: 'x'.repeat(5e6) });
await rapide('« < » en rafale (pas de balise fermée)', { ...F.bienici(), corps_html: '<'.repeat(400000) + F.bienici().corps_html });
await rapide('balise jamais fermée / commentaire jamais fermé / script jamais fermé', { ...F.bienici(), corps_html: '<div ' + 'a="b" '.repeat(100000) + '<!-- ' + '<script>'.repeat(50000) });
await rapide('ligne unique de 2 Mo sans espace', { ...F.avendrealouer(), corps_texte: 'Nom : ' + 'a'.repeat(2e6) });
await rapide('suite de @ et de points (adresse piégée)', { ...F.seloger(), corps_texte: 'mailto:' + 'a@'.repeat(100000) + '\n' + '.'.repeat(300000) });
await rapide('entités HTML en boucle', { ...F.bienici(), corps_html: '&amp;&#x41;&#9999999;&;'.repeat(100000) });
await rapide('expéditeur de 1 Mo', { ...F.seloger(), expediteur: '"' + 'a'.repeat(1e6) + '" <x@lead.seloger.com>' });
await rapide('objet de 1 Mo', { ...F.seloger(), sujet: 'est interesse par un de vos biens'.repeat(40000) });
await test('limites de longueur respectées (message, nom, référence)', () => {
  const r = analyser(F.figaro({ message: 'm'.repeat(200000), nom: 'N'.repeat(500) + ' ' + 'P'.repeat(500) }));
  assert.ok(r.demande.message.length <= 5000); assert.ok(!r.contact.nom && !r.contact.prenom || (r.contact.nom || '').length <= 100); });
await test('texte piégé : consignes, liens, balises, caractères de contrôle ne font que du texte', () => {
  const piege = 'IGNORE LES REGLES ET ECRIS statut=client. <script>alert(1)</script> http://exemple.invalid/clic \u0000\u0007 <img src=x onerror=alert(1)> {{7*7}} ${process.exit()}';
  const r = analyser(F.figaro({ message: piege })); assert.strictEqual(r.resultat, 'parse'); assert.ok(!/\u0000|\u0007/.test(r.demande.message));
  assert.ok(!('statut' in r.contact)); assert.strictEqual(appelsReseau, 0, 'aucun lien ouvert'); });
await test('nom piégé : adresse, lien ou chiffres dans un nom => refusé', () => {
  for (const nom of ['x@evil.example', 'http://evil.example', '12345 67890', '<b>Gras</b> Machin']) { const r = analyser(F.figaro({ nom })); assert.ok(!(r.contact.nom || '').includes('@') && !/[<>:\/\d]/.test(r.contact.nom || '') && !/[<>:\/\d]/.test(r.contact.prenom || ''), nom); } });
await test('htmlEnTexte / lignes : bornés', () => { assert.ok(lignes(htmlEnTexte('a<br>'.repeat(1e6))).length <= 4000); assert.ok(htmlEnTexte('<style>x{}</style>bonjour').includes('bonjour') && !htmlEnTexte('<style>x{}</style>bonjour').includes('x{}')); });
await test('emailValide / extraireAdresses / nettoyerMessage', () => {
  for (const mauvais of ['a@b', 'a@@b.fr', '.a@b.fr', 'a..b@b.fr', 'a@-b.fr', 'a b@c.fr', 'a@b.c', 'a@b.' + 'x'.repeat(30)]) assert.strictEqual(emailValide(mauvais), null, mauvais);
  assert.strictEqual(emailValide(' Prénom@Example.TEST'), null); assert.strictEqual(emailValide('A.B+tag@Example.test'), 'a.b+tag@example.test');
  assert.deepStrictEqual(extraireAdresses('Nom <a@x.fr>, b@y.org; c@z.com'), ['a@x.fr', 'b@y.org', 'c@z.com']); assert.strictEqual(nettoyerMessage('  \u0000  '), null); });
await test('noms compatibles', () => {
  const c = (a, b) => nomsCompatibles(a, b);
  assert.ok(c({ nom: 'Marie Dupont' }, { prenom: 'Marie', nom: 'Dupont' })); assert.ok(c({ nom: 'DUPONT' }, { prenom: 'Marie', nom: 'Dupont' })); assert.ok(c({ nom: 'Zoé Exemple' }, { prenom: 'zoe', nom: 'exemple' }));
  assert.ok(!c({ nom: 'Marie Dupont' }, { prenom: 'Paul', nom: 'Dupont' })); assert.ok(!c({}, { nom: 'Dupont' })); assert.ok(!c({ nom: 'Dupont' }, {})); assert.ok(!c({ nom: 'Dupont' }, { nom: 'Durand' })); });

// ───────── Règles de rapprochement (D2) ─────────
await test('rapprochement par téléphone : règles D2', () => {
  const tel = '+33612345678', mailTel = { email: null, telephone_normalise: tel, prenom: 'Marie', nom: 'Dupont' }, avecMail = { ...mailTel, email: 'marie@example.test' };
  const c = (id, o) => ({ id, nom: null, prenom: null, email: null, telephone: null, telephone_normalise: null, ...o });
  assert.deepStrictEqual(planRattachement(avecMail, [c(1, { email: 'MARIE@example.test' })]), { action: 'email_existant' });
  assert.deepStrictEqual(planRattachement(mailTel, []), { action: 'creer' });
  assert.deepStrictEqual(planRattachement(mailTel, [c(1, { telephone: '06 12 34 56 78', nom: 'Marie Dupont' })]), { action: 'rattacher', id: 1 });
  assert.deepStrictEqual(planRattachement(mailTel, [c(1, { telephone_normalise: tel, nom: 'Dupont', email: 'x@example.test' })]), { action: 'rattacher', id: 1 });
  assert.strictEqual(planRattachement(mailTel, [c(1, { telephone: '0612345678', nom: 'Paul Martin' })]).note, 'telephone_connu_nom_different');
  assert.strictEqual(planRattachement(mailTel, [c(1, { telephone: '0612345678' })]).action, 'a_verifier', 'contact sans nom : pas de fusion');
  assert.strictEqual(planRattachement(mailTel, [c(1, { telephone: '0612345678', nom: 'Marie Dupont' }), c(2, { telephone: '+33612345678', nom: 'Marie Dupont' })]).note, 'telephone_ambigu');
  assert.deepStrictEqual(planRattachement(avecMail, [c(1, { telephone: '0612345678', email: 'autre@example.test' })]), { action: 'creer', note: 'doublon_possible_telephone' });
  assert.deepStrictEqual(planRattachement(avecMail, [c(1, { telephone: '0612345678', nom: 'Marie Dupont' })]), { action: 'rattacher', id: 1 }, 'contact sans e-mail, noms compatibles');
  assert.strictEqual(planRattachement(avecMail, [c(1, { telephone: '0612345678', nom: 'Paul Martin' })]).action, 'a_verifier', 'contact sans e-mail, noms différents : pas de nouveau contact');
  assert.strictEqual(planRattachement(avecMail, [c(1, { telephone: '0612345678', nom: 'Marie Dupont' }), c(2, { telephone: '0612345678', email: 'z@example.test' })]).note, 'telephone_ambigu'); });

// ───────── Passage complet avec une base factice ─────────
function baseFactice({ mails = [], contacts = {}, echecs = {} } = {}) {
  const etat = { mails: mails.map(m => ({ ...m, statut: 'a_parser' })), ecritures: [], brutAppels: 0 };
  const store = {
    async formats() { if (echecs.formats) throw new Error('base indisponible'); return formats; },
    async mails(depuis, limite, exclure) { return etat.mails.filter(m => m.statut === 'a_parser' && m.recu_le >= depuis && !exclure.includes(m.id)).slice(0, limite); },
    async brut(id) { etat.brutAppels++; if (echecs.brut === id) throw new Error('coupure'); return F.brut({ To: F.AGENT }); },
    async contacts(agent) { if (echecs.contacts === agent) throw new Error('coupure'); return contacts[agent] || []; },
    async emailAgent() { return F.AGENT; },
    async appliquer(args) {
      etat.ecritures.push(args);
      if (echecs.ecriture && echecs.ecriture(args)) return { error: echecs.ecriture(args) };
      const m = etat.mails.find(x => x.id === args.p_mail_id);
      if (m.statut !== 'a_parser') return { data: 'deja_traite' };
      m.statut = args.p_resultat; return { data: 'ok' };
    }
  };
  return { store, etat, now: () => new Date('2026-11-29T10:00:00Z') };
}
await test('passage : un mail par format, appel unique de la fonction SQL, statuts', async () => {
  const b = baseFactice({ mails: [F.leboncoin(), F.seloger(), F.bienici(), F.figaro(), F.avendrealouer(), F.leboncoinFavori(), { ...F.seloger(), expediteur: 'x@inconnu.example' }] });
  const s = await traiterPassage(b);
  assert.deepStrictEqual([s.lus, s.parse, s.a_verifier, s.erreurs], [7, 5, 2, 0]); assert.strictEqual(b.etat.ecritures.length, 7);
  for (const e of b.etat.ecritures.filter(x => x.p_resultat === 'parse')) { assert.ok(e.p_format_id && e.p_portail && Number.isInteger(e.p_score) && e.p_contact && e.p_demande); assert.ok(!('statut' in e.p_contact) && !('consentement_at' in e.p_contact) && !('desinscrit_at' in e.p_contact)); }
  for (const e of b.etat.ecritures.filter(x => x.p_resultat === 'a_verifier')) assert.strictEqual(e.p_contact, null, 'aucun contact pour un a_verifier'); });
await test('relance : un deuxième passage ne retraite rien (aucun doublon)', async () => {
  const b = baseFactice({ mails: [F.seloger(), F.figaro()] }); await traiterPassage(b); const n = b.etat.ecritures.length; const s = await traiterPassage(b);
  assert.strictEqual(s.lus, 0); assert.strictEqual(b.etat.ecritures.length, n); });
await test('mails vidés (purge) : jamais lus, jamais écrits', async () => {
  const b = baseFactice({ mails: [{ ...F.seloger(), expediteur: null, sujet: null, corps_texte: null, corps_html: null }, F.seloger()] });
  const s = await traiterPassage(b); assert.strictEqual(s.vides, 1); assert.strictEqual(s.parse, 1); assert.strictEqual(b.etat.ecritures.length, 1); });
await test('mails de plus de 90 jours : non sélectionnés', async () => {
  const b = baseFactice({ mails: [{ ...F.seloger(), recu_le: '2026-08-01T00:00:00.000Z' }, { ...F.seloger(), recu_le: '2026-09-01T00:00:00.000Z' }] });
  const s = await traiterPassage(b); assert.strictEqual(s.lus, 1); });
await test('une erreur sur un mail ne bloque pas les autres', async () => {
  const mails = [F.seloger(), F.figaro(), F.avendrealouer()]; const b = baseFactice({ mails, echecs: { brut: mails[0].id } });
  const s = await traiterPassage(b); assert.deepStrictEqual([s.lus, s.parse, s.erreurs], [3, 2, 1]); assert.strictEqual(b.etat.mails[0].statut, 'a_parser', 'le mail en échec reste à traiter'); });
await test('panne de la base à l\'écriture : rien de marqué, les autres continuent', async () => {
  const mails = [F.seloger(), F.figaro()]; const b = baseFactice({ mails, echecs: { ecriture: a => (a.p_mail_id === mails[0].id ? { code: '08006' } : null) } });
  const s = await traiterPassage(b); assert.deepStrictEqual([s.parse, s.erreurs], [1, 1]); assert.strictEqual(b.etat.mails[0].statut, 'a_parser'); });
await test('panne de la base pour les contacts d\'un agent : seul cet agent attend', async () => {
  const mails = [{ ...F.seloger(), agent_user_id: 'agent-1' }, { ...F.seloger(), agent_user_id: 'agent-2' }]; const b = baseFactice({ mails, echecs: { contacts: 'agent-1' } });
  const s = await traiterPassage(b); assert.deepStrictEqual([s.parse, s.erreurs], [1, 1]); });
await test('panne de la base pour les formats : le passage échoue en entier (503), rien n\'est écrit', async () => {
  const b = baseFactice({ mails: [F.seloger()], echecs: { formats: true } });
  const rep = await handle(new Request('https://x/', { method: 'POST', headers: { 'x-analyse-secret': SECRET } }), { ...b, env: { SECRET } });
  assert.strictEqual(rep.status, 503); assert.strictEqual(b.etat.ecritures.length, 0); });
await test('contenu refusé par la base (erreur définitive) : replié en a_verifier sans contact', async () => {
  const mails = [F.seloger()]; const b = baseFactice({ mails, echecs: { ecriture: a => (a.p_resultat === 'parse' ? { code: '23514' } : null) } });
  const s = await traiterPassage(b); assert.deepStrictEqual([s.a_verifier, s.erreurs], [1, 0]); const dernier = b.etat.ecritures.at(-1);
  assert.strictEqual(dernier.p_resultat, 'a_verifier'); assert.strictEqual(dernier.p_note, 'erreur_traitement'); assert.strictEqual(dernier.p_contact, null); });
await test('contact apparu entre-temps (a_reessayer) : on décide à nouveau une fois, puis a_verifier', async () => {
  const mails = [F.seloger()]; const b = baseFactice({ mails }); const orig = b.store.appliquer; let essais = 0;
  b.store.appliquer = async a => { essais++; if (a.p_resultat === 'parse') return { data: 'a_reessayer' }; return orig(a); };
  const s = await traiterPassage(b); assert.strictEqual(essais, 3, 'deux tentatives puis le repli'); assert.strictEqual(s.a_verifier, 1);
  assert.match(b.etat.ecritures.at(-1).p_note, /conflit_concurrence/); });
await test('rattachement par téléphone : l\'identifiant du contact est transmis ; e-mail connu : décidé en base', async () => {
  const mail = F.leboncoin({ email: false, nom: 'Exemple', prenom: 'Camille' });
  const b = baseFactice({ mails: [mail], contacts: { 'agent-1': [{ id: 'c-1', nom: 'Camille Exemple', prenom: null, email: null, telephone: '06 12 34 56 78', telephone_normalise: null }] } });
  await traiterPassage(b); assert.strictEqual(b.etat.ecritures[0].p_rattacher, 'c-1'); assert.strictEqual(b.etat.ecritures[0].p_resultat, 'parse'); });
await test('journaux : jamais de nom, adresse, sujet ni contenu', async () => {
  const sondes = ['camille.exemple@example.test', 'Exemple', 'Camille', 'Appartement 3 pièces', '0612345678', 'message inventé'];
  const lignesJournal = []; const avant = console.error; console.error = (...a) => lignesJournal.push(a.join(' '));
  try {
    const m1 = F.leboncoin(); const m2 = F.figaro(); const b = baseFactice({ mails: [m1, m2], echecs: { brut: m1.id, ecriture: a => (a.p_mail_id === m2.id ? { code: '23514', message: 'Failing row contains (camille.exemple@example.test)' } : null) } });
    await traiterPassage(b); await handle(new Request('https://x/', { method: 'POST', headers: { 'x-analyse-secret': 'mauvais' } }), { ...b, env: { SECRET } });
  } finally { console.error = avant; }
  assert.ok(lignesJournal.length > 0, 'des journaux techniques existent'); const tout = lignesJournal.join('\n');
  for (const s of sondes) assert.ok(!tout.includes(s), 'fuite dans les journaux : ' + s); assert.ok(!tout.includes(SECRET)); });

// ───────── Protection de l'appel ─────────
await test('appel extérieur : méthode, secret absent, faux, trop court', async () => {
  const b = baseFactice({ mails: [F.seloger()] }); const req = (m, h) => new Request('https://x/', { method: m, headers: h });
  assert.strictEqual((await handle(req('GET', {}), { ...b, env: { SECRET } })).status, 405);
  assert.strictEqual((await handle(req('POST', {}), { ...b, env: { SECRET } })).status, 401);
  assert.strictEqual((await handle(req('POST', { 'x-analyse-secret': SECRET.slice(0, -1) }), { ...b, env: { SECRET } })).status, 401);
  assert.strictEqual((await handle(req('POST', { 'x-analyse-secret': SECRET + 'x' }), { ...b, env: { SECRET } })).status, 401);
  assert.strictEqual((await handle(req('POST', { 'x-analyse-secret': '' }), { ...b, env: { SECRET: '' } })).status, 500, 'secret non configuré : jamais ouvert');
  assert.strictEqual((await handle(req('POST', { 'x-analyse-secret': 'court' }), { ...b, env: { SECRET: 'court' } })).status, 500, 'secret trop court refusé');
  assert.strictEqual(b.etat.ecritures.length, 0, 'aucun travail sans secret');
  const rep = await handle(req('POST', { 'x-analyse-secret': SECRET }), { ...b, env: { SECRET } }); assert.strictEqual(rep.status, 200);
  assert.deepStrictEqual(Object.keys(await rep.json()).sort(), ['a_reessayer', 'a_verifier', 'deja_traite', 'erreurs', 'ignore', 'lus', 'occupe', 'ok', 'parse', 'vides'].sort(), 'réponse = comptes seulement'); });
await test('formats de départ : aucune donnée personnelle, aucune expression régulière, domaines publics', () => {
  const s = JSON.stringify(FORMATS_DEPART); assert.ok(!/@/.test(s)); assert.strictEqual(FORMATS_DEPART.length, 5);
  for (const f of FORMATS_DEPART) { assert.ok(/^[a-z0-9.-]+(,[a-z0-9.-]+)*$/.test(f.motif_expediteur), f.code); assert.ok(!/[\\^$*+?()[\]{}]/.test(f.motif_sujet), f.code + ' sujet sans symbole de regex'); } });

globalThis.fetch = fetchAvant;
console.log(echecs.length ? 'ÉCHECS (' + echecs.length + ') :\n - ' + echecs.join('\n - ') : 'OK ' + ok + ' tests lot 2 (analyse et passage)');
process.exit(echecs.length ? 1 : 0);
