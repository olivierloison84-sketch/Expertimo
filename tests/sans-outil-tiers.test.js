// Microsoft Clarity absent des pages publiées :
// application, connexion, fiches acheteur (fiches/ et fiches-nv/). La politique de confidentialité l'affirme.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const pages = ['app.html', 'dashboard.html', 'login.html', 'register.html', 'reset-password.html', 'index.html', 'index_en.html', 'landing.html', 'vendeur.html'];
const dossiers = ['fiches', 'fiches-nv'];
const fichiers = pages.filter(f => fs.existsSync(path.join(root, f)));
dossiers.forEach(d => { if (fs.existsSync(path.join(root, d))) fs.readdirSync(path.join(root, d)).filter(f => f.endsWith('.html')).forEach(f => fichiers.push(d + '/' + f)); });
const interdit = /clarity\.ms/i;   // Google Analytics sur une fiche de fiches-nv : sujet distinct, voir la note du 02/12
fichiers.forEach(f => assert(!interdit.test(fs.readFileSync(path.join(root, f), 'utf8')), f + ' : outil de mesure tiers présent'));
console.log('ok : ' + fichiers.length + ' pages sans outil de mesure tiers');
