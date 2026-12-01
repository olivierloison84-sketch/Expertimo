// Modèle IA utilisé par Privency : un seul endroit à modifier.
// La variable Vercel IA_MODELE, si elle est définie, remplace la valeur par défaut (redéploiement nécessaire).
// Avant de changer de modèle : lire le guide de migration Anthropic, les paramètres acceptés varient d'un modèle à l'autre.
const MODELE_IA = process.env.IA_MODELE || 'claude-sonnet-5-5';

module.exports = { MODELE_IA };
