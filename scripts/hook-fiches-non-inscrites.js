// Hook Claude Code « Stop » : à la fin de chaque tour, repère les fiches NOUVELLES dans fiches/
// (fichier non suivi ou ajouté à l'index git) et oblige Claude à les inscrire dans Supabase,
// ou à dire clairement à l'utilisateur qu'elles ne le sont pas (règle de CLAUDE.md).
// Ne bloque qu'une fois par tour (stop_hook_active) : sans clé Supabase, Claude doit pouvoir s'arrêter
// après avoir donné la commande à l'utilisateur. Hors-ligne, sans clé : se fonde uniquement sur git.
// Limite : une fiche déjà commitée dans le tour n'est plus « nouvelle » pour git status ; la GitHub Action
// verifier-fiches.yml prend le relais au push sur main.
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { estFicheFR } = require('./inscrire-fiche.js');

// Lignes de `git status --porcelain=v1 -z -uall -- fiches/` → noms de fiches FR nouvelles.
function fichesNouvelles(sortieGit, racine) {
  const entrees = sortieGit.split('\0').filter(Boolean);
  const res = [];
  for (let i = 0; i < entrees.length; i++) {
    const e = entrees[i], etat = e.slice(0, 2), chemin = e.slice(3);
    if (etat[0] === 'R' || etat[0] === 'C') i++;              // -z : l'ancien nom suit dans l'entrée suivante
    const nouveau = etat === '??' || etat[0] === 'A' || etat[0] === 'R' || etat[0] === 'C';
    if (!nouveau || !/^fiches\/[^/]+$/.test(chemin)) continue;
    const nom = chemin.slice('fiches/'.length);
    if (!estFicheFR(nom)) continue;
    const fichier = path.join(racine, chemin);
    if (fs.existsSync(fichier) && fs.readFileSync(fichier, 'utf8').slice(0, 2000).includes('name="pv-redirect"')) continue;
    res.push(nom);
  }
  return res.sort();
}

function decision(entree, fiches) {
  if (entree.stop_hook_active || !fiches.length) return null;
  return {
    decision: 'block',
    reason: 'Fiche(s) nouvelle(s) dans fiches/ : ' + fiches.join(', ') + '. Règle de CLAUDE.md : les inscrire avec ' +
      '`SUPABASE_SECRET_KEY=... node scripts/inscrire-fiche.js fiches/<FICHE> --depuis fiches/<ORIGINALE>` (ou --sans-prive). ' +
      'Si la clé n\'est pas disponible, dire explicitement à l\'utilisateur que la fiche n\'est PAS inscrite et lui donner la commande. ' +
      'Si elle vient du bouton « Publier », elle est déjà inscrite : le dire et s\'arrêter.'
  };
}

function main() {
  let brut = '';
  try { brut = fs.readFileSync(0, 'utf8'); } catch (_) {}
  let entree = {};
  try { entree = JSON.parse(brut || '{}'); } catch (_) {}
  const racine = process.env.CLAUDE_PROJECT_DIR || entree.cwd || process.cwd();
  let sortie = '';
  try { sortie = execFileSync('git', ['status', '--porcelain=v1', '-z', '-uall', '--', 'fiches/'], { cwd: racine, encoding: 'utf8' }); }
  catch (_) { return; }                                         // pas un dépôt git : ne rien bloquer
  const d = decision(entree, fichesNouvelles(sortie, racine));
  if (d) process.stdout.write(JSON.stringify(d));
}

module.exports = { fichesNouvelles, decision };
if (require.main === module) main();
