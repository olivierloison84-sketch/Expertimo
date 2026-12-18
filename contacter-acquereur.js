/* Bouton « Contacter » de la fiche acquéreur.
 *
 * Privency n'envoie RIEN : le mail est préparé puis ouvert dans la messagerie de l'agent, qui le relit et l'envoie.
 * Les coordonnées de l'acquéreur ne sont jamais écrites dans un attribut de la page : l'adresse du mail est
 * construite au moment du clic. Construction du DOM par createElement / textContent uniquement.
 */
(function (root) {
  'use strict';

  var PORTAILS = { seloger: 'SeLoger', leboncoin: 'Leboncoin', bienici: "Bien'ici", figaro: 'Figaro Immo', avendrealouer: 'AVendreALouer' };

  function propre(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+/g, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, max || 100);
  }

  // « 2026-12-15 » -> « mardi 15 décembre » ; « 14:30 » -> « 14h30 »
  function dateFr(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
    if (!m) return '';
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
    return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  }
  function heureFr(v) {
    var m = /^(\d{2}):(\d{2})/.exec(v || '');
    return m ? (+m[1]) + 'h' + (m[2] === '00' ? '' : m[2]) : '';
  }

  // « le bien vu sur SeLoger (réf. X) », en omettant ce qui n'est pas connu.
  function leBien(portail, reference) {
    var p = PORTAILS[portail], r = propre(reference, 60);
    return (p ? 'le bien vu sur ' + p : 'le bien qui vous intéresse') + (r ? ' (réf. ' + r + ')' : '');
  }

  // Numéro français écrit par paires (« 06 12 34 56 78 ») : la fonction est celle de formulaire-questions.js, chargé avant
  // ce fichier. Si elle manquait, le numéro resterait tel que saisi (le mail se prépare quand même).
  function telPaires(v) {
    var Q = root.FormulaireQuestions;
    return Q && typeof Q.telPaires === 'function' ? Q.telPaires(v) : v;
  }
  // Signature : nom, réseau du profil, téléphone. Une information absente n'a pas de ligne (rien n'est inventé).
  function signature(nom, reseau, tel) {
    return [nom, reseau ? 'Conseiller ' + reseau : '', tel ? telPaires(tel) : ''].filter(Boolean).join('\n');
  }

  // Textes validés (parcours du 10/12/2026). type : 'A' visite fixée, 'B' sans visite, 'C' pas joint.
  function composer(type, d) {
    var prenom = propre(d.prenom, 60);
    var bonjour = prenom ? 'Bonjour ' + prenom + ',' : 'Bonjour,';
    var bien = leBien(d.portail, d.reference);
    var nom = propre(d.agentNom, 120), tel = propre(d.agentTel, 30);
    var signe = signature(nom, propre(d.agentReseau, 80), tel);
    var fin = 'À la fin, vous choisissez si vous souhaitez recevoir mes prochains messages.';
    if (type === 'A') {
      var jour = dateFr(d.date), heure = jour ? heureFr(d.heure) : '';
      return { objet: 'Pour préparer notre visite', corps: [
        bonjour,
        'Merci pour notre échange. ' + (jour
          ? 'Notre visite est prévue le ' + jour + (heure ? ' à ' + heure : '') + ' pour ' + bien + '.'
          : 'Notre visite concernera ' + bien + '.'),
        'Pour la préparer et mieux comprendre vos besoins, pouvez-vous remplir ce formulaire ? Il prend quelques minutes : ' + d.lien,
        fin, 'À bientôt,', signe
      ].join('\n') };
    }
    if (type === 'B') {
      return { objet: 'Votre projet immobilier', corps: [
        bonjour,
        'Merci pour notre échange au sujet ' + bien.replace(/^le /, 'du ') + '.',
        'Ce formulaire me servira à mieux comprendre vos besoins, vos envies et votre projet, pour vous proposer des biens qui vous correspondent : ' + d.lien,
        fin, 'À bientôt,', signe
      ].join('\n') };
    }
    return { objet: 'J’ai essayé de vous joindre', corps: [
      bonjour,
      'Vous avez demandé des informations sur ' + bien + '. J’ai essayé de vous appeler, sans succès.',
      'Vous pouvez me rappeler au ' + telPaires(tel) + ' pour fixer une visite.',
      'Ce formulaire m’aidera aussi à mieux comprendre votre projet : ' + d.lien,
      fin, 'À bientôt,', signe
    ].join('\n') };
  }

  function adresseGmail(dest, mail) {
    return 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(dest)
      + '&su=' + encodeURIComponent(mail.objet) + '&body=' + encodeURIComponent(mail.corps);
  }
  function adresseMailto(dest, mail) {
    return 'mailto:' + encodeURIComponent(dest).replace(/%40/g, '@')
      + '?subject=' + encodeURIComponent(mail.objet) + '&body=' + encodeURIComponent(mail.corps.replace(/\n/g, '\r\n'));
  }

  // Le mail entier, à coller à la main quand la messagerie ne s'ouvre pas.
  function texteACopier(dest, mail) {
    return 'À : ' + dest + '\nObjet : ' + mail.objet + '\n\n' + mail.corps;
  }

  // Raison pour laquelle on ne peut pas contacter, ou null.
  function empechement(contact, emailValide) {
    if (contact.desinscrit_at || contact.statut === 'desinscrit') return 'Cette personne ne souhaite plus être contactée.';
    if (contact.statut === 'perdu') return 'Cette fiche est close.';
    if (!emailValide) return 'Pas d’adresse e-mail valide sur cette fiche.';
    return null;
  }

  var NOMS_MAILS = { A: 'mail « visite »', B: 'mail « votre projet »', C: 'mail « j’ai essayé de vous joindre »', relance: 'mail de relance' };

  // ───── les deux seules écritures dans la base (règles d'accès : l'agent n'écrit que sur ses contacts) ─────

  // Note un mail que l'agent dit avoir envoyé. Renvoie la ligne enregistrée.
  async function noterEnvoi(client, uid, contact, ligne) {
    var envoi = Object.assign({ agent_user_id: uid }, ligne);
    var r = await client.from('suivi_contacts').insert(envoi);
    if (!r || r.error) throw new Error('suivi');
    envoi.envoye_le = new Date().toISOString();
    if (contact.statut === 'nouveau') {
      // simple repère : un échec ici ne remet pas en cause l'envoi déjà noté
      try {
        var m = await client.from('acquereurs').update({ statut: 'contacte', maj_le: envoi.envoye_le })
          .eq('id', contact.id).eq('agent_user_id', uid);
        if (m && !m.error) contact.statut = 'contacte';
      } catch (e) { /* ignoré */ }
    }
    return envoi;
  }

  // « Ne souhaite plus être contacté » : la base date la désinscription et la mémorise (elle ne s'annule pas).
  async function fermerFiche(client, uid, contact) {
    var r = await client.from('acquereurs')
      .update({ statut: 'desinscrit', maj_le: new Date().toISOString() })
      .eq('id', contact.id).eq('agent_user_id', uid).select('desinscrit_at');
    if (!r || r.error || !r.data || !r.data.length) throw new Error('fermeture');
    contact.statut = 'desinscrit';
    contact.desinscrit_at = r.data[0].desinscrit_at || new Date().toISOString();
  }

  /* options :
   *   doc, contact, email (valide ou null), tel (valide ou null), demande ({portail, reference}),
   *   dernierEnvoi ({type_mail, envoye_le} ou null)
   *   creerLien(id) -> {url} ; getAgent() -> {prenom, nom, tel, reseau}
   *   noter(ligne) -> promesse ; fermerFiche() -> promesse
   *   ouvrirGmail(url) -> false si la fenêtre n'a pas pu s'ouvrir ; ouvrirUrl(url) ; formatDate(v)
   */
  function creer(o) {
    var doc = o.doc, c = o.contact;
    var zone = el('div', 'acq-contacter');
    var choix = {};        // réponses de l'agent pour cet échange
    var dernier = o.dernierEnvoi;

    function el(tag, classe, txt) {
      var e = doc.createElement(tag);
      if (classe) e.className = classe;
      if (txt != null) e.textContent = txt;
      return e;
    }
    function bouton(libelle, action, principal) {
      var b = el('button', 'btn btn-sm acq-choix' + (principal ? ' acq-principal' : ''), libelle);
      b.type = 'button';
      b.addEventListener('click', action);
      return b;
    }
    function afficher() {
      while (zone.firstChild) zone.removeChild(zone.firstChild);
      for (var i = 0; i < arguments.length; i++) if (arguments[i]) zone.appendChild(arguments[i]);
    }
    function question(t) { return el('div', 'acq-question', t); }
    function note(t) { var n = el('div', 'acq-form-msg', t); n.setAttribute('role', 'status'); return n; }
    function rangee() {
      var r = el('div', 'acq-rangee');
      for (var i = 0; i < arguments.length; i++) if (arguments[i]) r.appendChild(arguments[i]);
      return r;
    }
    function neSouhaitePlus() {
      var b = el('button', 'acq-lien acq-stop', 'Il ne souhaite plus être contacté');
      b.type = 'button';
      b.addEventListener('click', confirmerArret);
      return b;
    }
    function annuler() { return bouton('Annuler', accueil); }

    function accueil() {
      choix = {};
      var raison = empechement(c, o.email);
      var b = el('button', 'btn acq-bouton-contacter', 'Contacter');
      b.type = 'button';
      if (raison) { b.disabled = true; afficher(b, note(raison)); return; }
      b.addEventListener('click', function () { dernier ? dejaEnvoye() : appel(); });
      afficher(b, dernier ? note('Dernier envoi le ' + o.formatDate(dernier.envoye_le) + ' (' + (NOMS_MAILS[dernier.type_mail] || 'mail') + ').') : null);
    }

    function dejaEnvoye() {
      afficher(question('Vous lui avez déjà envoyé un ' + (NOMS_MAILS[dernier.type_mail] || 'mail') + ' le ' + o.formatDate(dernier.envoye_le) + '. Lui écrire une nouvelle fois ?'),
        rangee(bouton('Oui, continuer', appel, true), annuler()));
    }

    function appel() {
      choix = {};
      afficher(question('Avez-vous pu le joindre au téléphone ?'), rangee(
        bouton('Oui', function () { choix.joint = true; visite(); }),
        bouton('Non', function () { choix.joint = false; preparer('C'); }),
        bouton('Pas encore appelé', pasAppele),
        annuler()
      ), neSouhaitePlus());
    }

    function pasAppele() {
      var numero = null;
      if (o.tel) {
        numero = el('button', 'acq-lien acq-numero', propre(c.telephone, 30) || o.tel);
        numero.type = 'button';
        numero.addEventListener('click', function () { o.ouvrirUrl('tel:' + o.tel); });
      }
      afficher(question('Appelez-le d’abord'), numero || note('Aucun numéro de téléphone sur cette fiche.'),
        rangee(bouton('Retour', appel)), neSouhaitePlus());
    }

    function visite() {
      afficher(question('Une visite est-elle fixée ?'), rangee(
        bouton('Oui', function () { choix.visite = true; formulaire(); }),
        bouton('Non', function () { choix.visite = false; formulaire(); }),
        bouton('Retour', appel)
      ), neSouhaitePlus());
    }

    function champ(libelle, type, valeur, surSaisie) {
      var l = el('label', 'acq-champ', libelle);
      var i = el('input');
      i.type = type; i.value = valeur || '';
      i.addEventListener('input', function () { surSaisie(i.value); });
      l.appendChild(i);
      return l;
    }

    function formulaire() {
      var dates = choix.visite ? rangee(
        champ('Date (facultatif)', 'date', choix.date, function (v) { choix.date = v; }),
        champ('Heure (facultatif)', 'time', choix.heure, function (v) { choix.heure = v; })) : null;
      afficher(dates, question('Envoyer le formulaire ?'), rangee(
        bouton('Oui, préparer le mail', function () { preparer(choix.visite ? 'A' : 'B'); }, true),
        bouton('Non', function () { afficher(note('D’accord, rien n’est envoyé.'), rangee(bouton('Fermer', accueil))); }),
        bouton('Retour', visite)
      ), neSouhaitePlus());
    }

    function preparer(type) {
      afficher(note('Préparation du mail…'));
      var etape = zone.firstChild;
      Promise.all([
        Promise.resolve().then(o.getAgent),
        Promise.resolve().then(function () { return o.creerLien(c.id); })
      ]).then(function (r) {
        if (zone.firstChild !== etape) return;
        var agent = r[0] || {}, nom = propre((agent.prenom || '') + ' ' + (agent.nom || ''), 120), tel = propre(agent.tel, 30);
        if (!nom) throw new Error('Ajoutez votre nom dans votre profil : il signe le mail.');
        // le mail « j’ai essayé de vous joindre » demande de rappeler : sans numéro, il n'a pas de sens
        if (type === 'C' && !tel) throw new Error('Ajoutez votre téléphone dans votre profil : ce mail propose de vous rappeler.');
        var mail = composer(type, {
          prenom: c.prenom, portail: o.demande.portail, reference: o.demande.reference,
          date: choix.date, heure: choix.heure, lien: r[1].url, agentNom: nom, agentTel: tel, agentReseau: agent.reseau
        });
        pret(type, mail);
      }).catch(function (e) {
        if (zone.firstChild !== etape) return;
        afficher(note((e && e.message) || 'Le mail n’a pas pu être préparé.'), rangee(bouton('Retour', appel)));
      });
    }

    function pret(type, mail) {
      afficher(question('Le mail « ' + mail.objet + ' » est prêt.'), note('Ouvrez-le dans votre messagerie, relisez-le, puis envoyez-le. Si elle ne s’ouvre pas, copiez-le.'), rangee(
        bouton('Ouvrir dans Gmail', function () {
          if (o.ouvrirGmail(adresseGmail(o.email, mail)) === false) o.ouvrirUrl(adresseMailto(o.email, mail));
          confirmerEnvoi(type, mail);
        }, true),
        bouton('Autre messagerie', function () { o.ouvrirUrl(adresseMailto(o.email, mail)); confirmerEnvoi(type, mail); }),
        bouton('Copier le mail', function () { copier(type, mail); }),
        annuler()
      ));
    }

    // Copie dans le presse-papiers ; si le navigateur refuse, le texte s'affiche pour être copié à la main.
    function copier(type, mail) {
      var texte = texteACopier(o.email, mail), etape = zone.firstChild;
      Promise.resolve().then(function () { return doc.defaultView.navigator.clipboard.writeText(texte); }).then(function () {
        if (zone.firstChild !== etape) return;
        confirmerEnvoi(type, mail, note('Mail copié (adresse, objet et texte) : collez-le dans votre messagerie.'));
      }).catch(function () {
        if (zone.firstChild !== etape) return;
        var bloc = el('textarea', 'acq-copie');
        bloc.readOnly = true; bloc.rows = 10; bloc.value = texte;
        bloc.setAttribute('aria-label', 'Mail à copier');
        confirmerEnvoi(type, mail, note('La copie automatique n’a pas marché : sélectionnez le texte ci-dessous et copiez-le.'), bloc);
        bloc.select();
      });
    }

    function confirmerEnvoi(type, mail, info, bloc) {
      afficher(info, bloc, question('Mail envoyé ?'), rangee(
        bouton('Oui, envoyé', function () { enregistrer(type, mail); }, true),
        bouton('Rouvrir le mail', function () { pret(type, mail); }),
        bouton('Non', accueil)
      ));
    }

    function enregistrer(type, mail) {
      afficher(note('Enregistrement…'));
      var ligne = {
        acquereur_id: c.id, type_mail: type, joint_au_telephone: choix.joint === true,
        visite_fixee: choix.joint ? choix.visite === true : null,
        visite_date: choix.visite && dateFr(choix.date) ? choix.date : null,
        visite_heure: choix.visite && heureFr(choix.heure) ? choix.heure : null
      };
      Promise.resolve().then(function () { return o.noter(ligne); }).then(function (enregistre) {
        dernier = enregistre;
        accueil();
        zone.appendChild(note('C’est noté sur la fiche.'));
      }).catch(function () {
        afficher(note('L’envoi n’a pas pu être noté.'), rangee(
          bouton('Réessayer', function () { enregistrer(type, mail); }, true), bouton('Fermer', accueil)));
      });
    }

    function confirmerArret() {
      afficher(question('Fermer définitivement cette fiche ?'),
        note('Plus aucun envoi ne sera possible, même si la fiche est recréée. Cette action ne s’annule pas.'),
        rangee(bouton('Oui, ne plus le contacter', function () {
          afficher(note('Enregistrement…'));
          Promise.resolve().then(o.fermerFiche).catch(function () {
            afficher(note('La fiche n’a pas pu être fermée. Réessayez.'), rangee(bouton('Retour', appel)));
          });
        }, true), bouton('Annuler', appel)));
    }

    accueil();
    return zone;
  }

  root.ContacterAcquereur = {
    creer: creer, composer: composer, adresseGmail: adresseGmail, adresseMailto: adresseMailto, empechement: empechement,
    noterEnvoi: noterEnvoi, fermerFiche: fermerFiche
  };
})(typeof window !== 'undefined' ? window : globalThis);
