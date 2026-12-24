// Les 4 mails de suivi. Logique pure. Les réponses du formulaire sont saisies par un tiers : seules les valeurs
// prévues par les listes du formulaire et le budget (chiffres) sont reprises, jamais un texte libre.
const TYPES = ['Maison', 'Appartement', 'Terrain', 'Immeuble', 'Local ou commerce', 'Parking ou garage'];

const propre = (v, max = 120) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const nomExpediteur = v => propre(v, 80).replace(/["<>@,;:\\()[\]]/g, '').trim();
export function adresse(v) {
  const t = String(v == null ? '' : v).trim().toLowerCase();
  return /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(t) ? t : '';
}

export function resumer(r) {
  const types = (Array.isArray(r && r.type) ? r.type : []).filter(t => TYPES.includes(t)).map(t => t.toLowerCase());
  const budget = Number(String((r && r.budget) || '').replace(/[^0-9]/g, ''));
  const morceaux = [];
  if (types.length) morceaux.push(types.join(' ou '));
  if (budget >= 10000 && budget <= 20000000) morceaux.push('budget de ' + String(budget).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' €');
  return morceaux.join(', ');
}

// Rappels à qui n'a pas rempli le formulaire.
export function composerRappel({ etape, agentNom, agentReseau, lienFormulaire, lienStop }) {
  const modeles = {
    1: ['Un petit rappel au sujet de votre recherche', [
      'Je me permets de revenir vers vous : votre recherche immobilière est-elle toujours en cours ?',
      'Quelques minutes suffisent pour me dire ce que vous cherchez, et je ne vous proposerai que des biens qui vous correspondent :']],
    2: ['Deux minutes pour ne pas passer à côté du bon bien', [
      'Sans connaître votre budget, votre secteur et ce qui compte pour vous, je ne peux pas vous prévenir quand un bien qui vous convient se présente.',
      'Vous pouvez me l\'indiquer ici :']],
    3: ['Dernier message de ma part', [
      'C\'est mon dernier message : je ne veux pas vous importuner.',
      'Si vous cherchez toujours, ce formulaire reste le moyen le plus simple de me le faire savoir :']]
  };
  if (!modeles[etape]) return null;
  const [objet, corps] = modeles[etape];
  return { objet, texte: ['Bonjour,', '', ...corps.flatMap(l => [l, '']).slice(0, -1), lienFormulaire, '', 'Bien à vous,', signature(agentNom, agentReseau), '',
    'Ne plus recevoir ces messages : ' + lienStop].join('\n') };
}

const signature = (agentNom, agentReseau) => {
  const reseau = propre(agentReseau, 80);
  return propre(agentNom) + (reseau ? ', conseiller immobilier indépendant (agent commercial) chez ' + reseau : '');
};

export function composer({ etape, reponses, agentNom, agentReseau, lienStop }) {
  const r = reponses || {};
  const critere = resumer(r), vend = r.depend_vente === 'Oui';
  const modeles = {
    1: ['Votre recherche : ai-je bien noté ?', [
      'Merci d\'avoir rempli mon formulaire.' + (critere ? ' J\'ai noté : ' + critere + '.' : ''),
      'Si quelque chose a changé ou manque, répondez simplement à ce mail.']],
    2: r.etude === 'Non' ? ['Avant de visiter : votre financement', [
      'Vous m\'avez indiqué ne pas avoir encore fait d\'étude de financement. C\'est souvent la première chose à faire : elle fixe votre budget réel et rassure le vendeur au moment d\'une offre.',
      'Voulez-vous que nous en parlions ?']] : ['Où en êtes-vous dans vos recherches ?', [
      'Avez-vous visité des biens ces derniers jours ? Ce qui vous a plu ou déplu m\'aide à mieux cibler.',
      'Répondez en une ligne, cela suffit.']],
    3: vend ? ['Votre bien à vendre', [
      'Vous devez vendre un bien pour acheter. Connaître son prix de vente permet de savoir précisément ce que vous pouvez acheter, et quand.',
      'Je peux vous proposer une estimation. Répondez « estimation » et je vous recontacte.']] : ['Votre recherche est-elle toujours d\'actualité ?', [
      'Un mois a passé depuis votre réponse. Vos critères ont-ils évolué (secteur, surface, budget) ?',
      'Répondez à ce mail et je mets à jour votre recherche.']],
    4: ['Dois-je continuer à suivre votre recherche ?', [
      'C\'est mon dernier message automatique.',
      'Si vous cherchez toujours, répondez « oui » et je continue à vous suivre personnellement. Sinon, vous n\'avez rien à faire.']]
  };
  if (!modeles[etape]) return null;
  const [objet, corps] = modeles[etape];
  return { objet, texte: ['Bonjour,', '', ...corps.flatMap(l => [l, '']), 'Bien à vous,',
    signature(agentNom, agentReseau), '',
    'Ne plus recevoir ces messages : ' + lienStop].join('\n') };
}
