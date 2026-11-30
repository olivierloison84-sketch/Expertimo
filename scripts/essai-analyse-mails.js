// Essai à blanc du LOT 2 sur de vrais fichiers .eml EN LOCAL : n'écrit nulle part, ne contacte personne, n'affiche QUE des comptes
// (jamais un nom, une adresse, un sujet ou un contenu).
//   node scripts/essai-analyse-mails.js "C:\\chemin\\vers\\dossier-des-eml"
// Utilise les formats de départ du dépôt (formats-depart.js), le même code d'analyse que l'Edge Function et les mêmes règles
// d'exclusion (adresses To/Cc du mail). Les .eml restent chez toi ; rien n'est copié dans le dépôt.
const fs = require('fs');
const path = require('path');

// ── Mini lecteur .eml (local) : en-têtes dépliés, mots encodés, multipart, quoted-printable, base64 ──
const decoder = (octets, cs) => { try { return new TextDecoder((cs || 'utf-8').toLowerCase()).decode(octets); } catch (e) { return new TextDecoder('utf-8').decode(octets); } };
function qp(s) { s = s.replace(/=\r?\n/g, ''); const o = []; for (let i = 0; i < s.length; i++) { if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.substr(i + 1, 2))) { o.push(parseInt(s.substr(i + 1, 2), 16)); i += 2; } else o.push(s.charCodeAt(i) & 255); } return Uint8Array.from(o); }
function motsEncodes(v) { return v.replace(/(\?=)\s+(?==\?)/g, '$1').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, cs, e, t) => e.toLowerCase() === 'b' ? decoder(Buffer.from(t, 'base64'), cs) : decoder(qp(t.replace(/_/g, ' ')), cs)).replace(/\?=\s+=\?/g, ''); }
function entetes(h) { const m = {}; for (const x of h.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const i = x.indexOf(':'); if (i > 0) (m[x.slice(0, i).toLowerCase()] ||= []).push(x.slice(i + 1).trim()); } return m; }
function corps(h, b) {
  const te = ((h['content-transfer-encoding'] || [''])[0]).toLowerCase(), cs = (((h['content-type'] || [''])[0]).match(/charset="?([^";\s]+)/i) || [])[1];
  return decoder(te === 'base64' ? Buffer.from(b.replace(/\s+/g, ''), 'base64') : te === 'quoted-printable' ? qp(b) : Buffer.from(b, 'latin1'), cs);
}
function lireEml(src) {
  const parts = [];
  const racine = (function lire(s) {
    const i = s.search(/\r?\n\r?\n/), h = entetes(i < 0 ? s : s.slice(0, i)), b = i < 0 ? '' : s.slice(i).replace(/^\r?\n\r?\n/, '');
    const ct = (h['content-type'] || ['text/plain'])[0], bd = (ct.match(/boundary="?([^";]+)"?/i) || [])[1];
    if (/^multipart\//i.test(ct) && bd) { for (const seg of b.split('--' + bd).slice(1)) { if (seg.startsWith('--')) break; lire(seg.replace(/^\r?\n/, '')); } }
    else parts.push({ type: ct.split(';')[0].trim().toLowerCase(), texte: /^text\//i.test(ct) ? corps(h, b) : null });
    return h;
  })(src);
  return { h: racine, text: (parts.find(p => p.type === 'text/plain') || {}).texte || '', html: (parts.find(p => p.type === 'text/html') || {}).texte || '' };
}

async function main() {
  const dossier = process.argv[2];
  if (!dossier || !fs.existsSync(dossier)) { console.error('Usage : node scripts/essai-analyse-mails.js "<dossier contenant des .eml>"'); process.exit(2); }
  const { analyserMail, adressesAgentDepuisBrut } = await import('../supabase/functions/analyse-mails/analyse.js');
  const { FORMATS_DEPART } = await import('../supabase/functions/analyse-mails/formats-depart.js');
  const formats = FORMATS_DEPART.map(f => ({ ...f, id: f.code, actif: true }));
  const fichiers = fs.readdirSync(dossier).filter(f => f.toLowerCase().endsWith('.eml'));
  const total = { mails: fichiers.length, parse: 0, a_verifier: 0, ignore: 0 };
  const parFormat = {}, motifs = {}, champs = { email: 0, telephone: 0, prenom: 0, nom: 0, reference: 0, ville: 0, message: 0, date: 0 };
  for (const f of fichiers) {
    const brut = fs.readFileSync(path.join(dossier, f), 'latin1'), m = lireEml(brut);
    const mail = { expediteur: motsEncodes((m.h.from || [''])[0]), sujet: motsEncodes((m.h.subject || [''])[0]), corps_texte: m.text, corps_html: m.html, recu_le: (d => isNaN(d) ? new Date().toISOString() : d.toISOString())(new Date((m.h.date || [''])[0])) };
    const r = analyserMail(mail, formats, { adressesExclues: adressesAgentDepuisBrut(brut) });
    total[r.resultat]++;
    const nomFormat = r.format || 'aucun';
    (parFormat[nomFormat] ||= { parse: 0, a_verifier: 0, ignore: 0 })[r.resultat]++;
    for (const n of String(r.note || '').split(';').filter(Boolean)) motifs[n] = (motifs[n] || 0) + 1;
    if (r.contact) { for (const c of ['email', 'telephone', 'prenom', 'nom', 'ville']) if (r.contact[c]) champs[c]++; if (r.contact.bien_reference) champs.reference++; }
    if (r.demande && r.demande.message) champs.message++;
    if (r.demande && r.demande.date_demande) champs.date++;
  }
  console.log('ESSAI À BLANC (rien n\'est écrit) — comptes seulement');
  console.log('Mails lus :', total.mails, '| reconnus et exploitables :', total.parse, '| à vérifier :', total.a_verifier, '| ignorés :', total.ignore);
  console.log('Par format :', JSON.stringify(parFormat));
  console.log('Motifs (à vérifier / remarques) :', JSON.stringify(motifs));
  console.log('Champs trouvés (nombre de mails) :', JSON.stringify(champs));
}
main().catch(e => { console.error('Erreur :', e && e.name); process.exit(1); });
