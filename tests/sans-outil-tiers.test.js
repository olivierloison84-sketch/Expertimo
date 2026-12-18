// Microsoft Clarity absent des pages publiées : application, connexion, fiches acheteur (fiches/ et fiches-nv/).
// Google Analytics absent des fiches acheteur. La politique de confidentialité l'affirme.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const pages = ['app.html', 'dashboard.html', 'login.html', 'register.html', 'reset-password.html', 'index.html', 'index_en.html', 'landing.html', 'vendeur.html'];
const dossiers = ['fiches', 'fiches-nv'];
const fichiers = pages.filter(f => fs.existsSync(path.join(root, f)));
dossiers.forEach(d => { if (fs.existsSync(path.join(root, d))) fs.readdirSync(path.join(root, d)).filter(f => f.endsWith('.html')).forEach(f => fichiers.push(d + '/' + f)); });
const interdit = /clarity\.ms/i;
fichiers.forEach(f => assert(!interdit.test(fs.readFileSync(path.join(root, f), 'utf8')), f + ' : outil de mesure tiers présent'));
const fichesAcheteur = fichiers.filter(f => /^fiches(-nv)?\//.test(f));
const interditGA = /googletagmanager\.com|google-analytics\.com/i;
fichesAcheteur.forEach(f => assert(!interditGA.test(fs.readFileSync(path.join(root, f), 'utf8')), f + ' : Google Analytics présent'));
// Anciennes versions de la fiche et modèle du générateur (generateur-nv.html) : publiés par Pages, aucun outil de mesure.
const modeles = ['index_5698.html', 'index_8bf.html', 'index_avant_cc.html', 'index_best.html', 'template-nv-FINAL.html'];
const interditModele = /clarity\.ms|googletagmanager\.com|google-analytics\.com|\bgtag\b|\bdataLayer\b/i;
modeles.forEach(f => {
  assert(fs.existsSync(path.join(root, f)), f + ' : fichier introuvable');
  assert(!interditModele.test(fs.readFileSync(path.join(root, f), 'utf8')), f + ' : outil de mesure tiers présent');
});
console.log('ok : ' + fichiers.length + ' pages et ' + modeles.length + ' modèles sans outil de mesure tiers');
