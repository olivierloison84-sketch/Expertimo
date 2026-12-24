// Edge Function « reponse-auto » : envoie le formulaire aux nouvelles demandes. Qui reçoit quoi est décidé en base
// (reponse_auto_reserver : interrupteur, ancien stock, désinscrits, plafond, doublons). Ici : composer et envoyer.
// Les journaux ne contiennent que des identifiants techniques et des codes.
import { composer, adresse, nomExpediteur } from './mail.js';

const journal = (...a) => console.error('[reponse-auto]', ...a);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
export const EXPEDITEUR = 'reponse@privency.fr';
export const PAGE_FORMULAIRE = 'https://app.privency.fr/formulaire.html#';

async function envoyer(deps, c) {
  const to = adresse(c.email), repondreA = adresse(c.agent_email), nom = nomExpediteur(c.agent_nom);
  if (!to || !repondreA || !nom) return 'adresse_invalide';
  const l = await deps.store.lien(c.agent_user_id, c.acquereur_id, deps.jeton());
  if (!l || l.resultat !== 'ok') return 'lien_' + String((l && l.resultat) || 'absent').slice(0, 20);
  const m = composer({ portailSource: c.portail, bienReference: c.bien_reference, agentNom: c.agent_nom, agentReseau: c.agent_reseau, lien: PAGE_FORMULAIRE + l.jeton });
  const r = await deps.fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + deps.env.RESEND, 'Idempotency-Key': 'reponse-auto/' + c.programme_id },
    body: JSON.stringify({
      from: nom + ' <' + EXPEDITEUR + '>', to: [to], reply_to: repondreA, subject: m.objet, text: m.texte,
      headers: { 'List-Unsubscribe': '<mailto:' + repondreA + '?subject=stop>' }
    }),
    signal: AbortSignal.timeout(8000)
  });
  return r.ok ? null : 'resend_http_' + r.status;
}

export async function passage(deps) {
  const stat = { envoyes: 0, erreurs: 0 };
  for (const c of await deps.store.reserver(10)) {
    let motif;
    try { motif = await envoyer(deps, c); }
    catch (e) { motif = 'exception_' + String((e && e.name) || 'Error').slice(0, 20); }
    if (motif) { stat.erreurs++; journal('echec', 'programme=' + c.programme_id, motif); } else stat.envoyes++;
    try { await deps.store.terminer(c.programme_id, !motif, motif); }
    catch (e) { journal('note_impossible', 'programme=' + c.programme_id); }   // reste « en_attente » : jamais renvoyé
  }
  return stat;
}

function egal(a, b) {
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

export async function handle(req, deps) {
  try {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const secret = deps.env && deps.env.SECRET;
    if (!secret || String(secret).length < 24 || !deps.env.RESEND) { journal('configuration'); return json({ error: 'configuration' }, 500); }
    if (!egal(req.headers.get('x-reponse-secret'), secret)) return json({ error: 'non autorise' }, 401);
    return json({ ok: true, ...(await passage(deps)) });
  } catch (e) {
    journal('exception', String((e && e.name) || 'Error'));
    return json({ ok: false }, 503);
  }
}
