// LOT 2 : analyse d'un mail de portail (sans aucune entrée-sortie : fonctions pures, testables sous Node et Deno).
// Le contenu d'un mail est NON FIABLE : rien n'est exécuté, aucun lien n'est ouvert, tout est borné et linéaire.
// Les formats (reconnaissance + paramètres d'extraction) viennent de la table parser_formats ; les extracteurs, eux, sont du code fixe.
import { htmlEnTexte, lignes, cle, nettoyerLigne, MAX_ENTREE } from './texte.js';

export const SEUIL_CONFIANCE = 50;           // en dessous : a_verifier, aucun contact créé
export const LIMITES_CHAMPS = { nom: 100, prenom: 100, ville: 100, email: 320, telephone: 30, reference: 60, message: 5000 };

// Domaines qui ne sont JAMAIS ceux d'un acquéreur (portails, réseaux, Privency).
export const DOMAINES_EXCLUS = ['seloger.com', 'leboncoin.fr', 'bienici.com', 'lefigaro.fr', 'avendrealouer.fr', 'logic-immo.com', 'paruvendu.fr',
  'orpi.com', 'iadfrance.fr', 'iad.fr', 'safti.fr', 'safti.com', 'bskimmobilier.com', 'bsk-immobilier.com', 'expertimo.com', 'privency.fr'];
const LOCAL_AUTOMATIQUE = /^(no[-_.]?reply|noreply|ne[-_.]?(pas[-_.]?)?repondre|do[-_.]?not[-_.]?reply|donotreply|mailer-daemon|postmaster|bounces?|abuse|notifications?)[-_.+0-9a-z]{0,40}$/;

// ───────── Adresses ─────────
const CARS_LOCAL = /^[a-z0-9._%+'-]{1,64}$/;
const CARS_DOMAINE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?){1,8}$/;
export function emailValide(s) {
  const e = String(s || '').trim().toLowerCase();
  if (e.length < 6 || e.length > LIMITES_CHAMPS.email) return null;
  const i = e.indexOf('@'); if (i < 1 || i !== e.lastIndexOf('@')) return null;
  const l = e.slice(0, i), d = e.slice(i + 1);
  if (!CARS_LOCAL.test(l) || l.includes('..') || l.startsWith('.') || l.endsWith('.')) return null;
  if (d.length > 253 || !CARS_DOMAINE.test(d) || !/^[a-z]{2,24}$/.test(d.slice(d.lastIndexOf('.') + 1))) return null;
  return e;
}
const SEPARATEURS_ADRESSE = new Set([' ', '\t', '\r', '\n', ',', ';', '<', '>', '"', '(', ')', '[', ']', ':', '=', "'", ' ']);
// Toutes les adresses d'un texte (découpage par caractères, sans expression régulière). Borné.
export function extraireAdresses(texte, max = 50) {
  const t = String(texte || '').slice(0, 20000).toLowerCase(), out = [];
  let mot = '';
  const fin = () => { if (mot.includes('@')) { const e = emailValide(mot.replace(/^[.]+|[.]+$/g, '')); if (e && !out.includes(e)) out.push(e); } mot = ''; };
  for (const c of t) { if (SEPARATEURS_ADRESSE.has(c)) { fin(); if (out.length >= max) break; } else mot += c; }
  fin();
  return out.slice(0, max);
}
// Vraie adresse d'expéditeur d'un en-tête From : jamais le nom affiché. Renvoie { adresse, domaine, nomAffiche } ou null.
export function expediteurReel(from) {
  const s = String(from || '').slice(0, 1000);
  let sansGuillemets = '', nomAffiche = '', dansGuillemets = false, echap = false;
  for (const c of s) {            // le texte entre guillemets (nom affiché) est mis de côté : il peut contenir une fausse adresse
    if (dansGuillemets) { if (echap) { echap = false; nomAffiche += c; } else if (c === '\\') echap = true; else if (c === '"') { dansGuillemets = false; sansGuillemets += ' '; } else nomAffiche += c; }
    else if (c === '"') dansGuillemets = true; else sansGuillemets += c;
  }
  if (dansGuillemets) return null;
  let sansCommentaires = '', prof = 0;
  for (const c of sansGuillemets) { if (c === '(') prof++; else if (c === ')') { if (prof) prof--; } else if (!prof) sansCommentaires += c; }
  let adresse = null;
  const fin = sansCommentaires.lastIndexOf('>'), debut = fin < 0 ? -1 : sansCommentaires.lastIndexOf('<', fin);
  if (fin >= 0 && debut >= 0) {
    if (sansCommentaires.slice(fin + 1).trim()) return null;           // du texte après « > » : en-tête suspect
    adresse = emailValide(sansCommentaires.slice(debut + 1, fin));
    if (!nomAffiche) nomAffiche = sansCommentaires.slice(0, debut).trim();
  } else if (sansCommentaires.indexOf('<') < 0 && sansCommentaires.indexOf('>') < 0) adresse = emailValide(sansCommentaires.trim());
  if (!adresse) return null;
  return { adresse, domaine: adresse.slice(adresse.indexOf('@') + 1), nomAffiche: nomAffiche.slice(0, 200) };
}
// Égal au domaine attendu, ou sous-domaine de celui-ci (jamais « contient »).
export const domaineAutorise = (domaine, attendus) => {
  const d = String(domaine || '').toLowerCase();
  return (attendus || []).some(a => { a = String(a).trim().toLowerCase(); return a && (d === a || d.endsWith('.' + a)); });
};
export const listeDomaines = motif => String(motif || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);

