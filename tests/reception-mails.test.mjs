// LOT 1 réception des mails : Edge Function « reception-mails » (signature, tri des adresses, écriture, erreurs, limites), sans réseau.
// Tous les exemples sont inventés (domaines example.*, agents fictifs).
import assert from 'assert';
import crypto from 'crypto';
import { handle, traiterEvenement, lireLimite, extraireAdresses, propre, LIMITES } from '../supabase/functions/reception-mails/handler.js';

const SECRET = 'whsec_' + Buffer.from('secret-de-test-inventé-0123456789').toString('base64');
const NOW = new Date('2026-11-29T10:00:00Z');
const A1 = 'agent-1', A2 = 'agent-2';
const ADR1 = 'cap-a1b2c3d4e5f60718@in.privency.fr', ADR2 = 'cap-99887766aabbccdd@in.privency.fr';

function signer(corps, { ts = Math.floor(NOW.getTime() / 1000), id = 'msg_test1', secret = SECRET } = {}) {
  const cle = Buffer.from(secret.replace('whsec_', ''), 'base64');
  const sig = crypto.createHmac('sha256', cle).update(`${id}.${ts}.${corps}`).digest('base64');
  return { 'svix-id': id, 'svix-timestamp': String(ts), 'svix-signature': 'v1,' + sig, 'content-type': 'application/json' };
}
const evenement = (over = {}, type = 'email.received') => ({ type, created_at: '2026-11-29T09:59:59Z',
  data: { email_id: 'em-1', created_at: '2026-11-29T09:59:58Z', from: 'demandes@portail.example', to: [ADR1], bcc: [], cc: [], received_for: [],
    message_id: '<m-1@portail.example>', subject: 'Nouvelle demande (fictive)', attachments: [], ...over } });
const requete = (evt, headersOver, { corpsBrut } = {}) => { const corps = corpsBrut ?? JSON.stringify(evt);
  return new Request('https://x/functions/v1/reception-mails', { method: 'POST', headers: { ...signer(corps), ...(headersOver || {}) }, body: corps }); };

const flux = (octets, { coupeApres = null, compteur = null } = {}) => { let i = 0; const T = 16384;
  return new ReadableStream({ pull(c) { if (coupeApres !== null && i >= coupeApres) { c.error(new Error('coupure')); return; }
    if (i >= octets.length) { c.close(); return; } const m = octets.subarray(i, Math.min(i + T, octets.length)); i += m.length; if (compteur) compteur.lus = i; c.enqueue(m); } }); };

// Base factice : mail_adresses (lecture) et mail_bruts (upsert avec ignoreDuplicates).
function baseFactice({ adresses = [{ adresse: ADR1, agent_user_id: A1, actif: true }], erreurSelect = null, refus = () => null } = {}) {
  const bruts = [], tentatives = [];
  return { bruts, tentatives, adresses,
    from(table) {
      if (table === 'mail_adresses') { const f = { l: [] };
        const q = { select() { return q; }, in(c, v) { f.in = v; return q; }, eq(c, v) { f.actif = v; return q; },
          then(ok, ko) { const data = erreurSelect ? null : adresses.filter(a => f.in.includes(a.adresse) && a.actif === f.actif).map(a => ({ agent_user_id: a.agent_user_id, adresse: a.adresse }));
            return Promise.resolve({ data, error: erreurSelect }).then(ok, ko); } };
        return q; }
      if (table === 'mail_bruts') return { upsert: async (ligne, opts) => { tentatives.push(ligne);
        assert.strictEqual(opts.ignoreDuplicates, true, 'doublon ignoré, jamais écrasé'); assert.strictEqual(opts.onConflict, 'agent_user_id,message_id');
        const e = refus(ligne, tentatives.length); if (e) return { error: e };
        if (!bruts.some(b => b.agent_user_id === ligne.agent_user_id && b.message_id === ligne.message_id)) bruts.push(ligne); return { error: null }; } };
      throw new Error('table inattendue ' + table); } };
}

