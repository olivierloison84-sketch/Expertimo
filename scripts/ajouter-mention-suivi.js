#!/usr/bin/env node
// Ajoute la mention d'information sur le suivi de consultation dans le pied de page des fiches déjà publiées (fiches/).
// Une seule ligne, insérée juste au-dessus de la ligne « Mentions légales · Politique de confidentialité », même style.
// Relançable sans doublon : une fiche qui contient déjà la phrase est ignorée. Ne touche ni aux scripts ni à la mesure.
// Les fiches sont déjà inscrites dans Supabase : simple modification de contenu, pas d'inscription (inscrire-fiche.js inutile).
//   node scripts/ajouter-mention-suivi.js              → modifie et liste les fichiers modifiés / ignorés
//   node scripts/ajouter-mention-suivi.js --verifier   → montre ce qui serait fait, sans rien écrire
//   node scripts/ajouter-mention-suivi.js --dossier <chemin>  → autre dossier (tests)
const fs = require('fs');
const path = require('path');

const PHRASE = 'Votre conseiller voit quelles rubriques de cette fiche vous consultez, pour mieux vous accompagner.';
const LIGNE = '<div style="margin-top:10px;font-size:10px;font-family:\'Work Sans\',sans-serif;color:#8a7550;">' + PHRASE
  + ' <a href="/politique-confidentialite.html" style="color:#8a7550;text-decoration:none;">En savoir plus</a></div>';
// Ligne voisine : « Mentions légales · Politique de confidentialité » du pied de page (avec ou sans data-i18n).
const VOISINE = /^([ \t]*)<div style="margin-top:10px;font-size:10px;font-family:'Work Sans',sans-serif;"><a href="\/mentions-legales\.html"[^\n]*href="\/politique-confidentialite\.html"[^\n]*<\/div>\r?$/gm;

function traiter(html) {
  if (html.includes(PHRASE)) return { statut: 'deja', html };
  const trouvees = [...html.matchAll(VOISINE)];
  if (trouvees.length === 0) return { statut: html.includes('/politique-confidentialite.html') ? 'inattendu' : 'sans-pied', html };
  if (trouvees.length > 1) return { statut: 'inattendu', html };
  const m = trouvees[0];
  const fin = html.includes('\r\n') ? '\r\n' : '\n';
  return { statut: 'modifie', html: html.slice(0, m.index) + m[1] + LIGNE + fin + html.slice(m.index) };
}

function principal(argv) {
  const verifier = argv.includes('--verifier');
  const i = argv.indexOf('--dossier');
  const dossier = i !== -1 ? path.resolve(argv[i + 1]) : path.join(__dirname, '..', 'fiches');
  const res = { modifie: [], deja: [], 'sans-pied': [], inattendu: [] };
  fs.readdirSync(dossier).filter(f => f.endsWith('.html')).sort().forEach(f => {
    const p = path.join(dossier, f);
    const r = traiter(fs.readFileSync(p, 'utf8'));
    res[r.statut].push(f);
    if (r.statut === 'modifie' && !verifier) fs.writeFileSync(p, r.html, 'utf8');
  });
  const titre = { modifie: verifier ? 'À modifier' : 'Modifiés', deja: 'Ignorés : phrase déjà présente', 'sans-pied': 'Ignorés : pas de pied de page', inattendu: 'Ignorés : pied de page inattendu (à regarder)' };
  Object.keys(res).forEach(k => {
    console.log(titre[k] + ' (' + res[k].length + ')');
    res[k].forEach(f => console.log('  ' + f));
  });
  return res;
}

if (require.main === module) {
  const r = principal(process.argv.slice(2));
  process.exitCode = r.inattendu.length ? 1 : 0;
}
module.exports = { traiter, principal, PHRASE, LIGNE };
