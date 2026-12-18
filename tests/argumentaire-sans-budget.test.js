// L'argumentaire (Coaching Express) ne mentionne plus « Mon Budget » ni le simulateur de crédit, supprimés de la fiche.
// Chaque « montre » renvoie à une capture qui existe. Lancer : node tests/argumentaire-sans-budget.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'argumentaire.html'), 'utf8');

assert(!/Mon Budget|Simulateur de crédit|simulateur de crédit|tester son budget|simulations/i.test(html), 'mention de Mon Budget ou du simulateur de crédit');
assert(!/"budget"\s*:\s*\{"src"/.test(html), 'capture « budget » encore présente dans SHOTS');
// Le « Simulateur investisseur » est lui aussi retiré des fiches (commit 8699171) : ne pas le promettre.
assert(!/simulateur investisseur/i.test(html), 'mention du Simulateur investisseur (retiré des fiches)');
assert(!/"invest"\s*:\s*\{"src"/.test(html), 'capture « invest » encore présente dans SHOTS');

// Les scripts de la page sont valides (le principal est un module : await de haut niveau).
const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
assert(scripts.length >= 1, 'script introuvable');
scripts.forEach(s => new vm.Script('(async()=>{' + s + '\n})'));

// SHOTS : les captures disponibles ; SHOT_MAP : chaque nom affiché dans « Montre » pointe vers une capture existante.
const ligneShots = html.split(/\r?\n/).find(l => l.startsWith('const SHOTS = '));
assert(ligneShots, 'SHOTS introuvable');
const shots = JSON.parse(ligneShots.slice(ligneShots.indexOf('{'), ligneShots.lastIndexOf('}') + 1));
const bloc = html.slice(html.indexOf('const SHOT_MAP = {'), html.indexOf('};', html.indexOf('const SHOT_MAP = {')));
const paires = [...bloc.matchAll(/'([^']+)':\[\s*'([a-z]+)'/g)];
assert(paires.length >= 10, 'SHOT_MAP illisible');
paires.forEach(([, nom, cle]) => assert(shots[cle], nom + ' : capture « ' + cle + ' » absente de SHOTS'));
const noms = new Set(paires.map(p => p[1]));

// Tous les noms cités dans « montre: [...] » ou dans les arguments A(..., [...]) existent dans SHOT_MAP.
const cites = new Set();
for (const m of html.matchAll(/montre:\s*\[([^\]]*)\]/g)) for (const n of m[1].matchAll(/'([^']+)'/g)) cites.add(n[1]);
for (const m of html.matchAll(/A\('(?:[^'\\]|\\.)*',\s*'(?:[^'\\]|\\.)*',\s*\[([^\]]*)\]/g)) for (const n of m[1].matchAll(/'([^']+)'/g)) cites.add(n[1]);
assert(cites.size >= 8, 'noms cités introuvables');
cites.forEach(n => assert(noms.has(n), '« ' + n + ' » n\'a pas de capture dans SHOT_MAP'));

// Chaque écran de la fiche acquéreur cité existe dans le menu de la fiche actuelle (index.html) ; les autres sont des écrans de l'app agent.
const hors_menu = new Set(['Points forts et vigilances', 'Statistiques de consultation', 'Toutes les sections', 'Créer la page d’un bien en direct']);
const menu = new Set([...fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').matchAll(/<span class="rail-label"[^>]*>([^<]+)<\/span>/g)].map(m => m[1].trim()));
assert(menu.size >= 8, 'menu de index.html illisible');
cites.forEach(n => assert(menu.has(n) || hors_menu.has(n), '« ' + n + ' » n\'est plus dans le menu de la fiche (' + [...menu].join(', ') + ')'));

console.log('ok argumentaire : sans Mon Budget, ' + Object.keys(shots).length + ' captures, ' + cites.size + ' noms montrés tous résolus');
