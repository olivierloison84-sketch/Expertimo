// Logique de l'Edge Function « analyse-mails » (LOT 2) : lire les mails a_parser et créer acquéreurs et demandes.
// Toutes les entrées-sorties passent par deps.store (voir store.js) : le code est testable sous Node sans réseau.
// Les mails sont traités un par un ; l'écriture d'un mail est UNE transaction SQL (fonction traiter_mail_lot2) : tout ou rien.
// Une erreur sur un mail n'arrête pas les autres. Les journaux ne contiennent que des identifiants techniques et des codes.
import { analyserMail, adressesAgentDepuisBrut, nomsCompatibles, normaliserTelephone } from './analyse.js';

export const LIMITES_PASSAGE = { mails: 100, lot: 25, budgetMs: 100000, jours: 90 };
const journal = (...a) => console.error('[analyse-mails]', ...a);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const vide = m => !m.sujet && !m.expediteur && !m.corps_texte && !m.corps_html;
const codeErreur = e => String((e && (e.code || (e.error && e.error.code))) || '').replace(/[^0-9A-Za-z_]/g, '').slice(0, 12);
const definitive = e => /^(22|23|P0001)/.test(codeErreur(e));

// Règles de rapprochement par téléphone (le téléphone n'est PAS unique ; en cas de doute on ne fusionne pas).
//   e-mail déjà connu                                   -> le contact porteur de cet e-mail (décidé en base)
//   aucun contact avec ce numéro                        -> création
//   un seul contact avec ce numéro, sans e-mail ou mail sans e-mail -> rattaché SI les noms sont compatibles, sinon à vérifier
//   plusieurs contacts avec ce numéro                   -> à vérifier
//   mail avec e-mail, contacts de ce numéro tous porteurs d'un AUTRE e-mail -> nouveau contact + note doublon_possible_telephone
export function planRattachement(contact, contacts) {
  const email = contact.email, tel = contact.telephone_normalise;
  if (email && contacts.some(c => c.email && c.email.toLowerCase() === email)) return { action: 'email_existant' };
  const corr = tel ? contacts.filter(c => c.telephone_normalise === tel || (normaliserTelephone(c.telephone) || {}).normalise === tel) : [];
  if (!corr.length) return { action: 'creer' };
  const sansEmail = corr.filter(c => !c.email || !String(c.email).trim());
  if (email && !sansEmail.length) return { action: 'creer', note: 'doublon_possible_telephone' };
  if (corr.length > 1) return { action: 'a_verifier', note: 'telephone_ambigu' };
  const c = corr[0];
  return nomsCompatibles({ prenom: c.prenom, nom: c.nom }, { prenom: contact.prenom, nom: contact.nom })
    ? { action: 'rattacher', id: c.id } : { action: 'a_verifier', note: 'telephone_connu_nom_different' };
}

const nouvelleStat = () => ({ lus: 0, parse: 0, a_verifier: 0, ignore: 0, deja_traite: 0, occupe: 0, vides: 0, a_reessayer: 0, erreurs: 0 });

// Un passage : traite jusqu'à `mails` mails (les plus anciens d'abord), dans la limite de temps.
export async function traiterPassage(deps) {
  const { store } = deps, now = () => (deps.now ? deps.now() : new Date());
  const debut = now().getTime(), stat = nouvelleStat();
  const lim = { ...LIMITES_PASSAGE, ...(deps.limites || {}) };
  const formats = await store.formats();                      // une panne ici = erreur de l'appel entier (503), rien n'est écrit
  const depuis = new Date(now().getTime() - lim.jours * 86400000).toISOString();
  const caches = { exclus: new Map(), contacts: new Map() };
  const vus = new Set();

  while (stat.lus < lim.mails && now().getTime() - debut < lim.budgetMs) {
    const mails = await store.mails(depuis, Math.min(lim.lot, lim.mails - stat.lus), [...vus]);
    if (!mails.length) break;
    for (const mail of mails) {
      if (now().getTime() - debut >= lim.budgetMs) break;
      vus.add(mail.id); stat.lus++;
      try { await traiterMail(deps, mail, formats, caches, stat); }
      catch (e) { stat.erreurs++; journal('mail', 'id=' + mail.id, 'exception=' + String(e && e.name || 'Error'), 'code=' + codeErreur(e)); }
    }
  }
  return stat;
}

async function contactsAgent(store, caches, agent, rafraichir = false) {
  if (rafraichir || !caches.contacts.has(agent)) caches.contacts.set(agent, await store.contacts(agent));
  return caches.contacts.get(agent);
}
async function exclusAgent(store, caches, agent) {
  if (!caches.exclus.has(agent)) { const e = await store.emailAgent(agent); caches.exclus.set(agent, e ? [e] : []); }
  return caches.exclus.get(agent);
}

