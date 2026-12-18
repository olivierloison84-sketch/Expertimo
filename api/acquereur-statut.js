// L'agent connecté marque un de SES acquéreurs « signé » ou « client » (jamais effacé à 3 ans), ou retire ce marquage.
const { verifierAbonnementActif } = require('./_abonnement');

const ALLOWED_ORIGIN_PREFIXES = ['https://app.privency.fr', 'https://expertimo-phi.vercel.app', 'http://localhost'];
const SUPABASE_URL = 'https://hhqcumnatnslfjpsrmgb.supabase.co';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUTS = ['signe', 'client', 'en_suivi'];

let deps = {
  base: function () {
    const { createClient } = require('@supabase/supabase-js');
    return createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  }
};

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || req.headers.referer || '';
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
  if (!jwt) return res.status(401).json({ error: 'Reconnectez-vous pour modifier la fiche.' });
  if (!process.env.SUPABASE_SECRET_KEY) return res.status(500).json({ error: 'Configuration serveur incomplète' });

  try {
    const base = deps.base();
    const { data: u, error: ue } = await base.auth.getUser(jwt);
    const user = u && u.user;
    if (ue || !user) return res.status(401).json({ error: 'Reconnectez-vous pour modifier la fiche.' });

    let body = req.body;
    try { if (typeof body === 'string') body = JSON.parse(body || '{}'); } catch (e) { body = {}; }
    const id = String((body && body.acquereur_id) || '');
    const statut = String((body && body.statut) || '');
    if (!UUID.test(id) || STATUTS.indexOf(statut) === -1) return res.status(400).json({ error: 'Requête invalide' });

    const abo = await verifierAbonnementActif(base, user.id);
    if (!abo.ok) return res.status(abo.status).json({ error: abo.error, code: abo.code });

    const r = await base.rpc('acquereur_marquer', { p_agent: user.id, p_acquereur: id, p_statut: statut });
    if (r.error) { console.error('[api/acquereur-statut]', r.error.code); return res.status(500).json({ error: 'La fiche n\'a pas pu être modifiée.' }); }
    if (r.data === 'desinscrit') return res.status(409).json({ error: 'Cette personne ne souhaite plus être contactée.', code: 'desinscrit' });
    if (r.data === 'invalide') return res.status(409).json({ error: 'Cette fiche n\'est pas marquée signée ou cliente.', code: 'invalide' });
    if (r.data !== 'ok') return res.status(404).json({ error: 'Contact introuvable' });
    return res.status(200).json({ statut: statut });
  } catch (err) {
    console.error('[api/acquereur-statut] erreur', err && err.name);
    return res.status(500).json({ error: 'La fiche n\'a pas pu être modifiée.' });
  }
};
// Réservé aux tests.
module.exports.__test = { setDeps: function (d) { deps = Object.assign({}, deps, d); } };
