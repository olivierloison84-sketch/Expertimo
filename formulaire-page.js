/* Page du formulaire acquéreur (formulaire.html).
 * Tout est construit avec createElement / textContent : aucune donnée n'est interprétée comme du HTML.
 * Le jeton est lu après « # » dans l'adresse et envoyé au serveur dans le corps de la requête, jamais dans une adresse.
 * Rien n'est gardé dans le navigateur (ni stockage, ni cookie), aucune mesure d'audience.
 */
(function () {
  'use strict';
  var Q = window.FormulaireQuestions;
  var doc = document;
  var racine = doc.getElementById('racine');
  var jeton = (window.location.hash || '').replace(/^#/, '');
  var PORTAILS = { seloger: 'SeLoger', leboncoin: 'Leboncoin', bienici: "Bien'ici", figaro: 'Figaro Immo', avendrealouer: 'AVendreALouer' };

  var donnees = null, reponses = {}, ctx = {}, indice = 0, accord = false, erreur = '', envoi = false;

  function el(tag, classe, texte) {
    var e = doc.createElement(tag);
    if (classe) e.className = classe;
    if (texte != null) e.textContent = texte;
    return e;
  }
  function ajouter(parent) {
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]);
    return parent;
  }
  function vider(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function nomAgent(a) { return ((a.prenom || '') + ' ' + (a.nom || '')).trim() || 'Votre conseiller'; }
  function lienTel(tel, classe) {
    var a = el('a', classe, Q.telPaires(tel));
    a.href = 'tel:' + tel.replace(/[^\d+]/g, '');
    return a;
  }

  // ───── couleurs au nom de l'agent (assombries si le texte blanc devenait illisible) ─────
  function rvb(h) { return [1, 3, 5].map(function (i) { return parseInt(h.substr(i, 2), 16); }); }
  function hexa(c) { return '#' + c.map(function (v) { return ('0' + Math.round(v).toString(16)).slice(-2); }).join(''); }
  function melange(c, cible, p) { return c.map(function (v, i) { return v + (cible[i] - v) * p; }); }
  function luminance(c) {
    var l = c.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }
  function appliquerCouleur(h) {
    if (!/^#[0-9a-fA-F]{6}$/.test(h || '')) return;   // sinon : bleu nuit par défaut
    var c = rvb(h), noir = [0, 0, 0], blanc = [255, 255, 255];
    for (var i = 0; i < 20 && 1.05 / (luminance(c) + 0.05) < 4.5; i++) c = melange(c, noir, 0.1);
    var s = doc.documentElement.style;
    s.setProperty('--brand', hexa(c));
    s.setProperty('--hero-a', hexa(c));
    s.setProperty('--hero-b', hexa(melange(c, noir, 0.45)));
    s.setProperty('--tint', hexa(melange(c, blanc, 0.91)));
    s.setProperty('--tint2', hexa(melange(c, blanc, 0.78)));
    s.setProperty('--bg', hexa(melange(c, blanc, 0.95)));
  }

  function entete(avecAccueil) {
    var a = donnees.agent, h = el('div', 'hero');
    var photo = el('div', 'photo');
    if (a.photo && /^data:image\/(jpeg|png|webp);base64,/.test(a.photo)) {
      var img = el('img'); img.src = a.photo; img.alt = nomAgent(a); photo.appendChild(img);
    } else {
      photo.textContent = ((a.prenom || ' ').charAt(0) + (a.nom || ' ').charAt(0)).trim().toUpperCase();
      photo.setAttribute('aria-hidden', 'true');
    }
    var qui = el('div', 'who');
    ajouter(qui, el('div', 'nm', nomAgent(a)), el('div', 'sub', ['Votre conseiller' + (a.reseau ? ' ' + a.reseau : ''), a.secteur].filter(Boolean).join(' · ')));
    ajouter(h, ajouter(el('div', 'agent'), photo, qui, a.tel ? lienTel(a.tel, 'tel') : null));
    if (avecAccueil) {
      var p = (donnees.contact.prenom || '').trim();
      h.appendChild(el('h1', null, 'Votre projet nous intéresse ! Décrivez-le'));
      h.appendChild(el('p', null, (p ? 'Bonjour ' + p + ', j’ai' : 'J’ai') + ' bien reçu votre demande. Dites-moi en quelques minutes ce que vous cherchez.'));
      var d = donnees.demande, portail = PORTAILS[d.portail];
      if (portail || d.reference) {
        ajouter(h, ajouter(el('div', 'bien'), el('span', 'k', 'Votre demande'),
          portail ? el('span', 't', 'Annonce vue sur ' + portail) : null,
          d.reference ? el('span', portail ? null : 't', 'Référence ' + d.reference) : null));
      }
    }
    return h;
  }

  function piedDePage() {
    var a = donnees.agent, f = el('footer');
    f.appendChild(el('p', null, 'Responsable de vos données : ' + nomAgent(a) + (a.reseau ? ', ' + a.reseau : '') + '.'));
    f.appendChild(el('p', null, 'Vos réponses servent uniquement à étudier votre projet immobilier et à vous répondre. Elles sont traitées avec l’outil Privency. Aucune revente de vos données.'));
    var p = el('p', null, 'Vous pouvez à tout moment demander à consulter, corriger ou supprimer vos données, ou vous opposer à leur utilisation');
    if (a.email && Q.emailValide(a.email)) {
      p.appendChild(doc.createTextNode(', en écrivant à '));
      var l = el('a', null, a.email); l.href = 'mailto:' + a.email; p.appendChild(l);
    } else p.appendChild(doc.createTextNode(', en contactant ' + nomAgent(a)));
    p.appendChild(doc.createTextNode('. Vous pouvez aussi saisir la CNIL (cnil.fr).'));
    f.appendChild(p);
    // Nouvel onglet : les réponses en cours ne sont pas perdues (la page ne garde rien).
    var pc = el('p'), pol = el('a', null, 'Politique de confidentialité');
    pol.href = '/politique-confidentialite.html#formulaire'; pol.target = '_blank'; pol.rel = 'noopener noreferrer';
    pc.appendChild(pol); f.appendChild(pc);
    return f;
  }

  // ───── questions ─────
  function pastilles(q) {
    var multi = q.type === 'multi';
    var fs = el('fieldset'); fs.setAttribute('data-q', q.id);
    var lg = el('legend', null, q.label);
    if (q.obligatoire) lg.appendChild(el('span', 'obl', ' (obligatoire)'));
    ajouter(fs, lg, q.aide ? el('p', 'hint', q.aide) : null);
    var zone = el('div', 'chips');
    q.options.forEach(function (o, n) {
      var lab = el('label', 'chip'), i = el('input');
      i.type = multi ? 'checkbox' : 'radio'; i.name = q.id; i.value = o; i.id = 'q-' + q.id + '-' + n;
      i.checked = multi ? (reponses[q.id] || []).indexOf(o) !== -1 : reponses[q.id] === o;
      // un second clic sur la réponse choisie la retire (questions facultatives)
      i.addEventListener('click', function () {
        if (!multi && !q.obligatoire && reponses[q.id] === o) { delete reponses[q.id]; rendre(i.id); }
      });
      i.addEventListener('change', function () {
        if (multi) {
          var l = (reponses[q.id] || []).filter(function (x) { return x !== o; });
          if (i.checked) {
            (q.exclusifs || []).forEach(function (p) {
              var autre = p[0] === o ? p[1] : p[1] === o ? p[0] : null;
              if (autre) l = l.filter(function (x) { return x !== autre; });
            });
            l.push(o);
          }
          reponses[q.id] = l;
        } else reponses[q.id] = o;
        erreur = '';
        rendre(i.id);
      });
      ajouter(zone, ajouter(lab, i, el('span', null, o)));
    });
    fs.appendChild(zone);
    var coche = q.autre && (multi ? (reponses[q.id] || []).indexOf(q.autre) !== -1 : reponses[q.id] === q.autre);
    if (coche) {
      var champ = el(q.autreLong ? 'textarea' : 'input', (q.autreLong ? '' : 'inp ') + 'autre');
      champ.id = 'q-' + q.id + '-autre'; champ.maxLength = 300; champ.placeholder = q.autreAide || '';
      champ.setAttribute('aria-label', q.autreAide || 'Précisez');
      champ.value = reponses[q.id + '_autre'] || '';
      champ.addEventListener('input', function () { reponses[q.id + '_autre'] = champ.value; });
      fs.appendChild(champ);
    }
    return fs;
  }

  function saisie(q) {
    var lab = el('label', 'f'); lab.setAttribute('data-q', q.id);
    var titre = el('span', null, q.label);
    if (q.obligatoire) titre.appendChild(el('span', 'obl', ' (obligatoire)'));
    var long = q.type === 'area';
    var c = el(long ? 'textarea' : 'input', long ? null : 'inp');
    if (!long) c.type = q.type === 'email' || q.type === 'tel' || q.type === 'date' ? q.type : 'text';
    if (q.type === 'montant') c.inputMode = 'numeric';
    c.id = 'q-' + q.id; c.name = q.id; if (q.max) c.maxLength = q.max; c.placeholder = q.exemple || '';
    c.autocomplete = q.remplir || 'off';
    c.value = reponses[q.id] || '';
    c.addEventListener('input', function () { reponses[q.id] = c.value; });
    return ajouter(lab, titre, q.aide ? el('small', null, q.aide) : null, c);
  }

  function caseACocher(libelle, aide, cochee, surChange, id) {
    var lab = el('label', 'check'), i = el('input');
    i.type = 'checkbox'; i.id = id; i.checked = cochee;
    i.addEventListener('change', function () { surChange(i.checked); });
    var s = el('span', null, libelle);
    if (aide) s.appendChild(el('small', null, aide));
    return ajouter(lab, i, s);
  }

  function question(q) {
    if (q.type === 'single' || q.type === 'multi') return pastilles(q);
    return saisie(q);
  }

  function rendre(focus) {
    var etapes = Q.etapesVisibles(reponses, ctx);
    if (indice > etapes.length - 1) indice = etapes.length - 1;
    var e = etapes[indice], derniere = indice === etapes.length - 1, reste = etapes.length - indice - 1;
    var carte = el('section', 'card');
    carte.appendChild(entete(indice === 0));
    var corps = el('div', 'body');
    var barre = el('ol', 'steps'); barre.setAttribute('aria-hidden', 'true');
    etapes.forEach(function (_, i) { barre.appendChild(el('li', i <= indice ? 'on' : null)); });
    ajouter(corps, ajouter(el('div'), barre, el('p', 'stepno', 'Étape ' + (indice + 1) + ' sur ' + etapes.length + (reste ? ' · plus que ' + reste + ' pour finir' : ' · c’est la dernière'))));
    var bloc = el('div', 'step');
    ajouter(bloc, ajouter(el('div', 'sh'), el('h2', null, e.titre), el('p', null, e.sous)));
    Q.questionsVisibles(e, reponses, ctx).forEach(function (q) { bloc.appendChild(question(q)); });
    if (derniere && donnees.consentement) {
      var z = el('div', 'accord');
      z.appendChild(caseACocher(donnees.consentement.texte, 'Facultatif. Vous pouvez envoyer le formulaire sans cocher cette case, et retirer votre accord à tout moment.',
        accord, function (v) { accord = v; }, 'accord'));
      bloc.appendChild(z);
    }
    if (erreur) { var p = el('p', 'err', erreur); p.setAttribute('role', 'alert'); bloc.appendChild(p); }
    corps.appendChild(bloc);

    var nav = el('div', 'nav');
    if (indice > 0) {
      var retour = el('button', 'btn s', 'Retour'); retour.type = 'button';
      retour.addEventListener('click', function () { indice--; erreur = ''; rendre(); window.scrollTo(0, 0); });
      nav.appendChild(retour);
    } else nav.appendChild(el('span'));
    var suite = el('button', 'btn p', derniere ? (envoi ? 'Envoi en cours…' : 'Envoyer mon projet' + (donnees.agent.prenom ? ' à ' + donnees.agent.prenom : '')) : 'Continuer');
    suite.type = 'button'; suite.id = 'suite'; suite.disabled = envoi;
    suite.addEventListener('click', continuer);
    nav.appendChild(suite);
    corps.appendChild(nav);
    carte.appendChild(corps);
    vider(racine);
    ajouter(racine, carte, piedDePage());
    if (focus) { var f = doc.getElementById(focus); if (f) f.focus({ preventScroll: true }); }
  }

  function montrerErreur(message, champ) {
    var etapes = Q.etapesVisibles(reponses, ctx);
    for (var i = 0; i < etapes.length; i++) {
      if (etapes[i].questions.some(function (q) { return q.id === champ; })) { indice = i; break; }
    }
    erreur = message;
    rendre();
    var z = racine.querySelector('[data-q="' + String(champ || '').replace(/[^a-z_]/g, '') + '"]');
    if (z && z.scrollIntoView) z.scrollIntoView({ block: 'center' });
  }

  function continuer() {
    if (envoi) return;
    var etapes = Q.etapesVisibles(reponses, ctx);
    var qs = Q.questionsVisibles(etapes[indice], reponses, ctx);
    for (var i = 0; i < qs.length; i++) {
      var m = Q.erreurQuestion(qs[i], reponses);
      if (m) { montrerErreur(m, qs[i].id); return; }
    }
    erreur = '';
    if (indice < etapes.length - 1) { indice++; rendre(); window.scrollTo(0, 0); return; }
    envoyer();
  }

  function appeler(corps) {
    return window.fetch('/api/formulaire', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
      // same-origin : un aperçu Vercel protégé exige son cookie, sinon il refuse l'appel.
      cache: 'no-store', credentials: 'same-origin', referrerPolicy: 'no-referrer'
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, corps: j }; });
    });
  }

  function envoyer() {
    var v = Q.valider(reponses, ctx);
    if (v.erreur) { montrerErreur(v.erreur, v.champ); return; }
    envoi = true; rendre();
    appeler({ action: 'envoyer', jeton: jeton, reponses: v.reponses, consentement: !!donnees.consentement && accord })
      .then(function (r) {
        envoi = false;
        if (r.status === 200) { remercier(v.reponses); return; }
        if (r.corps.code === 'reponse') { montrerErreur(r.corps.message, r.corps.champ); return; }
        if (r.corps.code === 'deja_rempli' || r.corps.code === 'expire' || r.corps.code === 'introuvable') { impasse(r.corps.code, donnees.agent); return; }
        erreur = r.status === 429 ? 'Trop d’essais. Patientez quelques minutes puis réessayez.' : 'L’envoi n’a pas abouti. Vos réponses sont toujours là : réessayez.';
        rendre();
      })
      .catch(function () {
        envoi = false;
        erreur = 'Pas de connexion. Vos réponses sont toujours là : réessayez.';
        rendre();
      });
  }

  function remercier(r) {
    var a = donnees.agent;
    var carte = el('section', 'card');
    carte.appendChild(entete(false));
    var corps = el('div', 'body thanks');
    var p = (r.prenom || '').trim();
    corps.appendChild(el('h1', null, p ? 'Merci ' + p + ', c’est tout bon !' : 'Merci, c’est tout bon !'));
    corps.appendChild(el('p', null, 'J’ai bien reçu votre projet et je reviens vite vers vous.'));
    var points = [r.type ? r.type.join(' ou ') : '', r.secteurs ? r.secteurs.slice(0, 40) : '', r.budget ? Q.euros(r.budget) : ''].filter(Boolean);
    if (points.length) {
      var rec = el('div', 'recap');
      // Un espace entre les pastilles : séparées à l'écran par l'écart du CSS, et lisibles dans le texte copié.
      points.forEach(function (x, i) {
        if (i) rec.appendChild(doc.createTextNode(' '));
        rec.appendChild(el('span', null, x));
      });
      corps.appendChild(rec);
    }
    if (a.tel) { var q = el('p', null, 'Une question d’ici là ? Appelez-moi : '); q.appendChild(lienTel(a.tel)); corps.appendChild(q); }
    if (a.prenom) corps.appendChild(el('p', 'sign', 'À très vite, ' + a.prenom));
    carte.appendChild(corps);
    reponses = {};
    vider(racine);
    ajouter(racine, carte, piedDePage());
    window.scrollTo(0, 0);
  }

  // Lien faux, périmé ou déjà utilisé.
  function impasse(code, agent) {
    var textes = {
      expire: ['Ce lien a expiré', 'Demandez-en un nouveau à votre conseiller.'],
      deja_rempli: ['Votre réponse est déjà enregistrée', 'Ce formulaire ne se remplit qu’une fois. Pour corriger une information, contactez votre conseiller.'],
      introuvable: ['Ce lien n’est pas valable', 'Vérifiez que vous avez ouvert le lien complet reçu par e-mail.'],
      reseau: ['La page n’a pas pu se charger', 'Vérifiez votre connexion puis rechargez la page.']
    };
    var t = textes[code] || textes.reseau;
    var carte = el('section', 'card'), corps = el('div', 'body thanks');
    ajouter(corps, el('h1', null, t[0]), el('p', null, t[1]));
    if (agent && (agent.prenom || agent.nom)) {
      var p = el('p', null, nomAgent(agent) + (agent.tel ? ' : ' : ''));
      if (agent.tel) p.appendChild(lienTel(agent.tel));
      corps.appendChild(p);
    }
    vider(racine);
    racine.appendChild(ajouter(carte, corps));
  }

  function demarrer() {
    if (!/^[0-9a-f]{48,96}$/.test(jeton)) { impasse('introuvable'); return; }
    appeler({ action: 'ouvrir', jeton: jeton }).then(function (r) {
      if (r.status !== 200) { if (r.corps.agent) appliquerCouleur(r.corps.agent.couleur); impasse(r.corps.code, r.corps.agent); return; }
      donnees = r.corps;
      ctx = { aMessage: !!donnees.demande.aMessage };
      var c = donnees.contact;
      ['prenom', 'nom', 'email', 'telephone', 'ville'].forEach(function (k) { if (c[k]) reponses[k] = c[k]; });
      appliquerCouleur(donnees.agent.couleur);
      if (donnees.agent.prenom) doc.title = 'Votre projet immobilier · ' + nomAgent(donnees.agent);
      rendre();
    }).catch(function () { impasse('reseau'); });
  }

  // Un autre lien collé dans le même onglet : on repart de zéro.
  window.addEventListener('hashchange', function () { window.location.reload(); });
  demarrer();
})();
