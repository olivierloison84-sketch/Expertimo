/* Interrupteur « Suivi automatique » de « Mes acquéreurs ». Visible seulement si une ligne suivi_auto existe. */
(function (root) {
  'use strict';
  function monter(o) {
    var doc = o.racine.ownerDocument, uid = null, tour = 0;
    function el(tag, classe, texte) { var e = doc.createElement(tag); if (classe) e.className = classe; if (texte) e.textContent = texte; return e; }
    function vider() { o.racine.textContent = ''; }
    function afficher(actif, erreur) {
      vider();
      var bloc = el('div', 'acq-suivi'), ligne = el('label', 'acq-suivi-ligne'), coche = el('input');
      coche.type = 'checkbox'; coche.checked = actif;
      ligne.appendChild(coche); ligne.appendChild(el('strong', null, 'Suivi automatique après accord'));
      bloc.appendChild(ligne);
      bloc.appendChild(el('div', 'acq-suivi-note', actif
        ? 'Activé. Sans réponse à votre 1er e-mail : 3 rappels. Après accord : 4 e-mails à 3, 14, 30 et 60 jours. Si la personne vous répond et ne doit plus les recevoir, marquez sa fiche ou cliquez « Ne plus contacter ».'
        : 'Désactivé. Une fois activé, seuls les envois et accords postérieurs sont concernés.'));
      if (erreur) bloc.appendChild(el('div', 'acq-suivi-erreur', erreur));
      coche.addEventListener('change', async function () {
        var moi = uid, voulu = coche.checked, r;
        coche.disabled = true;
        try { r = await o.getClient().from('suivi_auto').update({ actif: voulu }).eq('agent_user_id', moi).select('actif').maybeSingle(); }
        catch (e) { r = { error: e }; }
        if (moi !== uid) return;
        if (r.error || !r.data) afficher(actif, 'Le réglage n’a pas été enregistré. Réessayez.'); else afficher(r.data.actif === true);
      });
      o.racine.appendChild(bloc);
    }
    async function ouvrir() {
      var n = ++tour, r, id;
      try {
        id = await o.getUserId();
        if (!id) { uid = null; vider(); return; }
        r = await o.getClient().from('suivi_auto').select('actif').eq('agent_user_id', id).maybeSingle();
      } catch (e) { r = { error: e }; }
      if (n !== tour) return;
      uid = id;
      if (r.error || !r.data) vider(); else afficher(r.data.actif === true);
    }
    function surSession(id) { if (id !== uid) { tour++; uid = null; vider(); } }
    return { ouvrir: ouvrir, surSession: surSession };
  }
  var api = { monter: monter };
  root.SuiviAutoReglage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
