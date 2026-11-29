// Rattrapage des mails reçus par Resend mais absents de mail_bruts (webhook désactivé, panne longue...).
// Réutilise EXACTEMENT le code de l'Edge Function « reception-mails » : mêmes règles, mêmes limites, et un mail déjà en base
// n'est jamais dupliqué ni modifié (contrainte unique agent + message_id, insertion qui ignore les doublons).
//
//   Simulation (par défaut, n'écrit RIEN en base ; lit Resend et mail_adresses) :
//     SUPABASE_SECRET_KEY=... RESEND_RECEPTION_API_KEY=... node scripts/rattraper-mails-recus.js --depuis 2026-11-29
//   Écriture réelle (seulement avec --executer) :
//     SUPABASE_SECRET_KEY=... RESEND_RECEPTION_API_KEY=... node scripts/rattraper-mails-recus.js --depuis 2026-11-29 --jusqu-a 2026-11-30 --executer
//
// --depuis AAAA-MM-JJ (obligatoire), --jusqu-a AAAA-MM-JJ (facultatif). Résumé affiché : nombres par résultat, sans adresse ni sujet.
const { createClient } = require('@supabase/supabase-js');
const SUPABASE_URL = 'https://hhqcumnatnslfjpsrmgb.supabase.co';

const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function main() {
  const depuis = arg('depuis'), jusqua = arg('jusqu-a'), executer = process.argv.includes('--executer');
  if (!DATE_RE.test(depuis || '') || (jusqua && !DATE_RE.test(jusqua))) { console.error('Usage : --depuis AAAA-MM-JJ [--jusqu-a AAAA-MM-JJ] [--executer]'); process.exit(2); }
  const cleDb = process.env.SUPABASE_SECRET_KEY, cleResend = process.env.RESEND_RECEPTION_API_KEY;
  if (!cleDb || !cleResend) { console.error('Variables manquantes : SUPABASE_SECRET_KEY et RESEND_RECEPTION_API_KEY'); process.exit(2); }
  const { traiterEvenement, extraireAdresses, lireLimite, LIMITES } = await import('../supabase/functions/reception-mails/handler.js');
  const db = createClient(SUPABASE_URL, cleDb, { auth: { persistSession: false } });
  const deps = { env: { API_KEY: cleResend }, db, fetch, dryRun: !executer };
  const entetes = { Authorization: 'Bearer ' + cleResend, Accept: 'application/json' };

  console.log(executer ? 'MODE ÉCRITURE' : 'MODE SIMULATION (rien n\'est écrit)', '— du', depuis, jusqua ? 'au ' + jusqua : 'à aujourd\'hui');
  const resultats = {}; let vus = 0, apres = null;
  for (;;) {
    const q = new URLSearchParams({ limit: '100', start_date: depuis });
    if (jusqua) q.set('end_date', jusqua);
    if (apres) q.set('after', apres);
    const r = await fetch('https://api.resend.com/emails/receiving?' + q, { headers: entetes });
    if (!r.ok) { console.error('Resend a répondu', r.status, '— arrêt (rien d\'autre à faire, relancer plus tard).'); process.exit(1); }
    const page = await r.json();
    for (const m of page.data || []) {
      vus++;
      const data = { email_id: m.id, created_at: m.created_at, from: m.from, to: m.to, cc: m.cc, bcc: m.bcc, received_for: m.received_for, message_id: m.message_id, subject: m.subject };
      // La liste ne donne pas received_for : si aucune adresse en @in.privency.fr dans « to », on le lit sur le mail lui-même.
      if (!extraireAdresses(data).length) {
        try { const d = await fetch('https://api.resend.com/emails/receiving/' + encodeURIComponent(m.id) + '?html_format=cid', { headers: entetes });
          if (d.ok) { const lu = await lireLimite(d.body, LIMITES.reponseApi); if (!lu.tronque) data.received_for = JSON.parse(lu.texte).received_for || []; } } catch (e) {}
      }
      const res = await traiterEvenement(data, deps);
      resultats[res.resultat] = (resultats[res.resultat] || 0) + 1;
    }
    if (!page.has_more || !(page.data || []).length) break;
    apres = page.data[page.data.length - 1].id;
  }
  console.log('Mails reçus examinés :', vus);
  for (const [k, v] of Object.entries(resultats)) console.log(' ', k, ':', v);
  console.log(executer ? 'Terminé. Les mails déjà en base n\'ont pas été touchés.' : 'Simulation terminée. « a_ecrire » = mails destinés à un agent actif (déjà en base ou non : l\'écriture réelle ignore les doublons).');
  if (resultats.base_indisponible || Object.keys(resultats).some(k => k.startsWith('resend_') || k.startsWith('brut_'))) { console.log('Des erreurs temporaires ont eu lieu : relancer la même commande (sans risque de doublon).'); process.exit(1); }
}
main().catch(e => { console.error('Erreur :', e && e.message ? e.message.replace(/[^\x20-\x7E]/g, '?').slice(0, 200) : 'inconnue'); process.exit(1); });
