// L'ancienne landing n'est plus qu'une redirection vers la landing actuelle, et aucune page n'y pointe.
// Lancer : node tests/landing-ancienne.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');

const stub = fs.readFileSync(path.join(root, 'landing-ancienne.html'), 'utf8');
assert(/http-equiv="refresh"[^>]*url=https:\/\/privency\.fr\/"/.test(stub), 'redirection vers privency.fr');
assert(/rel="canonical" href="https:\/\/privency\.fr\/"/.test(stub), 'lien canonique vers privency.fr');
assert(/name="robots" content="noindex"/.test(stub), 'non indexée');
assert(stub.length < 1000 && !/<script/i.test(stub), 'page minimale, sans script');

// Aucune page publiée ne renvoie vers l'ancienne landing.
const pages = fs.readdirSync(root).filter(f => f.endsWith('.html') && f !== 'landing-ancienne.html')
  .concat(fs.readdirSync(path.join(root, 'fiches')).filter(f => f.endsWith('.html')).map(f => 'fiches/' + f));
pages.forEach(f => assert(!/landing-ancienne/.test(fs.readFileSync(path.join(root, f), 'utf8')), f + ' : lien vers l\'ancienne landing'));

console.log('ok landing-ancienne : redirection, ' + pages.length + ' pages sans lien vers elle');