// Resend factice : /emails/receiving/:id (JSON) puis lien brut signé.
function resendFactice({ mail = {}, statut = 200, brut = 'From: a@portail.example\r\n\r\nCorps du brut fictif', reponseBrute = null, panne = null, brutStatut = 200, brutFlux = null, compteurBrut = null, corpsJson = null } = {}) {
  const appels = [];
  const f = async (url, opts = {}) => { appels.push({ url, auth: (opts.headers || {}).Authorization });
    if (panne) throw new Error(panne);
    if (String(url).startsWith('https://api.resend.com/emails/receiving/')) {
      if (statut !== 200) return new Response('{"message":"x"}', { status: statut });
      const m = { object: 'email', id: 'em-1', from: 'demandes@portail.example', to: [ADR1], subject: 'Nouvelle demande (fictive)', html: '<p>Bonjour</p>', text: 'Bonjour',
        headers: { from: 'Portail <demandes@portail.example>' }, message_id: '<m-1@portail.example>', created_at: '2026-11-29T09:59:58Z',
        raw: { download_url: 'https://fichiers.example/raw/abc?Signature=zzz', expires_at: '2026-11-29T11:00:00Z' }, attachments: [], ...mail };
      return corpsJson ? new Response(corpsJson, { status: 200 }) : new Response(JSON.stringify(m), { status: 200 }); }
    if (String(url).startsWith('https://fichiers.example/')) {
      if (brutStatut !== 200) return new Response('x', { status: brutStatut });
      return new Response(brutFlux || (reponseBrute ?? brut), { status: 200 }); }
    throw new Error('URL inattendue'); };
  f.appels = appels; return f; }

const env = { WEBHOOK_SECRET: SECRET, API_KEY: 're_test_cle' };
const deps = (db, fetch) => ({ env, db, fetch, now: () => NOW });
const appeler = async (evt, d, headers) => { const r = await handle(requete(evt, headers), d); return { status: r.status, corps: await r.json() }; };

// Journaux : jamais d'adresse, de sujet ni de contenu.
const journaux = []; const ancienErr = console.error; console.error = (...a) => journaux.push(a.join(' '));

// ── 1. Signature : valide, fausse, périmée, absente, corps modifié
{ const db = baseFactice(), rs = resendFactice(); const r = await appeler(evenement(), deps(db, rs));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.bruts.length, 1, 'mail valide : une ligne');
  const l = db.bruts[0];
  assert.strictEqual(l.agent_user_id, A1); assert.strictEqual(l.message_id, '<m-1@portail.example>'); assert.strictEqual(l.statut, 'a_parser'); assert.strictEqual(l.erreur, null);
  assert.strictEqual(l.expediteur, 'Portail <demandes@portail.example>'); assert.strictEqual(l.sujet, 'Nouvelle demande (fictive)');
  assert.strictEqual(l.corps_texte, 'Bonjour'); assert.strictEqual(l.corps_html, '<p>Bonjour</p>'); assert(l.message_brut.includes('Corps du brut fictif')); assert.strictEqual(l.recu_le, '2026-11-29T09:59:58.000Z');
  assert(rs.appels[0].url.includes('html_format=cid'), 'images en ligne non incluses dans le HTML');
  assert.strictEqual(rs.appels[0].auth, 'Bearer re_test_cle'); assert.strictEqual(rs.appels[1].auth, undefined, 'le lien du brut ne reçoit jamais la clé API'); }
