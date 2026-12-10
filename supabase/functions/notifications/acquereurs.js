// Mode « nouveaux-acquereurs » : prévenir l'agent quand un mail de portail arrive. Textes des e-mails et passage d'envoi.
// La base décide QUOI envoyer (fonctions SQL mail_alertes_prendre / mail_alertes_marque, fichier hors dépôt) ; ici on écrit et on envoie.
// Tout ce qui vient d'un mail est non fiable : caractères filtrés, HTML échappé, objet sur une ligne, seul lien = l'application.
// Aucun e-mail à l'acquéreur. Les journaux ne contiennent que des identifiants techniques et des codes.
import { APP_URL, esc, clean, validEmail } from './format.js';
import { heureParis } from './sante.js';

export const PAR_PASSAGE = 20;
const PAUSE_MS = 600;   // entre deux envois, pour rester sous la limite de débit de Resend
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DESTINATAIRES = ['agent', 'admin', 'echec_agent', 'echec_admin'];
const PORTAILS = { seloger: 'SeLoger', leboncoin: 'Leboncoin', bienici: "Bien'ici", figaro: 'Figaro Immobilier', avendrealouer: 'À Vendre À Louer', autre: 'Autre portail' };
const journal = (...a) => console.error('[notifications] acquereurs', ...a);

