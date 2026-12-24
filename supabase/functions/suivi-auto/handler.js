// Edge Function « suivi-auto ». Qui reçoit quoi et quand est décidé en base (suivi_auto_reserver).
// Les journaux ne contiennent que des identifiants techniques et des codes.
import { composer, composerRappel, adresse, nomExpediteur } from './mails.js';

const journal = (...a) => console.error('[suivi-auto]', ...a);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
export const EXPEDITEUR = 'suivi@privency.fr';
export const PAGE_STOP = 'https://app.privency.fr/desinscription.html#';
export const PAGE_FORMULAIRE = 'https://app.privency.fr/formulaire.html#';

async function envoyer(deps, c, rappel) {
  const to = adresse(c.email), repondreA = adresse(c.agent_email), nom = nomExpediteur(c.agent_nom);
  if (!to || !repondreA || !nom) return 'adresse_invalide';
  const o = { etape: c.etape, agentNom: c.agent_nom, agentReseau: c.agent_reseau, lienStop: PAGE_STOP + c.jeton };
  const m = rappel ? composerRappel({ ...o, lienFormulaire: PAGE_FORMULAIRE + c.jeton }) : composer({ ...o, reponses: c.reponses });
  if (!m) return 'etape_inconnue';
  const r = await deps.fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + deps.env.RESEND, 'Idempotency-Key': 'suivi-auto/' + c.programme_id },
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
  const file = [...(await deps.store.reserver(10)).map(c => [c, false]), ...(await deps.store.reserverRappels(10)).map(c => [c, true])];
  for (const [c, rappel] of file) {
    let motif;
    try { motif = await envoyer(deps, c, rappel); }
    catch (e) { motif = 'exception_' + String((e && e.name) || 'Error').slice(0, 20); }
    if (motif) { stat.erreurs++; journal('echec', 'programme=' + c.programme_id, motif); } else stat.envoyes++;
    try { await deps.store.terminer(c.programme_id, !motif, motif); }
    catch (e) { journal('note_impossible', 'programme=' + c.programme_id); }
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
    if (!egal(req.headers.get('x-suivi-secret'), secret)) return json({ error: 'non autorise' }, 401);
    return json({ ok: true, ...(await passage(deps)) });
  } catch (e) {
    journal('exception', String((e && e.name) || 'Error'));
    return json({ ok: false }, 503);
  }
}