// ───────── Téléphones ─────────
const SEP_TEL = new Set([' ', '.', '-', '(', ')', '/']);
const faux = d => /^(\d)\1{7,}$/.test(d) || d === '0123456789' || d === '0102030405';
// Premier numéro plausible d'une valeur (déjà isolée d'un libellé : jamais cherché dans une signature). null si aucun.
export function normaliserTelephone(s) {
  const t = String(s || '').slice(0, 300);
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (!(c >= '0' && c <= '9') && !(c === '+' && t[i + 1] >= '0' && t[i + 1] <= '9')) { i++; continue; }
    let j = i + 1, chiffres = c === '+' ? '' : c;
    const plus = c === '+';
    while (j < t.length && ((t[j] >= '0' && t[j] <= '9') || SEP_TEL.has(t[j]))) { if (t[j] >= '0' && t[j] <= '9') chiffres += t[j]; j++; }
    i = j;
    if (chiffres.length < 9 || chiffres.length > 15) continue;
    let norm = null;
    if (plus || chiffres.startsWith('00')) {
      let d = plus ? chiffres : chiffres.slice(2);
      if (d.startsWith('330')) d = '33' + d.slice(3);
      if (d.startsWith('33')) { if (/^33[1-9][0-9]{8}$/.test(d)) norm = '+' + d; }
      else if (d.length >= 8 && d.length <= 15 && d[0] !== '0') norm = '+' + d;
    } else if (/^0[1-9][0-9]{8}$/.test(chiffres)) norm = '+33' + chiffres.slice(1);
    if (!norm || faux(norm.slice(1)) || faux('0' + norm.slice(3))) continue;
    return { telephone: norm.startsWith('+33') ? '0' + norm.slice(3) : norm, normalise: norm };
  }
  return null;
}

