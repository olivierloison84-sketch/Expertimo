// Logique de l'Edge Function « reception-mails » (injection de dépendances pour être testée sous Node).
// LOT 1 : recevoir et ranger. Webhook Resend « email.received » -> table mail_bruts (statut a_parser).
// Rien n'est lu dans le mail, aucun lien n'est ouvert, aucune pièce jointe n'est téléchargée, aucun mail n'est envoyé.
//
// Codes de réponse (Resend réessaie sur tout code autre que 2xx, pendant ~27 h) :
//   200 : traité, ou ignoré pour une raison définitive (autre événement, adresse inconnue, mail illisible déjà noté en base)
//   401 : signature absente, fausse ou périmée (rien n'est écrit)
//   413 : corps du webhook trop gros
//   503 : erreur temporaire (Resend ou base indisponible, clé API refusée, coupure réseau...) : Resend réessaiera
// Les journaux ne contiennent jamais d'adresse, de sujet ni de contenu : identifiants techniques et codes seulement.

export const LIMITES = {
  texte: 200000,       // caractères conservés pour corps_texte
  html: 500000,        // caractères conservés pour corps_html
  brut: 2000000,       // octets lus pour message_brut (arrêt du téléchargement au-delà)
  reponseApi: 5000000, // octets lus pour la réponse JSON de Resend (arrêt du téléchargement au-delà)
  webhook: 1000000,    // octets acceptés pour le corps du webhook
  champ: 998           // expéditeur, sujet, message_id
};
const TOLERANCE_SIGNATURE_S = 300;
const DELAI_RESEND_MS = 15000;
const ADRESSE_RE = /^[a-z0-9-]+@in\.privency\.fr$/;
const EXPEDITEUR_CONFIRMATION_GMAIL = 'forwarding-noreply@google.com';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const journal = (...a) => console.error('[reception-mails]', ...a);

// ───────── Nettoyage de texte : ce que Postgres refuse (caractère nul, moitié de caractère Unicode) ─────────
export const propre = s => typeof s === 'string'
  ? s.replace(/\u0000/g, '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�')
  : null;
// Coupe à `max` caractères ; renvoie [texte, tronque].
export function coupe(s, max) {
  const t = propre(s);
  if (t === null) return [null, false];
  return t.length > max ? [propre(t.slice(0, max)), true] : [t, false];
}