for (const [nom, hdr] of [['fausse', { 'svix-signature': 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }], ['absente', { 'svix-signature': '' }], ['sans id', { 'svix-id': '' }],
  ['périmée', signer(JSON.stringify(evenement()), { ts: Math.floor(NOW.getTime() / 1000) - 600 })], ['du futur', signer(JSON.stringify(evenement()), { ts: Math.floor(NOW.getTime() / 1000) + 600 })],
  ['autre secret', signer(JSON.stringify(evenement()), { secret: 'whsec_' + Buffer.from('un-autre-secret-0123456789abcdef').toString('base64') })]]) {
  const db = baseFactice(), rs = resendFactice(); const r = await appeler(evenement(), deps(db, rs), hdr);
  assert.strictEqual(r.status, 401, 'signature ' + nom + ' : refus'); assert.strictEqual(db.tentatives.length + rs.appels.length, 0, 'signature ' + nom + ' : rien écrit, rien appelé'); }
{ const db = baseFactice(), rs = resendFactice(); const evt = evenement(); const h = signer(JSON.stringify(evt));
  const r = await handle(new Request('https://x', { method: 'POST', headers: h, body: JSON.stringify(evt) + ' ' }), deps(db, rs));
  assert.strictEqual(r.status, 401, 'corps modifié après signature : refus'); assert.strictEqual(db.tentatives.length, 0); }
{ const db = baseFactice(), rs = resendFactice(); const r = await handle(new Request('https://x', { method: 'GET' }), deps(db, rs)); assert.strictEqual(r.status, 405, 'GET refusé'); }
{ const db = baseFactice(); const r = await handle(requete(evenement()), { ...deps(db, resendFactice()), env: { ...env, WEBHOOK_SECRET: '' } }); assert.strictEqual(r.status, 500, 'secret absent : refus, rien écrit'); assert.strictEqual(db.tentatives.length, 0); }
{ const gros = 'x'.repeat(LIMITES.webhook + 10), db = baseFactice();
  const r = await handle(new Request('https://x', { method: 'POST', headers: signer(gros), body: gros }), deps(db, resendFactice())); assert.strictEqual(r.status, 413, 'corps de webhook démesuré'); }

// ── 2. Autre événement, JSON invalide signé
{ const db = baseFactice(), rs = resendFactice(); const r = await appeler(evenement({}, 'email.delivered'), deps(db, rs));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.tentatives.length + rs.appels.length, 0, 'autre événement : ignoré');
  const r2 = await handle(requete(null, null, { corpsBrut: 'pas du json' }), deps(db, rs)); assert.strictEqual(r2.status, 200, 'JSON invalide mais signé : 200, ignoré'); }

// ── 3. Adresses : inconnue, inactive, hors domaine, received_for seul, majuscules, plusieurs agents
{ const db = baseFactice(), rs = resendFactice(); const r = await appeler(evenement({ to: ['inconnue-0000@in.privency.fr'] }), deps(db, rs));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.tentatives.length + rs.appels.length, 0, 'adresse inconnue : 200, rien stocké, Resend non appelé'); }
{ const db = baseFactice({ adresses: [{ adresse: ADR1, agent_user_id: A1, actif: false }] }), rs = resendFactice(); const r = await appeler(evenement(), deps(db, rs));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.tentatives.length + rs.appels.length, 0, 'adresse inactive : 200, rien stocké'); }
{ const db = baseFactice(), rs = resendFactice(); const r = await appeler(evenement({ to: ['quelquun@example.org'] }), deps(db, rs)); assert.strictEqual(r.status, 200); assert.strictEqual(db.tentatives.length, 0, 'hors domaine : ignoré'); }
{ const db = baseFactice(), rs = resendFactice(); const r = await appeler(evenement({ to: ['agent@agence.example'], received_for: [ADR1.toUpperCase()] }), deps(db, rs));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.bruts.length, 1, 'adresse seulement dans received_for (majuscules) : trouvée'); assert.strictEqual(db.bruts[0].agent_user_id, A1); }
{ const db = baseFactice({ adresses: [{ adresse: ADR1, agent_user_id: A1, actif: true }, { adresse: ADR2, agent_user_id: A2, actif: true }] }), rs = resendFactice();
  const r = await appeler(evenement({ to: [ADR1, 'Nom <' + ADR2 + '>'] }), deps(db, rs));
  assert.strictEqual(r.status, 200); assert.deepStrictEqual(db.bruts.map(b => b.agent_user_id).sort(), [A1, A2], 'deux agents : une ligne par agent');
  assert.strictEqual(rs.appels.filter(a => a.url.includes('/emails/receiving/')).length, 1, 'Resend interrogé une seule fois'); }
assert.deepStrictEqual(extraireAdresses({ to: ['A@IN.PRIVENCY.FR', 'x@in.privency.fr.evil.example', '../@in.privency.fr'], received_for: null }), ['a@in.privency.fr'], 'adresses douteuses écartées');

