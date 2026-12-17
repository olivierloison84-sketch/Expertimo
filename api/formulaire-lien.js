// L'agent connecté demande le lien du formulaire d'un de SES acquéreurs. Le lien encore valable est réutilisé.
// Le jeton est placé après « # » : le navigateur ne l'envoie pas au serveur, il n'apparaît donc dans aucun journal.
const crypto = require('crypto');
const { verifierAbonnementActif } = require('./_abonnement');

const ALLOWED_ORIGIN_PREFIXES = ['https://app.privency.fr', 'https://expertimo-phi.vercel.app', 'http://localhost'];
const SUPABASE_URL = 'https://hhqcumnatnslfjpsrmgb.supabase.co';
const PRODUCTION = 'https://app.privency.fr';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let deps = {
  base: function () {
    const { createClient } = require('@supabase/supabase-js');
    return createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  }
};

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || req.headers.referer || '';
  // Un aperçu Vercel (essai avant mise en ligne) appelle sa propre adresse : le lien pointe alors sur cet aperçu.
  const apercu = /\.vercel\.app$/.test(req.headers.host || '') && req.headers.origin === 'https://' + req.headers.host;
  if (!apercu && !ALLOWED_ORIGIN_PREFIXES.some(function (p) { return origin.indexOf(p) === 0; })) return res.status(403).json({ error: 'Origin not allowed' });
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const auth = req.headers.authorization || '';
  const jwt = auth.indexOf('Bearer ') === 0 ? auth.slice(7).trim() : '';
  if (!jwt) return res.status(401).json({ error: 'Reconnectez-vous pour créer le lien.' });
  if (!process.env.SUPABASE_SECRET_KEY) return res.status(500).json({ error: 'Configuration serveur incomplète' });

  try {
    const base = deps.base();
    const { data: u, error: ue } = await base.auth.getUser(jwt);
    const user = u && u.user;
    if (ue || !user) return res.status(401).json({ error: 'Reconnectez-vous pour créer le lien.' });

    let body = req.body;
    try { if (typeof body === 'string') body = JSON.parse(body || '{}'); } catch (e) { body = {}; }
    const id = String((body && body.acquereur_id) || '');
    if (!UUID.test(id)) return res.status(400).json({ error: 'Requête invalide' });

    const abo = await verifierAbonnementActif(base, user.id);
    if (!abo.ok) return res.status(abo.status).json({ error: abo.error, code: abo.code });

    const r = await base.rpc('formulaire_lien', { p_agent: user.id, p_acquereur: id, p_jeton: crypto.randomBytes(32).toString('hex') });
    if (r.error) { console.error('[api/formulaire-lien]', r.error.code); return res.status(500).json({ error: 'Le lien n\'a pas pu être créé.' }); }
    const l = Array.isArray(r.data) ? r.data[0] : r.data;
    if (l && l.resultat === 'desinscrit') return res.status(409).json({ error: 'Cette personne ne souhaite plus être contactée.', code: 'desinscrit' });
    if (!l || l.resultat !== 'ok') return res.status(404).json({ error: 'Contact introuvable' });
    return res.status(200).json({ url: (apercu ? req.headers.origin : PRODUCTION) + '/formulaire.html#' + l.jeton, expire_le: l.expire_le });
  } catch (err) {
    console.error('[api/formulaire-lien] erreur', err && err.name);
    return res.status(500).json({ error: 'Le lien n\'a pas pu être créé.' });
  }
};
// Réservé aux tests.
module.exports.__test = { setDeps: function (d) { deps = Object.assign({}, deps, d); } };
