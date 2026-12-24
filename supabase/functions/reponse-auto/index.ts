// Edge Function « reponse-auto » : appelée par pg_cron SANS jeton Supabase, protégée par l'en-tête x-reponse-secret.
//   supabase functions deploy reponse-auto --no-verify-jwt --project-ref hhqcumnatnslfjpsrmgb
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handle } from './handler.js';
import { creerStore } from './store.js';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const jeton = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
Deno.serve((req: Request) => handle(req, {
  env: { SECRET: Deno.env.get('REPONSE_AUTO_SECRET'), RESEND: Deno.env.get('RESEND_API_KEY') },
  store: creerStore(db), fetch, jeton
}));