// ── 4. Doublon : un même mail reçu deux fois ne crée qu'une ligne et ne modifie pas la première
{ const db = baseFactice(); await appeler(evenement(), deps(db, resendFactice()));
  const r = await appeler(evenement(), deps(db, resendFactice({ mail: { text: 'AUTRE CONTENU', subject: 'autre' } })));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.bruts.length, 1, 'doublon : une seule ligne'); assert.strictEqual(db.bruts[0].corps_texte, 'Bonjour', 'première ligne inchangée'); }
{ const db = baseFactice(); await appeler(evenement(), deps(db, resendFactice({ mail: { message_id: null } })));
  assert.strictEqual(db.bruts[0].message_id, '<m-1@portail.example>', 'message_id repris du webhook');
  const d2 = baseFactice(); await appeler(evenement({ message_id: null }), deps(d2, resendFactice({ mail: { message_id: '' } })));
  assert.strictEqual(d2.bruts[0].message_id, 'em-1', 'à défaut : identifiant Resend'); }

// ── 5. Pannes Resend : temporaires (503) et définitive propre au mail
for (const [nom, opts] of [['500', { statut: 500 }], ['clé refusée 401', { statut: 401 }], ['clé refusée 403', { statut: 403 }], ['429', { statut: 429 }], ['404 (pas encore visible)', { statut: 404 }],
  ['réseau coupé', { panne: 'ECONNRESET' }], ['réponse non JSON', { corpsJson: '<html>oups' }], ['lien brut en panne', { brutStatut: 503 }], ['lien brut expiré', { brutStatut: 403 }]]) {
  const db = baseFactice(); const r = await appeler(evenement(), deps(db, resendFactice(opts)));
  assert.strictEqual(r.status, 503, nom + ' : 503 pour que Resend réessaie'); assert.strictEqual(db.bruts.length, 0, nom + ' : rien écrit à moitié'); }
{ const db = baseFactice(), rs = resendFactice({ statut: 422 }); const r = await appeler(evenement(), deps(db, rs));
  assert.strictEqual(r.status, 200, 'erreur définitive Resend : 200'); assert.strictEqual(db.bruts.length, 1);
  assert.strictEqual(db.bruts[0].statut, 'erreur'); assert.strictEqual(db.bruts[0].erreur, 'resend_http_422'); assert.strictEqual(db.bruts[0].corps_texte, null); assert.strictEqual(db.bruts[0].expediteur, null, 'ligne minimale sans donnée personnelle'); }
{ const db = baseFactice(), rs = resendFactice({ statut: 503 }); const r1 = await appeler(evenement(), deps(db, rs)); assert.strictEqual(r1.status, 503);
  const r2 = await appeler(evenement(), deps(db, resendFactice())); assert.strictEqual(r2.status, 200); assert.strictEqual(db.bruts.length, 1, 'après la panne, la nouvelle tentative écrit le mail'); }

// ── 6. Pannes base
{ const db = baseFactice({ erreurSelect: { code: '57014', message: 'timeout' } }), rs = resendFactice(); const r = await appeler(evenement(), deps(db, rs));
  assert.strictEqual(r.status, 503, 'base indisponible (lecture) : 503'); assert.strictEqual(rs.appels.length, 0); }
{ const db = baseFactice({ refus: () => ({ code: '', message: 'fetch failed' }) }); const r = await appeler(evenement(), deps(db, resendFactice()));
  assert.strictEqual(r.status, 503, 'base indisponible (écriture) : 503'); assert.strictEqual(db.tentatives.length, 1, 'erreur temporaire : pas de ligne minimale'); }
{ const db = baseFactice({ refus: (l, n) => n === 1 ? { code: 'PGRST301', message: 'x' } : null }); const r1 = await appeler(evenement(), deps(db, resendFactice())); assert.strictEqual(r1.status, 503);
  const r2 = await appeler(evenement(), deps(db, resendFactice())); assert.strictEqual(r2.status, 200); assert.strictEqual(db.bruts.length, 1, 'nouvelle tentative réussie'); }
{ const db = baseFactice({ adresses: [{ adresse: ADR1, agent_user_id: A1, actif: true }, { adresse: ADR2, agent_user_id: A2, actif: true }], refus: l => l.agent_user_id === A2 ? { code: '', message: 'x' } : null });
  const r = await appeler(evenement({ to: [ADR1, ADR2] }), deps(db, resendFactice())); assert.strictEqual(r.status, 503, 'un agent en échec : 503'); assert.strictEqual(db.bruts.length, 1);
  const db2 = baseFactice(); db2.adresses.push({ adresse: ADR2, agent_user_id: A2, actif: true }); db2.bruts.push(...db.bruts);
  const r2 = await appeler(evenement({ to: [ADR1, ADR2] }), deps(db2, resendFactice())); assert.strictEqual(r2.status, 200); assert.strictEqual(db2.bruts.length, 2, 'la reprise complète sans doublon pour le premier agent'); }

