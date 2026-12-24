/* Questions du formulaire acquéreur : UNE seule liste, utilisée par
 *   - la page remplie par l'acquéreur (formulaire.html),
 *   - le serveur qui contrôle les réponses (api/formulaire.js),
 *   - la fiche de l'agent qui les affiche (acquereurs-ecran.js).
 * Aucune donnée personnelle ici.
 */
(function (root) {
  'use strict';

  var OUI_NON = ['Oui', 'Non'];
  var ORGANISMES = ['Crédit Agricole', 'BNP Paribas', 'Société Générale', 'LCL', 'Caisse d’Épargne', 'Banque Populaire',
    'Crédit Mutuel', 'CIC', 'La Banque Postale', 'BoursoBank', 'CAFPI', 'Meilleurtaux', 'Pretto', 'Autre'];
  var TYPES_BIEN = ['Maison', 'Appartement', 'Terrain', 'Immeuble', 'Local ou commerce', 'Parking ou garage'];

  function estProprietaire(r) { return r.proprietaire === 'Oui'; }
  function chercheAppartement(r) { return Array.isArray(r.type) && r.type.indexOf('Appartement') !== -1; }

  // type : single | multi | text | area | email | tel | date | montant
  // si    : la question n'est posée (et sa réponse gardée) que si la fonction renvoie vrai
  // autre : l'option qui ouvre un champ libre, enregistré sous « <id>_autre »
  // court : libellé affiché sur la fiche de l'agent
  // exclusifs : paires de choix qui ne peuvent pas être cochés ensemble
  var ETAPES = [
    { id: 'contact', titre: 'Vos coordonnées', sous: 'Pour pouvoir vous répondre.', questions: [
      { id: 'prenom', type: 'text', court: 'Prénom', label: 'Prénom', max: 100, remplir: 'given-name' },
      { id: 'nom', type: 'text', court: 'Nom', label: 'Nom', max: 100, remplir: 'family-name' },
      { id: 'telephone', type: 'tel', court: 'Téléphone', label: 'Téléphone', obligatoire: true, max: 30, remplir: 'tel', exemple: '06 00 00 00 00' },
      { id: 'email', type: 'email', court: 'E-mail', label: 'E-mail', obligatoire: true, max: 320, remplir: 'email' }
    ] },
    { id: 'projet', titre: 'Votre projet d’achat', sous: 'Cochez ce qui vous correspond.', questions: [
      { id: 'etude', type: 'single', court: 'Étude de financement', label: 'Avez-vous déjà réalisé une étude de financement ?', options: OUI_NON },
      { id: 'etude_organismes', type: 'multi', court: 'Auprès de', label: 'Auprès de quel(s) organisme(s) ?', aide: 'Plusieurs réponses possibles.',
        options: ORGANISMES, autre: 'Autre', autreAide: 'Nom de l’organisme', si: function (r) { return r.etude === 'Oui'; } },
      { id: 'projet', type: 'single', court: 'Projet', label: 'Quel est votre projet immobilier ?', options: ['Résidence principale', 'Résidence secondaire', 'Investisseur', 'Promoteur'] },
      { id: 'debut_recherches', type: 'date', court: 'Recherche depuis le', label: 'Début de vos recherches' },
      { id: 'secteurs', type: 'area', court: 'Secteurs', label: 'Secteur(s) de vos recherches', exemple: 'Villes, quartiers ou rues', max: 500 },
      { id: 'type', type: 'multi', court: 'Cherche', label: 'Type de bien recherché', aide: 'Plusieurs réponses possibles.', options: TYPES_BIEN },
      { id: 'etage', type: 'multi', court: 'Étage', label: 'Étage souhaité', aide: 'Plusieurs réponses possibles.', si: chercheAppartement,
        options: ['Rez-de-chaussée', '1er ou 2e', '3e à 5e', '6e et plus', 'Dernier étage', 'Peu importe'] },
      { id: 'surface', type: 'single', court: 'Surface habitable', label: 'Surface habitable',
        options: ['Moins de 40 m²', '40 à 59 m²', '60 à 79 m²', '80 à 99 m²', '100 à 129 m²', '130 à 159 m²', '160 m² et plus', 'Peu importe'] },
      { id: 'pieces', type: 'single', court: 'Pièces', label: 'Nombre de pièces', options: ['1', '2', '3', '4', '5', '6 et plus', 'Peu importe'] },
      { id: 'chambres', type: 'single', court: 'Chambres minimum', label: 'Chambres minimum', options: ['1', '2', '3', '4', '5 et plus', 'Peu importe'] },
      { id: 'terrain', type: 'single', court: 'Terrain', label: 'Surface de terrain',
        options: ['Pas besoin de terrain', 'Moins de 200 m²', '200 à 499 m²', '500 à 999 m²', '1 000 m² et plus', 'Peu importe'] },
      { id: 'budget', type: 'montant', court: 'Budget', label: 'Quel est votre budget ?', aide: 'En euros.', exemple: 'Ex. 250 000', max: 20 }
    ] },
    { id: 'situation', titre: 'Votre situation', sous: 'Deux réponses nécessaires.', questions: [
      { id: 'proprietaire', type: 'single', court: 'Propriétaire', label: 'Êtes-vous propriétaire ?', options: OUI_NON, obligatoire: true },
      { id: 'depend_vente', type: 'single', court: 'Doit vendre pour acheter', label: 'Devez-vous vendre un bien pour pouvoir acheter ?', options: OUI_NON, obligatoire: true }
    ] },
    // Dernière étape, seulement pour les propriétaires.
    { id: 'monbien', titre: 'Votre bien', sous: 'Quelques cases sur le logement dont vous êtes propriétaire.', si: estProprietaire, questions: [
      { id: 'bien_type', type: 'single', court: 'Type', label: 'De quel type de bien êtes-vous propriétaire ?', options: ['Appartement', 'Maison', 'Terrain', 'Immeuble', 'Local ou commerce', 'Autre'] },
      { id: 'bien_annee', type: 'single', court: 'Construction', label: 'Année de construction',
        options: ['1850 à 1913', '1914 à 1947', '1948 à 1969', '1970 à 1980', '1981 à 1991', '1992 à 2000', '2001 à 2005', '2006 à 2011', 'Après 2011', 'Je ne sais pas'] },
      { id: 'bien_adresse', type: 'text', court: 'Adresse', label: 'Adresse du bien', exemple: 'Numéro, rue, code postal, ville', max: 200, remplir: 'street-address' },
      { id: 'bien_surface', type: 'single', court: 'Surface', label: 'Surface habitable', options: ['Moins de 30 m²', '30 à 49 m²', '50 à 69 m²', '70 à 89 m²', '90 à 119 m²', '120 à 159 m²', '160 m² et plus', 'Je ne sais pas'] },
      { id: 'bien_pieces', type: 'single', court: 'Pièces', label: 'Nombre de pièces', options: ['1', '2', '3', '4', '5', '6 et plus'] },
      { id: 'bien_chambres', type: 'single', court: 'Chambres', label: 'Nombre de chambres', options: ['0', '1', '2', '3', '4', '5 et plus'] },
      { id: 'bien_dpe', type: 'single', court: 'DPE', label: 'Classe énergie (DPE)', options: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'Je ne sais pas'] },
      { id: 'bien_atouts', type: 'multi', court: 'Caractéristiques', label: 'Caractéristiques techniques', aide: 'Cochez tout ce qui s’applique.',
        options: ['Ascenseur', 'Rez-de-jardin', 'Cave', 'Grenier ou combles', 'Sous-sol', 'Garage', 'Place de parking', 'Dépendance', 'Piscine',
          'Cuisine équipée', 'Cuisine ouverte', 'Suite parentale', 'Dressing', 'Bureau', 'Buanderie', 'Deux salles d’eau ou plus', 'WC séparés', 'Cheminée ou poêle', 'Double vitrage',
          'Volets électriques', 'Climatisation', 'Pompe à chaleur', 'Chauffage au gaz', 'Chauffage électrique', 'Chauffage collectif', 'Panneaux solaires', 'Fibre', 'Alarme ou digicode', 'Gardien'] },
      { id: 'bien_exterieur', type: 'multi', court: 'Extérieur', label: 'Surface du terrain ou terrasse / balcon',
        options: ['Balcon', 'Terrasse de moins de 10 m²', 'Terrasse de 10 m² et plus', 'Terrain de moins de 200 m²', 'Terrain de 200 à 500 m²', 'Terrain de plus de 500 m²', 'Aucun'] },
      { id: 'bien_environnement', type: 'multi', court: 'Environnement', label: 'Environnement immédiat', aide: 'Plusieurs réponses possibles.',
        exclusifs: [['Très lumineux', 'Peu lumineux'], ['Mitoyen', 'Non mitoyen'], ['Sans vis-à-vis', 'Avec vis-à-vis']],
        options: ['Vue dégagée', 'Très lumineux', 'Peu lumineux', 'Beaux volumes', 'Calme', 'Mitoyen', 'Non mitoyen', 'Sans vis-à-vis', 'Avec vis-à-vis', 'Nuisances sonores', 'Autres nuisances'] },
      { id: 'estimation', type: 'single', court: 'Estimation', label: 'Souhaitez-vous faire estimer votre bien par nos soins ?', options: ['Oui', 'Pourquoi pas'] }
    ] }
  ];

  // Posée une seule fois, tout à la fin : après la dernière question de la dernière étape, propriétaire ou non.
  var COMMENTAIRE = { id: 'commentaire', type: 'area', court: 'Son commentaire', label: 'Un commentaire à ajouter ?', exemple: 'Facultatif', max: 1000 };

  // Questions retirées du formulaire : elles restent lisibles sur la fiche pour les réponses déjà enregistrées.
  var ANCIENNES = {
    statut: 'Recherche', premier: 'Premier achat', agences: 'Autre agence', visites: 'A déjà visité', nbvis: 'Nombre de visites',
    pourquoi: 'Pourquoi pas d’achat', offre: 'Offre déjà faite', issue: 'Suite de l’offre', ville: 'Habite à', vente: 'Son logement',
    situation: 'Situation', preavis: 'Peut quitter son logement', achatloue: 'Achèterait son logement loué', motifs: 'Motivations',
    atouts: 'Ce qui compte', etat: 'Travaux', fin: 'Financement', apport: 'Apport', delai: 'Acheter', attrait: 'Attiré par',
    question: 'Question sur le bien', libre: 'Un mot sur son projet', freq: 'Rythme souhaité', canal: 'Moyen préféré',
    moment: 'Pour l’appeler', avant_premiere: 'Avant-première'
  };

  function texteConsentement(nomAgent) {
    return 'J’accepte de recevoir des e-mails de ' + nomAgent + ' au sujet de mon projet immobilier.';
  }

  function etapesVisibles(r, ctx) {
    return ETAPES.filter(function (e) { return !e.si || e.si(r, ctx); });
  }
  function questionsVisibles(etape, r, ctx) {
    var liste = etape.questions.filter(function (q) { return !q.si || q.si(r, ctx); });
    var derniere = (etape.id === 'situation' && r.proprietaire === 'Non') || (etape.id === 'monbien' && estProprietaire(r));
    return derniere ? liste.concat(COMMENTAIRE) : liste;
  }

  var CONTROLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩]/g;
  function nettoyer(v, max, multiligne) {
    if (typeof v !== 'string') return '';
    var s = v.slice(0, max * 4).replace(CONTROLE, '');
    s = multiligne ? s.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
    return s.trim().slice(0, max);
  }
  function emailValide(v) {
    return v.length <= 320 && /^[^\s@<>"',;:()\[\]\\]+@[^\s@<>"',;:()\[\]\\]+\.[A-Za-z]{2,}$/.test(v);
  }
  function telValide(v) {
    var n = v.replace(/[\s.\-()\/]/g, '');
    return /^\+?[0-9]{9,15}$/.test(n);
  }
  var MESSAGES = {
    proprietaire: 'Dites-nous si vous êtes propriétaire.',
    depend_vente: 'Dites-nous si vous devez vendre un bien pour acheter.',
    email: 'Indiquez une adresse e-mail valide.',
    telephone: 'Indiquez un numéro de téléphone valide.',
    debut_recherches: 'Vérifiez la date de début de vos recherches.',
    budget: 'Indiquez votre budget en euros, en chiffres (exemple : 250 000).'
  };

  function vide(v) { return v == null || (typeof v === 'string' && !v.trim()); }

  // « 2026-09-01 » si la date existe, entre 2015 et dans deux ans ; sinon null.
  function lireDate(v) {
    var m = typeof v === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return null;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    return +m[1] >= 2015 && +m[1] <= new Date().getUTCFullYear() + 2 ? v : null;
  }
  // « 250 000 € » -> 250000 ; entier entre 1 000 et 100 000 000, sinon null.
  function lireMontant(v) {
    var t = typeof v === 'number' ? String(v) : typeof v === 'string' && v.length <= 40 ? v.replace(/[\s€]/g, '') : '';
    if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');   // « 250.000 »
    if (!/^\d{1,9}$/.test(t)) return null;
    var n = Number(t);
    return n >= 1000 && n <= 100000000 ? n : null;
  }
  function euros(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0€'; }
  // Numéro français écrit par paires (« 06 12 34 56 78 »), aussi pour un +33 ; tout autre numéro reste tel que saisi.
  function telPaires(v) {
    if (typeof v !== 'string') return '';
    var n = v.replace(/[\s.\-()]/g, '').replace(/^(\+33|0033)0?/, '0');
    return /^0\d{9}$/.test(n) ? n.match(/\d\d/g).join(' ') : v;
  }

  function dateFrancaise(v) { return v.split('-').reverse().join('/'); }

  // Message d'erreur d'une question obligatoire ou mal remplie, ou null.
  function erreurQuestion(q, r) {
    var v = r[q.id];
    if (q.type === 'email') return emailValide(nettoyer(v, q.max, false)) ? null : MESSAGES.email;
    if (q.type === 'tel') return telValide(nettoyer(v, q.max, false)) ? null : MESSAGES.telephone;
    if (q.type === 'date') return vide(v) || lireDate(v) ? null : MESSAGES[q.id];
    if (q.type === 'montant') return vide(v) || lireMontant(v) !== null ? null : MESSAGES[q.id];
    if (q.obligatoire && (!v || (q.options && q.options.indexOf(v) === -1))) return MESSAGES[q.id] || 'Cette réponse est nécessaire.';
    var paire = Array.isArray(v) && (q.exclusifs || []).filter(function (p) { return v.indexOf(p[0]) !== -1 && v.indexOf(p[1]) !== -1; })[0];
    if (paire) return 'Choisissez « ' + paire[0] + ' » ou « ' + paire[1] + ' », pas les deux.';
    return null;
  }

  // Contrôle complet. Ne garde QUE les questions connues et visibles, avec des valeurs autorisées.
  // Renvoie { reponses } ou { erreur, champ }.
  function valider(brut, ctx) {
    var r = brut && typeof brut === 'object' && !Array.isArray(brut) ? brut : {};
    var propre = {};
    var etapes = ETAPES;
    for (var i = 0; i < etapes.length; i++) {
      var e = etapes[i];
      if (e.si && !e.si(propre, ctx)) continue;
      for (var j = 0; j < e.questions.length; j++) {
        var q = e.questions[j];
        if (q.si && !q.si(propre, ctx)) continue;
        var v = Object.prototype.hasOwnProperty.call(r, q.id) ? r[q.id] : undefined;
        var err = erreurQuestion(q, r);
        if (err) return { erreur: err, champ: q.id };
        if (q.type === 'single') {
          if (typeof v === 'string' && q.options.indexOf(v) !== -1) propre[q.id] = v;
        } else if (q.type === 'multi') {
          if (Array.isArray(v)) {
            var choix = q.options.filter(function (o) { return v.indexOf(o) !== -1; });
            if (choix.length) propre[q.id] = choix;
          }
        } else if (q.type === 'date') {
          if (!vide(v)) propre[q.id] = v;
        } else if (q.type === 'montant') {
          if (!vide(v)) propre[q.id] = lireMontant(v);
        } else {
          var t = nettoyer(v, q.max, q.type === 'area');
          if (t) propre[q.id] = t;
        }
        if (q.autre) {
          var coche = q.type === 'multi' ? (propre[q.id] || []).indexOf(q.autre) !== -1 : propre[q.id] === q.autre;
          var a = coche ? nettoyer(r[q.id + '_autre'], 300, !!q.autreLong) : '';
          if (a) propre[q.id + '_autre'] = a;
        }
      }
    }
    var note = nettoyer(r[COMMENTAIRE.id], COMMENTAIRE.max, true);
    if (note) propre[COMMENTAIRE.id] = note;
    return { reponses: propre };
  }

  // Pour la fiche de l'agent : [{ titre, lignes: [[libellé, valeur]] }], étapes sans réponse omises.
  // Les valeurs sont affichées telles qu'enregistrées : une ancienne réponse (budget en tranche, etc.) reste lisible.
  function resumer(reponses) {
    var r = reponses && typeof reponses === 'object' ? reponses : {};
    var sortie = [], vues = {};
    function ligne(lignes, id, court, type) {
      var v = r[id];
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) return;
      var t = v === true ? 'Oui' : Array.isArray(v) ? v.map(String).join(', ') : String(v);
      if (type === 'montant' && typeof v === 'number') t = euros(v);
      if (type === 'date' && lireDate(v)) t = dateFrancaise(v);
      if (r[id + '_autre']) t += ' : ' + String(r[id + '_autre']);
      lignes.push([court, t]);
    }
    ETAPES.forEach(function (e) {
      var lignes = [];
      e.questions.forEach(function (q) { vues[q.id] = true; ligne(lignes, q.id, q.court, q.type); });
      if (lignes.length) sortie.push({ titre: e.titre, lignes: lignes });
    });
    var note = [];
    ligne(note, COMMENTAIRE.id, COMMENTAIRE.court);
    if (note.length) sortie.push({ titre: 'Commentaire', lignes: note });
    var anciennes = [];
    Object.keys(ANCIENNES).forEach(function (id) { if (!vues[id]) ligne(anciennes, id, ANCIENNES[id]); });
    if (anciennes.length) sortie.push({ titre: 'Anciennes réponses', lignes: anciennes });
    return sortie;
  }

  function demandeEstimation(r) { return !!r && (r.estimation === 'Oui' || r.estimation === 'Pourquoi pas'); }

  var api = {
    ETAPES: ETAPES, texteConsentement: texteConsentement,
    etapesVisibles: etapesVisibles, questionsVisibles: questionsVisibles, erreurQuestion: erreurQuestion,
    valider: valider, resumer: resumer, demandeEstimation: demandeEstimation, emailValide: emailValide, nettoyer: nettoyer, euros: euros, telPaires: telPaires
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FormulaireQuestions = api;
})(typeof window !== 'undefined' ? window : globalThis);
