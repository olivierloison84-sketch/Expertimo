// Accès à la base pour « analyse-mails » (LOT 2) : une fine couche sur supabase-js, avec la clé de service.
// Toute erreur est levée (le passage la traite comme une panne temporaire) ; rien n'est écrit ici en dehors de la fonction SQL traiter_mail_lot2.
const PAGE = 1000, MAX_PAGES = 20;
const lever = (r, nom) => { if (r.error) throw Object.assign(new Error(nom), { code: r.error.code || '' }); return r.data; };

export function creerStore(db) {
  return {
    async formats() {
      return lever(await db.from('parser_formats').select('id, code, reseau, portail, motif_expediteur, motif_sujet, marqueur_corps, regles_extraction, actif').eq('actif', true), 'formats') || [];
    },
    // Mails a_parser de moins de 90 jours, les plus anciens d'abord, hors identifiants déjà vus pendant ce passage.
    async mails(depuisIso, limite, exclure) {
      let q = db.from('mail_bruts').select('id, agent_user_id, expediteur, sujet, corps_texte, corps_html, recu_le')
        .eq('statut', 'a_parser').gte('recu_le', depuisIso).order('recu_le', { ascending: true }).limit(limite);
      const ids = (exclure || []).filter(x => /^[0-9a-f-]{36}$/.test(x));
      if (ids.length) q = q.not('id', 'in', '(' + ids.join(',') + ')');
      return lever(await q, 'mails') || [];
    },
    async brut(id) {
      const d = lever(await db.from('mail_bruts').select('message_brut').eq('id', id).maybeSingle(), 'brut');
      return d ? d.message_brut : null;
    },
    // Tous les contacts d'un agent (par pages de 1000).
    async contacts(agent) {
      const out = [];
      for (let p = 0; p < MAX_PAGES; p++) {
        const page = lever(await db.from('acquereurs').select('id, nom, prenom, email, telephone, telephone_normalise').eq('agent_user_id', agent).order('id').range(p * PAGE, p * PAGE + PAGE - 1), 'contacts') || [];
        out.push(...page);
        if (page.length < PAGE) return out;
      }
      throw Object.assign(new Error('contacts_trop_nombreux'), { code: 'CT' });
    },
    async emailAgent(agent) {
      const r = await db.auth.admin.getUserById(agent);
      if (r.error) throw Object.assign(new Error('agent'), { code: r.error.status || '' });
      return r.data && r.data.user && r.data.user.email ? String(r.data.user.email).toLowerCase() : null;
    },
    async appliquer(args) { return await db.rpc('traiter_mail_lot2', args); }
  };
}