// ── 7. Contenu que la base refuse : nettoyage, puis ligne minimale, puis 503 si même celle-ci échoue
{ const db = baseFactice({ refus: l => /[\u0000]/.test(JSON.stringify(l).replace(/\\u0000/g, '\u0000')) ? { code: '22P05', message: 'unicode' } : null });
  const r = await appeler(evenement(), deps(db, resendFactice({ mail: { text: 'Bon\u0000jour', html: '<p>\u0000x\uD800</p>', subject: 'Su\u0000jet' }, reponseBrute: 'brut\u0000nul' })));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.bruts.length, 1); const l = db.bruts[0];
  assert.strictEqual(l.statut, 'a_parser', 'caractères nuls nettoyés : ligne normale'); assert(!/\u0000/.test(JSON.stringify(l).replace(/\\u0000/g, '\u0000')));
  assert.strictEqual(l.corps_texte, 'Bonjour'); assert.strictEqual(l.sujet, 'Sujet'); assert.strictEqual(l.corps_html, '<p>x�</p>', 'moitié de caractère Unicode remplacée'); }
{ const db = baseFactice({ refus: l => l.statut !== 'erreur' ? { code: '22021', message: 'encodage' } : null }); const r = await appeler(evenement(), deps(db, resendFactice()));
  assert.strictEqual(r.status, 200, 'contenu refusé : 200 après ligne minimale'); assert.strictEqual(db.tentatives.length, 2); const l = db.bruts[0];
  assert.strictEqual(l.statut, 'erreur'); assert.strictEqual(l.erreur, 'insertion_refusee_22021'); assert.strictEqual(l.message_id, '<m-1@portail.example>');
  assert.deepStrictEqual(Object.keys(l).sort(), ['agent_user_id', 'erreur', 'message_id', 'recu_le', 'statut'], 'ligne minimale : aucune donnée de contenu'); }
{ const db = baseFactice({ refus: () => ({ code: '22021', message: 'encodage' }) }); const r = await appeler(evenement(), deps(db, resendFactice()));
  assert.strictEqual(r.status, 503, 'même la ligne minimale refusée : 503'); assert.strictEqual(db.bruts.length, 0); }

// ── 8. Limites appliquées pendant le téléchargement
{ const db = baseFactice(); const gros = 'é'.repeat(LIMITES.texte + 5000);
  const r = await appeler(evenement(), deps(db, resendFactice({ mail: { text: gros, html: '<p>' + 'a'.repeat(LIMITES.html + 10) + '</p>' } })));
  assert.strictEqual(r.status, 200); const l = db.bruts[0]; assert.strictEqual(l.corps_texte.length, LIMITES.texte); assert.strictEqual(l.corps_html.length, LIMITES.html);
  assert.strictEqual(l.statut, 'a_verifier'); assert.strictEqual(l.erreur, 'texte_tronque;html_tronque', 'noté dans erreur, sans donnée personnelle'); }
{ const db = baseFactice(), compteur = { lus: 0 }, total = LIMITES.brut * 5, octets = new Uint8Array(total).fill(65);
  const r = await appeler(evenement(), deps(db, resendFactice({ brutFlux: flux(octets, { compteur }) })));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.bruts[0].message_brut.length, LIMITES.brut, 'brut limité'); assert.strictEqual(db.bruts[0].erreur, 'message_brut_tronque'); assert.strictEqual(db.bruts[0].statut, 'a_verifier');
  assert(compteur.lus < total / 2, 'le téléchargement s\'arrête au lieu de tout charger (' + compteur.lus + ' octets lus sur ' + total + ')'); }
{ const db = baseFactice(), enorme = JSON.stringify({ id: 'em-1', html: 'z'.repeat(LIMITES.reponseApi + 1000) });
  const r = await appeler(evenement(), deps(db, resendFactice({ corpsJson: enorme })));
  assert.strictEqual(r.status, 200, 'réponse Resend démesurée : 200'); assert.strictEqual(db.bruts[0].statut, 'a_verifier'); assert.strictEqual(db.bruts[0].erreur, 'api_reponse_trop_grosse'); assert.strictEqual(db.bruts[0].corps_html, null); }
{ const db = baseFactice(); const r = await appeler(evenement(), deps(db, resendFactice({ mail: { raw: null } })));
  assert.strictEqual(r.status, 200); assert.strictEqual(db.bruts[0].message_brut, null); assert.strictEqual(db.bruts[0].erreur, 'message_brut_absent'); assert.strictEqual(db.bruts[0].statut, 'a_verifier'); }
