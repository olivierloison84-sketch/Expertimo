/* Écran « Mes acquéreurs » : consultation des contacts, lien du formulaire et réponses reçues.
 *
 * Tout le contenu vient de mails : il est NON FIABLE. Le DOM est construit uniquement avec
 * createElement / textContent (jamais de HTML assemblé à partir d'une donnée). Aucune donnée de
 * contact n'est écrite dans l'URL, la console, le stockage du navigateur ni un cache.
 *
 * Utilisation (app.html) :
 *   var ecran = AcquereursEcran.monter({ racine, getClient, getUserId, creerLien, getAgent });
 *   ecran.ouvrir();            // à chaque ouverture de l'onglet
 *   ecran.surSession(userId);  // à chaque changement de session (null = déconnecté)
 */
(function (root) {
  'use strict';

  var PAGE_AFFICHAGE = 50;   // contacts affichés d'un coup
  var PAS_SERVEUR = 1000;    // taille de page demandée à Supabase

  var PORTAILS = {
    seloger: 'SeLoger', leboncoin: 'Leboncoin', bienici: "Bien'ici",
    figaro: 'Figaro Immo', avendrealouer: 'AVendreALouer', autre: 'Autre'
  };

  // ───────────── logique pure (sans DOM) ─────────────

  function texte(v) { return v == null ? '' : String(v); }

  // minuscules, sans accents, espaces fusionnés
  function normTexte(s) {
    return texte(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/\s+/g, ' ').trim();
  }

  // Clé de comparaison d'un numéro : « +33 6 12… », « 0033 6… » et « 06… » donnent la même clé « 336… ».
  function cleTel(s) {
    var d = texte(s).replace(/\D/g, '');
    if (d.indexOf('00') === 0) d = d.slice(2);
    else if (d.charAt(0) === '0') d = '33' + d.slice(1);
    return d;
  }

  function chiffres(s) { return texte(s).replace(/\D/g, ''); }

  function ressembleANumero(q) {
    return /^\+?[\d\s.\-()]+$/.test(q) && q.replace(/\D/g, '').length >= 3;
  }

  function telValide(v) {
    var t = texte(v).replace(/[\s.\-()]/g, '');
    return /^\+?[0-9]{6,20}$/.test(t) ? t : null;
  }

  function emailValide(v) {
    var e = texte(v).trim();
    if (e.length === 0 || e.length > 320) return null;
    return /^[^\s@<>"',;:()\[\]\\]+@[^\s@<>"',;:()\[\]\\]+\.[A-Za-z]{2,}$/.test(e) ? e : null;
  }

  function horodatage(v) {
    var t = Date.parse(texte(v));
    return isNaN(t) ? 0 : t;
  }

  function formatDate(v) {
    var t = horodatage(v);
    if (!t) return '';
    try { return new Date(t).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }); }
    catch (e) { return new Date(t).toLocaleDateString('fr-FR'); }
  }

  function libellePortail(p) {
    var k = texte(p).toLowerCase();
    return Object.prototype.hasOwnProperty.call(PORTAILS, k) ? PORTAILS[k] : texte(p);
  }

  function nomAffiche(c) {
    var n = (texte(c.prenom) + ' ' + texte(c.nom)).replace(/\s+/g, ' ').trim();
    return n || texte(c.email) || 'Contact sans nom';
  }

  // Chargement par pages jusqu'à une page vide. L'ordre doit être stable et unique (order('id')).
  // Ne suppose pas que le serveur renvoie PAS_SERVEUR lignes par page : on avance du nombre reçu.
  async function chargerTout(requete, pas) {
    pas = pas || PAS_SERVEUR;
    var sortie = [], vus = new Set(), debut = 0;
    for (var i = 0; i < 100000; i++) {
      var r = await requete(debut, debut + pas - 1);
      if (!r || r.error || !Array.isArray(r.data)) throw new Error('chargement');
      if (r.data.length === 0) return sortie;
      var nouveaux = 0;
      for (var k = 0; k < r.data.length; k++) {
        var row = r.data[k];
        if (row && !vus.has(row.id)) { vus.add(row.id); sortie.push(row); nouveaux++; }
      }
      if (nouveaux === 0) throw new Error('chargement'); // pagination incohérente : jamais de boucle sans fin
      debut += r.data.length;
    }
    throw new Error('chargement');
  }

  // Fiches de travail : contact + clés de recherche + date de dernière activité + dernier formulaire rempli.
  function preparer(contacts, demandes, uid, formulaires, suivi) {
    var envoisPar = Object.create(null);
    (suivi || []).forEach(function (s) {
      if (!s || s.agent_user_id !== uid || !s.acquereur_id) return;
      (envoisPar[s.acquereur_id] = envoisPar[s.acquereur_id] || []).push(s);
    });
    Object.keys(envoisPar).forEach(function (k) {
      envoisPar[k].sort(function (a, b) { return horodatage(b.envoye_le) - horodatage(a.envoye_le); });
    });
    var reponsesPar = Object.create(null);
    (formulaires || []).forEach(function (x) {
      if (!x || !x.acquereur_id || !x.rempli_at || !x.reponses) return;
      var deja = reponsesPar[x.acquereur_id];
      if (!deja || horodatage(x.rempli_at) > horodatage(deja.rempli_at)) reponsesPar[x.acquereur_id] = x;
    });
    var parContact = Object.create(null);
    demandes.forEach(function (d) {
      if (!d || d.agent_user_id !== uid || !d.acquereur_id) return;
      (parContact[d.acquereur_id] = parContact[d.acquereur_id] || []).push(d);
    });
    var fiches = [];
    contacts.forEach(function (c) {
      if (!c || c.agent_user_id !== uid) return; // défense en plus de la RLS
      var dems = (parContact[c.id] || []).slice().sort(comparerDemandes);
      var tsDernier = dems.length ? horodatage(dems[0].date_demande) : 0;
      fiches.push({
        contact: c,
        demandes: dems,
        formulaire: reponsesPar[c.id] || null,
        envois: envoisPar[c.id] || [],
        derniereDemande: tsDernier || 0,
        ts: tsDernier || horodatage(c.cree_le),
        hay: normTexte(texte(c.prenom) + ' ' + texte(c.nom) + ' ' + texte(c.email)),
        // clés de comparaison : forme normalisée (+33 / 0033 / 06 identiques) et chiffres tels que stockés
        cleTels: [cleTel(c.telephone_normalise || c.telephone), chiffres(c.telephone), chiffres(c.telephone_normalise)]
      });
    });
    fiches.sort(function (a, b) {
      if (b.ts !== a.ts) return b.ts - a.ts;
      return texte(a.contact.id) < texte(b.contact.id) ? -1 : 1;
    });
    return fiches;
  }

  function estimationDemandee(formulaire) {
    var Q = root.FormulaireQuestions;
    return !!(Q && formulaire && Q.demandeEstimation(formulaire.reponses));
  }

  function comparerDemandes(a, b) {
    var d = horodatage(b.date_demande) - horodatage(a.date_demande);
    if (d !== 0) return d;
    return texte(a.id) < texte(b.id) ? -1 : 1;
  }

  // Recherche : nom, prénom, e-mail (tous les mots, dans n'importe quel ordre) ou téléphone.
  function filtrer(fiches, requete) {
    var q = texte(requete).trim();
    if (!q) return fiches;
    var mots = normTexte(q).split(' ').filter(Boolean);
    var numero = ressembleANumero(q);
    var telNorm = numero ? cleTel(q) : '';
    var telBrut = numero ? chiffres(q) : '';   // « 0142 » doit aussi trouver 06 00 00 01 42
    return fiches.filter(function (f) {
      var textuel = mots.length > 0 && mots.every(function (m) { return f.hay.indexOf(m) !== -1; });
      if (textuel) return true;
      if (!numero) return false;
      return f.cleTels.some(function (k) {
        return k && ((telNorm.length >= 3 && k.indexOf(telNorm) !== -1) || (telBrut.length >= 3 && k.indexOf(telBrut) !== -1));
      });
    });
  }

  // ───────────── affichage ─────────────

  function monter(opts) {
    var racine = opts.racine;
    var doc = racine.ownerDocument;
    var etat;
    var receptionActive = null;   // null = inconnu ; false = aucune adresse de réception active

    function neuf() {
      return { phase: 'repos', jeton: etat ? etat.jeton + 1 : 1, uid: null, fiches: [], filtre: '', nb: PAGE_AFFICHAGE, selection: null, panneau: null };
    }
    etat = neuf();
    var cible = null;   // fiche demandée par un lien : ouverte au prochain chargement réussi

    function el(tag, classe, txt) {
      var e = doc.createElement(tag);
      if (classe) e.className = classe;
      if (txt != null) e.textContent = txt;
      return e;
    }
    function vider(n) { while (n.firstChild) n.removeChild(n.firstChild); }

    // Ouverture d'un tel: / mailto: au clic, depuis une variable : la valeur n'est jamais dans un attribut du DOM.
    function ouvrirUrl(u) {
      if (typeof opts.ouvrirUrl === 'function') { opts.ouvrirUrl(u); return; }
      var vue = doc.defaultView;
      if (vue) vue.location.href = u;
    }
    function boutonLien(libelle, url) {
      var b = el('button', 'acq-lien', libelle);
      b.type = 'button';
      b.addEventListener('click', function () { ouvrirUrl(url); });
      return b;
    }

    // squelette (créé une fois, sans donnée)
    var barre = el('div', 'acq-barre');
    var champ = el('input', 'acq-recherche');
    champ.type = 'search';
    champ.placeholder = 'Rechercher un nom, un e-mail, un téléphone…';
    champ.setAttribute('aria-label', 'Rechercher un acquéreur');
    champ.autocomplete = 'off';
    var compteur = el('span', 'acq-compteur');
    barre.appendChild(champ); barre.appendChild(compteur);
    var statut = el('div', 'acq-statut');
    statut.setAttribute('role', 'status');
    var detail = el('div', 'acq-detail');   // inséré dans la liste, juste sous le contact sélectionné
    var boutons = Object.create(null);
    var liste = el('div', 'acq-liste');
    var pied = el('div', 'acq-pied');
    vider(racine);
    [barre, statut, liste, pied].forEach(function (n) { racine.appendChild(n); });

    champ.addEventListener('input', function () {
      etat.filtre = champ.value;
      etat.nb = PAGE_AFFICHAGE;
      rendre();
    });

    function ligneInfo(parent, libelle, valeur) {
      if (!texte(valeur).trim()) return;
      var p = el('div', 'acq-info');
      p.appendChild(el('span', 'acq-info-lib', libelle + ' : '));
      p.appendChild(el('span', 'acq-info-val', texte(valeur)));
      parent.appendChild(p);
    }

    // Change la sélection en gardant le contact cliqué à la même place à l'écran.
    function selectionner(id, nouvelle) {
      var avant = boutons[id] ? boutons[id].getBoundingClientRect().top : null;
      etat.selection = nouvelle;
      etat.panneau = null;
      rendre();
      var b = boutons[id];
      if (!b) return;
      var vue = doc.defaultView;
      if (avant != null && vue && typeof vue.scrollBy === 'function') {
        var delta = b.getBoundingClientRect().top - avant;
        if (delta) vue.scrollBy(0, delta);
      }
      if (nouvelle != null) {
        if (typeof detail.scrollIntoView === 'function') detail.scrollIntoView({ block: 'nearest' });
      } else {
        try { b.focus({ preventScroll: true }); } catch (e) { b.focus(); }
      }
    }

    function rendreContact(f) {
      var c = f.contact;
      var b = el('button', 'acq-item' + (etat.selection === c.id ? ' acq-item-actif' : ''));
      b.type = 'button';
      b.setAttribute('aria-pressed', etat.selection === c.id ? 'true' : 'false');
      var haut = el('div', 'acq-item-haut');
      haut.appendChild(el('strong', 'acq-nom', nomAffiche(c)));
      if (c.desinscrit_at) haut.appendChild(el('span', 'acq-badge', 'Désinscrit'));
      if (f.formulaire) {
        haut.appendChild(el('span', 'acq-badge acq-badge-ok', estimationDemandee(f.formulaire) ? 'Demande une estimation' : 'Formulaire rempli'));
      }
      b.appendChild(haut);
      var sous = [c.telephone, c.email, c.ville].map(texte).filter(function (x) { return x.trim(); }).join(' · ');
      if (sous) b.appendChild(el('div', 'acq-item-sous', sous));
      var meta = [];
      if (c.source_portail) meta.push(libellePortail(c.source_portail));
      if (c.bien_reference) meta.push('Réf. ' + texte(c.bien_reference));
      meta.push(f.derniereDemande ? 'Dernière demande le ' + formatDate(new Date(f.derniereDemande).toISOString())
                                  : (formatDate(c.cree_le) ? 'Ajouté le ' + formatDate(c.cree_le) : ''));
      var m = meta.filter(Boolean).join(' · ');
      if (m) b.appendChild(el('div', 'acq-item-meta', m));
      boutons[c.id] = b;
      b.addEventListener('click', function () { selectionner(c.id, etat.selection === c.id ? null : c.id); });
      return b;
    }

    function rendreDetail() {
      vider(detail);
      if (etat.selection == null) { detail.style.display = 'none'; return; }
      var f = null;
      for (var i = 0; i < etat.fiches.length; i++) if (etat.fiches[i].contact.id === etat.selection) { f = etat.fiches[i]; break; }
      if (!f) { detail.style.display = 'none'; return; }
      detail.style.display = '';
      var c = f.contact;
      var tete = el('div', 'acq-detail-tete');
      tete.appendChild(el('h3', 'acq-detail-titre', nomAffiche(c)));
      var fermer = el('button', 'btn btn-sm acq-fermer', 'Fermer');
      fermer.type = 'button';
      fermer.addEventListener('click', function () { selectionner(c.id, null); });
      tete.appendChild(fermer);
      detail.appendChild(tete);

      // Coordonnées : liens tel:/mailto: seulement si le format est valide, sinon texte brut.
      var tel = telValide(c.telephone_normalise) || telValide(c.telephone);
      if (texte(c.telephone).trim() || tel) {
        var p = el('div', 'acq-info');
        p.appendChild(el('span', 'acq-info-lib', 'Téléphone : '));
        var libTel = texte(c.telephone).trim() || tel;
        if (tel) p.appendChild(boutonLien(libTel, 'tel:' + tel));
        else p.appendChild(el('span', 'acq-info-val', libTel));
        detail.appendChild(p);
      }
      var mail = emailValide(c.email);
      if (texte(c.email).trim()) {
        var pe = el('div', 'acq-info');
        pe.appendChild(el('span', 'acq-info-lib', 'E-mail : '));
        if (mail) pe.appendChild(boutonLien(mail, 'mailto:' + mail));
        else pe.appendChild(el('span', 'acq-info-val', texte(c.email)));
        detail.appendChild(pe);
      }
      rendreContacter(f, mail || null, tel);
      ligneInfo(detail, 'Ville', c.ville);
      ligneInfo(detail, 'Source', c.source_portail ? libellePortail(c.source_portail) : '');
      ligneInfo(detail, 'Bien', c.bien_reference);
      ligneInfo(detail, 'Ajouté le', formatDate(c.cree_le));
      ligneInfo(detail, 'Désinscrit le', formatDate(c.desinscrit_at));
      if (!c.desinscrit_at) ligneInfo(detail, 'Accepte vos e-mails depuis le', formatDate(c.consentement_at));

      rendreSuivi(f);
      rendreRelation(f);
      rendreFormulaire(f);

      detail.appendChild(el('h4', 'acq-sous-titre', 'Demandes (' + f.demandes.length + ')'));
      if (f.demandes.length === 0) {
        detail.appendChild(el('div', 'acq-vide', 'Aucune demande enregistrée pour ce contact.'));
      }
      f.demandes.forEach(function (d) {
        var bloc = el('div', 'acq-demande');
        var ent = [formatDate(d.date_demande), d.portail ? libellePortail(d.portail) : '', d.bien_reference ? 'Réf. ' + texte(d.bien_reference) : '']
          .filter(Boolean).join(' · ');
        bloc.appendChild(el('div', 'acq-demande-ent', ent || 'Demande'));
        if (texte(d.message).trim()) bloc.appendChild(el('div', 'acq-demande-msg', texte(d.message)));
        detail.appendChild(bloc);
      });
    }

    // Bouton « Contacter », à côté des coordonnées. Le panneau est gardé tant que la fiche reste ouverte, pour ne pas
    // perdre la question en cours quand la liste est redessinée.
    function rendreContacter(f, mail, tel) {
      var c = f.contact;
      if (!root.ContacterAcquereur || typeof opts.getAgent !== 'function' || typeof opts.creerLien !== 'function') return;
      if (!etat.panneau || etat.panneau.id !== c.id) {
        var d = f.demandes[0] || {};
        etat.panneau = { id: c.id, noeud: root.ContacterAcquereur.creer({
          doc: doc, contact: c, email: mail, tel: tel,
          demande: { portail: d.portail || c.source_portail, reference: d.bien_reference || c.bien_reference },
          dernierEnvoi: f.envois[0] || null,
          creerLien: opts.creerLien, getAgent: opts.getAgent, ouvrirUrl: ouvrirUrl, ouvrirGmail: ouvrirGmail,
          formatDate: formatDate,
          noter: function (ligne) { return noterEnvoi(f, ligne); },
          fermerFiche: function () { return fermerFiche(f); }
        }) };
      }
      detail.appendChild(etat.panneau.noeud);
    }

    function ouvrirGmail(u) {
      if (typeof opts.ouvrirGmail === 'function') return opts.ouvrirGmail(u);
      var vue = doc.defaultView;
      var fenetre = vue && vue.open(u, '_blank');
      if (!fenetre) return false;
      try { fenetre.opener = null; } catch (e) { /* sans effet */ }
      return true;
    }

    // Les deux seules écritures sont faites par contacter-acquereur.js ; cet écran ne fait que se mettre à jour.
    async function noterEnvoi(f, ligne) {
      var envoi = await root.ContacterAcquereur.noterEnvoi(opts.getClient(), etat.uid, f.contact, ligne);
      f.envois.unshift(envoi);
      rendre();
      return envoi;
    }

    async function fermerFiche(f) {
      await root.ContacterAcquereur.fermerFiche(opts.getClient(), etat.uid, f.contact);
      etat.panneau = null;
      rendre();
    }

    function rendreSuivi(f) {
      if (!f.envois.length) return;
      detail.appendChild(el('h4', 'acq-sous-titre', 'Vos envois (' + f.envois.length + ')'));
      var NOMS = { A: 'Mail « visite »', B: 'Mail « votre projet »', C: 'Mail « j\'ai essayé de vous joindre »', relance: 'Relance' };
      f.envois.forEach(function (s) {
        var bloc = el('div', 'acq-demande');
        bloc.appendChild(el('div', 'acq-demande-ent', [formatDate(s.envoye_le), NOMS[s.type_mail] || 'Mail'].join(' · ')));
        var infos = [];
        if (s.joint_au_telephone === true) infos.push('Joint au téléphone');
        if (s.joint_au_telephone === false) infos.push('Pas joint au téléphone');
        if (s.visite_fixee === true) {
          infos.push('Visite fixée' + (s.visite_date ? ' le ' + formatDate(s.visite_date + 'T12:00:00Z') : '')
            + (s.visite_heure ? ' à ' + texte(s.visite_heure).slice(0, 5) : ''));
        }
        if (s.visite_fixee === false) infos.push('Pas de visite fixée');
        if (infos.length) bloc.appendChild(el('div', 'acq-item-meta', infos.join(' · ')));
        detail.appendChild(bloc);
      });
    }

    // Relation avec le contact : une fiche « signé » ou « client » n'est jamais effacée automatiquement après 3 ans.
    function rendreRelation(f) {
      var c = f.contact;
      if (typeof opts.changerStatut !== 'function' || c.desinscrit_at || c.statut === 'desinscrit') return;
      var marque = c.statut === 'signe' || c.statut === 'client';
      detail.appendChild(el('h4', 'acq-sous-titre', 'Relation'));
      if (marque) ligneInfo(detail, 'Statut', c.statut === 'client' ? 'Client' : 'Signé');
      var zone = el('div', 'acq-form-lien');
      var message = el('div', 'acq-form-msg');
      message.setAttribute('role', 'status');
      var choix = marque ? [['en_suivi', 'Retirer le marquage']]
        : [['client', 'Marquer comme client'], ['signe', 'Marquer comme signé']];
      var tous = [];
      choix.forEach(function (ch) {
        var bt = el('button', 'btn btn-sm acq-copier', ch[1]);
        bt.type = 'button';
        tous.push(bt);
        bt.addEventListener('click', function () {
          var jeton = etat.jeton;
          tous.forEach(function (x) { x.disabled = true; });
          message.textContent = 'Enregistrement…';
          Promise.resolve().then(function () { return opts.changerStatut(c.id, ch[0]); }).then(function () {
            if (jeton !== etat.jeton) return;
            c.statut = ch[0];
            rendre();
          }).catch(function (e) {
            if (jeton !== etat.jeton) return;
            tous.forEach(function (x) { x.disabled = false; });
            message.textContent = (e && e.message) || 'La fiche n\'a pas pu être modifiée.';
          });
        });
        zone.appendChild(bt);
      });
      zone.appendChild(el('div', 'acq-form-msg', marque
        ? 'Cette fiche n\'est jamais effacée automatiquement.'
        : 'Une fiche signée ou cliente n\'est jamais effacée automatiquement (les autres le sont 3 ans après le dernier contact).'));
      zone.appendChild(message);
      detail.appendChild(zone);
    }

    // Réponses au formulaire (texte écrit par une personne extérieure : textContent uniquement) et lien à envoyer.
    function rendreFormulaire(f) {
      var c = f.contact, Q = root.FormulaireQuestions, rempli = f.formulaire;
      detail.appendChild(el('h4', 'acq-sous-titre', 'Formulaire'));
      if (rempli && Q) {
        detail.appendChild(el('div', 'acq-form-date', 'Rempli le ' + formatDate(rempli.rempli_at)
          + (estimationDemandee(rempli) ? ' · demande une estimation' : '')));
        Q.resumer(rempli.reponses).forEach(function (section) {
          var bloc = el('div', 'acq-demande');
          bloc.appendChild(el('div', 'acq-demande-ent', section.titre));
          section.lignes.forEach(function (l) { ligneInfo(bloc, l[0], l[1]); });
          detail.appendChild(bloc);
        });
      }
      if (typeof opts.creerLien !== 'function') return;
      if (c.desinscrit_at || c.statut === 'desinscrit') {
        detail.appendChild(el('div', 'acq-vide', 'Cette personne ne souhaite plus être contactée : pas de lien à envoyer.'));
        return;
      }
      var zone = el('div', 'acq-form-lien');
      var bouton = el('button', 'btn btn-sm acq-copier', rempli ? 'Copier un nouveau lien' : 'Copier le lien du formulaire');
      bouton.type = 'button';
      var message = el('div', 'acq-form-msg');
      message.setAttribute('role', 'status');
      bouton.addEventListener('click', function () {
        var jeton = etat.jeton;
        bouton.disabled = true;
        message.textContent = 'Préparation du lien…';
        Promise.resolve().then(function () { return opts.creerLien(c.id); }).then(function (r) {
          if (jeton !== etat.jeton) return;
          return copier(r.url).then(function (copie) {
            bouton.disabled = false;
            message.textContent = (copie ? 'Lien copié.' : 'Sélectionnez le lien ci-dessous pour le copier.')
              + (formatDate(r.expire_le) ? ' Valable jusqu\'au ' + formatDate(r.expire_le) + '.' : '');
            var ancien = zone.querySelector('.acq-form-url');
            if (ancien) zone.removeChild(ancien);
            zone.appendChild(el('div', 'acq-form-url', r.url));
          });
        }).catch(function (e) {
          bouton.disabled = false;
          message.textContent = (e && e.message) || 'Le lien n\'a pas pu être créé.';
        });
      });
      zone.appendChild(bouton);
      zone.appendChild(message);
      detail.appendChild(zone);
    }

    function copier(t) {
      var presse = doc.defaultView && doc.defaultView.navigator && doc.defaultView.navigator.clipboard;
      if (!presse) return Promise.resolve(false);
      return presse.writeText(t).then(function () { return true; }, function () { return false; });
    }

    function rendre() {
      vider(liste); vider(pied); vider(statut);
      var actif = etat.phase === 'pret';
      barre.style.display = actif && etat.fiches.length > 0 ? '' : 'none';
      compteur.textContent = '';

      if (etat.phase === 'repos') { detail.style.display = 'none'; vider(detail); return; }
      if (etat.phase === 'chargement') {
        detail.style.display = 'none'; vider(detail);
        statut.textContent = 'Chargement de vos acquéreurs…';
        return;
      }
      if (etat.phase === 'erreur') {
        detail.style.display = 'none'; vider(detail);
        var al = el('div', 'acq-erreur');
        al.setAttribute('role', 'alert');
        al.appendChild(el('div', null, 'Impossible de charger vos acquéreurs. Ce n\'est pas une liste vide : le chargement a échoué.'));
        var re = el('button', 'btn btn-sm acq-reessayer', 'Réessayer');
        re.type = 'button';
        re.addEventListener('click', function () { ouvrir(); });
        al.appendChild(re);
        statut.appendChild(al);
        return;
      }
      if (etat.fiches.length === 0) {
        detail.style.display = 'none'; vider(detail);
        statut.textContent = receptionActive === false
          ? 'La réception automatique n\'est pas encore activée sur votre compte.'
          : 'Aucun acquéreur pour le moment. Les contacts reçus par mail apparaîtront ici.';
        return;
      }
      var trouves = filtrer(etat.fiches, etat.filtre);
      var aff = trouves.slice(0, etat.nb);
      compteur.textContent = trouves.length === etat.fiches.length
        ? etat.fiches.length + ' contact' + (etat.fiches.length > 1 ? 's' : '')
        : trouves.length + ' sur ' + etat.fiches.length + ' contacts';
      if (trouves.length === 0) { vider(detail); statut.textContent = 'Aucun résultat pour cette recherche.'; return; }
      boutons = Object.create(null);
      var boutonSel = null;
      aff.forEach(function (f) {
        var b = rendreContact(f);
        liste.appendChild(b);
        if (f.contact.id === etat.selection) boutonSel = b;
      });
      if (boutonSel) { rendreDetail(); liste.insertBefore(detail, boutonSel.nextSibling); }
      else vider(detail);
      if (trouves.length > aff.length) {
        pied.appendChild(el('div', 'acq-pied-txt', aff.length + ' affichés sur ' + trouves.length));
        var plus = el('button', 'btn btn-sm acq-plus', 'Afficher plus');
        plus.type = 'button';
        plus.addEventListener('click', function () { etat.nb += PAGE_AFFICHAGE; rendre(); });
        pied.appendChild(plus);
      }
    }

    function reinitialiser() {
      etat = neuf();       // jeton incrémenté : les réponses en vol sont ignorées
      receptionActive = null;
      champ.value = '';
      cible = null;
      rendre();
    }

    async function ouvrir() {
      var jeton = ++etat.jeton;
      etat.phase = 'chargement'; etat.fiches = []; etat.selection = null; etat.panneau = null; etat.nb = PAGE_AFFICHAGE;
      rendre();
      try {
        var uid = await opts.getUserId();
        if (jeton !== etat.jeton) return;
        if (!uid) throw new Error('session');
        etat.uid = uid;
        var client = opts.getClient();
        var res = await Promise.all([
          chargerTout(function (a, b) {
            return client.from('acquereurs')
              .select('id, agent_user_id, prenom, nom, telephone, telephone_normalise, email, ville, source_portail, bien_reference, cree_le, statut, consentement_at, desinscrit_at')
              .eq('agent_user_id', uid).order('id').range(a, b);
          }),
          chargerTout(function (a, b) {
            return client.from('demandes')
              .select('id, agent_user_id, acquereur_id, date_demande, portail, bien_reference, message')
              .eq('agent_user_id', uid).order('id').range(a, b);
          }),
          // Les règles d'accès de la base ne renvoient que les formulaires de ses propres contacts.
          // Un échec ici ne doit pas masquer la liste des acquéreurs.
          chargerTout(function (a, b) {
            return client.from('formulaires_acquereur')
              .select('id, acquereur_id, reponses, rempli_at')
              .order('id').range(a, b);
          }).catch(function () { return []; }),
          chargerTout(function (a, b) {
            return client.from('suivi_contacts')
              .select('id, agent_user_id, acquereur_id, type_mail, joint_au_telephone, visite_fixee, visite_date, visite_heure, envoye_le')
              .eq('agent_user_id', uid).order('id').range(a, b);
          }).catch(function () { return []; })
        ]);
        if (jeton !== etat.jeton) return;
        etat.fiches = preparer(res[0], res[1], uid, res[2], res[3]);
        etat.phase = 'pret';
        // Fiche demandée par un lien : cherchée UNIQUEMENT parmi les contacts de ce compte. Inconnue ici : la liste seule.
        var viseur = cible; cible = null;
        for (var k = 0; viseur && k < etat.fiches.length; k++) {
          if (etat.fiches[k].contact.id !== viseur) continue;
          etat.selection = viseur; etat.filtre = champ.value = '';
          etat.nb = Math.max(etat.nb, k + 1);
          rendre();
          if (boutons[viseur] && typeof boutons[viseur].scrollIntoView === 'function') boutons[viseur].scrollIntoView({ block: 'start' });
          return;
        }
      } catch (e) {
        if (jeton !== etat.jeton) return;
        etat.fiches = [];
        etat.phase = 'erreur';
      }
      rendre();
    }

    // Appelé de façon synchrone à chaque changement de session. Aucun appel réseau ici.
    function surSession(uid) {
      if (!uid || (etat.uid && etat.uid !== uid)) reinitialiser();
    }

    // Indiqué par le bloc « adresse de réception » : true / false, ou null si inconnu (échec de chargement).
    function definirReceptionActive(v) {
      var nv = (v === true || v === false) ? v : null;
      if (nv === receptionActive) return;
      receptionActive = nv;
      rendre();
    }

    rendre();
    return {
      ouvrir: ouvrir,
      viser: function (id) { cible = id; },
      definirReceptionActive: definirReceptionActive,
      reinitialiser: reinitialiser,
      surSession: surSession,
      enMemoire: function () { return etat.fiches.length; }
    };
  }

  root.AcquereursEcran = {
    monter: monter, chargerTout: chargerTout, preparer: preparer, filtrer: filtrer,
    normTexte: normTexte, cleTel: cleTel, telValide: telValide, emailValide: emailValide,
    PAGE_AFFICHAGE: PAGE_AFFICHAGE
  };
})(typeof window !== 'undefined' ? window : globalThis);