// Les messageries transforment « www.site.com » ou « a@b.fr » en liens cliquables : on casse ces formes.
const sansLien = (s) => s.replace(/\.(?=[^\s.])/g, '. ');
const filtrer = (s, interdits, max) => sansLien(clean(String(s == null ? '' : s).replace(interdits, ' '), max)).trim();
export const nomSur = (s) => filtrer(s, /[^\p{L}\p{M} .'’-]+/gu, 60);
export const referenceSure = (s) => filtrer(s, /[^\p{L}\p{M}\p{N} _.#-]+/gu, 60);
export function telephoneSur(s) {
  const t = clean(String(s == null ? '' : s).replace(/[^0-9+ ().-]+/g, ' '), 30);
  return t.replace(/\D/g, '').length >= 6 ? t : '';
}
const codeSur = (s) => { const c = String(s == null ? '' : s); return /^[a-z0-9_;]{1,200}$/i.test(c) ? c : (c ? 'inconnu' : 'aucun_code'); };

function wrap(inner) {
  return '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0F1A16;line-height:1.6;max-width:560px;">' + inner + '</div>';
}
const BOUTON = '<p style="margin:18px 0;"><a href="' + APP_URL + '" style="display:inline-block;background:#0E9F6E;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:600;">Ouvrir Privency</a></p>';
const ligne = (titre, valeur) => '<li><b>' + esc(titre) + ' :</b> ' + esc(valeur || 'non indiqué') + '</li>';

// Agent : fiche créée ou demande ajoutée.
export function buildNouvelAcquereur(a) {
  const nom = [nomSur(a.prenom), nomSur(a.nom)].filter(Boolean).join(' ');
  const connu = a.deja_connu === true;
  const portail = Object.prototype.hasOwnProperty.call(PORTAILS, a.portail) ? PORTAILS[a.portail] : '';
  return {
    subject: 'Nouvel acquéreur' + (nom ? ' : ' + nom : ''),
    html: wrap('<p><b>' + (connu ? 'Nouvelle demande d’un acquéreur déjà dans vos contacts.' : 'Un nouvel acquéreur vous a contacté.') + '</b></p>'
      + '<ul style="margin:0 0 10px;padding-left:18px;">' + ligne('Nom', nom) + ligne('Téléphone', telephoneSur(a.telephone))
      + ligne('Portail', portail) + ligne('Référence du bien', referenceSure(a.bien_reference)) + '</ul>'
      + '<p>Pensez à l’appeler.</p>' + BOUTON)
  };
}

// Agent : mail à vérifier. Aucun contenu du mail.
export function buildAVerifier() {
  return {
    subject: 'Une demande est arrivée : regardez votre boîte mail',
    html: wrap('<p>Une demande est arrivée mais la fiche n’a pas pu être créée : regardez votre boîte mail.</p>')
  };
}

// Administrateur : identifiant technique, code d'erreur, date. Rien d'autre.
function buildTechnique(sujet, a) {
  return {
    subject: '[Privency] ' + sujet,
    html: wrap('<p><b>' + esc(sujet) + '</b></p><ul style="margin:0;padding-left:18px;">'
      + ligne('Identifiant du mail', a.mail_brut_id) + ligne('Code d’erreur', codeSur(a.code_erreur))
      + ligne('Date de réception (heure de Paris)', a.recu_le ? heureParis(a.recu_le) : '') + '</ul>')
  };
}

export function buildAlerteAcquereur(a) {
  if (a.destinataire === 'agent') return a.statut === 'parse' ? buildNouvelAcquereur(a) : a.statut === 'a_verifier' ? buildAVerifier() : null;
  if (a.destinataire === 'admin') return buildTechnique('Mail à vérifier', a);
  if (a.destinataire === 'echec_agent') return buildTechnique('Alerte à l’agent non envoyée après 5 essais', a);
  if (a.destinataire === 'echec_admin') return buildTechnique('Signalement non envoyé après 5 essais', a);
  return null;
}

// Envoi par Resend. La clé d'idempotence évite un doublon si l'envoi a réussi mais n'a pas pu être noté.
// Retourne { ok, code } ; le corps de la réponse n'est jamais journalisé (il peut contenir une adresse).
async function envoyer(deps, cle, to, mail) {
  try {
    const r = await deps.fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + deps.env.RESEND_API_KEY, 'Idempotency-Key': cle },
      body: JSON.stringify({ from: 'Privency <noreply@privency.fr>', to: [to], subject: mail.subject, html: mail.html })
    });
    return r.ok ? { ok: true } : { ok: false, code: 'resend_' + (Math.trunc(Number(r.status)) || 0) };
  } catch (e) { return { ok: false, code: 'reseau' }; }
}

// Un passage. body.essai_agent (identifiant d'un agent) limite tout le passage à cet agent.
export async function passageAcquereurs(deps, body) {
  const admin = deps.env.ALERTE_SANTE_DEST;
  if (!validEmail(admin)) return { status: 500, data: { error: 'ALERTE_SANTE_DEST manquante ou invalide' } };
  const essai = Object.prototype.hasOwnProperty.call(body, 'essai_agent');
  // Un essai mal écrit ne doit jamais se transformer en envoi à tout le monde.
  if (essai && !(typeof body.essai_agent === 'string' && UUID.test(body.essai_agent))) return { status: 400, data: { error: 'essai_agent invalide' } };

  const lu = await deps.db.rpc('mail_alertes_prendre', { p_agent: essai ? body.essai_agent : null, p_limite: PAR_PASSAGE });
  if (lu.error) { journal('lecture', 'code=' + String(lu.error.code || 'inconnu')); return { status: 500, data: { ok: false, error: 'rpc' } }; }

  const pause = deps.pause || ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  let sent = 0, failed = 0, premier = true;
  for (const a of lu.data || []) {
    if (!a || !DESTINATAIRES.includes(a.destinataire)) { failed++; continue; }
    try {
      const mail = buildAlerteAcquereur(a);
      const to = a.destinataire === 'agent' ? a.agent_email : admin;
      let r;
      if (!mail) r = { ok: false, code: 'message_impossible' };
      else if (!validEmail(to)) r = { ok: false, code: 'adresse_invalide' };
      else {
        if (!premier) await pause(PAUSE_MS);
        premier = false;
        r = await envoyer(deps, 'privency-alerte/' + a.mail_brut_id + '/' + a.destinataire, to, mail);
      }
      const m = await deps.db.rpc('mail_alertes_marque', { p_mail: a.mail_brut_id, p_destinataire: a.destinataire, p_ok: r.ok, p_code: r.ok ? null : r.code });
      if (!r.ok) journal('envoi', 'id=' + a.mail_brut_id, a.destinataire, 'code=' + r.code);
      if (m && m.error) journal('marquage', 'id=' + a.mail_brut_id, a.destinataire, 'code=' + String(m.error.code || 'inconnu'));
      if (r.ok && !(m && m.error)) sent++; else failed++;
    } catch (e) {
      // la réservation expirera dans 10 minutes et l'alerte sera reprise
      failed++; journal('exception', 'id=' + a.mail_brut_id, a.destinataire, String(e && e.name || 'Error'));
    }
  }
  return { status: 200, data: { ok: true, essai, sent, failed } };
}
