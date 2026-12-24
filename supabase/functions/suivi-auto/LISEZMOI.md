# Séquence d'e-mails après accord : mise en service

Chaque étape demande l'accord d'Olivier.
1. Relire le texte des 4 mails (`mails.js`) et faire valider par un juriste.
2. Appliquer `supabase-suivi-auto.sql`.
3. Secret `SUIVI_AUTO_SECRET` (24 caractères ou plus), puis déployer `suivi-auto`.
4. Essai : une ligne `suivi_auto` avec `adresse_test`, `actif` = true.
5. Tâche pg_cron une fois par jour, en journée (heure de France), en-tête `x-suivi-secret`.

Sans réponse au 1er mail : 3 rappels à J+4, J+10, J+21 (`rappel_reserver`). Une réponse reçue dans la boîte de l'agent
ne se voit pas toute seule : bouton « A répondu » dans Relance.

Arrêt immédiat : `update suivi_auto set actif = false;`
Une réponse de l'acquéreur n'arrête pas la séquence toute seule : passer la fiche « perdu », « signé », « client »
ou cliquer « Ne plus contacter ».

Secret : dans le coffre Supabase (`supabase-suivi-auto-secret.sql`), pas dans les secrets de la fonction.
