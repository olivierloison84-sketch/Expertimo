// Formulaire acquéreur (page publique formulaire.html). La page ne lit jamais la base : tout passe ici.
//   POST { action: 'ouvrir', jeton }
//   POST { action: 'envoyer', jeton, reponses, consentement }
// Le jeton vient de la partie « #… » de l'adresse (jamais envoyée au serveur) et voyage dans le corps de la requête :
// il n'apparaît ni dans une adresse ni dans les journaux. Aucun journal ne contient de jeton ni de donnée personnelle.
const Q = require('../formulaire-questions.js');

const SUPABASE_URL = 'https://hhqcumnatnslfjpsrmgb.supabase.co';
const APP_PRODUCTION = 'https://app.privency.fr/app.html';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Lien de l'e-mail : toujours app.privency.fr, sauf sur un aperçu Vercel (essai avant mise en ligne). L'adresse de
// l'aperçu vient des variables posées par Vercel, jamais de la requête. « #… » ne contient qu'un identifiant technique.
function lienApp(acquereurId) {
  const hote = String(process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL || '');
  const apercu = process.env.VERCEL_ENV === 'preview' && /^[a-z0-9-]+\.vercel\.app$/.test(hote);
  return (apercu ? 'https://' + hote + '/app.html' : APP_PRODUCTION) + '#acquereurs' + (UUID.test(acquereurId || '') ? '/' + acquereurId : '');
}
const JETON = /^[0-9a-f]{48,96}$/;
const TAILLE_MAX = 40000;          // corps de la requête
const REPONSES_MAX = 15000;        // réponses nettoyées (la base refuse au-delà de 20 000)
const PHOTO_MAX = 400000;

let deps = {
  base: function () {
    const { createClient } = require('@supabase/supabase-js');
    return createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  },
  fetch: function (u, o) { return fetch(u, o); }
};

const TTL = 10 * 60 * 1000, HITS = new Map();
function limite(cle, max) {
  const now = Date.now(), h = (HITS.get(cle) || []).filter(function (t) { return now - t < TTL; });
  h.push(now); HITS.set(cle, h);
  if (HITS.size > 5000) HITS.forEach(function (v, k) { if (!v.length || now - v[v.length - 1] >= TTL) HITS.delete(k); });
  return h.length <= max;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const court = (v, n) => Q.nettoyer(v == null ? '' : String(v), n, false);
const nomAgent = a => court((a.prenom || '') + ' ' + (a.nom || ''), 120) || 'votre conseiller';

// La photo du profil est hébergée chez un tiers (Cloudinary) : le serveur la récupère et la transmet, pour que le
// navigateur de l'acquéreur ne contacte aucun tiers. Seul cet hébergeur est accepté.
async function photoAgent(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com' || u.port || u.username) return null;
    u.pathname = u.pathname.replace('/image/upload/', '/image/upload/c_fill,g_face,w_240,h_240,q_auto,f_jpg/');
    const r = await deps.fetch(u.toString(), { redirect: 'error', signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const type = String(r.headers.get('content-type') || '').split(';')[0].trim();
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return null;
    if (Number(r.headers.get('content-length') || 0) > PHOTO_MAX) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length > 0 && b.length <= PHOTO_MAX ? 'data:' + type + ';base64,' + b.toString('base64') : null;
  } catch (e) { return null; }
}

async function agentPublic(a, avecPhoto) {
  a = a || {};
  return {
    prenom: court(a.prenom, 60), nom: court(a.nom, 60), reseau: court(a.reseau, 80), secteur: court(a.secteur, 120),
    tel: court(a.tel, 30), email: court(a.email, 320),
    couleur: /^#[0-9a-fA-F]{6}$/.test(a.couleur || '') ? a.couleur : null,
    photo: avecPhoto ? await photoAgent(a.photo_url) : null
  };
}

const ECHECS = { introuvable: 404, expire: 410, deja_rempli: 409 };

// Case non cochée : un accord donné auparavant reste inscrit sur la fiche. L'e-mail doit le dire, pas « Non ».
// d.accordLe : date de cet accord ; null : aucun ; d.accordInconnu : la fiche n'a pas pu être relue.
function ligneAccord(d) {
  const fixe = {
    enregistre: 'Oui', refuse_desinscrit: 'Non (contact désinscrit)',
    autre_adresse: 'Oui, mais pour une autre adresse que celle de la fiche'
  }[d.consentement];
  if (fixe) return fixe;
  if (d.accordInconnu) return 'Case non cochée cette fois';
  const t = Date.parse(d.accordLe || '');
  if (isNaN(t)) return 'Non';
  return 'Case non cochée cette fois (accord déjà donné le ' + new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }) + ')';
}

