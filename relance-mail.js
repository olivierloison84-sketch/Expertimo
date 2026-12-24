/* Relance des anciens contacts : texte du mail et choix des fiches. Logique pure (ni DOM ni réseau).
 *
 * Privency n'envoie RIEN : l'agent envoie chaque mail depuis sa propre messagerie.
 * bien_reference et ville viennent de mails de portails : contenu NON FIABLE. La description du bien n'est
 * jamais recopiée : elle est reconstruite à partir des seuls éléments reconnus (type, pièces, surface).
 */
(function (root) {
  'use strict';

  var TAILLE_BLOC = 20;
  var MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  var PORTAILS = {
    seloger: 'SeLoger', leboncoin: 'Leboncoin', bienici: "Bien'ici", figaro: 'Figaro Immo', figaroimmo: 'Figaro Immo', figaroimmobilier: 'Figaro Immobilier',
    avendrealouer: 'A Vendre A Louer', logicimmo: 'Logic-Immo'
  };
  var TYPES = ['maison', 'appartement', 'studio', 'pavillon', 'villa', 'duplex', 'loft', 'immeuble', 'terrain', 'parking', 'garage', 'box'];
  var STATUTS_CLOS = ['perdu', 'signe', 'client', 'formulaire_rempli'];

  function propre(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, max || 100);
  }
  function sansAccents(s) { return propre(s, 300).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

  function dateIso(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '');
    return m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 ? { a: +m[1], m: +m[2], j: +m[3] } : null;
  }
  // « mars », ou « mars 2025 » si ce n'est pas l'année en cours. '' si la date est inconnue.
  function moisTexte(v, aujourdhui) {
    var d = dateIso(v);
    return d ? MOIS[d.m - 1] + (d.a === aujourdhui.getFullYear() ? '' : ' ' + d.a) : '';
  }

  function portail(v) {
    var k = sansAccents(v).replace(/[^a-z]/g, '');
    return Object.prototype.hasOwnProperty.call(PORTAILS, k) ? PORTAILS[k] : '';
  }

  // Une ville ne contient que des lettres : tout le reste (code postal, lien, balise…) la fait écarter.
  function ville(v) {
    var t = propre(v, 80).replace(/\b\d{5}\b/g, ' ').replace(/\(\s*\d{2,3}\s*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 50 || !/^\p{L}[\p{L}\p{M} '’-]*$/u.test(t)) return '';
    return t === t.toUpperCase()
      ? t.toLowerCase().replace(/(^|[ '’-])(\p{L})/gu, function (_, s, l) { return s + l.toUpperCase(); })
      : t;
  }

  // Un morceau de bien_reference -> { genre: 'bien' | 'recherche' | 'annonce' | 'ecarte' | 'inconnu', texte, ville }
  function lireMorceau(brut) {
    var t = propre(brut, 160), n = sansAccents(brut);
    var apres = t.indexOf('·') >= 0 ? ville(t.split('·').pop()) : '';
    if (/^recherche\b/.test(n)) return { genre: 'recherche' };
    if (/\b(inconnu|local|locaux|fonds de commerce|commerce|bureaux?)\b/.test(n)) return { genre: 'ecarte' };
    var type = TYPES.filter(function (x) { return new RegExp('\\b' + x + '\\b').test(n); })[0];
    if (!type) return { genre: /^(annonce|ref)\b/.test(n) ? 'annonce' : 'inconnu', ville: apres };
    var p = /\b(\d{1,2})\s*(?:pieces?|p)\b/.exec(n) || /\b[tf]([1-9])\b/.exec(n);
    var s = /(?:^|[^\d_])(\d{1,4}(?:[.,]\d{1,2})?)\s*m(?:2|²)(?![a-z0-9])/.exec(n.replace(/(\d) (?=\d{3}\s*m)/g, '$1'));
    var texte = type;
    if (p && +p[1] > 0 && type !== 'studio') texte += ' de ' + (+p[1]) + (+p[1] > 1 ? ' pièces' : ' pièce');
    if (s) texte += ', ' + s[1].replace('.', ',') + ' m²';
    return { genre: 'bien', texte: texte, ville: apres };
  }

  /* -> { cas: 'bien', texte } | { cas: 'recherche' } | { cas: 'a_verifier', motif, ville }
   * « a_verifier » : la fiche est signalée et écartée tant que l'agent n'a pas décidé. */
  function decrireBien(reference, villeFiche) {
    var v = ville(villeFiche);
    var morceaux = String(reference == null ? '' : reference).split('|').filter(function (x) { return propre(x); }).map(lireMorceau);
    var de = function (g) { return morceaux.filter(function (m) { return m.genre === g; }); };
    var villeMorceau = morceaux.map(function (m) { return m.ville; }).filter(Boolean)[0] || '';
    var lieu = v || villeMorceau;
    var verifier = function (motif) { return { cas: 'a_verifier', motif: motif, ville: lieu }; };
    if (!morceaux.length) return verifier('bien non renseigné');
    if (de('ecarte').length) return verifier('local, fonds de commerce ou bien « Inconnu »');
    var biens = de('bien').map(function (m) { return m.texte; }).filter(function (x, i, l) { return l.indexOf(x) === i; });
    if (biens.length) {
      var liste = biens.length === 1 ? biens[0]
        : biens.slice(0, -1).join(', ') + (biens[0].indexOf(',') >= 0 ? ', et ' : ' et ') + biens[biens.length - 1];
      return { cas: 'bien', texte: liste + (lieu ? (liste.indexOf(',') >= 0 ? ', à ' : ' à ') + lieu : '') };
    }
    if (de('recherche').length) return { cas: 'recherche' };
    if (de('annonce').length && lieu) return { cas: 'bien', texte: 'un bien à ' + lieu };
    return verifier(de('annonce').length ? 'référence d’annonce sans ville' : 'bien non reconnu');
  }

  // « 06 85 68 46 13 » -> « +33 6 85 68 46 13 ». '' si ce n'est pas un numéro.
  function telephone(v) {
    var t = propre(v, 30);
    if (!/^\+?[0-9 .()-]+$/.test(t)) return '';
    var c = t.replace(/[^0-9]/g, '');
    if (c.length === 10 && c.charAt(0) === '0') return '+33 ' + c.charAt(1) + c.slice(2).replace(/(\d\d)/g, ' $1');
    return c.length >= 8 && c.length <= 15 ? t : '';
  }

  /* contact : { source_portail, bien_reference, ville, dernier_contact_le }
   * o : { agentNom, agentReseau, agentTel, whatsappSeul, lien, aujourdhui (Date), malgreTout (l'agent a décidé d'écrire à une fiche signalée) }
   * -> { objet, corps } ou { erreur } */
  function composer(contact, o) {
    var nom = propre(o.agentNom, 120), lien = propre(o.lien, 300);
    var p = portail(contact.source_portail);
    var reseau = propre(o.agentReseau, 80), tel = telephone(o.agentTel);
    var b = decrireBien(contact.bien_reference, contact.ville);
    if (!nom) return { erreur: 'Ajoutez votre nom dans votre profil : il signe le mail.' };
    if (!lien) return { erreur: 'Le lien du formulaire manque.' };
    if (!p) return { erreur: 'Portail non reconnu sur cette fiche.' };
    if (b.cas === 'a_verifier') {
      if (!o.malgreTout) return { erreur: 'À vérifier : ' + b.motif + '.' };
      b = b.ville ? { cas: 'bien', texte: 'un bien à ' + b.ville } : { cas: 'recherche' };
    }
    var mois = moisTexte(contact.dernier_contact_le, o.aujourdhui || new Date());
    return { objet: 'Votre recherche immobilière est-elle toujours d\'actualité ?', corps: [
      'Bonjour,',
      '',
      'Je suis ' + nom + ', conseiller immobilier' + (reseau ? ' indépendant (agent commercial) chez ' + reseau : '') + '.',
      '',
      'Vous m\'avez contacté' + (mois ? ' en ' + mois : '') + ' via ' + p + (b.cas === 'recherche'
        ? ' au sujet de votre recherche immobilière.'
        : ' au sujet d\'un bien que j\'avais à vendre : ' + b.texte + '.')
        + ' Pour la plupart des personnes à qui j\'écris, cette demande remonte à plusieurs mois.',
      '',
      'Aujourd\'hui, trouver et acheter prend de plus en plus de temps. Je voulais donc simplement savoir si vous cherchez toujours, et si je peux vous aider.',
      '',
      'Si c\'est le cas, prenez quelques minutes pour me dire ce que vous cherchez : je pourrai ainsi vous proposer les biens qui vous correspondent, et non tout le reste.',
      lien,
      '',
      'Sans réponse de votre part, je me permettrai de vous le rappeler, trois fois au maximum.',
      '',
      'Je ne vous vends rien avec ce message et il n\'y a rien à payer.',
      '',
      'Si vous ne cherchez plus, répondez « stop » : je ne vous écrirai plus.',
      '',
      'Bien à vous,',
      nom
    ].concat(tel ? [tel + (o.whatsappSeul ? ' (uniquement sur WhatsApp)' : '')] : []).join('\n') };
  }

  // Une seule adresse, sans séparateur ni caractère pouvant ajouter un destinataire.
  function adresse(v) {
    var t = String(v == null ? '' : v).trim().toLowerCase();
    return /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(t) ? t : '';
  }
  function plusDeTroisAns(v, aujourdhui) {
    var d = dateIso(v);
    return !!d && new Date(d.a + 3, d.m - 1, d.j) < aujourdhui;
  }

  /* Range les fiches. suivi : lignes de suivi_contacts ; formulaires : lignes de formulaires_acquereur.
   * -> { aEnvoyer, envoyes, retires, signales } ; chaque entrée :
   *    { contact, email, dejaContacte, relanceLe, motif }. Un seul envoi par adresse. */
  function selectionner(contacts, suivi, formulaires, aujourdhui) {
    var parContact = Object.create(null), rempli = Object.create(null);
    (suivi || []).forEach(function (s) { (parContact[s.acquereur_id] = parContact[s.acquereur_id] || []).push(s); });
    (formulaires || []).forEach(function (f) { if (f.rempli_at) rempli[f.acquereur_id] = true; });
    var desinscrit = function (c) { return !!c.desinscrit_at || c.statut === 'desinscrit'; };
    var relance = function (c) {
      return (parContact[c.id] || []).filter(function (s) { return s.type_mail === 'relance'; })
        .map(function (s) { return s.envoye_le || ''; }).sort().pop();
    };

    // ce qu'on sait d'une ADRESSE vaut pour toutes les fiches qui la portent
    var stop = Object.create(null), clos = Object.create(null), relancee = Object.create(null), contactee = Object.create(null);
    contacts.forEach(function (c) {
      var m = adresse(c.email);
      if (!m) return;
      if (desinscrit(c)) stop[m] = true;
      if (STATUTS_CLOS.indexOf(c.statut) >= 0 || c.a_retirer || rempli[c.id]) clos[m] = true;
      if (relance(c) !== undefined) relancee[m] = relance(c);
      if (c.statut === 'contacte' || parContact[c.id]) contactee[m] = true;
    });

    var res = { aEnvoyer: [], envoyes: [], retires: [], signales: [] }, pris = Object.create(null);
    contacts.slice().sort(function (a, b) {
      return String(b.dernier_contact_le || '').localeCompare(String(a.dernier_contact_le || '')) || String(a.id).localeCompare(String(b.id));
    }).forEach(function (c) {
      var m = adresse(c.email);
      var e = { contact: c, email: m, dejaContacte: c.statut === 'contacte' || !!parContact[c.id] || !!contactee[m], relanceLe: relance(c), motif: '' };
      if (desinscrit(c) || stop[m]) { e.motif = 'désinscrit'; res.retires.push(e); return; }
      if (e.relanceLe !== undefined) { pris[m] = true; res.envoyes.push(e); return; }
      if (!m || clos[m] || relancee[m] !== undefined || pris[m]) return;
      if (STATUTS_CLOS.indexOf(c.statut) >= 0 || c.a_retirer || rempli[c.id] || plusDeTroisAns(c.dernier_contact_le, aujourdhui)) return;
      pris[m] = true;
      var b = decrireBien(c.bien_reference, c.ville);
      if (!portail(c.source_portail)) { e.motif = 'portail non reconnu'; res.signales.push(e); }
      else if (b.cas === 'a_verifier') { e.motif = b.motif; res.signales.push(e); }
      else res.aEnvoyer.push(e);
    });
    return res;
  }

  function blocs(liste, taille) {
    var t = Math.min(taille || TAILLE_BLOC, TAILLE_BLOC), sortie = [];
    for (var i = 0; i < liste.length; i += t) sortie.push(liste.slice(i, i + t));
    return sortie;
  }

  // Texte à montrer avant de préparer un mail pour quelqu'un à qui l'on a déjà écrit, sinon ''.
  function avertissement(entree, formatDate) {
    if (entree.relanceLe !== undefined) {
      return 'Déjà relancé' + (entree.relanceLe ? ' le ' + formatDate(entree.relanceLe) : '') + '. Lui écrire une nouvelle fois ?';
    }
    return entree.dejaContacte ? 'Déjà contacté. Vérifiez qu’un premier mail n’est pas déjà parti avant d’en envoyer un autre.' : '';
  }

  var api = {
    TAILLE_BLOC: TAILLE_BLOC, composer: composer, decrireBien: decrireBien, selectionner: selectionner,
    blocs: blocs, avertissement: avertissement
  };
  root.RelanceMail = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
