# Réponse automatique (étape 1) : mise en service

Rien n'est actif tant que les étapes ci-dessous ne sont pas faites. Chacune demande l'accord d'Olivier.

1. Appliquer `supabase-reponse-auto.sql`.
2. Créer le secret `REPONSE_AUTO_SECRET` (24 caractères ou plus) ; `RESEND_API_KEY` existe déjà.
3. Déployer la fonction `reponse-auto` (commande en tête de `index.ts`).
4. Essai : une ligne `reponse_auto` avec `adresse_test` = l'adresse d'essai, `actif` = true.
5. Créer la tâche pg_cron, toutes les 5 minutes, sur le modèle de celle d'`analyse-mails`
   (en-tête `x-reponse-secret`, secret lu dans le coffre).
6. Après essai réussi et validation juridique : remettre `adresse_test` à null.

Arrêt immédiat pour tous : `update reponse_auto set actif = false;`

Un « stop » arrive dans la boîte de l'agent : c'est lui qui clique « Ne plus contacter » sur la fiche.
La description du bien reprend la logique de `relance-mail.js` (branche `feat/ecran-relance`).
