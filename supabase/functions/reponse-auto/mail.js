// Texte de la réponse automatique. Logique pure (ni base ni réseau).
// bien_reference vient d'un mail de portail : contenu NON FIABLE. Il n'est jamais recopié : la description est
// reconstruite à partir des seuls éléments reconnus (type, pièces, surface, ville suivie d'un code postal).
// Le prénom de l'acquéreur, lui aussi tiré du mail, n'est pas utilisé. La ville de la fiche non plus : c'est
// souvent celle de l'acquéreur, pas celle du bien.
const PORTAILS = {
  seloger: 'SeLoger', leboncoin: 'Leboncoin', bienici: "Bien'ici", figaro: 'Figaro Immobilier', figaroimmo: 'Figaro Immobilier',
  figaroimmobilier: 'Figaro Immobilier', avendrealouer: 'A Vendre A Louer', logicimmo: 'Logic-Immo'
};
const TYPES = ['maison', 'appartement', 'studio', 'pavillon', 'villa', 'duplex', 'loft', 'immeuble', 'terrain', 'parking', 'garage', 'box'];

export function propre(v, max = 100) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}
const sansAccents = s => propre(s, 200).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function portail(v) {
  const k = sansAccents(v).replace(/[^a-z]/g, '');
  return Object.hasOwn(PORTAILS, k) ? PORTAILS[k] : '';
}

// « maison de 4 pièces, 65 m², à Massy » ; '' si le bien n'est pas reconnu.
export function decrireBien(reference) {
  const t = propre(reference, 160), n = sansAccents(reference);
  if (t.includes('|') || /\b(recherche|inconnu|local|locaux|commerce|bureaux?)\b/.test(n)) return '';
  const type = TYPES.find(x => new RegExp('\\b' + x + '\\b').test(n));
  if (!type) return '';
  const p = /\b(\d{1,2})\s*(?:pieces?|p)\b/.exec(n) || /\b[tf]([1-9])\b/.exec(n);
  const s = /(?:^|[^\d_])(\d{1,4}(?:[.,]\d{1,2})?)\s*m(?:2|²)(?![a-z0-9])/.exec(n);
  const lieu = /(?:m²|m2|€)\s+(\p{Lu}[\p{L}'’-]{1,40})\s+\d{5}\b/u.exec(t);
  let texte = type;
  if (p && +p[1] > 0 && type !== 'studio') texte += ' de ' + +p[1] + (+p[1] > 1 ? ' pièces' : ' pièce');
  if (s) texte += ', ' + s[1].replace('.', ',') + ' m²';
  if (lieu) texte += (texte.includes(',') ? ', à ' : ' à ') + lieu[1];
  return texte;
}

// Une seule adresse, sans séparateur ni caractère pouvant ajouter un destinataire.
export function adresse(v) {
  const t = String(v == null ? '' : v).trim().toLowerCase();
  return /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(t) ? t : '';
}

// Nom affiché de l'expéditeur : sans rien qui puisse changer l'adresse d'envoi.
export const nomExpediteur = v => propre(v, 80).replace(/["<>@,;:\\()[\]]/g, '').trim();

export function composer({ portailSource, bienReference, agentNom, agentReseau, lien }) {
  const nom = propre(agentNom, 120), reseau = propre(agentReseau, 80), p = portail(portailSource);
  const bien = decrireBien(bienReference);
  return {
    objet: bien ? 'Votre demande : ' + bien : 'Votre demande au sujet d\'un bien',
    texte: [
      'Bonjour,',
      '',
      'Je suis ' + nom + ', conseiller immobilier' + (reseau ? ' indépendant (agent commercial) chez ' + reseau : '') + '.',
      '',
      'J\'ai bien reçu votre demande' + (p ? ' via ' + p : '') + (bien ? ' au sujet de ce bien : ' + bien + '.' : ' au sujet d\'un bien.'),
      '',
      'Pour vous répondre précisément, dites-moi en quelques minutes ce que vous cherchez :',
      lien,
      '',
      'Si vous ne souhaitez pas de réponse, répondez « stop ».',
      '',
      'Bien à vous,',
      nom
    ].join('\n')
  };
}
