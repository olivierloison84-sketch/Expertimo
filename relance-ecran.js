/* Écran « Relance » de « Mes acquéreurs ».
 *
 * Privency n'envoie RIEN : le mail est préparé puis ouvert dans la messagerie de l'agent, qui l'envoie.
 * Les noms, biens et villes viennent de mails de portails : contenu NON FIABLE, affiché par textContent uniquement.
 * L'adresse de l'acquéreur n'est jamais écrite dans un attribut : l'URL Gmail / mailto est construite au clic.
 * Le texte et le choix des fiches sont dans relance-mail.js, les écritures dans contacter-acquereur.js.
 */
(function (root) {
  'use strict';

  var CHAMPS = 'id, agent_user_id, prenom, nom, email, ville, source_portail, bien_reference, statut, desinscrit_at, consentement_at, a_retirer, dernier_contact_le';
  // Jours après le 1er mail (rappels) ou après l'accord (suivi) : mêmes valeurs qu'en base (supabase-suivi-auto.sql).
  var DELAIS = { rappel: [4, 10, 21], suivi: [3, 14, 30, 60] };

  function formatDate(v) {
    var d = new Date(v);
    return v && !isNaN(d.getTime()) ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  }

  function jourCourt(d) { return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }); }
  function jourHeure(v) {
    var d = new Date(v);
    return v && !isNaN(d.getTime()) ? jourCourt(d) + ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
  }

  /* Ce qui s'est passé et ce qui va se passer pour une personne déjà relancée.
   * x : { relanceLe, rempliLe, accordLe, mails (mails_programmes), reglage (suivi_auto) }
   * -> { titre, ton, lignes : [[marque, texte]], rappelsEnCours } */
  function parcours(x) {
    var lignes = [['fait', '1er mail envoyé' + (jourHeure(x.relanceLe) ? ' le ' + jourHeure(x.relanceLe) : '')]];
    var actif = !!(x.reglage && x.reglage.actif && x.reglage.active_depuis);
    var depuis = actif ? new Date(x.reglage.active_depuis).getTime() : 0;
    function etapes(sequence, base, nom) {
      var precedent = 0, envoyes = 0, prevus = 0, arret = false;
      var prevoir = actif && !!base && new Date(base).getTime() >= depuis;
      DELAIS[sequence].forEach(function (jours, i) {
        var m = (x.mails || []).filter(function (q) { return q.sequence === sequence && q.etape === i + 1; })[0];
        var titre = nom + ' ' + (i + 1);
        if (m && m.statut === 'envoye') {
          envoyes++; precedent = new Date(m.envoye_at).getTime();
          lignes.push(['fait', titre + ' envoyé le ' + jourHeure(m.envoye_at)]);
        } else if (m && m.statut === 'annule') arret = true;
        else if (m && m.statut === 'erreur') { arret = true; lignes.push(['stop', titre + ' : non parti (erreur d’envoi)']); }
        else if (prevoir && !arret) {
          var quand = Math.max(new Date(base).getTime() + jours * 864e5, precedent ? precedent + 3 * 864e5 : 0);
          precedent = quand; prevus++;
          lignes.push(['avenir', titre + ' prévu le ' + jourCourt(new Date(Math.max(quand, Date.now())))]);
        }
      });
      return { envoyes: envoyes, prevus: prevus, arret: arret, prevoir: prevoir };
    }

    if (x.rempliLe) {
      etapes('rappel', null, 'Rappel');
      lignes.push(['fait', 'Formulaire rempli le ' + jourHeure(x.rempliLe)]);
      if (!x.accordLe) {
        lignes.push(['stop', 'N’a pas demandé à être recontacté : aucun mail automatique']);
        return { titre: 'A rempli le formulaire', ton: 'ok', lignes: lignes };
      }
      var s = etapes('suivi', x.accordLe, 'Mail de suivi');
      if (!s.prevoir && !s.envoyes) lignes.push(['stop', 'Pas de mail automatique : suivi éteint au moment de son accord']);
      return { titre: 'A rempli le formulaire', ton: 'ok', lignes: lignes };
    }

    var r = etapes('rappel', x.relanceLe, 'Rappel');
    if (r.arret && (x.mails || []).some(function (q) { return q.motif_annulation === 'a_repondu'; })) {
      lignes.push(['stop', 'Vous avez noté sa réponse : plus de rappel']);
      return { titre: 'A répondu', ton: 'ok', lignes: lignes };
    }
    if (!r.prevoir && !r.envoyes) {
      lignes.push(['stop', actif ? 'Aucun rappel : mail envoyé avant l’activation du suivi' : 'Aucun rappel : suivi automatique éteint']);
      return { titre: 'Envoyé, sans rappel', ton: 'gris', lignes: lignes };
    }
    if (r.envoyes === 3) return { titre: 'Sans réponse après 3 rappels', ton: 'gris', lignes: lignes };
    return { titre: 'En attente de sa réponse', ton: 'attente', lignes: lignes, rappelsEnCours: r.prevus > 0 };
  }

  /* options : racine, getClient(), getUserId(), getAgent() -> {prenom, nom, reseau, tel}, creerLien(id) -> {url},
   *           lireWhatsapp(uid), retenirWhatsapp(uid, oui), ouvrirGmail(url) -> false si bloqué, ouvrirUrl(url), retour() */
  function monter(o) {
    var racine = o.racine, doc = racine.ownerDocument, etat;
    function neuf() { return { jeton: etat ? etat.jeton + 1 : 1, uid: null, sel: null, blocs: [], bloc: 0, ouvert: null, vue: 'envoyer', prepare: {}, rempli: {}, mails: {}, reglage: null }; }
    etat = neuf();

    function el(tag, classe, txt) {
      var e = doc.createElement(tag);
      if (classe) e.className = classe;
      if (txt != null) e.textContent = txt;
      return e;
    }
    function vider(n) { while (n.firstChild) n.removeChild(n.firstChild); }
    function bouton(libelle, action, classe) {
      var b = el('button', 'btn btn-sm rel-btn' + (classe ? ' ' + classe : ''), libelle);
      b.type = 'button';
      b.addEventListener('click', action);
      return b;
    }
    function rangee() {
      var r = el('div', 'rel-rangee');
      for (var i = 0; i < arguments.length; i++) if (arguments[i]) r.appendChild(arguments[i]);
      return r;
    }
    function note(t, classe) { var n = el('div', classe || 'rel-note', t); n.setAttribute('role', 'status'); return n; }

    var tete = el('div', 'rel-tete');
    tete.appendChild(bouton('← Mes acquéreurs', function () { if (o.retour) o.retour(); }));
    tete.appendChild(el('h3', 'rel-titre', 'Relance'));
    var explication = el('ol', 'rel-etapes');
    ['Cliquez sur « Préparer le mail », puis « Ouvrir dans Gmail ».', 'Envoyez le mail depuis Gmail.', 'Revenez ici et cliquez sur « Oui, envoyé ».']
      .forEach(function (t) { explication.appendChild(el('li', null, t)); });
    var corps = el('div', 'rel-corps');
    // Choix retenu sur cet appareil : le numéro du profil ne répond-il que sur WhatsApp ?
    var choix = el('label', 'rel-note rel-choix'), whatsapp = el('input');
    whatsapp.type = 'checkbox';
    choix.appendChild(whatsapp);
    choix.appendChild(doc.createTextNode(' Mon numéro : uniquement sur WhatsApp'));
    whatsapp.addEventListener('change', function () { if (o.retenirWhatsapp) o.retenirWhatsapp(etat.uid, whatsapp.checked); });
    vider(racine);
    [tete, explication, choix, corps].forEach(function (n) { racine.appendChild(n); });

    function nomDe(c) {
      return (String(c.prenom || '') + ' ' + String(c.nom || '')).replace(/\s+/g, ' ').trim() || 'Contact sans nom';
    }

    // Lecture par pages. Aucun échec n'est toléré : sans le suivi ou les formulaires, on écrirait deux fois.
    function lire(client, table, champs, uid) {
      return root.AcquereursEcran.chargerTout(function (a, b) {
        var q = client.from(table).select(champs);
        if (uid) q = q.eq('agent_user_id', uid);
        return q.order('id').range(a, b);
      });
    }

    async function ouvrir() {
      etat = neuf();
      var jeton = etat.jeton;
      vider(corps);
      corps.appendChild(note('Chargement de vos contacts…'));
      try {
        var uid = await o.getUserId();
        if (jeton !== etat.jeton) return;
        if (!uid) throw new Error('session');
        var client = o.getClient();
        var res = await Promise.all([
          lire(client, 'acquereurs', CHAMPS, uid),
          lire(client, 'suivi_contacts', 'id, agent_user_id, acquereur_id, type_mail, envoye_le', uid),
          lire(client, 'formulaires_acquereur', 'id, acquereur_id, rempli_at, cree_le', null),
          // L'historique n'est qu'un affichage : s'il manque, l'envoi reste possible.
          lire(client, 'mails_programmes', 'id, acquereur_id, sequence, etape, statut, envoye_at, motif_annulation', uid).catch(function () { return null; }),
          Promise.resolve().then(function () { return client.from('suivi_auto').select('actif, active_depuis').eq('agent_user_id', uid); })
            .then(function (r) { return r && !r.error && r.data && r.data[0] || null; }).catch(function () { return null; })
        ]);
        if (jeton !== etat.jeton) return;
        etat.uid = uid;
        whatsapp.checked = !!(o.lireWhatsapp && o.lireWhatsapp(uid));
        var siens = res[0].filter(function (c) { return c.agent_user_id === uid; });
        etat.sel = root.RelanceMail.selectionner(siens, res[1], res[2], new Date());
        res[2].forEach(function (f) {
          if (f.rempli_at) etat.rempli[f.acquereur_id] = f.rempli_at;
          else if (f.cree_le && !(etat.prepare[f.acquereur_id] > f.cree_le)) etat.prepare[f.acquereur_id] = f.cree_le;
        });
        etat.historique = res[3] !== null;
        (res[3] || []).forEach(function (m) { (etat.mails[m.acquereur_id] = etat.mails[m.acquereur_id] || []).push(m); });
        etat.reglage = res[4];
        // Les mails préparés mais jamais confirmés passent devant.
        var attente = function (e) { return etat.prepare[e.contact.id] ? 0 : 1; };
        etat.sel.aEnvoyer.sort(function (a, b) { return attente(a) - attente(b); });
        etat.blocs = root.RelanceMail.blocs(etat.sel.aEnvoyer);
        rendre();
      } catch (e) {
        if (jeton !== etat.jeton) return;
        vider(corps);
        corps.appendChild(note('La relance n’a pas pu être chargée. Aucun mail n’est proposé.', 'rel-erreur'));
        corps.appendChild(rangee(bouton('Réessayer', ouvrir)));
      }
    }

    // Une fiche envoyée ou retirée change de compteur, sans quitter sa place à l'écran.
    function compteurs() {
      var s = etat.sel, toutes = s.aEnvoyer.concat(s.envoyes, s.signales, s.retires);
      var n = { aEnvoyer: 0, envoyes: 0, retires: 0, aVerifier: 0 };
      toutes.forEach(function (e) {
        if (e.retire || s.retires.indexOf(e) >= 0) n.retires++;
        else if (e.envoye || s.envoyes.indexOf(e) >= 0) n.envoyes++;
        else if (s.signales.indexOf(e) >= 0) n.aVerifier++;
        else n.aEnvoyer++;
      });
      return n;
    }

    function listeDe(vue) {
      var sel = etat.sel, toutes = sel.aEnvoyer.concat(sel.envoyes, sel.signales, sel.retires);
      var envoyee = function (e) { return e.envoye || sel.envoyes.indexOf(e) >= 0; };
      var retiree = function (e) { return e.retire || sel.retires.indexOf(e) >= 0; };
      if (vue === 'envoyes') return toutes.filter(function (e) { return envoyee(e) && !retiree(e); })
        .sort(function (a, b) { return String(b.relanceLe || '').localeCompare(String(a.relanceLe || '')); });
      if (vue === 'retires') return toutes.filter(retiree);
      return sel.signales.filter(function (e) { return !envoyee(e) && !retiree(e); });
    }

    function rendre() {
      var n = compteurs();
      vider(corps);
      var c = el('div', 'rel-compteurs');
      [['envoyer', 'À envoyer', n.aEnvoyer], ['envoyes', 'Envoyés', n.envoyes], ['retires', 'Retirés', n.retires], ['verifier', 'À vérifier', n.aVerifier]].forEach(function (x) {
        var k = el('button', 'rel-compteur' + (etat.vue === x[0] ? ' rel-actif' : ''));
        k.type = 'button';
        k.setAttribute('aria-pressed', String(etat.vue === x[0]));
        k.appendChild(el('strong', null, String(x[2])));
        k.appendChild(el('span', null, x[1]));
        k.addEventListener('click', function () { etat.vue = x[0]; rendre(); });
        c.appendChild(k);
      });
      corps.appendChild(c);

      if (etat.vue !== 'envoyer') {
        var liste = listeDe(etat.vue);
        if (etat.vue === 'envoyes' && !etat.historique) corps.appendChild(note('L’historique des rappels n’a pas pu être chargé.', 'rel-alerte'));
        if (!liste.length) corps.appendChild(note('Personne ici pour le moment.'));
        liste.forEach(function (e) { corps.appendChild(ligne(e)); });
      } else if (!etat.blocs.length) corps.appendChild(note('Aucun contact à relancer.'));
      else {
        var precedent = bouton('Précédent', function () { etat.bloc--; etat.ouvert = null; rendre(); });
        var suivant = bouton('Suivant', function () { etat.bloc++; etat.ouvert = null; rendre(); });
        precedent.disabled = etat.bloc === 0;
        suivant.disabled = etat.bloc >= etat.blocs.length - 1;
        var nav = rangee(precedent, el('span', 'rel-bloc-titre', 'Bloc ' + (etat.bloc + 1) + ' sur ' + etat.blocs.length), suivant);
        corps.appendChild(nav);
        etat.blocs[etat.bloc].forEach(function (e) { corps.appendChild(ligne(e)); });
      }
    }

    function historique(e) {
      var c = e.contact;
      var p = parcours({ relanceLe: e.relanceLe, rempliLe: etat.rempli[c.id], accordLe: c.consentement_at,
        mails: etat.mails[c.id], reglage: etat.reglage });
      var boite = el('div', 'rel-parcours');
      boite.appendChild(el('div', 'rel-statut rel-ton-' + p.ton, p.titre));
      var ul = el('ul', 'rel-frise');
      p.lignes.forEach(function (l) { ul.appendChild(el('li', 'rel-' + l[0], l[1])); });
      boite.appendChild(ul);
      return { boite: boite, rappelsEnCours: p.rappelsEnCours };
    }

    function ligne(e) {
      var c = e.contact, bloc = el('div', 'rel-ligne');
      var b = root.RelanceMail.decrireBien(c.bien_reference, c.ville);
      bloc.appendChild(el('div', 'rel-nom', nomDe(c)));
      bloc.appendChild(el('div', 'rel-meta', [c.source_portail,
        b.cas === 'bien' ? b.texte : b.cas === 'recherche' ? 'recherche immobilière' : String(c.bien_reference || ''),
        c.dernier_contact_le ? 'dernier contact : ' + formatDate(c.dernier_contact_le + 'T12:00:00Z') : ''].filter(Boolean).join(' · ')));
      var zone = el('div', 'rel-zone');
      bloc.appendChild(zone);
      accueil(e, zone);
      return bloc;
    }

    function accueil(e, zone) {
      vider(zone);
      if (e.retire) { zone.appendChild(note('Ne plus contacter : noté.')); return; }
      var envoye = e.envoye || e.relanceLe !== undefined;
      var verifier = etat.sel.signales.indexOf(e) >= 0 && !envoye;
      var avec = verifier && e.motif !== 'portail non reconnu';
      var frise = envoye ? historique(e) : null;
      if (frise) zone.appendChild(frise.boite);
      else if (e.dejaContacte) zone.appendChild(note('Déjà contacté.', 'rel-alerte'));
      if (verifier) zone.appendChild(note('À vérifier : ' + e.motif + '.', 'rel-alerte'));
      var prepare = !envoye && etat.prepare[e.contact.id];
      if (prepare) {
        zone.appendChild(note('Mail préparé le ' + jourHeure(prepare) + ', envoi non confirmé. L’avez-vous envoyé ?', 'rel-alerte'));
        zone.appendChild(rangee(
          bouton('Oui, je l’ai envoyé', function () { enregistrer(e, zone); }, 'rel-principal'),
          bouton('Non, pas envoyé', function () { delete etat.prepare[e.contact.id]; accueil(e, zone); })
        ));
      }
      var arret = frise && frise.rappelsEnCours ? bouton('Il m’a répondu : arrêter les rappels', function () {
        arret.disabled = true;
        Promise.resolve().then(function () { return o.getClient().rpc('rappel_arreter', { p_acquereur: e.contact.id }); })
          .then(function (r) { if (!r || r.error || r.data !== true) throw new Error(); arret.textContent = 'Rappels arrêtés'; })
          .catch(function () { arret.disabled = false; arret.textContent = 'Non enregistré, réessayer'; });
      }) : null;
      zone.appendChild(rangee(
        arret,
        verifier && !avec ? null : bouton(envoye ? 'Écrire à nouveau' : avec ? 'Écrire quand même' : 'Préparer le mail',
          function () { demarrer(e, zone, avec); }, envoye || avec || prepare ? '' : 'rel-principal'),
        bouton('Ne plus contacter', function () { confirmerArret(e, zone); }, 'rel-stop')
      ));
    }

    function confirmerArret(e, zone) {
      vider(zone);
      zone.appendChild(note('Ne plus contacter cette personne ? C’est définitif : aucun envoi ne sera plus possible.', 'rel-alerte'));
      zone.appendChild(rangee(
        bouton('Oui, ne plus contacter', function () {
          var jeton = etat.jeton;
          vider(zone); zone.appendChild(note('Enregistrement…'));
          Promise.resolve().then(function () {
            return root.ContacterAcquereur.fermerFiche(o.getClient(), etat.uid, e.contact);
          }).then(function () {
            if (jeton !== etat.jeton) return;
            e.retire = true;
            rendre();
          }).catch(function () {
            if (jeton !== etat.jeton) return;
            vider(zone);
            zone.appendChild(note('La fiche n’a pas pu être fermée. Réessayez.', 'rel-erreur'));
            zone.appendChild(rangee(bouton('Retour', function () { accueil(e, zone); })));
          });
        }, 'rel-principal'),
        bouton('Annuler', function () { accueil(e, zone); })
      ));
    }

    // Relit le suivi de CETTE fiche juste avant : un envoi a pu être noté depuis un autre appareil.
    function demarrer(e, zone, malgreTout, confirme) {
      var jeton = etat.jeton;
      var marque = note('Vérification…');
      vider(zone); zone.appendChild(marque);
      var actuel = function () { return jeton === etat.jeton && zone.firstChild === marque; };
      var echec = function (m) {
        if (!actuel()) return;
        vider(zone);
        zone.appendChild(note(m || 'Le mail n’a pas pu être préparé.', 'rel-erreur'));
        zone.appendChild(rangee(bouton('Retour', function () { accueil(e, zone); })));
      };
      Promise.resolve().then(function () {
        return o.getClient().from('suivi_contacts').select('type_mail, envoye_le')
          .eq('agent_user_id', etat.uid).eq('acquereur_id', e.contact.id);
      }).then(function (r) {
        if (!r || r.error) throw new Error('Impossible de vérifier les envois déjà faits. Réessayez.');
        if (!actuel()) return;
        var envois = r.data || [];
        var relances = envois.filter(function (s) { return s.type_mail === 'relance'; }).map(function (s) { return s.envoye_le || ''; }).sort();
        if (relances.length) e.relanceLe = relances[relances.length - 1];
        if (envois.length) e.dejaContacte = true;
        var alerte = root.RelanceMail.avertissement(e, formatDate);
        if (alerte && !confirme) {
          vider(zone);
          zone.appendChild(note(alerte, 'rel-alerte'));
          zone.appendChild(rangee(
            bouton('Oui, continuer', function () { demarrer(e, zone, malgreTout, true); }, 'rel-principal'),
            bouton('Annuler', function () { accueil(e, zone); })
          ));
          return;
        }
        marque.textContent = 'Préparation du mail…';
        return Promise.all([o.getAgent(), o.creerLien(e.contact.id)]).then(function (x) {
          if (!actuel()) return;
          var agent = x[0] || {};
          var mail = root.RelanceMail.composer(e.contact, {
            agentNom: (String(agent.prenom || '') + ' ' + String(agent.nom || '')).trim(),
            agentReseau: agent.reseau, agentTel: agent.tel, whatsappSeul: whatsapp.checked, lien: x[1].url, malgreTout: malgreTout
          });
          if (mail.erreur) return echec(mail.erreur);
          apercu(e, zone, mail);
        });
      }).catch(function (err) { echec(err && err.message); });
    }

    function apercu(e, zone, mail) {
      vider(zone);
      var a = el('div', 'rel-apercu');
      a.appendChild(el('div', 'rel-apercu-a', 'À : ' + e.email));
      a.appendChild(el('div', 'rel-apercu-objet', 'Objet : ' + mail.objet));
      a.appendChild(el('div', 'rel-apercu-corps', mail.corps));
      zone.appendChild(a);
      var C = root.ContacterAcquereur;
      zone.appendChild(rangee(
        bouton('Ouvrir dans Gmail', function () {
          if (o.ouvrirGmail(C.adresseGmail(e.email, mail)) === false) o.ouvrirUrl(C.adresseMailto(e.email, mail));
          confirmer(e, zone, mail);
        }, 'rel-principal'),
        bouton('Autre messagerie', function () { o.ouvrirUrl(C.adresseMailto(e.email, mail)); confirmer(e, zone, mail); }),
        bouton('Annuler', function () { accueil(e, zone); })
      ));
    }

    function confirmer(e, zone, mail) {
      vider(zone);
      zone.appendChild(el('div', 'rel-question', 'Mail envoyé ?'));
      zone.appendChild(rangee(
        bouton('Oui, envoyé', function () { enregistrer(e, zone); }, 'rel-principal'),
        bouton('Rouvrir le mail', function () { apercu(e, zone, mail); }),
        bouton('Non', function () { accueil(e, zone); })
      ));
    }

    function enregistrer(e, zone) {
      var jeton = etat.jeton;
      vider(zone); zone.appendChild(note('Enregistrement…'));
      Promise.resolve().then(function () {
        return root.ContacterAcquereur.noterEnvoi(o.getClient(), etat.uid, e.contact, { acquereur_id: e.contact.id, type_mail: 'relance' });
      }).then(function (envoi) {
        if (jeton !== etat.jeton) return;
        e.envoye = true; e.relanceLe = envoi.envoye_le; e.dejaContacte = true;
        rendre();
      }).catch(function () {
        if (jeton !== etat.jeton) return;
        vider(zone);
        zone.appendChild(note('L’envoi n’a pas pu être noté.', 'rel-erreur'));
        zone.appendChild(rangee(
          bouton('Réessayer', function () { enregistrer(e, zone); }, 'rel-principal'),
          bouton('Fermer', function () { accueil(e, zone); })
        ));
      });
    }

    // Changement de compte : tout ce qui est à l'écran est effacé.
    function reinitialiser() { etat = neuf(); vider(corps); }

    return {
      ouvrir: ouvrir,
      reinitialiser: reinitialiser,
      surSession: function (uid) { if (!uid || (etat.uid && etat.uid !== uid)) reinitialiser(); }
    };
  }

  root.RelanceEcran = { monter: monter };
})(typeof window !== 'undefined' ? window : globalThis);
