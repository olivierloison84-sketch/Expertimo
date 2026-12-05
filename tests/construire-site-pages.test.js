// Publication filtrée de GitHub Pages : construit réellement le site dans un dossier temporaire
// à partir du dépôt, puis vérifie ce qui est publié, ce qui est exclu et que les copies sont identiques.
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { construire, verifierObligatoires } = require('../scripts/construire-site-pages.js');
let fail = 0; const ok = (c, m) => { console.log(c ? 'ok' : 'FAIL', m); if (!c) fail++; };

const RACINE = path.join(__dirname, '..');
const suivis = execFileSync('git', ['ls-files', '-z'], { cwd: RACINE, encoding: 'utf8' }).split('\0').filter(Boolean);
const sortie = fs.mkdtempSync(path.join(os.tmpdir(), 'site-pages-'));
const t = construire(sortie);
const existe = f => fs.existsSync(path.join(sortie, f));

// Tout ce qui doit rester en ligne
const fiches = suivis.filter(f => f.startsWith('fiches/'));
ok(fiches.length > 0 && fiches.every(existe), 'toutes les fiches suivies (' + fiches.length + ') sont publiées');
for (const f of ['CNAME', 'index.html', 'landing.html', 'app.html', 'login.html', 'register.html', 'vendeur.html', 'manifest.json', 'service-worker.js', 'favicon.svg'])
  ok(existe(f), f + ' publié');
for (const d of ['_ds/', '_vendor/', 'videos/', 'data/', 'fiches-nv/']) {
  const att = suivis.filter(f => f.startsWith(d) && !path.posix.basename(f).startsWith('.'));
  ok(att.length > 0 && att.every(existe), d + ' publié en entier (' + att.length + ' fichiers)');
}
ok(existe('.nojekyll'), '.nojekyll présent : pas de traitement Jekyll');

// Tout ce qui ne doit plus l'être
for (const f of ['CLAUDE.md', 'README.md', 'index_avant_cc.html', 'index_en.html', 'landing-ancienne.html', 'creer-auth.sh', 'vercel.json', 'package.json', '.mcp.json', '.gitignore'])
  ok(!existe(f), f + ' exclu');
ok(!suivis.filter(f => /\.(sql|sh|py|md)$/.test(f)).some(existe), 'aucun .sql / .sh / .py / .md publié');
for (const d of ['api', 'scripts', 'tests', 'supabase', '.github', '.claude']) ok(!existe(d), d + '/ exclu');

// Copies identiques à l'octet
const echantillon = [fiches[0], 'app.html', suivis.find(f => f.startsWith('_ds/'))];
ok(echantillon.every(f => fs.readFileSync(path.join(sortie, f)).equals(fs.readFileSync(path.join(RACINE, f)))), 'copies identiques à l\'octet');
ok(t.publies.length + t.exclus.length === suivis.length, 'chaque fichier suivi est soit publié, soit exclu');

// Garde-fou : un fichier obligatoire exclu bloque la construction
const p = verifierObligatoires({ publies: t.publies.filter(f => f !== 'app.html' && f !== fiches[0]), suivis });
ok(p.some(x => x.startsWith('app.html')) && p.some(x => x.startsWith(fiches[0])), 'garde-fou : fiche ou app.html exclu → construction refusée');

fs.rmSync(sortie, { recursive: true, force: true });
if (fail) { console.log(fail + ' échec(s)'); process.exit(1); }
console.log('Tous les tests passent.');
