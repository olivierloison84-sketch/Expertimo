// Construit le dossier publié par GitHub Pages (espace.privency.fr) : les fichiers suivis par git,
// moins ceux exclus par .vercelignore (même liste que Vercel) et par EXCLUS_PAGES ci-dessous.
// Refuse de construire si un fichier qui doit rester en ligne manque (fiches, app.html, _ds/…).
//   node scripts/construire-site-pages.js [dossier-sortie]      (défaut : _site)
//   node scripts/construire-site-pages.js --liste               n'écrit rien, affiche publiés / exclus
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const RACINE = path.join(__dirname, '..');
// En plus de .vercelignore : le code serveur (inutile sur Pages, qui ne l'exécute pas) et les fichiers de config.
const EXCLUS_PAGES = ['api/', 'vercel.json', 'package.json', 'package-lock.json', '.*'];
// Doivent toujours être publiés. Un dossier = tous ses fichiers suivis par git.
const OBLIGATOIRES = ['CNAME', 'index.html', 'landing.html', 'app.html', 'login.html', 'register.html', 'vendeur.html',
  'fiches/', '_ds/', '_vendor/', 'videos/', 'data/'];

const git = (args, input) => execFileSync('git', args, { cwd: RACINE, encoding: 'utf8', input, maxBuffer: 64 << 20 });

function trier(racine = RACINE) {
  const suivis = execFileSync('git', ['ls-files', '-z'], { cwd: racine, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean);
  const regles = fs.readFileSync(path.join(racine, '.vercelignore'), 'utf8') + '\n' + EXCLUS_PAGES.join('\n') + '\n';
  const fichierRegles = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pages-regles-')), 'exclus');
  fs.writeFileSync(fichierRegles, regles);
  let sortie = '';
  try {
    sortie = execFileSync('git', ['-c', 'core.excludesFile=' + fichierRegles, 'check-ignore', '--no-index', '-z', '--stdin'],
      { cwd: racine, encoding: 'utf8', input: suivis.join('\0') + '\0', maxBuffer: 64 << 20 });
  } catch (e) { if (e.status !== 1) throw e; sortie = e.stdout || ''; }   // 1 = aucun fichier exclu
  fs.rmSync(path.dirname(fichierRegles), { recursive: true, force: true });
  const exclus = new Set(sortie.split('\0').filter(Boolean));
  return { publies: suivis.filter(f => !exclus.has(f)).sort(), exclus: [...exclus].sort(), suivis };
}

// Renvoie la liste des problèmes (vide si tout ce qui doit l'être est publié).
function verifierObligatoires({ publies, suivis }) {
  const pub = new Set(publies), problemes = [];
  for (const o of OBLIGATOIRES) {
    if (o.endsWith('/')) {
      // Les fichiers cachés (.gitkeep…) ne sont jamais publiés.
      const attendus = suivis.filter(f => f.startsWith(o) && !path.posix.basename(f).startsWith('.'));
      if (!attendus.length) problemes.push(o + ' : aucun fichier suivi');
      attendus.filter(f => !pub.has(f)).forEach(f => problemes.push(f + ' : exclu alors qu\'il doit être publié'));
    } else if (!pub.has(o)) problemes.push(o + ' : non publié');
  }
  return problemes;
}

function construire(sortie, racine = RACINE) {
  const t = trier(racine);
  const problemes = verifierObligatoires(t);
  if (problemes.length) throw new Error('Construction refusée :\n  ' + problemes.join('\n  '));
  fs.rmSync(sortie, { recursive: true, force: true });
  for (const f of t.publies) {
    const dest = path.join(sortie, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(racine, f), dest);
  }
  // Pas de Jekyll : les fichiers sont servis tels quels (y compris _ds/ et _vendor/).
  fs.writeFileSync(path.join(sortie, '.nojekyll'), '');
  return t;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--liste')) {
    const t = trier(), p = verifierObligatoires(t);
    console.log('PUBLIÉS (' + t.publies.length + ')\n' + t.publies.map(f => '  ' + f).join('\n'));
    console.log('EXCLUS (' + t.exclus.length + ')\n' + t.exclus.map(f => '  ' + f).join('\n'));
    console.log(p.length ? 'PROBLÈMES :\n  ' + p.join('\n  ') : 'Tous les fichiers obligatoires sont publiés.');
    process.exit(p.length ? 1 : 0);
  }
  const sortie = path.resolve(RACINE, args[0] || '_site');
  try {
    const t = construire(sortie);
    console.log(t.publies.length + ' fichiers publiés dans ' + sortie + ', ' + t.exclus.length + ' exclus.');
  } catch (e) { console.error(e.message); process.exit(1); }
}

module.exports = { trier, verifierObligatoires, construire, EXCLUS_PAGES, OBLIGATOIRES };
if (require.main === module) main();
