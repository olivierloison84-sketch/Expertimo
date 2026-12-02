// Surveillance du suivi des mails : décisions d'alerte et textes des e-mails (mode « sante-mails »).
// Module sans dépendance, testé sous Node. Aucune donnée personnelle : seulement le nom du contrôle, des compteurs et des heures.
// Les contrôles eux-mêmes sont calculés par la fonction SQL mail_sante() (lecture seule, fichier hors dépôt).
import { esc } from './format.js';

export const RAPPEL_MS = 6 * 3600 * 1000;   // une alerte par problème, renvoyée au plus toutes les 6 h tant qu'il dure
export const CONTROLES = ['analyse_taches', 'mails_a_analyser', 'mails_en_erreur', 'purge'];

const TITRES = {
  analyse_taches: "l'analyse des mails",
  mails_a_analyser: 'mails en attente d\'analyse',
  mails_en_erreur: "mails en erreur d'analyse",
  purge: 'la purge à 90 jours'
};
const MOTIFS = {
  tache_absente: 'la tâche planifiée est absente ou désactivée',
  aucune_execution: "la tâche planifiée ne s'est pas exécutée ces 30 dernières minutes",
  executions_en_echec: "des exécutions de la tâche planifiée ont échoué ces 30 dernières minutes",
  reponses_http_non_200: 'des appels de fonctions ont reçu une réponse autre que « OK » ces 30 dernières minutes (toutes fonctions confondues)',
  derniere_execution_en_echec: 'la dernière exécution a échoué',
  pas_d_execution_reussie: "aucune exécution réussie depuis plus de 26 heures"
};

// Nombre entier sûr : une valeur inattendue (texte, adresse…) ne peut jamais arriver dans le mail.
const entier = (v) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n >= 0 && n < 1e9 ? n : null; };
const pluriel = (n, un, plusieurs) => n + ' ' + (n > 1 ? plusieurs : un);

export function heureParis(date) {
  const d = date instanceof Date ? date : new Date(date);
  try { return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }); }
  catch (e) { return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; }
}

// lignes : résultat de mail_sante() ; etats : résultat de mail_sante_etat_lire() ; maintenant : Date.
// Retourne les envois à faire : [{ cle, type: 'panne' | 'retabli', ligne }]. Rien n'est marqué ici : le marquage suit un envoi réussi.
export function decider(lignes, etats, maintenant) {
  const etat = {};
  (etats || []).forEach((e) => { if (e && CONTROLES.includes(e.cle)) etat[e.cle] = e; });
  const envois = [];
  const vus = {};
  (lignes || []).forEach((l) => {
    if (!l || !CONTROLES.includes(l.cle) || vus[l.cle]) return;   // contrôle inconnu ou en double : ignoré
    vus[l.cle] = true;
    const e = etat[l.cle] || { en_panne: false, derniere_alerte_at: null };
    if (l.ko === true) {
      const derniere = e.derniere_alerte_at ? Date.parse(e.derniere_alerte_at) : NaN;
      const due = !e.en_panne || !Number.isFinite(derniere) || maintenant.getTime() - derniere >= RAPPEL_MS;
      if (due) envois.push({ cle: l.cle, type: 'panne', ligne: l });
    } else if (l.ko === false && e.en_panne) {
      envois.push({ cle: l.cle, type: 'retabli', ligne: l });
    }
  });
  return envois;
}

function wrap(inner) {
  return '<div style="font-family:Arial,sans-serif;font-size:15px;color:#0F1A16;line-height:1.6;max-width:560px;">' + inner + '</div>';
}

function lignesDetail(l) {
  const out = [];
  const m = MOTIFS[l.motif];
  if (m) out.push('Constat : ' + m + '.');
  const n1 = entier(l.n1), n2 = entier(l.n2), age = entier(l.age_min);
  switch (l.cle) {
    case 'analyse_taches':
      if (n1) out.push(pluriel(n1, 'exécution en échec', 'exécutions en échec') + ' sur les 30 dernières minutes.');
      if (n2) out.push(pluriel(n2, 'réponse HTTP non conforme', 'réponses HTTP non conformes') + ' sur les 30 dernières minutes.');
      break;
    case 'mails_a_analyser':
      if (n1) out.push(pluriel(n1, 'mail attend', 'mails attendent') + " d'être analysé" + (n1 > 1 ? 's' : '') + (age ? ' ; le plus ancien depuis ' + age + ' min.' : '.'));
      break;
    case 'mails_en_erreur':
      if (n1) out.push(pluriel(n1, 'mail est', 'mails sont') + " en erreur d'analyse.");
      break;
    case 'purge':
      if (n1 != null) out.push('Dernière exécution réussie : il y a environ ' + n1 + ' h.');
      break;
  }
  return out;
}

// Texte d'une alerte (panne ou rétabli). Aucune donnée personnelle.
export function buildSante({ cle, type, ligne }, maintenant) {
  const nom = TITRES[cle];
  if (!nom) return null;
  const quand = heureParis(maintenant);
  if (type === 'retabli') {
    return {
      subject: '[Privency] Rétabli : ' + nom,
      html: wrap('<p><b>✅ Rétabli : ' + esc(nom) + '</b></p><p>Le contrôle est de nouveau au vert (constaté le ' + esc(quand) + ').</p>'
        + '<p style="font-size:12px;color:#667085;">Surveillance du suivi des mails — message envoyé une seule fois.</p>')
    };
  }
  const items = lignesDetail(ligne || {}).map((t) => '<li>' + esc(t) + '</li>').join('');
  return {
    subject: '[Privency] Alerte suivi des mails : ' + nom,
    html: wrap('<p><b>⚠️ Alerte : ' + esc(nom) + '</b></p><p>Détectée le ' + esc(quand) + ' (heure de Paris).</p>'
      + (items ? '<ul style="margin:0 0 8px;padding-left:18px;">' + items + '</ul>' : '')
      + '<p style="font-size:12px;color:#667085;">Surveillance du suivi des mails — ce message est renvoyé au plus toutes les 6 heures tant que le problème dure, puis un message « rétabli » est envoyé une seule fois. Il ne contient aucune donnée d\'acquéreur.</p>')
  };
}

// Message de test : une vraie alerte, sans fausse panne et sans rien écrire.
export function buildTest(maintenant) {
  return {
    subject: '[Privency] Test : surveillance du suivi des mails',
    html: wrap('<p><b>🧪 Message de test</b></p><p>Envoyé le ' + esc(heureParis(maintenant)) + " (heure de Paris). La surveillance du suivi des mails peut vous joindre à cette adresse.</p>"
      + '<p style="font-size:12px;color:#667085;">Aucune panne détectée : ce message ne change aucun état.</p>')
  };
}
