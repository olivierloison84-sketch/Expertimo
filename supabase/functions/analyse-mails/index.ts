// Edge Function « analyse-mails » : LOT 2. Lit les mails a_parser de mail_bruts, crée acquéreurs et demandes.
// Appelée par la tâche planifiée (pg_cron + pg_net) SANS jeton Supabase : la sécurité repose sur l'en-tête x-analyse-secret
// (secret ANALYSE_MAILS_SECRET, comparé à temps constant). Voir LISEZMOI.md. Déploiement (cette fonction uniquement) :
//   supabase functions deploy analyse-mails --no-verify-jwt --project-ref hhqcumnatnslfjpsrmgb
// SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont injectées automatiquement.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handle } from './handler.js';
import { creerStore } from './store.js';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const store = creerStore(db);
Deno.serve((req: Request) => handle(req, { env: { SECRET: Deno.env.get('ANALYSE_MAILS_SECRET') }, store }));