async function lireAccord(base, d) {
  try {
    const r = await base.from('acquereurs').select('consentement_at, desinscrit_at').eq('id', d.acquereur_id).eq('agent_user_id', d.agent_user_id).maybeSingle();
    if (r.error || !r.data) return { accordInconnu: true };
    return { accordLe: r.data.desinscrit_at ? null : r.data.consentement_at };
  } catch (e) { return { accordInconnu: true }; }
}

function mailAgent(d) {
  const nom = court((d.prenom || '') + ' ' + (d.nom || ''), 120) || 'Un acquéreur';
  const estimation = Q.demandeEstimation(d.reponses);
  // « depend_vente » = doit vendre pour acheter : un mandat de vente possible, à signaler dès l'objet.
  const vente = d.reponses.depend_vente === 'Oui';
  const sujet = estimation ? nom + ' demande une estimation'
    : vente ? nom + ' doit vendre un bien (formulaire rempli)' : nom + ' a rempli votre formulaire';
  const ligne = (l, v, style) => v ? '<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top">' + esc(l) + '</td><td style="padding:4px 0;font-weight:600' + (style || '') + '">' + esc(v) + '</td></tr>' : '';
  const r = d.reponses;
  const accord = ligneAccord(d);
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;max-width:520px">'
    + '<h2 style="margin:0 0 12px;font-size:18px">' + esc(sujet) + '</h2>'
    + '<table style="border-collapse:collapse;margin-bottom:16px">'
    + ligne('Téléphone', r.telephone) + ligne('E-mail', r.email)
    + (estimation ? ligne('Estimation', r.estimation) + ligne('Son bien', [r.bien_type, r.bien_surface].filter(Boolean).join(', ')) + ligne('Adresse du bien', r.bien_adresse) : '')
    + ligne('Vente à prévoir', vente ? 'Oui' : '')
    + ligne('Accepte vos e-mails', accord)
    + ligne('Son commentaire', r.commentaire, ';white-space:pre-wrap;word-break:break-word')
    + '</table>'
    + '<p><a href="' + lienApp(d.acquereur_id) + '" style="display:inline-block;background:#0C8A5F;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600">Voir ses réponses dans Privency</a></p>'
    + '<p style="color:#6b7280;font-size:12px">Ce bouton ouvre sa fiche, dans l’onglet « Mes acquéreurs ».</p></div>';
  return { sujet: sujet, html: html };
}

