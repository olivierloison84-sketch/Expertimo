// Hook Stop « fiches non inscrites » : unitaire (analyse de git status) puis bout en bout dans un dépôt git temporaire.
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { fichesNouvelles, decision } = require('../scripts/hook-fiches-non-inscrites.js');
let fail = 0; const ok = (c, m) => { console.log(c ? 'ok' : 'FAIL', m); if (!c) fail++; };

// --- Unitaire
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-fiches-'));
fs.mkdirSync(path.join(tmp, 'fiches'));
fs.writeFileSync(path.join(tmp, 'fiches', 'redir-FINAL.html'), '<meta name="pv-redirect" content="x">');
const z = (...l) => l.join('\0') + '\0';
ok(fichesNouvelles(z('?? fiches/nouvelle-FINAL.html'), tmp).join() === 'nouvelle-FINAL.html', 'fiche non suivie détectée');
ok(fichesNouvelles(z('A  fiches/ajoutee-FINAL.html'), tmp).join() === 'ajoutee-FINAL.html', 'fiche ajoutée à l\'index détectée');
ok(fichesNouvelles(z('R  fiches/court-FINAL.html', 'fiches/long-FINAL.html'), tmp).join() === 'court-FINAL.html', 'renommage : nouveau nom détecté, ancien ignoré');
ok(fichesNouvelles(z(' M fiches/existante-FINAL.html', 'D  fiches/supprimee-FINAL.html'), tmp).length === 0, 'fiche modifiée ou supprimée ignorée');
ok(fichesNouvelles(z('?? fiches/maison-EN-FINAL.html'), tmp).length === 0, 'version anglaise ignorée');
ok(fichesNouvelles(z('?? fiches/redir-FINAL.html'), tmp).length === 0, 'page de redirection ignorée');
ok(fichesNouvelles(z('?? fiches/img/photo.jpg', '?? fiches/notes.txt'), tmp).length === 0, 'fichiers non-fiche ignorés');
ok(decision({}, ['a-FINAL.html']).decision === 'block', 'bloque quand une fiche est nouvelle');
ok(/inscrire-fiche\.js/.test(decision({}, ['a-FINAL.html']).reason), 'la raison donne la commande d\'inscription');
ok(decision({ stop_hook_active: true }, ['a-FINAL.html']) === null, 'ne bloque pas deux fois dans le même tour');
ok(decision({}, []) === null, 'rien de nouveau : ne bloque pas');

// --- Bout en bout : vrai git, vrai script, entrée JSON sur stdin
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-fiches-repo-'));
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
fs.mkdirSync(path.join(repo, 'fiches'));
fs.writeFileSync(path.join(repo, 'fiches', 'existante-FINAL.html'), 'x');
git('add', '.'); git('commit', '-qm', 'init');
const hook = path.join(__dirname, '..', 'scripts', 'hook-fiches-non-inscrites.js');
const lancer = entree => execFileSync(process.execPath, [hook], { input: JSON.stringify(entree), env: Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: repo }), encoding: 'utf8' });
ok(lancer({}) === '', 'dépôt propre : aucune sortie');
fs.writeFileSync(path.join(repo, 'fiches', 'existante-FINAL.html'), 'modifiée');
ok(lancer({}) === '', 'fiche existante modifiée : aucune sortie');
fs.copyFileSync(path.join(repo, 'fiches', 'existante-FINAL.html'), path.join(repo, 'fiches', 'copie-FINAL.html'));
const s = lancer({});
ok(s !== '' && JSON.parse(s).decision === 'block' && JSON.parse(s).reason.includes('copie-FINAL.html'), 'copie dans fiches/ : bloque en nommant la fiche');
ok(lancer({ stop_hook_active: true }) === '', 'second passage du même tour : laisse s\'arrêter');

fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
if (fail) { console.log(fail + ' échec(s)'); process.exit(1); }
console.log('Tous les tests passent.');
