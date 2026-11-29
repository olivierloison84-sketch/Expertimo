# Purge à 90 jours du contenu des mails

**Règle** : le contenu d'un mail est gardé 90 jours à partir de `recu_le`, quel que soit son statut. Chaque nuit, pour
toute ligne de `mail_bruts` plus ancienne, cinq colonnes sont mises à vide : `message_brut`, `corps_texte`, `corps_html`,
`sujet`, `expediteur`. La ligne reste (identifiants, dates, statut, portail, réseau, score) : pas de doublon possible
(un mail renvoyé par Resend est ignoré, jamais re-rempli) et les liens avec `demandes` / `acquereur_mails_sources` restent.

Le fichier SQL (`05-purge-mails-90-jours.sql`) est dans le dossier privé `Privency-donnees-privees/sql-a-relire`,
hors dépôt, **non exécuté**. Rien n'est programmé tant que tu ne l'exécutes pas.

## Mise en service (toi, dans l'éditeur SQL Supabase)
1. Relire le fichier. Il crée la fonction `purger_mails_90_jours()` (appel interdit à public, anon et aux agents connectés)
   et programme la tâche `purge-mails-90-jours` à 03h17 UTC (le bloc ne fait rien si `pg_cron` est absent).
2. Sauvegarde conseillée avant la première exécution : **le contenu vidé ne se récupère pas**.
3. Exécuter le fichier.

## Vérifier
- La tâche existe : `select jobname, schedule, active from cron.job where jobname = 'purge-mails-90-jours';`
- Elle a tourné (le lendemain, après 03h17 UTC) : `select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'purge-mails-90-jours') order by start_time desc limit 5;` → `succeeded`.
- Rien de trop ancien ne reste (attendu : 0) : voir le fichier SQL (requête 3).
- Essai immédiat : `select public.purger_mails_90_jours();` renvoie le nombre de lignes vidées.

## Ce que le test automatique ne peut pas vérifier
`node tests/purge-mails-90-jours.test.mjs` (base PostgreSQL locale PGlite, fichiers SQL lus dans le dossier privé ; ignoré
s'ils sont absents) vérifie : 89 jours conservé, 91 jours vidé, tous les statuts, ligne et liens gardés, relance sans effet,
pas de re-remplissage, droits d'exécution. Il **ne peut pas** vérifier la programmation `pg_cron` (extension absente de
PGlite) : seuls les trois contrôles de la section « Vérifier » le prouvent, après application sur Supabase.

## Retour arrière
`select cron.unschedule('purge-mails-90-jours'); drop function public.purger_mails_90_jours();`
Le contenu déjà vidé ne se récupère pas (sauf sauvegarde Supabase ou mail d'origine chez l'agent).

## Autres copies de données personnelles qui restent (à décider, rien n'est traité ici)
`demandes.message` (message de l'acquéreur, copie) · `acquereurs` (nom, prénom, e-mail, téléphone) · `echanges` (sujet, corps)
· `alertes_techniques.details` · `mail_bruts.message_id` (peut contenir un morceau d'adresse) · Resend (durée de rétention de
l'offre) · boîte Gmail d'origine de l'agent · sauvegardes Supabase · sauvegardes locales (`acquereurs_rows.csv`, `.eml`) · journaux.
