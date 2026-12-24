// Accès à la base : uniquement les fonctions SQL de supabase-reponse-auto.sql et formulaire_lien.
const lever = r => { if (r.error) throw Object.assign(new Error('base'), { code: r.error.code || '' }); return r.data; };

export function creerStore(db) {
  return {
    async reserver(n) { return lever(await db.rpc('reponse_auto_reserver', { p_limite: n })) || []; },
    async lien(agent, acquereur, jeton) {
      const d = lever(await db.rpc('formulaire_lien', { p_agent: agent, p_acquereur: acquereur, p_jeton: jeton }));
      return Array.isArray(d) ? d[0] : d;
    },
    async terminer(id, envoye, motif) { lever(await db.rpc('reponse_auto_terminer', { p_programme: id, p_envoye: envoye, p_motif: motif })); }
  };
}
