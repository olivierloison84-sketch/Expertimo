// Mention d'information sur le suivi de consultation dans le pied de page des fiches.
// Chaque fiche qui a un pied de page contient la phrase une seule fois, suivie d'un lien vers la politique de confidentialité.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const { JSDOM, VirtualConsole } = require('jsdom');
const { traiter, principal, PHRASE } = require('../scripts/ajouter-mention-suivi.js');

const root = path.join(__dirname, '..');
const lire = f => fs.readFileSync(path.join(root, f), 'utf8');
const EN = 'Your advisor can see which sections of this page you view, to support you better.';
const POLITIQUE = '/politique-confidentialite.html';
let ok = 0;
const verif = (c, m) => { assert(c, m); ok++; };
const nb = (s, t) => s.split(t).length - 1;

function verifierFiche(f, phrase, lien) {
  const html = lire(f);
  const doc = new JSDOM(html).window.document;
  doc.querySelectorAll('script').forEach(s => s.remove());   // les dictionnaires de traduction ne comptent pas comme affichage
  verif(nb(doc.documentElement.outerHTML, phrase) === 1, f + ' : phrase affichée une seule fois');
  verif(nb(html, phrase) === (f === 'index.html' ? 2 : 1), f + ' : aucune autre copie (hors dictionnaire de traduction)');
  const pied = [...doc.querySelectorAll('footer')].find(x => x.textContent.includes(phrase));
  verif(!!pied, f + ' : phrase dans le pied de page');
  const ligne = [...pied.querySelectorAll('div')].find(d => d.textContent.includes(phrase) && !d.querySelector('div'));
  const a = ligne.querySelector('a');
  verif(a && a.getAttribute('href') === POLITIQUE && a.textContent === lien, f + ' : lien « ' + lien + ' » vers la politique de confidentialité');
  const suivante = ligne.nextElementSibling;
  verif(suivante && suivante.querySelector('a[href="/mentions-legales.html"]') && suivante.querySelector('a[href="' + POLITIQUE + '"]'), f + ' : juste au-dessus de « Mentions légales · Politique de confidentialité »');
  const st = ligne.getAttribute('style');
  verif(/font-size:10px/.test(st) && /'Work Sans'/.test(st) && /color:#8a7550/.test(st) && !ligne.className && !a.className, f + ' : même style que la ligne voisine, aucune classe');
}

// modèles
verifierFiche('index.html', PHRASE, 'En savoir plus');
verifierFiche('index_en.html', EN, 'Learn more');
const idx = lire('index.html');
verif(/<span data-i18n="footer-suivi">/.test(idx) && /data-i18n="footer-suivi-lien">En savoir plus<\/a>/.test(idx), 'index.html : texte et lien traduisibles');
for (const [k, n] of [['footer-suivi', 4], ['footer-suivi-lien', 4]])
  verif(nb(idx, "'" + k + "':") + nb(idx, '"' + k + '":') === n, 'index.html : clé ' + k + ' dans les 4 langues');
verif(idx.includes("'footer-suivi': '" + EN + "'") && idx.includes("'footer-suivi-lien': 'Learn more'"), 'index.html : textes anglais exacts');

// traduction réelle dans le navigateur (FR → EN → PT → ES), avec le vrai code de la fiche
(async () => {
  const dom = new JSDOM(idx, { virtualConsole: new VirtualConsole(), runScripts: 'dangerously', url: 'https://espace.privency.fr/fiches/x.html', pretendToBeVisual: true,
    beforeParse(w) { w.fetch = () => new Promise(() => {}); w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} }); } });
  await new Promise(r => setTimeout(r, 200));
  const w = dom.window;
  if (typeof w.applyLang === 'function') {
    const span = w.document.querySelector('[data-i18n="footer-suivi"]'), lien = w.document.querySelector('[data-i18n="footer-suivi-lien"]');
    const attendu = { fr: [PHRASE, 'En savoir plus'], en: [EN, 'Learn more'] };
    for (const l of ['en', 'pt', 'es', 'fr']) {
      try { w.applyLang(l); } catch (e) { /* une autre partie de la page peut échouer hors navigateur */ }
      verif(span.textContent && span.textContent !== '' && lien.getAttribute('href') === POLITIQUE, 'traduction ' + l + ' : texte présent, lien intact');
      if (attendu[l]) verif(span.textContent === attendu[l][0] && lien.textContent === attendu[l][1], 'traduction ' + l + ' exacte');
      else verif(span.textContent !== PHRASE, 'traduction ' + l + ' : pas de repli sur le français');
    }
  } else console.log('(applyLang indisponible hors navigateur : traduction vérifiée seulement dans le texte)');
  dom.window.close();

  // fiches publiées
  const fiches = fs.readdirSync(path.join(root, 'fiches')).filter(f => f.endsWith('.html')).sort();
  let avec = 0, sans = 0;
  for (const f of fiches) {
    const html = lire('fiches/' + f);
    if (html.includes(POLITIQUE)) { avec++; verifierFiche('fiches/' + f, PHRASE, 'En savoir plus'); }
    else { sans++; verif(!html.includes(PHRASE), 'fiches/' + f + ' : sans pied de page, non modifiée'); }
  }
  verif(avec === 36 && sans === 23, 'fiches : 36 avec pied de page, 23 sans (' + avec + ' / ' + sans + ')');

  // script : relançable sans doublon, rien sur une fiche sans pied de page
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mention-'));
  const voisine = `  <div style="margin-top:10px;font-size:10px;font-family:'Work Sans',sans-serif;"><a href="/mentions-legales.html" style="color:#8a7550;text-decoration:none;">Mentions légales</a> · <a href="/politique-confidentialite.html" style="color:#8a7550;text-decoration:none;">Politique de confidentialité</a></div>`;
  fs.writeFileSync(path.join(tmp, 'a.html'), '<footer>\r\n' + voisine + '\r\n</footer>\r\n');
  fs.writeFileSync(path.join(tmp, 'b.html'), '<p>sans pied de page</p>\n');
  fs.writeFileSync(path.join(tmp, 'c.html'), '<footer>\n' + voisine + '\n' + voisine + '\n</footer>\n');
  const log = console.log; console.log = () => {};
  const r1 = principal(['--dossier', tmp]), apres1 = fs.readFileSync(path.join(tmp, 'a.html'), 'utf8');
  const r2 = principal(['--dossier', tmp]), apres2 = fs.readFileSync(path.join(tmp, 'a.html'), 'utf8');
  console.log = log;
  verif(r1.modifie.join() === 'a.html' && r1['sans-pied'].join() === 'b.html' && r1.inattendu.join() === 'c.html', 'script : modifié / sans pied de page / inattendu');
  verif(r2.modifie.length === 0 && r2.deja.join() === 'a.html' && apres1 === apres2 && nb(apres2, PHRASE) === 1, 'script relancé : aucun doublon');
  verif(apres1.split('\r\n').length === 5 && !/[^\r]\n/.test(apres1), 'script : une seule ligne ajoutée, fins de ligne conservées');
  verif(fs.readFileSync(path.join(tmp, 'b.html'), 'utf8') === '<p>sans pied de page</p>\n', 'script : fiche sans pied de page intacte');
  fs.rmSync(tmp, { recursive: true, force: true });
  verif(traiter('x').statut === 'sans-pied', 'traiter : texte sans pied de page');

  console.log('OK mention de suivi (' + ok + ' vérifications)');
})().catch(e => { console.error(e); process.exit(1); });
