// Désinscription depuis le lien d'un mail de suivi. POST { jeton } : le jeton vient de la partie « #… » de l'adresse,
// il n'apparaît dans aucun journal. Rien ne se passe sur un simple chargement de page (antivirus, aperçus).
const SUPABASE_URL = 'https://hhqcumnatnslfjpsrmgb.supabase.co';
let deps = {
  base: function () {
    const { createClient } = require('@supabase/supabase-js');
    return createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  }
};
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ code: 'methode' });
  let body = req.body;
  try { if (typeof body === 'string') body = body.length > 500 ? null : JSON.parse(body || '{}'); } catch (e) { body = null; }
  const jeton = body && typeof body.jeton === 'string' ? body.jeton : '';
  if (!/^[0-9a-f]{48,96}$/.test(jeton)) return res.status(404).json({ code: 'introuvable' });
  if (!process.env.SUPABASE_SECRET_KEY) return res.status(500).json({ code: 'configuration' });
  try {
    const r = await deps.base().rpc('desinscrire_par_jeton', { p_jeton: jeton });
    if (r.error) { console.error('[api/desinscription]', r.error.code); return res.status(500).json({ code: 'serveur' }); }
    return r.data === true ? res.status(200).json({ ok: true }) : res.status(404).json({ code: 'introuvable' });
  } catch (e) {
    console.error('[api/desinscription]', e && e.name);
    return res.status(500).json({ code: 'serveur' });
  }
};
module.exports.__test = { setDeps: function (d) { deps = Object.assign({}, deps, d); } };
