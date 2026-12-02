# Surveillance du suivi des mails (alertes à l'administrateur)

Mode `sante-mails` de la fonction `notifications`. Un e-mail d'alerte part vers l'adresse saisie dans le secret
`ALERTE_SANTE_DEST` quand le traitement des mails tombe en panne. Aucun mail n'est envoyé aux acquéreurs.
Le code de réception (`reception-mails`) et d'analyse (`analyse-mails`) n'est pas modifié.

## Ce qui est surveillé (toutes les 10 minutes)
| Contrôle | Alerte si… |
|---|---|
| Analyse des mails | la tâche `analyse-mails` est absente/désactivée, ne s'est pas exécutée depuis 30 min, a des exécutions en échec, ou une réponse HTTP autre que 200 est arrivée dans les 30 dernières minutes |
| Mails en attente | des mails restent « à analyser » (`a_parser`) depuis plus de 15 min (nombre et âge du plus ancien) |
| Mails en erreur | des mails sont à l'état `erreur` (leur nombre) |
| Purge à 90 jours | la tâche `purge-mails-90-jours` est absente, sa dernière exécution a échoué, ou aucune exécution réussie depuis plus de 26 h |

Règles : une alerte par problème, renvoyée au plus toutes les 6 h tant qu'il dure, puis un message « rétabli » une seule fois.
L'alerte ne contient que le nom du contrôle, des compteurs et des heures : jamais d'adresse, de contenu de mail, de lien ni de clé.

## Ce que la surveillance NE couvre PAS
- **L'arrivée des mails** : une panne de Resend ou de `reception-mails` (aucun mail n'arrive plus) n'est pas détectée, car
  « aucun mail » peut être normal. Ce contrôle viendra avec le **résumé du lundi** (compteurs de la semaine).
- **Une panne de la surveillance elle-même** : si `pg_cron` ou la fonction `notifications` sont arrêtés, aucune alerte ne part.
- Le contrôle « réponses HTTP non 200 » compte les réponses de **toutes** les fonctions appelées par `pg_net` (la table ne dit pas
  laquelle) : il peut signaler un problème d'une autre tâche. Les autres contrôles sont précis.
- Tant que des mails restent à l'état `erreur`, le rappel repart toutes les 6 h. Pour le calmer : traiter ces mails.

## À savoir
- **`notif-admin`** existe en base (table `admin_notifs_envoyees`) mais **pas dans le dépôt** : cette surveillance ne s'appuie pas dessus.
  Elle réutilise la fonction `notifications`, ses droits (clé de service seulement) et l'envoi par Resend.

## Fichiers
- Dépôt : `supabase/functions/notifications/sante.js` (décisions et textes), `handler.js` (mode `sante-mails`), tests
  `tests/sante-mails.test.mjs` et `tests/sante-mails-sql.test.mjs`.
- Hors dépôt (dossier privé `sql-a-relire`, **non exécuté**) : `09-sante-mails.sql` (table d'état, fonctions `mail_sante()`,
  `mail_sante_etat_lire()`, `mail_sante_marque()`, tâche `sante-mails` toutes les 10 min). Fonctions réservées au rôle de service.

## Mise en service (toi, dans cet ordre ; rien n'est appliqué sans toi)
1. Relire `09-sante-mails.sql`.
2. Saisir toi-même le secret (jamais dans une conversation) :
   `supabase secrets set ALERTE_SANTE_DEST="<adresse qui reçoit les alertes>" --project-ref hhqcumnatnslfjpsrmgb`
3. Redéployer la fonction : `supabase functions deploy notifications`.
4. Exécuter `09-sante-mails.sql` dans l'éditeur SQL Supabase.
5. **Message de test** (une seule fois, requête en fin du fichier SQL) : `{"mode":"sante-mails","test":true}` envoie une vraie
   alerte de test, sans fausse panne et sans rien écrire en base. Réponse attendue : `200`.
6. Vérifier : `select * from public.mail_sante();` (tout à `ko = false` quand tout va bien).
   Attention : si des mails sont déjà en erreur, une première alerte part dans les 10 minutes.

## Retour arrière
`select cron.unschedule('sante-mails');` puis, si besoin, supprimer les trois fonctions et la table `mail_sante_etat`
(voir la fin du fichier SQL). Le mode `sante-mails` de la fonction reste sans effet sans la tâche.

## Tests
`node tests/sante-mails.test.mjs` (décisions, textes, fonction) ; `node tests/sante-mails-sql.test.mjs` (fonctions SQL sur
PGlite, lit le fichier privé, ignoré s'il est absent). Ils ne peuvent pas vérifier la vraie programmation `pg_cron`/`pg_net`
ni l'envoi Resend réel.
