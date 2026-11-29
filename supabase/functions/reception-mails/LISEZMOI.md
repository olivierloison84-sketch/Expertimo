# Réception des mails — LOT 1 (recevoir et ranger)

La fonction `reception-mails` reçoit le webhook Resend « email.received », retrouve l'agent d'après l'adresse
`…@in.privency.fr` (table `mail_adresses`, `actif = true`), récupère le mail complet chez Resend et l'écrit dans
`mail_bruts` avec le statut `a_parser`. Elle ne lit pas le contenu, n'ouvre aucun lien, ne télécharge aucune pièce
jointe et n'envoie rien.

**Rien de ce qui suit n'est fait automatiquement. Tu exécutes chaque étape toi-même.
Ne colle jamais un secret dans une conversation : saisis-le directement dans ton terminal ou dans les écrans Resend/Supabase.**

## Ce que la fonction répond

| Réponse | Quand | Effet chez Resend |
|---|---|---|
| 200 | mail rangé ; autre type d'événement ; adresse inconnue ou inactive ; mail illisible (une ligne `erreur` est écrite) | terminé |
| 401 | signature absente, fausse ou de plus de 5 minutes | Resend réessaie (rien n'est écrit) |
| 413 | corps du webhook > 1 Mo | — |
| 503 | Resend ou base indisponible, **clé API refusée**, mail pas encore visible, coupure réseau | Resend réessaie : 5 s, 5 min, 30 min, 2 h, 5 h, 10 h, 10 h |

Après environ 27 h d'échecs, Resend **désactive le webhook** et t'écrit : voir « Rattrapage ».

## Limites (modifiables dans `handler.js`, objet `LIMITES`)

texte 200 000 caractères · HTML 500 000 caractères · message brut 2 Mo (le téléchargement s'arrête à 2 Mo) ·
réponse de l'API Resend 5 Mo · corps du webhook 1 Mo. Si une limite est atteinte, le contenu est coupé et noté.

## Que contient la colonne `erreur` ?

Jamais de donnée personnelle, seulement des codes, séparés par `;` :
`texte_tronque`, `html_tronque`, `message_brut_tronque`, `message_brut_absent`, `api_reponse_trop_grosse`,
`resend_http_4xx` (Resend refuse définitivement ce mail), `insertion_refusee_XXXXX` (la base a refusé le contenu :
ligne minimale sans contenu), `confirmation_transfert_gmail` (mail de confirmation du transfert Gmail).
Ces lignes ont le statut `a_verifier` (ou `erreur` si aucun contenu n'a pu être gardé).

## Marche à suivre

1. **Clé API Resend** (Resend → API Keys → Create). Nom : `reception-mails`. Droit : « Full access »
   (la documentation ne propose que « Full access » et « Sending access » ; « Sending access » ne sait qu'envoyer
   et **ne peut pas lire** un mail reçu). Dans le même écran, restreins-la au domaine `in.privency.fr` si Resend le permet.
   Copie la clé une seule fois.
2. **Secret n° 1** : dans ton terminal, remplace la valeur entre guillemets par la clé copiée :
   ```powershell
   supabase secrets set RESEND_RECEPTION_API_KEY="colle-ta-cle-ici" --project-ref hhqcumnatnslfjpsrmgb
   ```
   (ou : tableau de bord Supabase → Edge Functions → Secrets). Ce nom est distinct de `RESEND_API_KEY`, qui reste inchangée.
3. **Déployer** (pour cette fonction uniquement, sans vérification de jeton Supabase, car Resend n'en envoie pas) :
   ```powershell
   supabase functions deploy reception-mails --no-verify-jwt --project-ref hhqcumnatnslfjpsrmgb
   ```
   Les autres fonctions ne changent pas. Tant que le secret n° 2 manque, la fonction répond 500 et n'écrit rien.
4. **Créer le webhook** (Resend → Webhooks → Add Webhook) : adresse
   `https://hhqcumnatnslfjpsrmgb.supabase.co/functions/v1/reception-mails`, événement **`email.received` uniquement**.
   Resend affiche alors le « Signing secret » (commence par `whsec_`).
5. **Secret n° 2** :
   ```powershell
   supabase secrets set RESEND_RECEPTION_WEBHOOK_SECRET="whsec_colle-le-ici" --project-ref hhqcumnatnslfjpsrmgb
   ```
6. **Adresse de test** : ouvre le fichier `04-adresse-test-reception.sql` (dossier `Privency-donnees-privees/sql-a-relire`),
   remplace `<UUID-DE-MON-COMPTE>`, relis, puis exécute-le dans l'éditeur SQL Supabase.
7. **Mail de test** : depuis ta boîte personnelle, écris à cette adresse (objet et texte inventés).
8. **Vérifier** (éditeur SQL, lecture seule) :
   ```sql
   select recu_le, statut, erreur, length(corps_texte) as texte, length(message_brut) as brut
   from public.mail_bruts order by recu_le desc limit 5;
   ```
   Attendu : une ligne `a_parser`, `erreur` vide. Côté Resend (Webhooks → ton webhook → Messages) : réponse 200.
   Journaux : Supabase → Edge Functions → reception-mails → Logs (identifiants techniques seulement).
9. **Transfert Gmail** : quand tu crées la règle de transfert vers l'adresse, Gmail envoie un mail de confirmation.
   Retrouve-le et lis le code (aucun lien à ouvrir : tu saisis le code dans Gmail toi-même) :
   ```sql
   select recu_le, corps_texte from public.mail_bruts
   where erreur like '%confirmation_transfert_gmail%' order by recu_le desc limit 3;
   ```

## Rattrapage : mails reçus par Resend mais absents de la base

Le message brut n'est conservé que pendant la durée de rétention de ton offre Resend : rattraper vite.

**Cas simple (quelques mails)** : Resend → Webhooks → ton webhook → Messages → mail concerné → **Replay**.
Un mail déjà en base n'est ni dupliqué ni modifié.

**Cas général** (webhook désactivé, longue panne) :
1. Corriger la cause (voir les journaux), puis **réactiver le webhook** : Resend → Webhooks → ton webhook → Enable.
   Les mails reçus pendant que le webhook était désactivé ne sont pas renvoyés automatiquement.
2. Une fois, `npm install` à la racine du dépôt, puis **simulation** (n'écrit rien, affiche des nombres par résultat) :
   ```powershell
   $env:SUPABASE_SECRET_KEY="colle-ici"; $env:RESEND_RECEPTION_API_KEY="colle-ici"; node scripts/rattraper-mails-recus.js --depuis 2026-11-29
   ```
3. Si le résumé te convient, **écriture** : même commande avec `--executer` (et `--jusqu-a AAAA-MM-JJ` pour borner).
   Le script utilise le même code que la fonction ; on peut le relancer sans risque de doublon.

## Retour arrière

1. Resend → Webhooks → ton webhook → **Disable** (ou Delete) : plus rien n'arrive dans la fonction.
2. `supabase functions delete reception-mails --project-ref hhqcumnatnslfjpsrmgb`
3. `supabase secrets unset RESEND_RECEPTION_API_KEY RESEND_RECEPTION_WEBHOOK_SECRET --project-ref hhqcumnatnslfjpsrmgb`
4. Resend → API Keys → supprimer la clé `reception-mails`.
5. Adresse de test : la requête `delete` est en bas du fichier 04. Les lignes déjà écrites dans `mail_bruts` restent
   (supprime-les seulement si tu le décides).

## Tests

```powershell
node tests/reception-mails.test.mjs
```