// Coupure en cours de téléchargement et encodage inattendu
{ const db = baseFactice(); const r = await appeler(evenement(), deps(db, resendFactice({ brutFlux: flux(new Uint8Array(100000).fill(66), { coupeApres: 20000 }) })));
  assert.strictEqual(r.status, 503, 'coupure en cours de route : proprement en 503 (retentée), rien d\'écrit'); assert.strictEqual(db.bruts.length, 0); }
{ const db = baseFactice(); const bizarre = new Uint8Array([0x46, 0x72, 0x6f, 0x6d, 0x3a, 0x20, 0xff, 0xfe, 0xc3, 0x28, 0xe2, 0x82, 0x0d, 0x0a, 0xe2, 0x82]);
  const r = await appeler(evenement(), deps(db, resendFactice({ brutFlux: flux(bizarre) })));
  assert.strictEqual(r.status, 200, 'octets invalides en UTF-8 : pas d\'échec'); assert(db.bruts[0].message_brut.startsWith('From: ')); assert(db.bruts[0].message_brut.includes('�')); assert.strictEqual(db.bruts[0].statut, 'a_parser'); }
{ const lu = await lireLimite(flux(new TextEncoder().encode('é'.repeat(10))), 5); assert.strictEqual(lu.tronque, true); assert.strictEqual(lu.texte.length, 3, 'coupure au milieu d\'un caractère : pas d\'exception'); }
assert.strictEqual(propre('a\u0000b'), 'ab'); assert.strictEqual(propre(null), null);

// ── 9. Mail de confirmation de transfert Gmail : conservé et repérable
{ const db = baseFactice(); const r = await appeler(evenement({ from: 'forwarding-noreply@google.com' }), deps(db, resendFactice({ mail: { from: 'forwarding-noreply@google.com', headers: { from: 'Équipe Gmail <forwarding-noreply@google.com>' }, text: 'Code de confirmation (fictif) : 000000' } })));
  assert.strictEqual(r.status, 200); const l = db.bruts[0]; assert.strictEqual(l.statut, 'a_verifier'); assert.strictEqual(l.erreur, 'confirmation_transfert_gmail'); assert(l.corps_texte.includes('000000'), 'contenu complet conservé'); }

// ── 10. Rattrapage : mode sans écriture, et rejeu sans doublon
{ const db = baseFactice(), rs = resendFactice(); const r = await traiterEvenement(evenement().data, { ...deps(db, rs), dryRun: true });
  assert.strictEqual(r.resultat, 'a_ecrire'); assert.strictEqual(db.tentatives.length + rs.appels.length, 0, 'dryRun : ni écriture ni appel Resend'); }
{ const db = baseFactice(); for (let i = 0; i < 3; i++) assert.strictEqual((await traiterEvenement(evenement().data, deps(db, resendFactice()))).status, 200); assert.strictEqual(db.bruts.length, 1, 'rejeu répété : jamais de doublon'); }

// ── 11. Journaux : aucune adresse, aucun sujet, aucun contenu
console.error = ancienErr;
{ const tout = journaux.join('\n'); assert(journaux.length > 0, 'des journaux techniques existent');
  for (const interdit of ['@', 'Nouvelle demande', 'Bonjour', 'portail.example', 'privency.fr', 're_test_cle', 'whsec_']) assert(!tout.includes(interdit), 'journaux sans « ' + interdit + ' »'); }

console.log('reception-mails : tous les tests passent');
