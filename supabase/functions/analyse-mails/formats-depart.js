// Formats de départ du registre parser_formats (LOT 2). Aucune donnée personnelle : domaines publics de portails, mots de gabarit.
// Seuls les formats pour lesquels un exemple réel a été observé (11/11/2026). Ces valeurs sont recopiées dans le fichier SQL
// 06-formats-portails.sql (dossier privé, hors dépôt) ; le test vérifie qu'elles restent identiques.
// motif_expediteur : domaines attendus (égal ou sous-domaine de l'adresse RÉELLE d'expéditeur), séparés par des virgules.
// motif_sujet : fragments (« | » = ou) cherchés dans l'objet, sans tenir compte des majuscules ni des accents.
export const FORMATS_DEPART = [
  {
    code: 'leboncoin-v1', portail: 'leboncoin', reseau: null, motif_expediteur: 'messagerie.leboncoin.fr',
    motif_sujet: 'un nouveau contact pour', marqueur_corps: null,
    regles_extraction: {
      extracteur: 'libelles', prenom_expediteur_suffixe: ' via leboncoin',
      champs: { email: ['e-mail', 'email'], telephone: ['telephone'], prenom: ['prenom'], nom: ['nom'], ville: ['ville'], reference: ['reference'] }
    }
  },
  {
    code: 'seloger-v1', portail: 'seloger', reseau: null, motif_expediteur: 'lead.seloger.com',
    motif_sujet: 'est interesse par un de vos biens', marqueur_corps: null,
    regles_extraction: { extracteur: 'seloger', reference: ["ref. de l'annonce"] }
  },
  {
    code: 'bienici-v1', portail: 'bienici', reseau: null, motif_expediteur: 'bienici.com',
    motif_sujet: 'contact prospect-acquereur pour votre annonce', marqueur_corps: null,
    regles_extraction: { extracteur: 'bienici' }
  },
  {
    code: 'figaro-v1', portail: 'figaro', reseau: null, motif_expediteur: 'immobilier.lefigaro.fr',
    motif_sujet: 'vous adresse un contact', marqueur_corps: null,
    regles_extraction: {
      extracteur: 'libelles', reference_sujet_apres: 'Annonce ',
      champs: { email: ['email'], nom_complet: ['nom'], telephone: ['telephone'], message: ['son message'] },
      fin_message: ['conseil', 'transaction', 'types de biens', 'localisation', 'budget max.']
    }
  },
  {
    code: 'avendrealouer-v1', portail: 'avendrealouer', reseau: null, motif_expediteur: 'site.avendrealouer.fr',
    motif_sujet: 'est interesse par un de vos biens', marqueur_corps: null,
    regles_extraction: {
      extracteur: 'libelles',
      champs: { email: ['email'], nom_complet: ['nom'], telephone: ['telephone'], message: ['message'] },
      fin_message: ['caracteristiques', 'informations contact']
    }
  }
];