// ───────── Noms ─────────
export function nettoyerNom(s, max = LIMITES_CHAMPS.nom) {
  const t = nettoyerLigne(String(s || '').slice(0, 400)).replace(/[^\p{L}\p{M} '’.-]/gu, ' ').replace(/ {2,}/g, ' ').trim();
  if (!t || t.length > max || (t.match(/\p{L}/gu) || []).length < 2) return null;
  return ['anonyme', 'inconnu', 'non renseigne', 'n/a', 'na', 'prospect', 'acquereur', 'particulier'].includes(cle(t)) ? null : t;
}
const CIVILITES = new Set(['m', 'm.', 'mr', 'mr.', 'mme', 'mme.', 'mlle', 'monsieur', 'madame', 'mademoiselle']);
export function separerNomComplet(s) {
  const t = nettoyerNom(s, 200); if (!t) return {};
  const mots = t.split(' ').filter(m => m && !CIVILITES.has(cle(m)));
  if (!mots.length) return {};
  if (mots.length === 1) return { nom: mots[0].slice(0, LIMITES_CHAMPS.nom) };
  const majuscule = m => m === m.toUpperCase() && m !== m.toLowerCase();
  if (majuscule(mots[0]) && !majuscule(mots[1])) return { nom: mots[0], prenom: mots.slice(1).join(' ').slice(0, LIMITES_CHAMPS.prenom) };
  return { prenom: mots[0], nom: mots.slice(1).join(' ').slice(0, LIMITES_CHAMPS.nom) };
}
const jetonsNom = (...ns) => new Set(ns.flatMap(n => cle(n).replace(/[^a-z' -]/g, ' ').split(/[ '-]+/)).filter(x => x.length >= 2));
// Noms compatibles : les deux côtés ont un nom et le plus petit ensemble de mots est inclus dans l'autre.
export function nomsCompatibles(a, b) {
  const x = jetonsNom(a.prenom || '', a.nom || ''), y = jetonsNom(b.prenom || '', b.nom || '');
  if (!x.size || !y.size) return false;
  const [p, g] = x.size <= y.size ? [x, y] : [y, x];
  for (const m of p) if (!g.has(m)) return false;
  return true;
}

// ───────── Lecture par libellés ─────────
const etiquetteDe = l => { const p = l.indexOf(':'); return cle(p >= 0 && p <= 40 ? l.slice(0, p) : l); };
// « Libellé : valeur » sur une ligne, ou libellé seul puis valeur sur la ligne suivante. Le premier trouvé gagne.
// Le message prend les lignes suivantes jusqu'au libellé suivant (borné).
export function lireLibelles(ls, params) {
  const index = new Map();
  for (const [champ, alias] of Object.entries(params.champs || {})) for (const a of alias || []) index.set(cle(a), champ);
  const stop = new Set([...index.keys(), ...(params.fin_message || []).map(cle)]);
  const out = {};
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i], p = l.indexOf(':'), champ = index.get(etiquetteDe(l));
    if (!champ || Object.prototype.hasOwnProperty.call(out, champ)) continue;
    const apres = p >= 0 && p <= 40 ? l.slice(p + 1).trim() : '';
    if (champ === 'message') {
      const parts = apres ? [apres] : [];
      for (let k = i + 1; k < ls.length && k < i + 40; k++) { if (stop.has(etiquetteDe(ls[k]))) break; parts.push(ls[k]); }
      out.message = parts.join('\n').slice(0, LIMITES_CHAMPS.message * 2);
    } else if (apres) out[champ] = apres;
    else if (ls[i + 1] !== undefined && !stop.has(etiquetteDe(ls[i + 1]))) out[champ] = ls[i + 1];
  }
  return out;
}
// Le texte brut contient parfois des entités (&eacute;) : même décodage que le HTML, sans interpréter de balises.
const lignesDe = mail => ({
  texte: lignes(htmlEnTexte(String(mail.corps_texte || '').replace(/</g, '&lt;'))),
  html: lignes(htmlEnTexte(mail.corps_html || ''))
});
// Texte d'abord, puis HTML pour ce qui manque.
function lireTexteEtHtml(ls, params) { const a = lireLibelles(ls.texte, params), b = lireLibelles(ls.html, params); for (const k of Object.keys(b)) if (!(k in a)) a[k] = b[k]; return a; }

// href="mailto:..." / href="tel:..." du HTML, sans expression régulière.
function hrefs(html, schema, max = 20) {
  const h = String(html || '').slice(0, MAX_ENTREE), out = [], motif = schema + ':';
  let i = 0;
  while (out.length < max) {
    const j = h.indexOf(motif, i); if (j < 0) break;
    const d = j + motif.length; let k = d;
    while (k < h.length && k - d < 120 && !'"\'<> '.includes(h[k])) k++;
    out.push(h.slice(d, k)); i = Math.max(k, d);
  }
  return out;
}
// Contenu d'une balise XML simple <nom>...</nom> (le XML d'un mail est une donnée, jamais interprété par un analyseur XML).
function balise(xml, nom) {
  const o = xml.indexOf('<' + nom + '>'); if (o < 0) return null;
  const f = xml.indexOf('</' + nom + '>', o); if (f < 0 || f - o > 5000) return null;
  return htmlEnTexte(xml.slice(o + nom.length + 2, f).replace('<![CDATA[', '').replace(']]>', '')).trim();
}

