// npm test : lance chaque tests/*.test.js et tests/*.test.mjs dans son propre processus (4 en parallèle) et résume.
// Non lancés ici : *.check.*, *.e2e.js, live-*.js (prérequis lourds ou VRAIES API), dump-i18n.js, show-ctx.js.
// Sécurité : les clés secrètes sont retirées de l'environnement des tests, aucun test ne peut écrire en prod.
//   npm test                     tous les tests
//   npm test -- hook sante       seulement les tests dont le nom contient « hook » ou « sante »
//   npm test -- --verbose        affiche aussi la sortie des tests qui passent
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');

const RACINE = path.join(__dirname, '..');
const DIR = path.join(RACINE, 'tests');
const PARALLELE = 4, DELAI_MS = 120000;
const SECRETS = /SECRET|SERVICE_ROLE|API_KEY|TOKEN|PASSWORD|STRIPE|ANTHROPIC|OPENAI|RESEND/i;

function listerTests(filtres) {
  return fs.readdirSync(DIR)
    .filter(f => /\.test\.(js|mjs)$/.test(f))
    .filter(f => !filtres.length || filtres.some(x => f.includes(x)))
    .sort();
}

function envSansSecrets() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!SECRETS.test(k)) env[k] = v;
  return env;
}

function lancer(fichier, env) {
  return new Promise(resolve => {
    const debut = Date.now();
    const p = spawn(process.execPath, [path.join('tests', fichier)], { cwd: RACINE, env });
    let sortie = '';
    p.stdout.on('data', d => { sortie += d; });
    p.stderr.on('data', d => { sortie += d; });
    const minuteur = setTimeout(() => { sortie += '\n[délai de ' + DELAI_MS / 1000 + ' s dépassé]'; p.kill(); }, DELAI_MS);
    p.on('close', code => { clearTimeout(minuteur); resolve({ fichier, ok: code === 0, code, sortie, ms: Date.now() - debut }); });
  });
}

async function main() {
  const args = process.argv.slice(2);
  const verbeux = args.includes('--verbose');
  const tests = listerTests(args.filter(a => !a.startsWith('--')));
  if (!tests.length) { console.error('Aucun test trouvé.'); process.exit(1); }
  const env = envSansSecrets(), resultats = [];
  let i = 0;
  async function ouvrier() {
    while (i < tests.length) {
      const r = await lancer(tests[i++], env);
      resultats.push(r);
      console.log((r.ok ? 'PASSE ' : 'ÉCHEC ') + r.fichier + ' (' + (r.ms / 1000).toFixed(1) + ' s)');
      if (!r.ok || verbeux) console.log(r.sortie.trim().split('\n').map(l => '    ' + l).join('\n'));
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLELE, tests.length) }, ouvrier));
  const echecs = resultats.filter(r => !r.ok).map(r => r.fichier).sort();
  console.log('\n' + (resultats.length - echecs.length) + '/' + resultats.length + ' fichiers de test passent.');
  if (echecs.length) { console.log('En échec : ' + echecs.join(', ')); process.exit(1); }
}

module.exports = { listerTests, envSansSecrets };
if (require.main === module) main();
