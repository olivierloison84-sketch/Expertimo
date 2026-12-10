# Alerte à l'agent quand un mail de portail arrive

Mode `nouveaux-acquereurs` de la fonction `notifications`, appelé toutes les 5 minutes. Aucun e-mail n'est envoyé aux acquéreurs.
La réception (`reception-mails`) et la lecture (`analyse-mails`) ne sont pas modifiées.

## Qui reçoit quoi
| Situation | Agent (adresse de son compte, si adresse de réception active) | Administrateur (`ALERTE_SANTE_DEST`) |
|---|---|---|
| Mail `parse` | « Nouvel acquéreur : Prénom Nom » : nom, téléphone, portail, référence, bouton vers l'application. Précise si l'acquéreur existait déjà | rien |
| Mail `a_verifier` | « la fiche n'a pas pu être créée : regardez votre boîte mail », sans contenu | identifiant du mail, code d'erreur, date |
| 5 envois ratés | rien | identifiant du mail, code d'erreur, date |

Jamais d'alerte : confirmation de transfert Gmail, mails `ignore`, `erreur` ou pas encore lus, mails reçus avant l'exécution du SQL 10.
Tout mail `a_verifier` prévient l'agent, y compris une publicité arrivée sur son adresse de réception.

## Fiabilité
- Une alerte est réservée 10 minutes avant l'envoi : deux passages ne peuvent pas la prendre ensemble ; si la fonction plante, elle est reprise.
- Échec d'envoi : nouvel essai au passage suivant, 5 au maximum, puis l'administrateur est prévenu (ce message-là est retenté chaque heure).
- 20 alertes par passage au maximum.

## Mise en service (dans cet ordre ; rien n'est appliqué sans toi)
Les fichiers SQL sont dans le dossier privé `Privency-donnees-privees\sql-a-relire`.

1. **Sauvegarde** : lance `Privency-donnees-privees/sauvegardes/sauvegarde-tables.ps1`.
2. **Relire** `10-alertes-acquereurs.sql` et `11-declenchement-alertes-acquereurs.sql`.
3. **Déployer la fonction**, depuis le dossier du projet, sur la branche `feat/alerte-acquereur` (ou sur `main` après fusion) :
   ```powershell
   supabase functions deploy notifications --project-ref hhqcumnatnslfjpsrmgb
   ```
   Rien ne change encore : personne n'appelle le nouveau mode.
4. **Exécuter le SQL 10** dans l'éditeur SQL Supabase. C'est la date de mise en service. Vérifier avec les 3 requêtes en bas du fichier.
5. **Essai sur ton compte** :
   1. Depuis ta boîte mail, envoie un message quelconque à ton adresse de réception `…@in.privency.fr`.
   2. Attends 5 à 10 minutes (le temps de la lecture).
   3. Exécute la requête « ESSAI » en bas du fichier 10, après y avoir mis ton adresse de réception.
   4. Tu dois recevoir « Une demande est arrivée… » et, sur l'adresse administrateur, « Mail à vérifier ».
   5. Relance la même requête : tu ne dois rien recevoir de plus.
6. **Essai « nouvel acquéreur »** : à la prochaine vraie demande d'un portail sur ton adresse, attends 10 minutes et relance la requête « ESSAI ».
   Vérifie le nom, le téléphone, le portail, la référence et le bouton.
7. **Ouvrir à tous** : exécute le SQL 11. Les autres agents sont alors alertés, y compris pour les mails reçus depuis l'étape 4.
8. **Vérifier** 10 minutes après : les requêtes en bas du fichier 11 (réponses `200`).

Le mode essai ne lit et ne note que les mails de ton compte.

## Arrêt et retour arrière
Arrêt immédiat : `select cron.unschedule('alertes-acquereurs');`. Retour arrière complet : fin du fichier SQL 10.

## Tests
```powershell
node tests/alerte-acquereur.test.mjs              # textes, HTML piégé, fonction (sans base)
node tests/alerte-acquereur-sql.test.mjs          # bout en bout sur PGlite (lit les SQL privés)
node tests/alerte-acquereur-concurrence.check.mjs # passages simultanés sur un vrai Postgres local (facultatif)
```
Non vérifiable en local : la tâche `pg_cron`, l'appel `pg_net`, l'envoi Resend réel et l'aspect des e-mails dans une messagerie.