// ───────── Extracteurs (code fixe ; paramètres dans regles_extraction) ─────────
function brutLibelles(mail, params, exp) {
  const r = lireTexteEtHtml(lignesDe(mail), params), o = {};
  for (const c of ['email', 'telephone', 'ville', 'reference', 'message', 'prenom', 'nom']) if (r[c]) o[c] = r[c];
  if (r.nom_complet && !r.nom) Object.assign(o, separerNomComplet(r.nom_complet));
  if (!o.prenom && params.prenom_expediteur_suffixe && exp && exp.nomAffiche) {
    const suf = cle(params.prenom_expediteur_suffixe), aff = nettoyerLigne(exp.nomAffiche);
    if (cle(aff).endsWith(suf) && cle(aff).length > suf.length) o.prenom = aff.slice(0, aff.length - params.prenom_expediteur_suffixe.length);
  }
  if (!o.reference && params.reference_sujet_apres) {
    const s = String(mail.sujet || '').slice(0, 500), k = params.reference_sujet_apres.toLowerCase(), p = s.toLowerCase().lastIndexOf(k);
    if (p >= 0) o.reference = s.slice(p + k.length).trim().split(' ')[0];
  }
  return o;
}
function brutSeLoger(mail, params) {
  const ls = lignesDe(mail), o = {};
  const mails = ls.texte.filter(l => cle(l).startsWith('mailto:')).map(l => l.slice(7)).concat(hrefs(mail.corps_html, 'mailto'));
  const tels = ls.texte.filter(l => cle(l).startsWith('tel:')).map(l => l.slice(4)).concat(hrefs(mail.corps_html, 'tel'));
  if (mails.length) o.email = mails[0];
  if (tels.length) o.telephone = tels[0];          // le premier est celui de l'acquéreur ; les suivants sont ceux du portail
  for (const src of [ls.texte, ls.html]) for (const l of src) {
    if (o.nom || o.prenom) break;
    const mots = l.split(' '), k = mots.findIndex(w => cle(w).startsWith("s'interesse"));
    if (k > 0) Object.assign(o, separerNomComplet(mots.slice(0, k).join(' ')));
  }
  const r = lireTexteEtHtml(ls, { champs: { reference: params.reference || ["ref. de l'annonce"] } });
  if (r.reference) o.reference = r.reference;
  return o;
}
function brutBienici(mail) {
  const ls = lignesDe(mail), o = {}, h = String(mail.corps_html || '').slice(0, MAX_ENTREE);
  const d = h.indexOf('<lead'), f = d < 0 ? -1 : h.indexOf('</lead>', d);
  if (d >= 0 && f > d && f - d < 20000) {
    const xml = h.slice(d, f);
    for (const [c, t] of [['email', 'email'], ['telephone', 'phone'], ['ville', 'city'], ['message', 'message'], ['date', 'date']]) { const v = balise(xml, t); if (v) o[c] = v; }
  }
  const r = lireTexteEtHtml(ls, { champs: { email: ['e-mail', 'email'], telephone: ['telephone'], reference: ['reference'] } });
  for (const c of ['email', 'telephone', 'reference']) if (!o[c] && r[c]) o[c] = r[c];
  const i = ls.html.findIndex(l => cle(l).startsWith('ses coordonnees'));
  if (i >= 0) { const l = ls.html[i], apres = l.length > 15 ? l.slice(15) : ls.html[i + 1]; Object.assign(o, separerNomComplet(apres)); }
  return o;
}
const EXTRACTEURS = { libelles: brutLibelles, seloger: brutSeLoger, bienici: brutBienici };

// ───────── Analyse complète ─────────
// Mails sans rapport (accusés d'absence, rapports d'échec de livraison) : le seul cas où le statut est « ignore ».
const SANS_RAPPORT_SUJET = ['delivery status notification', 'undeliverable', 'returned mail', 'mail delivery failed', 'reponse automatique', 'automatic reply', 'out of office', 'absence du bureau'];
const SANS_RAPPORT_LOCAL = /^(mailer-daemon|postmaster)$/;
export function nettoyerMessage(s) {
  const t = String(s || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, LIMITES_CHAMPS.message);
  return t || null;
}
const referenceNette = s => { const t = String(s || '').trim().slice(0, LIMITES_CHAMPS.reference); return t && !/[^\p{L}\p{N}_./ -]/u.test(t) ? t : null; };

export const scoreConfiance = c =>
  (c.email ? 35 : 0) + (c.telephone ? 20 : 0) + (c.nom ? 15 : 0) + (c.prenom ? 10 : 0) + (c.bien_reference ? 10 : 0) + (c.message ? 5 : 0) + (c.date ? 5 : 0);

