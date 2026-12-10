// Logique de l'Edge Function « notifications » (injection de dépendances pour être testée sous Node).
//   mode « alertes » : emails instantanés aux agents (opt-in), appelé toutes les 10 min par pg_cron.
//   mode « digest »  : point hebdomadaire aux vendeurs (accord attesté par l'agent), appelé chaque lundi.
//   mode « resume »  : résumé du lundi à l'agent (qui rappeler, qui relancer), opt-in.
//   mode « sante-mails » : alertes à l'administrateur si le suivi des mails tombe en panne (toutes les 10 min) ; {"test":true} = message de test.
//   mode « nouveaux-acquereurs » : alerte à l'agent quand un mail de portail arrive (toutes les 5 min) ; {"essai_agent":"<id>"} = un seul agent.
import { buildAlerte, buildDigest, buildResume, validEmail } from './format.js';
import { buildSante, buildTest, decider } from './sante.js';
import { passageAcquereurs } from './acquereurs.js';

// Comparaison à temps constant du jeton reçu avec la clé service_role de l'environnement (aucune confiance dans un JWT non signé).
function sameKey(authHeader, key) {
  const t = String(authHeader || '').replace(/^Bearer\s+/i, '').trim();
  const k = String(key || '');
  if (!k || t.length !== k.length) return false;
  let d = 0; for (let i = 0; i < k.length; i++) d |= t.charCodeAt(i) ^ k.charCodeAt(i);
  return d === 0;
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

async function resend(deps, payload) {
  const r = await deps.fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + deps.env.RESEND_API_KEY }, body: JSON.stringify(payload)
  });
  if (!r.ok) { let b = ''; try { b = (await r.text()).slice(0, 300); } catch (e) {} console.error('[notifications] resend', r.status, b); }
  return r.ok;
}

export async function handle(req, deps) {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  // Appel réservé à la clé service_role (la clé anon est publique) : comparée au secret de l'environnement.
  const bearer = String(req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  let allowed = sameKey(req.headers.get('authorization'), deps.env.SERVICE_ROLE_KEY);
  // Clé reçue différente du secret d'environnement (ex. ancienne / nouvelle clé) : on la fait vérifier par la base,
  // qui n'autorise notif_ping() qu'au rôle service_role (signature contrôlée par Supabase, rien n'est décodé ici).
  if (!allowed && bearer && deps.verify) { try { allowed = (await deps.verify(bearer)) === true; } catch (e) { allowed = false; } }
  if (!allowed) return json({ error: 'forbidden' }, 403);
  if (!deps.env.RESEND_API_KEY) return json({ error: 'RESEND_API_KEY manquante' }, 500);
  let body = {}; try { body = await req.json(); } catch (e) {}
  const mode = body && body.mode;
  if (mode !== 'alertes' && mode !== 'digest' && mode !== 'resume' && mode !== 'sante-mails' && mode !== 'nouveaux-acquereurs') return json({ error: 'mode invalide' }, 400);
  if (mode === 'nouveaux-acquereurs') { const r = await passageAcquereurs(deps, body); return json(r.data, r.status); }
  let sent = 0, failed = 0;

  if (mode === 'sante-mails') {
    // Destinataire : secret ALERTE_SANTE_DEST saisi par l'administrateur (aucune adresse dans le code).
    const dest = deps.env.ALERTE_SANTE_DEST;
    if (!validEmail(dest)) return json({ error: 'ALERTE_SANTE_DEST manquante ou invalide' }, 500);
    const now = deps.now ? deps.now() : new Date();
    const envoyer = async (m) => {
      try { return await resend(deps, { from: 'Privency <noreply@privency.fr>', to: [dest], subject: m.subject, html: m.html }); } catch (e) { return false; }
    };
    if (body && body.test === true) {   // vraie alerte de test : ni lecture des contrôles, ni écriture d'état
      const ok = await envoyer(buildTest(now));
      return json({ ok, test: true, sent: ok ? 1 : 0 }, ok ? 200 : 502);
    }
    const lu = await deps.db.rpc('mail_sante');
    const etats = await deps.db.rpc('mail_sante_etat_lire');
    if (lu.error || etats.error) return json({ ok: false, error: 'rpc' }, 500);
    for (const envoi of decider(lu.data || [], etats.data || [], now)) {
      const mail = buildSante(envoi, now);
      if (!mail) { failed++; continue; }
      if (await envoyer(mail)) {
        // noté seulement après un envoi réussi : un échec Resend est retenté au passage suivant
        const panne = envoi.type === 'panne';
        const m = await deps.db.rpc('mail_sante_marque', { p_cle: envoi.cle, p_en_panne: panne, p_alerte: panne });
        if (m && m.error) failed++; else sent++;
      } else failed++;
    }
    return json({ ok: true, sent, failed });
  }

  if (mode === 'alertes') {
    const { data, error } = await deps.db.rpc('notif_alertes_dues');
    if (error) return json({ ok: false, error: 'rpc' }, 500);
    for (const a of data || []) {
      const mail = buildAlerte(a);
      if (!mail || !validEmail(a.agent_email)) { failed++; continue; }
      let ok = false;
      try { ok = await resend(deps, { from: 'Privency <noreply@privency.fr>', to: [a.agent_email], subject: mail.subject, html: mail.html }); } catch (e) {}
      if (ok) { await deps.db.rpc('notif_alerte_marque', { p_agent: a.agent_user_id, p_cle: a.cle }); sent++; } else failed++;
    }
  } else if (mode === 'resume') {
    const { data, error } = await deps.db.rpc('notif_resume_dus');
    if (error) return json({ ok: false, error: 'rpc' }, 500);
    for (const r of data || []) {
      if (!validEmail(r.agent_email)) { failed++; continue; }
      const mail = buildResume(r);
      let ok = false;
      try { ok = await resend(deps, { from: 'Privency <noreply@privency.fr>', to: [r.agent_email], subject: mail.subject, html: mail.html }); } catch (e) {}
      if (ok) { await deps.db.rpc('notif_resume_marque', { p_agent: r.agent_user_id }); sent++; } else failed++;
    }
  } else {
    const { data, error } = await deps.db.rpc('notif_digests_dues');
    if (error) return json({ ok: false, error: 'rpc' }, 500);
    for (const l of data || []) {
      if (!validEmail(l.email)) { failed++; continue; }
      const { data: rap } = await deps.db.rpc('vendeur_rapport', { p_token: l.token });
      if (!rap || rap.ok !== true) { failed++; continue; }
      let proprio = null; try { const pr = await deps.db.rpc('vendeur_proprio', { p_token: l.token }); proprio = pr && typeof pr.data === 'string' ? pr.data : null; } catch (e) {}
      const mail = buildDigest(rap, l.token, deps.now ? deps.now() : new Date(), proprio);
      let ok = false;
      try {
        const p = { from: mail.from, to: [l.email], subject: mail.subject, html: mail.html };
        if (mail.reply_to) p.reply_to = mail.reply_to;
        ok = await resend(deps, p);
      } catch (e) {}
      if (ok) { await deps.db.rpc('notif_digest_marque', { p_token: l.token }); sent++; } else failed++;
    }
  }
  return json({ ok: true, sent, failed });
}