async function traiterMail(deps, mail, formats, caches, stat) {
  const { store } = deps;
  if (vide(mail)) { stat.vides++; return; }                       // contenu déjà purgé : jamais relu, jamais re-rempli
  const brut = await store.brut(mail.id);                           // seulement pour les en-têtes (adresses de l'agent)
  const exclues = [...(await exclusAgent(store, caches, mail.agent_user_id)), ...adressesAgentDepuisBrut(brut)];
  const analyse = analyserMail(mail, formats, { adressesExclues: exclues });
  let decision = { ...analyse };

  for (let essai = 0; ; essai++) {
    let rattacher = null;
    if (decision.resultat === 'parse') {
      const plan = planRattachement(decision.contact, await contactsAgent(store, caches, mail.agent_user_id, essai > 0));
      if (plan.action === 'a_verifier') decision = { ...decision, resultat: 'a_verifier', note: [decision.note, plan.note].filter(Boolean).join(';') };
      else { if (plan.action === 'rattacher') rattacher = plan.id; if (plan.note) decision = { ...decision, note: [decision.note, plan.note].filter(Boolean).join(';') }; }
    }
    const ecrit = await ecrire(store, mail, decision, rattacher);
    if (ecrit === 'a_reessayer') {
      if (essai === 0) continue;                                   // un contact est apparu entre-temps : on décide à nouveau, une fois
      decision = { ...decision, resultat: 'a_verifier', note: [decision.note, 'conflit_concurrence'].filter(Boolean).join(';') };
      const dernier = await ecrire(store, mail, decision, null);
      return compter(stat, dernier, decision.resultat, caches, mail);
    }
    return compter(stat, ecrit, decision.resultat, caches, mail);
  }
}

// Renvoie le code de la fonction SQL ('ok', 'deja_traite', ...). Une erreur définitive de la base (contenu refusé par une contrainte)
// range le mail en a_verifier sans contact ; une erreur temporaire est relancée à l'appelant (le mail reste a_parser, sans écriture).
async function ecrire(store, mail, d, rattacher) {
  const args = {
    p_mail_id: mail.id, p_agent: mail.agent_user_id, p_resultat: d.resultat, p_format_id: d.format || null, p_portail: d.portail || null,
    p_reseau: d.reseau || null, p_score: Number.isInteger(d.score) ? d.score : null, p_note: d.note || null,
    p_contact: d.resultat === 'parse' ? d.contact : null, p_demande: d.resultat === 'parse' ? d.demande : null, p_rattacher: rattacher
  };
  const r = await store.appliquer(args);
  if (!r.error) return r.data;
  journal('ecriture', 'id=' + mail.id, 'code=' + codeErreur(r.error));
  if (!definitive(r.error) || d.resultat !== 'parse') throw Object.assign(new Error('ecriture'), { code: codeErreur(r.error) });
  const repli = await store.appliquer({ ...args, p_resultat: 'a_verifier', p_note: 'erreur_traitement', p_contact: null, p_demande: null, p_rattacher: null, p_portail: null, p_format_id: null, p_score: null, p_reseau: null });
  if (repli.error) { journal('ecriture_repli', 'id=' + mail.id, 'code=' + codeErreur(repli.error)); throw Object.assign(new Error('ecriture'), { code: codeErreur(repli.error) }); }
  return 'ok_repli';
}
function compter(stat, code, resultat, caches, mail) {
  if (code === 'ok') { stat[resultat]++; if (resultat === 'parse') caches.contacts.delete(mail.agent_user_id); }
  else if (code === 'ok_repli') stat.a_verifier++;
  else if (code === 'deja_traite') stat.deja_traite++;
  else if (code === 'occupe_ou_absent') stat.occupe++;
  else if (code === 'vide') stat.vides++;
  else { stat.erreurs++; journal('code_inattendu', 'id=' + mail.id, 'code=' + String(code).slice(0, 30)); }
}

// ───────── Point d'entrée HTTP ─────────
function egal(a, b) {
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
// Protection : appel POST avec l'en-tête x-analyse-secret égal au secret ANALYSE_MAILS_SECRET (comparaison à temps constant).
// Sans le secret : 401, aucun travail, aucune lecture. Le corps de la requête n'est jamais lu.
export async function handle(req, deps) {
  try {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const secret = deps.env && deps.env.SECRET;
    if (!secret || String(secret).length < 24) { journal('configuration', 'secret manquant ou trop court'); return json({ error: 'configuration' }, 500); }
    if (!egal(req.headers.get('x-analyse-secret'), secret)) return json({ error: 'non autorise' }, 401);
    const stat = await traiterPassage(deps);
    return json({ ok: true, ...stat }, 200);
  } catch (e) {
    journal('exception', String(e && e.name || 'Error'), 'code=' + codeErreur(e));
    return json({ ok: false, resultat: 'erreur_interne' }, 503);
  }
}