async function prevenirAgent(base, d) {
  const cle = process.env.RESEND_API_KEY;
  if (!cle) { console.error('[api/formulaire] alerte agent : RESEND_API_KEY absente'); return; }
  const u = await base.auth.admin.getUserById(d.agent_user_id);
  const dest = u && u.data && u.data.user && u.data.user.email;
  if (!dest) { console.error('[api/formulaire] alerte agent : adresse introuvable'); return; }
  const m = mailAgent(d.consentement === 'non_demande' ? Object.assign({}, d, await lireAccord(base, d)) : d);
  const r = await deps.fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cle },
    body: JSON.stringify({ from: 'Privency <noreply@privency.fr>', to: [dest], subject: m.sujet, html: m.html }),
    signal: AbortSignal.timeout(8000)
  });
  if (!r.ok) console.error('[api/formulaire] alerte agent : envoi refusé', r.status);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method !== 'POST') return res.status(405).json({ code: 'methode' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'inconnue';
  if (!limite('ip:' + ip, 40)) return res.status(429).json({ code: 'trop' });

  let body = req.body;
  try {
    if (typeof body === 'string') { if (body.length > TAILLE_MAX) return res.status(413).json({ code: 'trop_long' }); body = JSON.parse(body || '{}'); }
    else if (body && JSON.stringify(body).length > TAILLE_MAX) return res.status(413).json({ code: 'trop_long' });
  } catch (e) { body = null; }
  if (!body || typeof body !== 'object') return res.status(400).json({ code: 'requete' });

  const jeton = typeof body.jeton === 'string' ? body.jeton : '';
  if (!JETON.test(jeton)) return res.status(404).json({ code: 'introuvable' });
  if (body.action !== 'ouvrir' && body.action !== 'envoyer') return res.status(400).json({ code: 'requete' });
  if (!process.env.SUPABASE_SECRET_KEY) return res.status(500).json({ code: 'configuration' });

  try {
    const base = deps.base();
    const o = await base.rpc('formulaire_ouvrir', { p_jeton: jeton });
    if (o.error) { console.error('[api/formulaire] ouvrir', o.error.code); return res.status(500).json({ code: 'serveur' }); }
    const f = o.data || { resultat: 'introuvable' };
    if (f.resultat !== 'ok') {
      const sortie = { code: f.resultat };
      if (f.agent) sortie.agent = await agentPublic(f.agent, false);
      return res.status(ECHECS[f.resultat] || 404).json(sortie);
    }
    const demande = f.demande || {};
    const texte = Q.texteConsentement(nomAgent(f.agent || {}));

    if (body.action === 'ouvrir') {
      const c = f.contact || {};
      return res.status(200).json({
        agent: await agentPublic(f.agent, true),
        contact: { prenom: court(c.prenom, 100), nom: court(c.nom, 100), email: court(c.email, 320), telephone: court(c.telephone, 30), ville: court(c.ville, 100) },
        demande: { portail: court(demande.portail, 30), reference: court(demande.reference, 60), aMessage: demande.a_message === true },
        consentement: f.consentement_possible ? { texte: texte } : null
      });
    }

    const v = Q.valider(body.reponses, { aMessage: demande.a_message === true });
    if (v.erreur) return res.status(400).json({ code: 'reponse', champ: v.champ, message: v.erreur });
    if (Buffer.byteLength(JSON.stringify(v.reponses)) > REPONSES_MAX) return res.status(413).json({ code: 'trop_long' });

    const e = await base.rpc('formulaire_enregistrer', {
      p_jeton: jeton, p_reponses: v.reponses, p_consentement: body.consentement === true, p_texte: texte
    });
    if (e.error) { console.error('[api/formulaire] enregistrer', e.error.code); return res.status(500).json({ code: 'serveur' }); }
    const ligne = Array.isArray(e.data) ? e.data[0] : e.data;
    if (!ligne || ligne.resultat !== 'ok') {
      const code = (ligne && ligne.resultat) || 'introuvable';
      return res.status(ECHECS[code] || 404).json({ code: code });
    }
    // Les réponses sont enregistrées : une panne de l'e-mail d'alerte ne doit pas faire échouer l'envoi.
    try { await prevenirAgent(base, Object.assign({ reponses: v.reponses }, ligne)); }
    catch (err) { console.error('[api/formulaire] alerte agent : échec', err && err.name); }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[api/formulaire] erreur', err && err.name);
    return res.status(500).json({ code: 'serveur' });
  }
};
// Réservé aux tests.
module.exports.__test = { setDeps: function (d) { deps = Object.assign({}, deps, d); HITS.clear(); }, mailAgent: mailAgent, photoAgent: photoAgent, lienApp: lienApp };
