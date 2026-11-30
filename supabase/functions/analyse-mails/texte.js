// Outils de texte pour l'analyse des mails (LOT 2). Le contenu d'un mail est une donnée NON FIABLE :
// tout est borné et linéaire (aucune expression régulière à retour arrière sur du texte de mail, aucun lien suivi,
// aucun code exécuté). Les expressions utilisées ici sont ancrées et portent sur des chaînes de longueur bornée.

export const MAX_ENTREE = 300000;   // caractères lus au maximum dans un corps de mail
export const MAX_LIGNES = 4000;
export const MAX_LIGNE = 2000;

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', agrave: 'à', ecirc: 'ê', ccedil: 'ç', rsquo: '’', lsquo: '‘', hellip: '…', euro: '€' };
function decoderEntites(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8});/g, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 31 && n < 0x110000 && !(n >= 0xD800 && n <= 0xDFFF) ? String.fromCodePoint(n) : ' '; }
    return Object.prototype.hasOwnProperty.call(ENTITES, e) ? ENTITES[e] : m;
  });
}
const BLOCS = new Set(['br', 'p', 'div', 'tr', 'li', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'blockquote', 'section', 'article']);

// HTML -> texte, en un seul passage (jamais d'expression régulière sur le HTML entier). Les balises, scripts, styles et
// commentaires disparaissent. Les liens ne sont pas suivis ; l'adresse d'un lien n'apparaît pas dans le texte.
// liens = true : un lien « mailto: » ou « tel: » laisse une ligne « mailto:valeur » / « tel:valeur » à sa place (comme le texte brut des portails),
// pour que l'adresse et le numéro puissent être situés par rapport au reste du mail. Le lien n'est jamais suivi.
function lienContact(dedans) {
  const bas = dedans.toLowerCase(); let p = bas.indexOf('href');
  if (p < 0) return null;
  p += 4; while (bas[p] === ' ') p++;
  if (bas[p] !== '=') return null;
  p++; while (bas[p] === ' ') p++;
  const q = dedans[p] === '"' || dedans[p] === "'" ? dedans[p] : '';
  if (q) p++;
  let f = p; while (f < dedans.length && f - p < 200 && (q ? dedans[f] !== q : dedans[f] !== ' ')) f++;
  const v = dedans.slice(p, f).trim(), vb = v.toLowerCase();
  const schema = vb.startsWith('mailto:') ? 'mailto:' : vb.startsWith('tel:') ? 'tel:' : null;
  return schema ? schema + decoderEntites(v.slice(schema.length)).split('?')[0].trim() : null;
}
export function htmlEnTexte(html, liens = false) {
  const h = String(html || '').slice(0, MAX_ENTREE);
  let out = '', i = 0, bas = null, fermant = -2;       // fermant : dernier « > » trouvé (la recherche ne repart jamais en arrière : temps linéaire)
  const n = h.length;
  while (i < n) {
    const j = h.indexOf('<', i);
    if (j < 0) { out += h.slice(i); break; }
    out += h.slice(i, j);
    if (h.startsWith('<!--', j)) { const k = h.indexOf('-->', j + 4); i = k < 0 ? n : k + 3; continue; }
    if (fermant !== -1 && fermant <= j) fermant = h.indexOf('>', j + 1);
    const k = fermant;
    if (k < 0 || k - j > 3000) { out += '<'; i = j + 1; continue; }   // « < » isolé : du texte
    const dedans = h.slice(j + 1, k);
    let a = 0; while (a < dedans.length && (dedans[a] === '/' || dedans[a] === ' ')) a++;
    let b = a; while (b < dedans.length && /[a-zA-Z0-9]/.test(dedans[b])) b++;
    const nom = dedans.slice(a, b).toLowerCase();
    i = k + 1;
    if ((nom === 'script' || nom === 'style' || nom === 'head') && dedans[0] !== '/') {
      bas ??= h.toLowerCase(); const fin = bas.indexOf('</' + nom, i);
      if (fin < 0) { i = n; } else { const g = h.indexOf('>', fin); i = g < 0 ? n : g + 1; }
      continue;
    }
    if (liens && nom === 'a' && dedans[0] !== '/') { const l = lienContact(dedans); if (l) { out += '\n' + l + '\n'; continue; } }
    if (BLOCS.has(nom)) out += '\n'; else if (nom === 'td' || nom === 'th') out += ' ';
  }
  return decoderEntites(out);
}

// Normalisation d'une ligne : espaces insécables et invisibles, espaces multiples.
export const nettoyerLigne = s => String(s).replace(/[\u00a0\u2000-\u200b\u202f\u2060\ufeff\t]/g, ' ').replace(/ {2,}/g, ' ').trim();

// Texte -> lignes utiles (bornées, sans lignes vides).
export function lignes(texte) {
  const out = [];
  const t = String(texte || '').slice(0, MAX_ENTREE);
  let debut = 0;
  while (debut <= t.length && out.length < MAX_LIGNES) {
    let fin = t.indexOf('\n', debut); if (fin < 0) fin = t.length;
    const l = nettoyerLigne(t.slice(debut, fin).replace(/\r/g, '').slice(0, MAX_LIGNE));
    if (l) out.push(l);
    debut = fin + 1;
  }
  return out;
}

// Clé de comparaison : minuscules, sans accents, sans signes.
export const cle = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, "'").replace(/ {2,}/g, ' ').trim();
