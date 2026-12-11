/* Questions du formulaire acquéreur : UNE seule liste, utilisée par
 *   - la page remplie par l'acquéreur (formulaire.html),
 *   - le serveur qui contrôle les réponses (api/formulaire.js),
 *   - la fiche de l'agent qui les affiche (acquereurs-ecran.js).
 * Aucune donnée personnelle ici.
 */
(function (root) {
  'use strict';

  var OUI_NON = ['Oui', 'Non'];
  var ETUDE = {
    actif: 'Oui, activement', calme: 'Oui, mais sans urgence', trouve: 'J’ai déjà trouvé', pause: 'Je mets ma recherche en pause',
    noTalk: 'Je préfère ne pas en parler', locataire: 'Locataire', travaux: 'État du bien', appel: 'Appel téléphonique'
  };
  var BUDGETS = ['Moins de 200 000 €', '200 à 250 000 €', '250 à 300 000 €', '300 à 350 000 €', '350 à 400 000 €',
    '400 à 500 000 €', 'Plus de 500 000 €', 'Je ne sais pas encore'];

  function estProprietaire(r) { return r.proprietaire === 'Oui'; }
  function aVisite(r) { return r.visites === 'Oui'; }

  // type : single | multi | text | area | check | email | tel
  // si    : la question n'est posée (et sa réponse gardée) que si la fonction renvoie vrai
  // autre : l'option qui ouvre un champ libre, enregistré sous « <id>_autre »
  // court : libellé affiché sur la fiche de l'agent
  var ETAPES = [
    { id: 'ou', titre: 'Où en êtes-vous ?', sous: 'Quelques clics pour faire connaissance.', icone: 'compass', questions: [
      { id: 'statut', type: 'single', court: 'Recherche', label: 'Êtes-vous toujours à la recherche d’un bien ?',
        options: [ETUDE.actif, ETUDE.calme, ETUDE.trouve, ETUDE.pause] },
      { id: 'premier', type: 'single', court: 'Premier achat', label: 'S’agit-il de votre premier achat ?', options: OUI_NON },
      { id: 'agences', type: 'single', court: 'Autre agence', label: 'Êtes-vous déjà suivi par une autre agence ?',
        options: ['Non, vous êtes le premier', 'Oui, une autre agence', 'Oui, plusieurs agences'] },
      { id: 'visites', type: 'single', court: 'A déjà visité', label: 'Avez-vous déjà visité d’autres biens ?', options: ['Oui', 'Non, c’est le début'] },
      { id: 'nbvis', type: 'single', court: 'Nombre de visites', label: 'Combien environ ?', options: ['1 ou 2', '3 à 5', '6 à 10', 'Plus de 10'], si: aVisite },
      { id: 'pourquoi', type: 'multi', court: 'Pourquoi pas d’achat', label: 'Pourquoi ne vous êtes-vous pas positionné ?', aide: 'Plusieurs réponses possibles.',
        options: ['Trop cher', 'Pas le bon quartier', 'Travaux trop importants', 'Trop petit ou trop grand', 'Pas de coup de cœur', 'Vendu avant ma décision', 'Financement pas prêt', 'Autre'],
        autre: 'Autre', autreAide: 'Dites-moi ce qui n’allait pas', si: aVisite },
      { id: 'offre', type: 'single', court: 'Offre déjà faite', label: 'Avez-vous déjà fait une offre d’achat ?', options: OUI_NON, si: aVisite },
      { id: 'issue', type: 'single', court: 'Suite de l’offre', label: 'Qu’est-il arrivé à votre offre ?',
        options: ['Elle est en cours', 'Refusée par le vendeur', 'Un autre acquéreur a été retenu', 'Mon financement n’a pas suivi', 'J’ai renoncé', 'Autre'],
        autre: 'Autre', autreAide: 'Racontez-moi en quelques mots', si: function (r) { return aVisite(r) && r.offre === 'Oui'; } }
    ] },
    { id: 'projet', titre: 'Vous et votre projet', sous: 'Pour comprendre ce qui vous motive.', icone: 'home', questions: [
      { id: 'ville', type: 'text', court: 'Habite à', label: 'Dans quelle ville habitez-vous actuellement ?', exemple: 'Ville', max: 100 },
      { id: 'proprietaire', type: 'single', court: 'Propriétaire', label: 'Êtes-vous propriétaire ?', options: OUI_NON, obligatoire: true },
      { id: 'depend_vente', type: 'single', court: 'Achat lié à une vente', label: 'Votre achat dépend-il de la vente d’un bien ?', options: OUI_NON, obligatoire: true },
      { id: 'vente', type: 'single', court: 'Son logement', label: 'Votre logement actuel', si: estProprietaire,
        options: ['À vendre pour financer mon achat', 'À vendre après mon achat (crédit relais)', 'Déjà en vente avec une autre agence', 'Je le garde (location, résidence secondaire)', 'Je n’ai pas encore décidé'] },
      { id: 'situation', type: 'single', court: 'Situation', label: 'Vous êtes actuellement…', si: function (r) { return r.proprietaire === 'Non'; },
        options: [ETUDE.locataire, 'Hébergé gratuitement (famille, amis)', 'Autre situation'] },
      { id: 'preavis', type: 'single', court: 'Peut quitter son logement', label: 'Quand pouvez-vous quitter votre logement ?',
        options: ['Sans contrainte particulière', 'Préavis d’1 mois', 'Préavis de 3 mois', 'Fin de bail dans l’année', 'Je ne sais pas'],
        si: function (r) { return r.proprietaire === 'Non' && r.situation === ETUDE.locataire; } },
      { id: 'achatloue', type: 'single', court: 'Achèterait son logement loué', label: 'Seriez-vous intéressé pour acheter le logement que vous louez, s’il était à vendre ?',
        options: ['Oui', 'Peut-être', 'Non'], si: function (r) { return r.proprietaire === 'Non' && r.situation === ETUDE.locataire; } },
      { id: 'projet', type: 'single', court: 'Projet', label: 'Quel est votre projet ?', options: ['Résidence principale', 'Investissement locatif', 'Résidence secondaire', 'Autre projet'] },
      { id: 'motifs', type: 'multi', court: 'Motivations', label: 'Qu’est-ce qui motive ce projet ?', aide: 'Plusieurs réponses possibles.',
        options: ['Plus d’espace', 'Me rapprocher du travail ou des écoles', 'Devenir propriétaire', 'Changer de cadre de vie', 'Investir', 'Préparer la retraite', 'Autre raison'],
        autre: 'Autre raison', autreAide: 'Écrivez ce que vous voulez, je vous lis.', autreLong: true }
    ] },
    { id: 'ideal', titre: 'Le bien idéal', sous: 'Cochez ce qui vous parle, ajoutez ce que vous voulez.', icone: 'search', questions: [
      { id: 'type', type: 'multi', court: 'Cherche', label: 'Quel type de bien cherchez-vous ?', options: ['Maison', 'Appartement', 'Terrain', 'Immeuble de rapport', 'Local ou commerce'] },
      { id: 'pieces', type: 'single', court: 'Pièces', label: 'Combien de pièces ?', options: ['1', '2', '3', '4', '5 et plus', 'Peu importe'] },
      { id: 'surface', type: 'single', court: 'Surface minimale', label: 'Surface minimale souhaitée', options: ['40 m²', '60 m²', '80 m²', '100 m²', '130 m²', 'Peu importe', 'Autre'],
        autre: 'Autre', autreAide: 'Votre surface minimale, en m²' },
      { id: 'atouts', type: 'multi', court: 'Ce qui compte', label: 'Ce qui compte le plus pour vous', aide: 'Plusieurs réponses possibles.',
        options: ['Jardin', 'Balcon ou terrasse', 'Parking ou garage', 'Cave', 'Ascenseur', 'Calme', 'Luminosité', 'Volumes', ETUDE.travaux, 'Quartier', 'Proche des transports', 'Proche des écoles', 'Autre'],
        autre: 'Autre', autreAide: 'Ce qui compte pour vous et qui n’est pas dans la liste' },
      { id: 'etat', type: 'single', court: 'Travaux', label: 'Côté travaux, vous êtes plutôt…', options: ['Prêt à habiter', 'Petits travaux (rafraîchissement)', 'Travaux importants acceptés', 'Peu importe'],
        si: function (r) { return Array.isArray(r.atouts) && r.atouts.indexOf(ETUDE.travaux) !== -1; } },
      { id: 'secteurs', type: 'area', court: 'Secteurs', label: 'Où cherchez-vous ?', aide: 'Écrivez autant de villes, de quartiers ou de rues que vous voulez.', exemple: 'Ex. une ville, un quartier près de la gare, une rue…', max: 500 }
    ] },
    { id: 'budget', titre: 'Budget et calendrier', sous: 'Pour ne vous proposer que des biens réalistes.', icone: 'pin', questions: [
      { id: 'budget', type: 'single', court: 'Budget', label: 'Votre budget', options: BUDGETS },
      { id: 'fin', type: 'single', court: 'Financement', label: 'Où en est votre financement ?',
        options: ['Achat comptant', 'Accord de principe de ma banque', 'Simulation faite, pas encore d’accord', 'Pas encore de simulation', 'J’aimerais être accompagné pour ça', ETUDE.noTalk] },
      { id: 'apport', type: 'single', court: 'Apport', label: 'Votre apport personnel', options: ['Aucun', 'Moins de 10 %', '10 à 20 %', 'Plus de 20 %', ETUDE.noTalk] },
      { id: 'delai', type: 'single', court: 'Acheter', label: 'Quand souhaitez-vous acheter ?', options: ['Dès que possible', 'Dans les 3 mois', 'Dans 3 à 6 mois', 'Dans 6 à 12 mois', 'Plus tard, je me renseigne'] }
    ] },
    { id: 'contact', titre: 'Pour rester en contact', sous: 'Presque fini !', icone: 'chat', questions: [
      { id: 'attrait', type: 'multi', court: 'Attiré par', label: 'Qu’est-ce qui vous a attiré dans ce bien ?', options: ['Le prix', 'Le quartier', 'La surface', 'Les photos', 'L’extérieur', 'Autre chose'],
        si: function (r, ctx) { return !(ctx && ctx.aMessage); } },
      { id: 'question', type: 'area', court: 'Question sur le bien', label: 'Une question sur ce bien ?', exemple: 'Facultatif', max: 1000, si: function (r, ctx) { return !(ctx && ctx.aMessage); } },
      { id: 'libre', type: 'area', court: 'Un mot sur son projet', label: 'Un dernier mot sur votre projet idéal ?', exemple: 'Par exemple : un 4 pièces calme avec balcon, proche du RER.', max: 1000 },
      { id: 'prenom', type: 'text', court: 'Prénom', label: 'Prénom', max: 100, remplir: 'given-name', coordonnee: true },
      { id: 'nom', type: 'text', court: 'Nom', label: 'Nom', max: 100, remplir: 'family-name', coordonnee: true },
      { id: 'email', type: 'email', court: 'E-mail', label: 'E-mail', obligatoire: true, max: 320, remplir: 'email', coordonnee: true },
      { id: 'telephone', type: 'tel', court: 'Téléphone', label: 'Téléphone', obligatoire: true, max: 30, remplir: 'tel', exemple: '06 00 00 00 00', coordonnee: true },
      { id: 'freq', type: 'single', court: 'Rythme souhaité', label: 'À quel rythme voulez-vous recevoir des biens ?', options: ['Dès qu’un bien correspond', 'Une fois par semaine', 'Deux fois par mois', 'Une fois par mois'] },
      { id: 'canal', type: 'multi', court: 'Moyen préféré', label: 'Par quel moyen ?', options: ['Email', 'SMS', 'WhatsApp', ETUDE.appel] },
      { id: 'moment', type: 'multi', court: 'Pour l’appeler', label: 'Meilleur moment pour vous appeler', options: ['Matin', 'Midi', 'Fin de journée', 'Week-end'],
        si: function (r) { return Array.isArray(r.canal) && r.canal.indexOf(ETUDE.appel) !== -1; } },
      { id: 'avant_premiere', type: 'check', court: 'Avant-première', label: 'Je veux accéder en avant-première aux biens qui correspondent, avant leur mise en ligne sur les portails', aide: 'Facultatif.' }
    ] },
    // Dernière étape, seulement pour les propriétaires.
    { id: 'monbien', titre: 'Votre bien', sous: 'Quelques cases sur le logement dont vous êtes propriétaire.', icone: 'home', si: estProprietaire, questions: [
      { id: 'bien_type', type: 'single', court: 'Type', label: 'Type de bien', options: ['Appartement', 'Maison', 'Terrain', 'Immeuble', 'Local ou commerce', 'Autre'] },
      { id: 'bien_annee', type: 'single', court: 'Construction', label: 'Année de construction', options: ['Avant 1949', '1949 à 1974', '1975 à 1989', '1990 à 2005', '2006 à 2012', '2013 ou après', 'Je ne sais pas'] },
      { id: 'bien_adresse', type: 'text', court: 'Adresse', label: 'Adresse du bien', exemple: 'Numéro, rue, code postal, ville', max: 200, remplir: 'street-address' },
      { id: 'bien_surface', type: 'single', court: 'Surface', label: 'Surface habitable', options: ['Moins de 30 m²', '30 à 49 m²', '50 à 69 m²', '70 à 89 m²', '90 à 119 m²', '120 à 159 m²', '160 m² et plus', 'Je ne sais pas'] },
      { id: 'bien_pieces', type: 'single', court: 'Pièces', label: 'Nombre de pièces', options: ['1', '2', '3', '4', '5', '6 et plus'] },
      { id: 'bien_chambres', type: 'single', court: 'Chambres', label: 'Nombre de chambres', options: ['0', '1', '2', '3', '4', '5 et plus'] },
      { id: 'bien_atouts', type: 'multi', court: 'Caractéristiques', label: 'Caractéristiques', aide: 'Cochez tout ce qui s’applique.',
        options: ['Ascenseur', 'Cave', 'Parking', 'Garage', 'Cuisine équipée', 'Double vitrage', 'Dernier étage', 'Climatisation', 'Cheminée', 'Piscine'] },
      { id: 'bien_exterieur', type: 'multi', court: 'Extérieur', label: 'Terrain ou terrasse',
        options: ['Balcon', 'Terrasse de moins de 10 m²', 'Terrasse de 10 m² et plus', 'Terrain de moins de 200 m²', 'Terrain de 200 à 500 m²', 'Terrain de plus de 500 m²', 'Aucun'] },
      { id: 'bien_environnement', type: 'multi', court: 'Environnement', label: 'Environnement',
        options: ['Calme', 'Rue passante', 'Vue dégagée', 'Vis-à-vis', 'Proche des transports', 'Proche des commerces', 'Proche des écoles'] },
      { id: 'estimation', type: 'single', court: 'Estimation', label: 'Souhaitez-vous faire estimer votre bien par nos soins ?', options: ['Oui', 'Pourquoi pas'] }
    ] }
  ];

  var CONSEILS_PREMIER_ACHAT = {
    titre: 'Premier achat : trois repères',
    points: ['Frais de notaire : comptez environ 7 à 8 % du prix dans l’ancien, en plus du prix du bien.',
      'Gardez une marge dans votre budget pour les à-côtés : déménagement, équipement, petits travaux.',
      'Fixer votre budget avant de visiter permet de savoir quels biens vous sont vraiment accessibles.'],
    note: 'Je vous en dis plus quand vous voulez, sans engagement.'
  };

  function texteConsentement(nomAgent) {
    return 'J’accepte de recevoir des e-mails de ' + nomAgent + ' au sujet de mon projet immobilier.';
  }

  function etapesVisibles(r, ctx) {
    return ETAPES.filter(function (e) { return !e.si || e.si(r, ctx); });
  }
  function questionsVisibles(etape, r, ctx) {
    return etape.questions.filter(function (q) { return !q.si || q.si(r, ctx); });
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
    depend_vente: 'Dites-nous si votre achat dépend de la vente d’un bien.',
    email: 'Indiquez une adresse e-mail valide.',
    telephone: 'Indiquez un numéro de téléphone valide.'
  };

  // Message d'erreur d'une question obligatoire ou mal remplie, ou null.
  function erreurQuestion(q, r) {
    var v = r[q.id];
    if (q.type === 'email') return emailValide(nettoyer(v, q.max, false)) ? null : MESSAGES.email;
    if (q.type === 'tel') return telValide(nettoyer(v, q.max, false)) ? null : MESSAGES.telephone;
    if (q.obligatoire && (!v || (q.options && q.options.indexOf(v) === -1))) return MESSAGES[q.id] || 'Cette réponse est nécessaire.';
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
        } else if (q.type === 'check') {
          if (v === true) propre[q.id] = true;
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
    return { reponses: propre };
  }

  // Pour la fiche de l'agent : [{ titre, lignes: [[libellé, valeur]] }], étapes sans réponse omises.
  function resumer(reponses) {
    var r = reponses && typeof reponses === 'object' ? reponses : {};
    var sortie = [];
    ETAPES.forEach(function (e) {
      var lignes = [];
      e.questions.forEach(function (q) {
        var v = r[q.id];
        if (v == null || v === '' || (Array.isArray(v) && !v.length)) return;
        var t = v === true ? 'Oui' : Array.isArray(v) ? v.map(String).join(', ') : String(v);
        if (r[q.id + '_autre']) t += ' : ' + String(r[q.id + '_autre']);
        lignes.push([q.court, t]);
      });
      if (lignes.length) sortie.push({ titre: e.titre, lignes: lignes });
    });
    return sortie;
  }

  function demandeEstimation(r) { return !!r && (r.estimation === 'Oui' || r.estimation === 'Pourquoi pas'); }

  var api = {
    ETAPES: ETAPES, CONSEILS_PREMIER_ACHAT: CONSEILS_PREMIER_ACHAT, texteConsentement: texteConsentement,
    etapesVisibles: etapesVisibles, questionsVisibles: questionsVisibles, erreurQuestion: erreurQuestion,
    valider: valider, resumer: resumer, demandeEstimation: demandeEstimation, emailValide: emailValide, nettoyer: nettoyer
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FormulaireQuestions = api;
})(typeof window !== 'undefined' ? window : globalThis);
