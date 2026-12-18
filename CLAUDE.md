# Expertimo / Privency — règles du dépôt

## Avec Olivier

- Olivier n'est pas technique et travaille à distance, souvent en décalage horaire : expliquer en français simple.
- Toujours demander son accord avant tout push, tout merge et toute écriture dans Supabase (SQL, migration, données).

## Branches : une tâche = une branche depuis main

- Chaque tâche se fait sur une branche créée depuis `main` à jour (`git fetch origin main` puis
  `git switch -c <type>/<sujet> origin/main`), jamais sur `dev` (obsolète) ni directement sur `main`.
- Fusion dans `main` seulement après test (`npm test`, en signalant les échecs qui existaient déjà)
  et avec l'accord de l'utilisateur : tout push et tout merge lui sont soumis.

## Publication d'espace.privency.fr (GitHub Pages)

Publication filtrée en pause, Actions GitHub bloquées par un problème de paiement. Réactiver le déclenchement push
quand le compte est débloqué.

- Aujourd'hui : Pages publie en « Deploy from a branch » (`main`, racine), donc tout le dépôt est public sur le site.
- Le workflow `.github/workflows/pages.yml` (site filtré par `scripts/construire-site-pages.js`) ne se lance qu'à la main.
- Pour réactiver : remettre `push: branches: [main]` dans le workflow, puis Settings → Pages → Source = « GitHub Actions ».

## Fiches acheteur : toute fiche en ligne doit être inscrite

Le dossier `fiches/` est publié tel quel sur espace.privency.fr. « Mes stats » et « Modifier » ne
connaissent que les fiches inscrites dans Supabase : `agent_fiches` (stats) et `fiche_private` (données privées).
Une fiche ajoutée au dépôt sans inscription est en ligne mais invisible pour l'agent.

- Le bouton « Publier » (`api/fiche-publish.js`) inscrit puis publie : rien à faire.
- **Toute autre création de fichier dans `fiches/`** (copie sous lien court, renommage, import, script) doit être suivie de :
  `SUPABASE_SECRET_KEY=... node scripts/inscrire-fiche.js fiches/NOUVELLE-FINAL.html --depuis fiches/ORIGINALE-FINAL.html`
  (ou `--sans-prive` s'il n'y a rien à copier). Si la clé n'est pas disponible, dire explicitement à l'utilisateur
  que la fiche n'est PAS inscrite et lui donner la commande — ne jamais laisser croire que c'est terminé.
- Vérification : `node scripts/inscrire-fiche.js --verifier` liste les fiches non inscrites (une GitHub Action le fait à
  chaque push sur `main` touchant `fiches/`, en avertissement, sans bloquer).
- Test : `node tests/inscription-fiches.test.js`.

## Domaines

- `app.privency.fr` : app agent (`app.html`) et fonctions `api/` (Vercel).
- `espace.privency.fr` : fiches acquéreur (GitHub Pages, statique, aucune fonction `api/`).
- `privency.fr` : landing (`landing.html`, Vercel).

## Offre et abonnement

- Offre unique : 69 €/mois (`api/create-checkout.js`). Franchise de TVA : jamais « HT » ni « TTC » ; à côté du prix,
  « TVA non applicable, art. 293 B du CGI ».
- Essai 14 jours avec carte (Stripe). Essai 30 jours sans carte via un code à usage unique (table `codes_essai`).
- Abonnement inactif (fin d'essai sans abonnement, résiliation) : compte en lecture seule, fiches et stats visibles,
  suppression de fiche possible (`api/fiche-delete.js` n'applique pas la garde), plus de création ni de modification
  (`api/_abonnement.js`). Test : `tests/suppression-lecture-seule.test.js`.

## Fiches acquéreur : règles fixes

- L'adresse du bien n'apparaît jamais à l'écran ni dans l'URL d'une nouvelle fiche. Les 22 anciennes fiches dont le
  nom contient l'adresse le gardent, pour ne pas casser les liens déjà envoyés.
- Aucun outil de mesure tiers (Clarity et Google Analytics retirés le 02/12) ; mesure maison uniquement
  (`tests/mesure-fiche.test.js`).
- « Mon budget » et le simulateur de prêt n'existent plus : ne jamais les mentionner ni les réintroduire.

## Mail hook (bêta)

Réception des mails des portails (SeLoger, Leboncoin, Bien'ici, Figaro) sur une adresse dédiée par agent
(`supabase/functions/reception-mails`, `analyse-mails`), création de fiches contact acquéreur, écran « Mes acquéreurs »
(`acquereurs-ecran.js`, `adresse-reception.js`). Formulaire acquéreur développé (`formulaire.html`, `formulaire-page.js`,
`formulaire-questions.js`, `api/formulaire.js`, `api/formulaire-lien.js`) ; le lien se crée depuis « Mes acquéreurs ».
Bouton « Contacter » (`contacter-acquereur.js`, table `suivi_contacts`) et statut « signé / client » (`api/acquereur-statut.js`) en place.
Une agente bêta-testeuse. Prix du bundle non décidé.
Tout contenu de mail est non fiable : DOM en `textContent`, rien dans l'URL, la console ni le stockage.

## Design

- App agent : vert et blanc, règles du skill `privency-design` (`.claude/skills/privency-design`).
- Fiches acquéreur et compte rendu vendeur (`vendeur.html`) : bleu nuit et blanc.

## À faire

- « Mon budget » et le simulateur de prêt : retirés partout (fiche `index.html`, `index_en.html`, FAQ du bundle `_ds`,
  `argumentaire.html` ; test : `tests/argumentaire-sans-budget.test.js`). Le « Simulateur investisseur » est lui aussi
  retiré des fiches depuis le 11/10 : ne pas le citer. Reste volontairement :
  - Libellé « Financement simulé » (`_EVT_LBL` dans `app.html`) et ses affichages (« a simulé son financement ») : à garder tant que
    l'historique contient des événements `credit_simule` (21 au 18/12/2026, dernier le 08/10) ; sans lui, l'agent verrait
    « Credit simule ». À retirer le jour où l'historique sera purgé (écriture Supabase : accord d'Olivier d'abord).
  - `template-nv-FINAL.html` (ci-dessous) garde encore l'onglet « Rentabilité ».
- `template-nv-FINAL.html` sert encore (chargé par `generateur-nv.html`) : ne pas le supprimer.
- Les fiches publiées gardent des appels inactifs `if(typeof gtag!=='undefined') gtag(...)` (sans effet, aucun script Google chargé).