// formats : lignes de parser_formats. mail : { expediteur, sujet, corps_texte, corps_html, recu_le }.
// ctx : { adressesExclues: [..] } adresses de l'agent (en-têtes To/Cc, compte) à ne jamais prendre pour l'acquéreur.
// Résultat : { resultat: 'parse'|'a_verifier'|'ignore', format?, portail?, reseau?, score?, contact?, demande?, note }
export function analyserMail(mail, formats, ctx = {}) {
  const exp = expediteurReel(mail.expediteur);
  const sujetCle = cle(String(mail.sujet || '').slice(0, 1000));
  if (exp && (SANS_RAPPORT_LOCAL.test(exp.adresse.split('@')[0]) || SANS_RAPPORT_SUJET.some(k => sujetCle.startsWith(k)))) return { resultat: 'ignore', note: 'sans_rapport' };
  if (!exp) return { resultat: 'a_verifier', note: 'expediteur_illisible' };
  const candidats = (formats || []).filter(f => f.actif !== false && domaineAutorise(exp.domaine, listeDomaines(f.motif_expediteur)));
  if (!candidats.length) return { resultat: 'a_verifier', note: 'format_inconnu' };
  let corpsMemo = null;
  const format = candidats.find(f => {
    const sujets = String(f.motif_sujet || '').split('|').map(cle).filter(Boolean);
    if (sujets.length && !sujets.some(s => sujetCle.includes(s))) return false;
    if (f.marqueur_corps) { corpsMemo ??= cle(`${mail.corps_texte || ''}\n${htmlEnTexte(mail.corps_html || '')}`.slice(0, MAX_ENTREE)); if (!corpsMemo.includes(cle(f.marqueur_corps))) return false; }
    return true;
  });
  if (!format) return { resultat: 'a_verifier', note: 'sujet_non_reconnu' };
  const base = { format: format.id || format.code, portail: format.portail || 'autre', reseau: format.reseau || null };
  const regles = format.regles_extraction || {};
  const extracteur = EXTRACTEURS[regles.extracteur];
  if (!extracteur) return { resultat: 'a_verifier', ...base, note: 'extracteur_inconnu' };
  let brut; try { brut = extracteur(mail, regles, exp); } catch (e) { return { resultat: 'a_verifier', ...base, note: 'extraction_en_echec' }; }

  const notes = [];
  const exclusAdresses = new Set((ctx.adressesExclues || []).map(a => String(a).toLowerCase()));
  const exclusDomaines = [...DOMAINES_EXCLUS, 'in.privency.fr', exp.domaine, ...(formats || []).flatMap(f => listeDomaines(f.motif_expediteur))];
  let email = null;
  for (const a of extraireAdresses(brut.email, 3)) {
    const local = a.split('@')[0], dom = a.slice(a.indexOf('@') + 1);
    if (exclusAdresses.has(a) || domaineAutorise(dom, exclusDomaines) || LOCAL_AUTOMATIQUE.test(local)) { notes.push('email_exclu'); continue; }
    email = a; break;
  }
  const tel = normaliserTelephone(brut.telephone);
  const contact = {
    prenom: brut.prenom ? nettoyerNom(brut.prenom) : null, nom: brut.nom ? nettoyerNom(brut.nom) : null, email,
    telephone: tel ? tel.telephone : null, telephone_normalise: tel ? tel.normalise : null,
    ville: brut.ville ? nettoyerNom(brut.ville) : null, bien_reference: referenceNette(brut.reference)
  };
  const message = nettoyerMessage(brut.message);
  let dateDemande = null;
  if (brut.date) {
    const d = new Date(String(brut.date).slice(0, 40)), r = new Date(mail.recu_le);
    if (!isNaN(d) && !isNaN(r) && d.getTime() <= r.getTime() + 86400000 && d.getTime() >= r.getTime() - 30 * 86400000) dateDemande = d.toISOString();
  }
  const score = Math.min(100, scoreConfiance({ ...contact, message, date: dateDemande }));
  const sortie = { ...base, score, contact, demande: { bien_reference: contact.bien_reference, message, date_demande: dateDemande } };
  const avec = (resultat, ...n) => ({ ...sortie, resultat, note: [...notes, ...n].join(';') || null });
  if (!email && !tel) return avec('a_verifier', 'sans_coordonnees');
  if (!contact.nom && !contact.prenom) return avec('a_verifier', 'sans_nom');
  if (score < SEUIL_CONFIANCE) return avec('a_verifier', 'score_faible');
  return avec('parse');
}

// ───────── En-têtes du message brut : adresses de l'agent à exclure ─────────
const ENTETES_AGENT = new Set(['to', 'cc', 'delivered-to', 'x-forwarded-to', 'x-forwarded-for', 'x-original-to', 'envelope-to', 'x-envelope-to']);
export function adressesAgentDepuisBrut(brut) {
  const t = String(brut || '').slice(0, 100000);
  const a = t.indexOf('\r\n\r\n'), b = t.indexOf('\n\n');
  const fin = Math.min(a < 0 ? t.length : a, b < 0 ? t.length : b);
  const ent = t.slice(0, fin).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/), out = new Set();
  for (const l of ent) { const p = l.indexOf(':'); if (p > 0 && ENTETES_AGENT.has(l.slice(0, p).trim().toLowerCase())) for (const x of extraireAdresses(l.slice(p + 1))) out.add(x); }
  return [...out];
}
