# Lecture des mails — LOT 2 (créer les acquéreurs)

La fonction `analyse-mails` lit les mails `a_parser` de `mail_bruts` (reçus il y a **moins de 90 jours**, contenu non vidé),
reconnaît le portail grâce à la table `parser_formats`, extrait prénom, nom, e-mail, téléphone, référence du bien, message,
date de la demande, puis crée (ou retrouve) l'acquéreur **du même agent**, crée la ligne `demandes` et le lien
`acquereur_mails_sources`, et renseigne `portail`, `reseau`, `parser_format_id`, `score_confiance`, `parse_le` et le statut du mail.
Elle n'envoie rien, n'ouvre aucun lien, n'exécute rien de ce qui est dans un mail.

**Rien de ce qui suit n'est fait automatiquement. Tu exécutes chaque étape toi-même. Ne colle jamais un secret dans une conversation :
tu le saisis toi-même dans ton terminal ou dans l'éditeur SQL Supabase.**

## Règles appliquées

| Situation | Résultat |
|---|---|
| Format reconnu, e-mail ou téléphone valide, au moins un nom, score ≥ 50 | statut `parse`, contact + demande créés |
| Expéditeur inconnu, objet inconnu, doute, e-mail/téléphone absents, nom absent, score < 50 | statut `a_verifier`, **aucun contact** (le code est dans `mail_bruts.erreur`) |
| Accusé d'absence, rapport d'échec de livraison | statut `ignore` |
| Mail de confirmation du transfert Gmail | non touché (reste `a_verifier`, déjà posé par le lot 1) |
| Mail vidé par la purge à 90 jours | jamais relu, jamais rempli |

* **Reconnaissance du portail** : le domaine de la **vraie adresse d'expéditeur** (jamais le nom affiché) doit être égal au domaine
  attendu ou en être un sous-domaine, puis l'objet doit contenir un des fragments du format. Un expéditeur imitateur
  (`lead.seloger.com.pirate.example`, nom affiché trompeur, etc.) n'est pas reconnu.