// ───────── Signature du webhook (méthode Svix, appliquée au corps brut) ─────────
function egal(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function signatureValide(brut, headers, secret, maintenantMs) {
  try {
    const id = headers.get('svix-id'), ts = headers.get('svix-timestamp'), sig = headers.get('svix-signature');
    if (!id || !ts || !sig || !secret) return false;
    const t = Number(ts);
    if (!Number.isFinite(t) || Math.abs(maintenantMs / 1000 - t) > TOLERANCE_SIGNATURE_S) return false;
    const cleB64 = secret.startsWith('whsec_') ? secret.slice(6) : secret;
    const cleOctets = Uint8Array.from(atob(cleB64), c => c.charCodeAt(0));
    const cle = await crypto.subtle.importKey('raw', cleOctets, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', cle, new TextEncoder().encode(`${id}.${ts}.${brut}`)));
    let bin = ''; for (const o of mac) bin += String.fromCharCode(o);
    const attendu = btoa(bin);
    let ok = false;
    for (const part of sig.split(' ')) { const [v, s] = part.split(','); if (v === 'v1' && egal(s, attendu)) ok = true; }
    return ok;
  } catch (e) { return false; }
}

// ───────── Lecture limitée pendant le téléchargement (rien n'est chargé en entier en mémoire) ─────────
// S'arrête et annule le flux dès que `max` octets sont lus. Encodage inattendu : octets invalides remplacés (jamais d'exception).
// Une coupure réseau en cours de route LÈVE une exception : l'appelant la traite comme erreur temporaire.
export async function lireLimite(flux, max) {
  if (!flux) return { texte: '', tronque: false };
  const lecteur = flux.getReader(), dec = new TextDecoder('utf-8');
  let total = 0, texte = '', tronque = false;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    let morceau = value;
    if (total + morceau.length > max) { morceau = morceau.subarray(0, max - total); tronque = true; }
    total += morceau.length;
    texte += dec.decode(morceau, { stream: true });
    if (tronque) { try { await lecteur.cancel(); } catch (e) {} break; }
  }
  texte += dec.decode();
  return { texte, tronque };
}

// ───────── Adresses ─────────
// Examine `to` et `received_for` (un transfert automatique peut ne figurer que dans received_for), sans tenir compte des majuscules.
export function extraireAdresses(data) {
  const out = new Set();
  for (const liste of [data && data.to, data && data.received_for]) {
    for (const v of Array.isArray(liste) ? liste : []) {
      if (typeof v !== 'string') continue;
      const m = v.match(/<([^>]+)>/);
      const a = (m ? m[1] : v).trim().toLowerCase();
      if (ADRESSE_RE.test(a)) out.add(a);
    }
  }
  return [...out];
}
const emailDe = s => { const m = String(s || '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/); return m ? m[0].toLowerCase() : ''; };

// ───────── Appels Resend ─────────
const ouvrir = (deps, url, options) => deps.fetch(url, { ...options, signal: AbortSignal.timeout(DELAI_RESEND_MS) });
const fermer = async r => { try { if (r && r.body) await r.body.cancel(); } catch (e) {} };

// Résultat : { mail } | { temp: motif } | { def: motif } | { gros: true }
async function recupererMail(deps, emailId) {
  let r;
  try {
    r = await ouvrir(deps, 'https://api.resend.com/emails/receiving/' + encodeURIComponent(emailId) + '?html_format=cid',
      { headers: { Authorization: 'Bearer ' + deps.env.API_KEY, Accept: 'application/json' } });
  } catch (e) { return { temp: 'resend_reseau' }; }
  if (r.status === 200) {
    let lu;
    try { lu = await lireLimite(r.body, LIMITES.reponseApi); } catch (e) { return { temp: 'resend_coupure' }; }
    if (lu.tronque) return { gros: true };
    try { const mail = JSON.parse(lu.texte); return mail && typeof mail === 'object' ? { mail } : { temp: 'resend_json' }; }
    catch (e) { return { temp: 'resend_json' }; }
  }
  await fermer(r);
  // Clé refusée (401/403), mail pas encore visible (404), trop de requêtes (429), panne (5xx), délai (408) : à retenter.
  if ([401, 403, 404, 408, 425, 429].includes(r.status) || r.status >= 500) return { temp: 'resend_http_' + r.status };
  return { def: 'resend_http_' + r.status };
}

// Télécharge le message brut par le lien signé (sans clé API : le lien est sur un autre serveur). { brut, tronque } | { temp } | { absent }
async function recupererBrut(deps, raw) {
  const url = raw && raw.download_url;
  if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return { absent: true };
  let r;
  try { r = await ouvrir(deps, url, {}); } catch (e) { return { temp: 'brut_reseau' }; }
  if (!r.ok) { await fermer(r); return { temp: 'brut_http_' + r.status }; }
  try { const lu = await lireLimite(r.body, LIMITES.brut); return { brut: lu.texte, tronque: lu.tronque }; }
  catch (e) { return { temp: 'brut_coupure' }; }
}

// ───────── Écriture en base ─────────
const definitive = err => /^(22|23)/.test(String(err && err.code || ''));
const inserer = (db, ligne) => db.from('mail_bruts').upsert(ligne, { onConflict: 'agent_user_id,message_id', ignoreDuplicates: true });

// 'ok' | 'minimale' (contenu refusé par la base : ligne minimale en statut erreur) | 'temp' (à retenter)
async function ecrireLigne(db, ligne) {
  let res;
  try { res = await inserer(db, ligne); } catch (e) { res = { error: { code: '' } }; }
  if (!res.error) return 'ok';
  journal('ecriture', 'code=' + (res.error.code || 'inconnu'));
  if (!definitive(res.error)) return 'temp';
  const code = String(res.error.code).replace(/[^0-9A-Za-z]/g, '').slice(0, 8);
  const mini = { agent_user_id: ligne.agent_user_id, message_id: ligne.message_id, recu_le: ligne.recu_le, statut: 'erreur', erreur: 'insertion_refusee_' + code };
  try { res = await inserer(db, mini); } catch (e) { return 'temp'; }
  if (res.error) { journal('ecriture_minimale', 'code=' + (res.error.code || 'inconnu')); return 'temp'; }
  return 'minimale';
}

const dateValide = (...c) => { for (const v of c) { const d = new Date(v); if (v && !isNaN(d)) return d.toISOString(); } return new Date().toISOString(); };

// ───────── Traitement d'un événement (partagé avec le script de rattrapage) ─────────
// data = contenu du champ « data » du webhook (ou élément équivalent d'une liste de mails reçus).
// Renvoie { status: 200|503, resultat, ecrites }.
export async function traiterEvenement(data, deps) {
  const emailId = data && typeof data.email_id === 'string' ? data.email_id.slice(0, 200) : '';
  if (!emailId) return { status: 200, resultat: 'ignore_sans_identifiant', ecrites: 0 };

  const adresses = extraireAdresses(data);
  if (!adresses.length) return { status: 200, resultat: 'adresse_hors_domaine', ecrites: 0 };

  let agents;
  try {
    const { data: lignes, error } = await deps.db.from('mail_adresses').select('agent_user_id, adresse').in('adresse', adresses).eq('actif', true);
    if (error) { journal('adresses', 'code=' + (error.code || 'inconnu'), 'email=' + emailId); return { status: 503, resultat: 'base_indisponible', ecrites: 0 }; }
    agents = [...new Set((lignes || []).map(l => l.agent_user_id))];
  } catch (e) { journal('adresses', 'exception', 'email=' + emailId); return { status: 503, resultat: 'base_indisponible', ecrites: 0 }; }
  if (!agents.length) return { status: 200, resultat: 'adresse_inconnue_ou_inactive', ecrites: 0 };
  if (deps.dryRun) return { status: 200, resultat: 'a_ecrire', ecrites: 0, agents: agents.length };

  const res = await recupererMail(deps, emailId);
  if (res.temp) { journal('resend', res.temp, 'email=' + emailId); return { status: 503, resultat: res.temp, ecrites: 0 }; }

  let champs, notes = [];
  if (res.def || res.gros) {
    // Mail impossible à lire côté Resend, ou réponse démesurée : on garde une trace sans contenu, à vérifier à la main.
    notes.push(res.gros ? 'api_reponse_trop_grosse' : res.def);
    champs = { message_id: emailId, expediteur: null, sujet: null, corps_texte: null, corps_html: null, message_brut: null,
      recu_le: dateValide(data.created_at), statut: res.def ? 'erreur' : 'a_verifier' };
  } else {
    const mail = res.mail;
    const brut = await recupererBrut(deps, mail.raw);
    if (brut.temp) { journal('resend', brut.temp, 'email=' + emailId); return { status: 503, resultat: brut.temp, ecrites: 0 }; }
    const [texte, tT] = coupe(mail.text, LIMITES.texte), [html, tH] = coupe(mail.html, LIMITES.html);
    const [exp] = coupe((mail.headers && mail.headers.from) || mail.from || data.from, LIMITES.champ);
    const [sujet] = coupe(mail.subject || data.subject, LIMITES.champ);
    const [mid] = coupe(String(mail.message_id || data.message_id || '').trim(), LIMITES.champ);
    if (tT) notes.push('texte_tronque');
    if (tH) notes.push('html_tronque');
    if (brut.absent) notes.push('message_brut_absent');
    if (brut.tronque) notes.push('message_brut_tronque');
    if (emailDe(exp || data.from) === EXPEDITEUR_CONFIRMATION_GMAIL) notes.push('confirmation_transfert_gmail');
    champs = { message_id: mid || emailId, expediteur: exp, sujet, corps_texte: texte, corps_html: html, message_brut: brut.absent ? null : propre(brut.brut),
      recu_le: dateValide(mail.created_at, data.created_at), statut: notes.length ? 'a_verifier' : 'a_parser' };
  }
  champs.erreur = notes.length ? notes.join(';') : null;

  let ecrites = 0, temp = false;
  for (const agent of agents) {
    const r = await ecrireLigne(deps.db, { agent_user_id: agent, ...champs });
    if (r === 'temp') temp = true; else ecrites++;
  }
  if (temp) return { status: 503, resultat: 'base_indisponible', ecrites };
  return { status: 200, resultat: res.def ? 'mail_illisible_note' : 'ecrit', ecrites };
}

// ───────── Point d'entrée HTTP ─────────
export async function handle(req, deps) {
  try {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    if (!deps.env.WEBHOOK_SECRET || !deps.env.API_KEY) { journal('configuration', 'secret manquant'); return json({ error: 'configuration' }, 500); }
    const declare = Number(req.headers.get('content-length') || 0);
    if (declare > LIMITES.webhook) return json({ error: 'trop gros' }, 413);
    let corps;
    try { corps = await lireLimite(req.body, LIMITES.webhook); } catch (e) { return json({ error: 'lecture' }, 400); }
    if (corps.tronque) return json({ error: 'trop gros' }, 413);
    const maintenant = deps.now ? deps.now().getTime() : Date.now();
    if (!(await signatureValide(corps.texte, req.headers, deps.env.WEBHOOK_SECRET, maintenant))) return json({ error: 'signature' }, 401);

    let evt; try { evt = JSON.parse(corps.texte); } catch (e) { return json({ ok: true, resultat: 'ignore_json' }); }
    if (!evt || evt.type !== 'email.received') return json({ ok: true, resultat: 'ignore_evenement' });

    const r = await traiterEvenement(evt.data, deps);
    return json({ ok: r.status === 200, resultat: r.resultat, ecrites: r.ecrites }, r.status);
  } catch (e) {
    journal('exception', String(e && e.name || 'Error'));
    return json({ ok: false, resultat: 'erreur_interne' }, 503);
  }
}
