# Expertimo / Privency — règles du dépôt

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