* **Jamais pris pour l'acquéreur** : adresses de portails et de réseaux, « ne pas répondre », `@in.privency.fr`, domaine de l'expéditeur,
  adresses de l'agent (champs To/Cc du mail et adresse de son compte). Un téléphone n'est lu que dans un champ libellé, jamais dans un texte libre ou une signature.
  Le téléphone **et** l'e-mail ne sont lus que dans le bloc des coordonnées de l'acquéreur (bornes propres à chaque gabarit, `BLOCS_COORDONNEES` et `blocSeLoger` dans `analyse.js`), jamais dans le pied du mail (numéro ou adresse du portail, de l'agence). Borne introuvable, ou valeur non confirmée (SeLoger : au moins deux occurrences dans le bloc) : doute, donc ni téléphone ni e-mail.
* **Score de confiance** (0 à 100) : e-mail 35, téléphone 20, nom 15, prénom 10, référence 10, message 5, date 5. Seuil : 50.
* **Contact existant** : rapproché par e-mail (majuscules ignorées). Seuls les champs **vides** sont remplis ; `statut`, `consentement_at`,
  `desinscrit_at`, `etiquettes`, `cycle_vie` ne sont jamais touchés. Un contact désinscrit reste désinscrit.
* **Téléphone** (non unique) : un seul contact avec ce numéro → rattaché **seulement si les noms sont compatibles** (sinon `a_verifier`) ;
  plusieurs contacts → `a_verifier` ; mail avec e-mail et contacts de ce numéro tous porteurs d'un autre e-mail → nouveau contact avec la note
  `doublon_possible_telephone` ; contact sans e-mail de même numéro → même règle (jamais de nouveau contact automatique).
* **Relance sans doublon** : un mail ne produit qu'une demande (index unique) et n'est traité qu'une fois (verrou de la ligne).
  Deux passages qui se chevauchent ne traitent jamais deux fois le même mail (testé sur un vrai Postgres, plusieurs connexions).

## Codes dans `mail_bruts.erreur` (aucune donnée personnelle)
`format_inconnu`, `sujet_non_reconnu`, `expediteur_illisible`, `extracteur_inconnu`, `extraction_en_echec`, `sans_coordonnees`, `sans_nom`,
`score_faible`, `email_exclu`, `telephone_ambigu`, `telephone_connu_nom_different`, `doublon_possible_telephone`, `conflit_concurrence`,
`erreur_traitement` (la base a refusé le contenu), `sans_rapport`.

## Déclenchement et protection
Tâche `pg_cron` **toutes les 5 minutes** (fichier `08-declenchement-analyse-mails.sql`) qui appelle la fonction par `pg_net`.
La fonction n'accepte que `POST` avec l'en-tête `x-analyse-secret` égal au secret `ANALYSE_MAILS_SECRET` (comparaison à temps constant,
24 caractères minimum). Sans lui : 401, aucune lecture, aucune écriture. Un passage traite au plus 100 mails ou 100 secondes.
La réponse ne contient que des comptes. Le secret est enregistré à **deux endroits**, avec la même valeur, saisie par toi :
la fonction (secrets Supabase) et le coffre Supabase (utilisé par la tâche planifiée).

## Mise en service pas à pas (dans cet ordre)
Prérequis : lot 1 en service, SQL 02 et 03 appliqués (c'est le cas), de préférence `05-purge-mails-90-jours.sql` aussi.

1. **Sauvegarde** : lance ton script `Privency-donnees-privees/sauvegardes/sauvegarde-tables.ps1`.
2. **SQL 06** (formats) : ouvre `06-formats-portails.sql`, relis, exécute dans l'éditeur SQL Supabase.
   Vérifier : `select code, portail, motif_expediteur, actif from public.parser_formats order by code;` → 5 lignes.
3. **SQL 07** (fonction d'écriture) : relis, exécute. Vérifier : la requête de droits en bas du fichier doit donner `false, false, true`
   (anon, authenticated, service_role).
4. **Secret** : choisis une valeur aléatoire de 40 caractères (PowerShell : `-join ((48..57)+(97..122) | Get-Random -Count 40 | % {[char]$_})`).
   Dans ton terminal (remplace la valeur) :
   ```powershell
   supabase secrets set ANALYSE_MAILS_SECRET="colle-ta-valeur-ici" --project-ref hhqcumnatnslfjpsrmgb
   ```
5. **Déployer** (cette fonction uniquement, sans jeton Supabase : la sécurité est le secret) :
   ```powershell
   supabase functions deploy analyse-mails --no-verify-jwt --project-ref hhqcumnatnslfjpsrmgb
   ```
6. **Essai à la main** (sans tâche planifiée). D'abord sans secret : le code attendu est 401.
   ```powershell
   try { Invoke-RestMethod -Method Post -Uri "https://hhqcumnatnslfjpsrmgb.supabase.co/functions/v1/analyse-mails" } catch { $_.Exception.Response.StatusCode.value__ }
   ```
   Puis avec le secret (saisis-le dans ton terminal, pas ici) :
   ```powershell
   $env:ANALYSE_MAILS_SECRET = Read-Host "Secret"
   Invoke-RestMethod -Method Post -Uri "https://hhqcumnatnslfjpsrmgb.supabase.co/functions/v1/analyse-mails" -Headers @{ "x-analyse-secret" = $env:ANALYSE_MAILS_SECRET }
   ```
   La réponse donne des comptes : `lus`, `parse`, `a_verifier`, `ignore`, `erreurs`...
7. **Vérifier** (éditeur SQL, lecture seule) :
   ```sql
   select statut, count(*) from public.mail_bruts group by statut;
   select erreur, count(*) from public.mail_bruts where statut = 'a_verifier' group by erreur;
   select count(*) from public.acquereurs;   -- 243 + les nouveaux contacts
   select code, nb_succes, nb_echecs, dernier_succes_at from public.parser_formats order by code;
   ```
   Contrôle surtout tes 243 contacts : `select count(*) from public.acquereurs where cree_le < '2026-11-29';` doit rester 243.
8. **Planifier** (seulement quand l'essai à la main te convient) : crée le secret dans le coffre, dans l'éditeur SQL (même valeur) :
   `select vault.create_secret('ta-valeur', 'analyse_mails_secret');` puis exécute `08-declenchement-analyse-mails.sql`.
   Vérifier : les 4 requêtes en bas du fichier 08 (tâche active, exécutions `succeeded`, réponses HTTP 200, comptes des statuts).

## Retour arrière
1. Arrêter : `select cron.unschedule('analyse-mails');`
2. `supabase functions delete analyse-mails --project-ref hhqcumnatnslfjpsrmgb`
3. `supabase secrets unset ANALYSE_MAILS_SECRET --project-ref hhqcumnatnslfjpsrmgb` (et, si tu veux, `delete from vault.secrets where name = 'analyse_mails_secret';`)
4. SQL 07 : `drop function public.traiter_mail_lot2(uuid, uuid, text, uuid, text, text, integer, text, jsonb, jsonb, uuid);` ; SQL 06 : la requête `delete` est en bas du fichier.
Les contacts, demandes et liens déjà créés **restent** (rien n'est supprimé automatiquement). Pour remettre un mail en attente de lecture :
`update public.mail_bruts set statut = 'a_parser', parse_le = null where id = '…';` (le contact déjà créé n'est pas supprimé ; la demande existe déjà et ne sera pas dupliquée, mais le mail sera rangé à nouveau comme déjà lié).

## Essai à blanc sur de vrais mails (en local, n'écrit rien)
```powershell
node scripts/essai-analyse-mails.js "C:\Users\olivi\Desktop\Privency-donnees-privees\emails-portails"
```
N'affiche que des comptes (reconnus, à vérifier, champs trouvés). Les `.eml` restent chez toi.

## Ajouter un format (nouveau portail ou réseau)
Une ligne dans `parser_formats` (sans redéploiement) : `motif_expediteur` (domaines, séparés par des virgules), `motif_sujet` (fragments séparés par `|`),
`regles_extraction` : `{"extracteur": "libelles" | "seloger" | "bienici", ...}` avec les noms de libellés du mail. Les extracteurs sont du code fixe :
un gabarit de structure vraiment nouvelle demande un extracteur de plus (donc un déploiement). Aucune expression régulière n'est lue en base.

## Tests
```powershell
node tests/analyse-mails.test.mjs          # analyse, passage, protection (sans base)
node tests/analyse-mails-sql.test.mjs      # fonction SQL + formats sur PGlite (fichiers SQL lus dans le dossier privé)
node tests/analyse-mails-concurrence.check.mjs   # vraie concurrence sur Postgres local (facultatif : npm install --no-save embedded-postgres pg dans tests/)
node tests/reception-mails.test.mjs        # lot 1
```
