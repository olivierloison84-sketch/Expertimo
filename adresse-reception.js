/* Bloc « Mon adresse de réception » de l'écran « Mes acquéreurs » (lecture seule).
 *
 * Tout ce qui vient des mails est NON FIABLE (n'importe qui peut imiter l'expéditeur de la confirmation Gmail).
 * Le DOM est construit uniquement avec createElement / textContent. Aucune donnée n'est écrite dans l'URL,
 * la console, le stockage du navigateur ni un cache.
 *
 * Le lien de confirmation Gmail n'apparaît NULLE PART dans le DOM (ni texte, ni attribut) : il reste dans une
 * variable de ce module et un bouton l'ouvre au clic. Les autres valeurs (adresse de réception, adresse qui
 * demande le transfert, code) sont affichées en texte, jamais dans un attribut.
 *
 *   var bloc = AdresseReception.monter({ racine, getClient, getUserId, onChangement });
 *   bloc.ouvrir();            // à chaque ouverture de l'onglet
 *   bloc.surSession(userId);  // à chaque changement de session (null = déconnecté)
 */
(function (root) {
  'use strict';

  var EXPEDITEUR_GMAIL = 'forwarding-noreply@google.com';
  var HOTE_CONFIRMATION = 'mail-settings.google.com';
  var MARQUEUR = 'confirmation_transfert_gmail';
  var MAX_CONFIRMATIONS = 30;   // mails marqués examinés au maximum
  var MAX_ADRESSES = 200;
  var TEXTE_FILTRE = 'messagerie.leboncoin.fr OR lead.seloger.com OR bienici.com OR immobilier.lefigaro.fr OR site.avendrealouer.fr';

  // ───────────── logique pure (sans DOM) ─────────────

  function texte(v) { return v == null ? '' : String(v); }

  // Adresse réelle de l'expéditeur : celle entre chevrons s'il y en a (une seule paire), sinon l'adresse nue.
  // Un nom affiché qui contient une adresse ne compte pas.
  function adresseExpediteur(exp) {
    var s = texte(exp).trim();
    if (!s) return '';
    var paires = s.match(/<[^<>]*>/g) || [];
    var a;
    if (paires.length > 1) return '';
    if (paires.length === 1) {
      if (s.replace(paires[0], '').indexOf('<') !== -1 || s.replace(paires[0], '').indexOf('>') !== -1) return '';
      a = paires[0].slice(1, -1).trim();
    } else {
      a = s;
    }
    a = a.toLowerCase();
    return /^[^\s@<>"',;:()]+@[^\s@<>"',;:()]+$/.test(a) ? a : '';
  }

  function expediteurGmailValide(exp) { return adresseExpediteur(exp) === EXPEDITEUR_GMAIL; }

  function enleverPonctuationFinale(u) {
    var fin = /[.,;:!?)\]}>'"]$/;
    while (u.length && fin.test(u)) u = u.slice(0, -1);
    return u;
  }

  // Lien de confirmation : https, hôte exactement mail-settings.google.com, sans identifiant ni port, chemin /mail/vf-…
  function lienConfirmationValide(brut) {
    var c = enleverPonctuationFinale(texte(brut));
    // préfixe exact sur le texte brut : exclut identifiant, port (même « :443 »), sous-domaine, autre hôte, http
    if (!/^https:\/\/mail-settings\.google\.com\/mail\/vf-/i.test(c)) return null;
    var u;
    try { u = new URL(c); } catch (e) { return null; }
    if (u.protocol !== 'https:' || u.hostname !== HOTE_CONFIRMATION) return null;
    if (u.username || u.password || u.port) return null;
    if (u.pathname.indexOf('/mail/vf-') !== 0) return null;
    return u.href;
  }

  // Résultat : { etat: 'ok', lien } | { etat: 'ambigu' } | { etat: 'aucun' }
  function chercherLien(corps) {
    var candidats = texte(corps).match(/https?:\/\/[^\s<>"']+/gi) || [];
    var valides = [];
    candidats.forEach(function (c) {
      var l = lienConfirmationValide(c);
      if (l && valides.indexOf(l) === -1) valides.push(l);
    });
    if (valides.length === 0) return { etat: 'aucun' };
    if (valides.length > 1) return { etat: 'ambigu' };
    return { etat: 'ok', lien: valides[0] };
  }

  // Code numérique de confirmation : seulement s'il est unique et placé près du mot « code ».
  function chercherCode(corps) {
    var re = /\bcode\b[^\n\d]{0,40}?\b(\d{5,9})\b/gi, m, codes = [];
    var t = texte(corps);
    while ((m = re.exec(t)) !== null) if (codes.indexOf(m[1]) === -1) codes.push(m[1]);
    return codes.length === 1 ? codes[0] : null;
  }

  // Adresse qui demande le transfert, extraite de l'objet (français ou anglais), sans ancrage au début de l'objet :
  // le vrai objet commence par un nom d'organisation entre parenthèses.
  function adresseDemandeuse(sujet) {
    var s = texte(sujet);
    if (!/confirmation\s+de\s+transfert|forwarding\s+confirmation/i.test(s)) return null;
    var m = /(?:recevez\s+les\s+messages\s+de|receive\s+mail\s+from)\s+([^\s<>"'(),;:]+@[^\s<>"'(),;:]+)/i.exec(s);
    if (!m) return null;
    var a = m[1].replace(/[.]+$/, '');
    return /^[^\s@<>"',;:()]+@[^\s@<>"',;:()]+\.[A-Za-z]{2,}$/.test(a) ? a : null;
  }

  // Analyse d'un mail marqué. Retourne null si l'expéditeur réel n'est pas celui de Gmail.
  function analyserConfirmation(mail) {
    if (!mail || !expediteurGmailValide(mail.expediteur)) return null;
    var adresse = adresseDemandeuse(mail.sujet);
    var res = { recu_le: mail.recu_le, adresse: adresse, lien: null, etatLien: 'aucun', code: null };
    if (!adresse) { res.etatLien = 'sans-adresse'; return res; }
    var l = chercherLien(mail.corps_texte);
    res.etatLien = l.etat;
    res.lien = l.etat === 'ok' ? l.lien : null;
    res.code = chercherCode(mail.corps_texte);
    return res;
  }

  function horodatage(v) { var t = Date.parse(texte(v)); return isNaN(t) ? 0 : t; }

  function formatDateHeure(v) {
    var t = horodatage(v);
    if (!t) return '';
    var o = { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' };
    try { return new Date(t).toLocaleString('fr-FR', o); } catch (e) { return new Date(t).toLocaleString('fr-FR'); }
  }

  // ───────────── affichage ─────────────

  function monter(opts) {
    var racine = opts.racine;
    var doc = racine.ownerDocument;
    var etat;

    function neuf() {
      return { phase: 'repos', jeton: etat ? etat.jeton + 1 : 1, uid: null, adresses: [], dernier: null, confirmation: null, ignores: 0, configure: false, deplie: false };
    }
    etat = neuf();

    function el(tag, classe, txt) {
      var e = doc.createElement(tag);
      if (classe) e.className = classe;
      if (txt != null) e.textContent = txt;
      return e;
    }
    function vider(n) { while (n.firstChild) n.removeChild(n.firstChild); }
    function signaler(v) { if (typeof opts.onChangement === 'function') opts.onChangement(v); }

    vider(racine);

    // ── copie dans le presse-papiers, avec repli si l'accès est refusé ──
    function selectionnerTexte(noeud) {
      var vue = doc.defaultView;
      try {
        var r = doc.createRange(); r.selectNodeContents(noeud);
        var sel = vue.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      } catch (e) { /* sélection impossible : le message suffit */ }
    }
    async function copier(valeur, source, bouton) {
      var vue = doc.defaultView;
      var libelle = bouton.getAttribute('data-libelle') || bouton.textContent;
      bouton.setAttribute('data-libelle', libelle);
      var reussi = false;
      try {
        var cb = vue.navigator && vue.navigator.clipboard;
        if (cb && typeof cb.writeText === 'function') { await cb.writeText(valeur); reussi = true; }
      } catch (e) { reussi = false; }
      if (!reussi) {
        // repli : zone de texte temporaire dans le bloc (masqué), puis copie par commande
        var zone = el('textarea', 'acq-zone-copie');
        zone.value = valeur;
        zone.setAttribute('readonly', 'readonly');
        racine.appendChild(zone);
        try { zone.select(); reussi = typeof doc.execCommand === 'function' && doc.execCommand('copy') === true; } catch (e) { reussi = false; }
        racine.removeChild(zone);
      }
      if (reussi) { bouton.textContent = 'Copié ✓'; }
      else { bouton.textContent = 'Copie impossible : sélectionnez le texte puis Ctrl+C'; if (source) selectionnerTexte(source); }
      var jeton = etat.jeton;
      vue.setTimeout(function () { if (jeton === etat.jeton) bouton.textContent = libelle; }, 2500);
    }
    function boutonCopier(valeur, source, libelle) {
      var b = el('button', 'btn btn-sm acq-copier', libelle || 'Copier');
      b.type = 'button';
      b.addEventListener('click', function () { copier(valeur, source, b); });
      return b;
    }

    function ouvrirLien(url) {
      if (typeof opts.ouvrirFenetre === 'function') { opts.ouvrirFenetre(url); return; }
      // noopener fait renvoyer null à window.open : ce n'est pas un blocage, on ne l'interprète pas.
      doc.defaultView.open(url, '_blank', 'noopener,noreferrer');
    }

    function sectionAdresses(parent) {
      parent.appendChild(el('h4', 'acq-rec-titre', etat.adresses.length > 1 ? 'Vos adresses de réception' : 'Votre adresse de réception'));
      etat.adresses.forEach(function (a) {
        var ligne = el('div', 'acq-rec-adresse');
        var t = el('code', 'acq-rec-texte', a);
        ligne.appendChild(t);
        ligne.appendChild(boutonCopier(a, t, 'Copier'));
        parent.appendChild(ligne);
      });
      parent.appendChild(el('div', 'acq-rec-dernier', etat.dernier
        ? 'Dernier mail reçu le ' + formatDateHeure(etat.dernier)
        : 'Aucun mail reçu pour le moment'));
    }

    function sectionConfirmation(parent) {
      var c = etat.confirmation;
      if (!c) {
        if (etat.ignores > 0) {
          parent.appendChild(el('div', 'acq-rec-note', 'Un mail de confirmation de transfert a été reçu, mais son expéditeur n\'a pas pu être vérifié : il est ignoré.'));
        }
        return;
      }
      var bloc = el('div', 'acq-rec-confirm');
      bloc.appendChild(el('h4', 'acq-rec-titre', 'Confirmation de transfert Gmail'));
      var d = formatDateHeure(c.recu_le);
      if (d) bloc.appendChild(el('div', 'acq-info', 'Reçue le ' + d));
      if (!c.adresse) {
        bloc.appendChild(el('div', 'acq-rec-note', 'L\'adresse qui demande le transfert n\'a pas pu être lue dans l\'objet du mail : le bouton de confirmation n\'est pas proposé. Confirmez depuis votre boîte Gmail.'));
        parent.appendChild(bloc);
        return;
      }
      var p = el('div', 'acq-info');
      p.appendChild(el('span', 'acq-info-lib', 'Adresse qui demande le transfert : '));
      p.appendChild(el('strong', 'acq-rec-demandeuse', c.adresse));
      bloc.appendChild(p);
      bloc.appendChild(el('div', 'acq-rec-alerte', 'Confirmez uniquement si cette adresse est la vôtre.'));
      if (etat.configure) {
        // confirmation faite : plus de bouton ni de message sur le lien
      } else if (c.etatLien === 'ok' && c.lien) {
        var lien = c.lien;   // reste dans cette variable : jamais dans le DOM
        var bo = el('button', 'btn btn-primary btn-sm acq-ouvrir-confirmation', 'Ouvrir la confirmation Gmail');
        bo.type = 'button';
        bo.addEventListener('click', function () { ouvrirLien(lien); });
        bloc.appendChild(bo);
      } else if (c.etatLien === 'ambigu') {
        bloc.appendChild(el('div', 'acq-rec-note', 'Ce mail contient plusieurs liens de confirmation différents : aucun bouton n\'est proposé par sécurité. Confirmez depuis votre boîte Gmail.'));
      } else {
        bloc.appendChild(el('div', 'acq-rec-note', 'Aucun lien de confirmation fiable n\'a été trouvé dans ce mail : aucun bouton n\'est proposé. Confirmez depuis votre boîte Gmail.'));
      }
      if (c.code) {
        var lc = el('div', 'acq-rec-code');
        lc.appendChild(el('span', 'acq-info-lib', 'Code de confirmation : '));
        var tc = el('strong', 'acq-rec-code-texte', c.code);
        lc.appendChild(tc);
        lc.appendChild(boutonCopier(c.code, tc, 'Copier'));
        bloc.appendChild(lc);
      }
      parent.appendChild(bloc);
    }

    function sectionModeEmploi(parent) {
      var det = el('details', 'acq-rec-aide');
      det.appendChild(el('summary', null, 'Comment activer la réception dans Gmail ?'));
      var ol = el('ol', 'acq-rec-etapes');
      [
        'Dans Gmail : Paramètres > Voir tous les paramètres > Transfert et POP/IMAP.',
        'Cliquez sur « Ajouter une adresse de transfert » et collez votre adresse de réception (copiée ci-dessus).',
        'Revenez sur cette page : le mail de confirmation de Gmail peut mettre quelques minutes à apparaître ici.',
        'Vérifiez l\'adresse affichée, puis confirmez avec le bouton.',
        'Dans Gmail, créez ensuite un FILTRE (Paramètres > Filtres et adresses bloquées > Créer un filtre) avec le texte ci-dessous dans le champ « De », puis choisissez l\'action « Transférer à » votre adresse de réception.'
      ].forEach(function (t) { ol.appendChild(el('li', null, t)); });
      det.appendChild(ol);
      var ft = el('code', 'acq-rec-filtre', TEXTE_FILTRE);
      var lf = el('div', 'acq-rec-adresse');
      lf.appendChild(ft);
      lf.appendChild(boutonCopier(TEXTE_FILTRE, ft, 'Copier le filtre'));
      det.appendChild(lf);
      det.appendChild(el('div', 'acq-rec-alerte', 'N\'activez PAS le transfert de tous vos mails : seul le filtre ci-dessus doit transférer, sinon vos autres mails seraient aussi envoyés.'));
      parent.appendChild(det);
    }

    function rendre() {
      vider(racine);
      if (etat.phase === 'erreur') {
        var bloc = el('div', 'acq-rec');
        var al = el('div', 'acq-erreur');
        al.setAttribute('role', 'alert');
        al.appendChild(el('div', null, 'Impossible de charger votre adresse de réception. Ce n\'est pas une absence d\'adresse : le chargement a échoué.'));
        var re = el('button', 'btn btn-sm acq-rec-reessayer', 'Réessayer');
        re.type = 'button';
        re.addEventListener('click', function () { ouvrir(); });
        al.appendChild(re);
        bloc.appendChild(al);
        racine.appendChild(bloc);
        return;
      }
      if (etat.phase !== 'pret' || etat.adresses.length === 0) return;  // sans adresse active : pas de bloc
      var b = el('div', 'acq-rec');
      b.appendChild(el('h3', 'acq-rec-grand-titre', 'Mon adresse de réception'));
      if (etat.configure) {
        var ligne = el('div', 'acq-rec-ligne');
        ligne.appendChild(el('span', 'acq-rec-ok', 'Réception configurée'));
        var bascule = el('button', 'btn btn-sm acq-rec-details', etat.deplie ? 'Masquer les détails' : 'Afficher les détails');
        bascule.type = 'button';
        bascule.setAttribute('aria-expanded', etat.deplie ? 'true' : 'false');
        bascule.addEventListener('click', function () { etat.deplie = !etat.deplie; rendre(); racine.querySelector('.acq-rec-details').focus(); });
        ligne.appendChild(bascule);
        b.appendChild(ligne);
      }
      if (!etat.configure || etat.deplie) {
        sectionAdresses(b);
        sectionConfirmation(b);
        sectionModeEmploi(b);
      }
      racine.appendChild(b);
    }

    function reinitialiser() {
      etat = neuf();   // jeton incrémenté : les réponses en vol sont ignorées
      rendre();
      signaler(null);
    }

    async function ouvrir() {
      var jeton = ++etat.jeton;
      etat.phase = 'chargement'; etat.adresses = []; etat.dernier = null; etat.confirmation = null; etat.ignores = 0; etat.configure = false; etat.deplie = false;
      rendre();
      try {
        var uid = await opts.getUserId();
        if (jeton !== etat.jeton) return;
        if (!uid) throw new Error('session');
        etat.uid = uid;
        var client = opts.getClient();
        var ra = await client.from('mail_adresses').select('adresse, actif')
          .eq('agent_user_id', uid).eq('actif', true).order('adresse').limit(MAX_ADRESSES);
        if (jeton !== etat.jeton) return;
        if (!ra || ra.error || !Array.isArray(ra.data)) throw new Error('adresses');
        var adresses = [];
        ra.data.forEach(function (r) { if (r && r.actif === true && texte(r.adresse).trim() && adresses.indexOf(r.adresse) === -1) adresses.push(r.adresse); });
        var dernier = null, confirmation = null, ignores = 0, configure = false;
        if (adresses.length > 0) {
          var res = await Promise.all([
            client.from('mail_bruts').select('recu_le').eq('agent_user_id', uid)
              .order('recu_le', { ascending: false }).limit(1),
            client.from('mail_bruts').select('expediteur, sujet, corps_texte, recu_le').eq('agent_user_id', uid)
              .like('erreur', '%' + MARQUEUR + '%').order('recu_le', { ascending: false }).limit(MAX_CONFIRMATIONS),
            // Configuration terminée : au moins un mail reçu qui n'est PAS la demande de confirmation de Gmail.
            client.from('mail_bruts').select('recu_le').eq('agent_user_id', uid)
              .or('erreur.is.null,erreur.not.like.*' + MARQUEUR + '*').limit(1)
          ]);
          if (jeton !== etat.jeton) return;
          if (!res[0] || res[0].error || !Array.isArray(res[0].data)) throw new Error('dernier');
          if (!res[1] || res[1].error || !Array.isArray(res[1].data)) throw new Error('confirmation');
          if (!res[2] || res[2].error || !Array.isArray(res[2].data)) throw new Error('configuration');
          configure = res[2].data.length > 0;
          if (res[0].data.length > 0 && horodatage(res[0].data[0].recu_le)) dernier = res[0].data[0].recu_le;
          var mails = res[1].data.slice(0, MAX_CONFIRMATIONS).sort(function (a, b) { return horodatage(b.recu_le) - horodatage(a.recu_le); });
          for (var i = 0; i < mails.length; i++) {
            var a = analyserConfirmation(mails[i]);
            if (a) { confirmation = a; break; }
            ignores++;
          }
          if (confirmation) ignores = 0;
        }
        etat.adresses = adresses; etat.dernier = dernier; etat.confirmation = confirmation; etat.ignores = ignores; etat.configure = configure;
        etat.phase = 'pret';
        rendre();
        signaler(adresses.length > 0);
      } catch (e) {
        if (jeton !== etat.jeton) return;
        etat.adresses = []; etat.dernier = null; etat.confirmation = null; etat.ignores = 0;
        etat.phase = 'erreur';
        rendre();
        signaler(null);
      }
    }

    function surSession(uid) {
      if (!uid || (etat.uid && etat.uid !== uid)) reinitialiser();
    }

    rendre();
    return {
      ouvrir: ouvrir,
      reinitialiser: reinitialiser,
      surSession: surSession,
      enMemoire: function () {
        return etat.adresses.length + (etat.dernier ? 1 : 0) + (etat.confirmation ? 1 : 0);
      }
    };
  }

  root.AdresseReception = {
    monter: monter, adresseExpediteur: adresseExpediteur, expediteurGmailValide: expediteurGmailValide,
    lienConfirmationValide: lienConfirmationValide, chercherLien: chercherLien, chercherCode: chercherCode,
    adresseDemandeuse: adresseDemandeuse, analyserConfirmation: analyserConfirmation,
    TEXTE_FILTRE: TEXTE_FILTRE, MAX_CONFIRMATIONS: MAX_CONFIRMATIONS
  };
})(typeof window !== 'undefined' ? window : globalThis);
