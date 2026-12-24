// Edge Function « suivi-auto » : appelée une fois par jour par pg_cron, protégée par l'en-tête x-suivi-secret.
//   supabase functions deploy suivi-auto --no-verify-jwt --project-ref hhqcumnatnslfjpsrmgb
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handle } from './handler.js';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const lever = (r: any) => { if (r.error) throw new Error('base'); return r.data; };
const store = {
  reserver: async (n: number) => lever(await db.rpc('suivi_auto_reserver', { p_limite: n })) || [],
  reserverRappels: async (n: number) => lever(await db.rpc('rappel_reserver', { p_limite: n })) || [],
  terminer: async (id: string, envoye: boolean, motif: string | null) => { lever(await db.rpc('suivi_auto_terminer', { p_programme: id, p_envoye: envoye, p_motif: motif })); }
};
// Le secret est lu dans le coffre de la base (supabase-suivi-auto-secret.sql).
Deno.serve(async (req: Request) => {
  const { data } = await db.rpc('suivi_auto_secret');
  return handle(req, { env: { SECRET: data || undefined, RESEND: Deno.env.get('RESEND_API_KEY') }, store, fetch });
});
