// Edge Function « reception-mails » : reçoit le webhook Resend « email.received » et range le mail dans mail_bruts (LOT 1).
// Appelée par Resend, SANS jeton Supabase : la sécurité repose sur la signature du webhook (voir handler.js).
// Secrets à créer (noms distincts de RESEND_API_KEY, déjà utilisée par d'autres fonctions) :
//   RESEND_RECEPTION_WEBHOOK_SECRET : secret de signature du webhook (« whsec_... »)
//   RESEND_RECEPTION_API_KEY        : clé API Resend servant uniquement à lire les mails reçus
// SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont injectées automatiquement. Déploiement (pour cette fonction uniquement) :
//   supabase functions deploy reception-mails --no-verify-jwt
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handle } from './handler.js';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
Deno.serve((req: Request) => handle(req, {
  env: { WEBHOOK_SECRET: Deno.env.get('RESEND_RECEPTION_WEBHOOK_SECRET'), API_KEY: Deno.env.get('RESEND_RECEPTION_API_KEY') },
  db, fetch
}));
