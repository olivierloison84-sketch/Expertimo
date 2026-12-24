/* Interrupteur « Réponse automatique » de l'écran « Mes acquéreurs ».
 * N'apparaît que si une ligne reponse_auto existe pour l'agent (fonction ouverte à la main, agent par agent).
 * Si la table n'existe pas encore ou si la lecture échoue, rien n'est affiché. */
(function (root) {
  'use strict';
  function monter(o) {
    var doc = o.racine.ownerDocument, uid = null, tour = 0;

    function el(tag, classe, texte) {
      var e = doc.createElement(tag);
      if (classe) e.className = classe;
      if (texte) e.textContent = texte;
      return e;
    }
    function vider() { o.racine.textContent = ''; }

    function afficher(actif, erreur) {
      vider();
      var bloc = el('div', 'acq-rec');
      var ligne = el('label', 'acq-auto-ligne');
      var coche = el('input'); coche.type = 'checkbox'; coche.checked = actif;
      ligne.appendChild(coche);
      ligne.appendChild(el('span', 'acq-rec-ok', 'Réponse automatique aux nouvelles demandes'));
      bloc.appendChild(ligne);
      bloc.appendChild(el('div', 'acq-rec-note', actif
        ? 'Activée. Chaque nouvel acquéreur reçoit votre formulaire ; ses réponses vous arrivent par e-mail. S’il répond « stop », cliquez « Ne plus contacter » sur sa fiche.'
        : 'Désactivée. Une fois activée, seules les demandes reçues ensuite sont concernées, jamais vos anciens contacts.'));
      if (erreur) bloc.appendChild(el('div', 'acq-erreur', erreur));
      coche.addEventListener('change', function () { regler(coche, actif); });
      o.racine.appendChild(bloc);
    }

    async function regler(coche, avant) {
      var moi = uid, voulu = coche.checked;
      coche.disabled = true;
      var r;
      try { r = await o.getClient().from('reponse_auto').update({ actif: voulu }).eq('agent_user_id', moi).select('actif').maybeSingle(); }
      catch (e) { r = { error: e }; }
      if (moi !== uid) return;
      if (r.error || !r.data) afficher(avant, 'Le réglage n’a pas été enregistré. Réessayez.');
      else afficher(r.data.actif === true);
    }

    async function ouvrir() {
      var n = ++tour, r;
      try {
        var id = await o.getUserId();
        if (!id) { uid = null; vider(); return; }
        r = await o.getClient().from('reponse_auto').select('actif').eq('agent_user_id', id).maybeSingle();
        if (n !== tour) return;
        uid = id;
      } catch (e) { r = { error: e }; }
      if (n !== tour) return;
      if (r.error || !r.data) vider(); else afficher(r.data.actif === true);
    }

    function surSession(id) { if (id !== uid) { tour++; uid = null; vider(); } }
    return { ouvrir: ouvrir, surSession: surSession };
  }
  var api = { monter: monter };
  root.ReponseAutoReglage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
