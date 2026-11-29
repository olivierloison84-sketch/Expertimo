// Mails de test du LOT 2 : TOUS inventés. Ils reproduisent la FORME des gabarits de portails (libellés, balises, ordre des lignes),
// jamais le contenu de vrais mails. Personnes fictives, adresses en example.test, numéros fictifs.
const NBSP = ' ';
export const AGENT = 'agent.fictif@example.test';
let n = 0;
const nouveau = (o) => ({ id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0'), agent_user_id: 'agent-1', recu_le: '2026-11-28T10:00:00.000Z', corps_html: '', ...o });

export const leboncoin = (o = {}) => nouveau({
  expediteur: `"${o.prenom ?? 'Camille'} via leboncoin" <a1b2c3@messagerie.leboncoin.fr>`,
  sujet: 'Un nouveau contact pour "Appartement 3 pièces 65 m²" sur leboncoin',
  corps_texte: ['Bonjour Agent Fictif,', 'Vous avez un nouveau contact.',
    ...(o.nom === false ? [] : [`Prénom : ${o.prenom ?? 'Camille'}`, `Nom : ${o.nom ?? 'Exemple'}`]),
    ...(o.email === false ? [] : [`E-mail : ${o.email ?? 'camille.exemple@example.test'}`]),
    ...(o.tel === false ? [] : [`Téléphone : ${o.tel ?? '06' + NBSP + '12' + NBSP + '34' + NBSP + '56' + NBSP + '78'}`]),
    'Ville : Villetest', 'Raison du contact : Demander une visite', 'Type de recherche : Résidence principale',
    `Référence : ${o.ref ?? '12345'}`, 'Répondre dans la messagerie'].join('\n'), ...o.sur
});
// Gabarit « favori » réellement observé : e-mail, ville, référence, mais ni nom ni téléphone.
export const leboncoinFavori = () => nouveau({
  expediteur: '"leboncoin" <z9y8x7@messagerie.leboncoin.fr>', sujet: 'Un nouveau contact pour "Appartement 2 pièces 51 m²" sur leboncoin',
  corps_texte: ['Bonjour Agent Fictif,', 'Une personne a mis votre annonce en favori et souhaite vous en informer. Contactez-la rapidement.',
    'E-mail : favori.exemple@example.test', 'Ville : Villetest', 'Référence : 54321'].join('\n')
});
export const seloger = (o = {}) => nouveau({
  expediteur: 'SeLoger <contact@lead.seloger.com>', sujet: 'Un acquéreur est intéressé par un de vos biens',
  corps_texte: ['Acquéreur intéressé', `${o.nom ?? 'Dominique Exemple'} s'intéresse à ce`, 'bien', 'Appartement', `Ref. de l'annonce : ${o.ref ?? '1234_56789'}`,
    `mailto:${o.email ?? 'dominique.exemple@example.test'}`, 'Répondre', `tel:${o.tel ?? '0687654321'}`, 'tel:+331 00 00 00 00'].join('\n'), ...o.sur
});
export const bienici = (o = {}) => nouveau({
  expediteur: "Bien'ici <no_reply@bienici.com>", sujet: "Contact prospect-acquéreur pour votre annonce EX_00001 à Villetest",
  corps_html: `<html><body><!-- <?xml version="1.0" encoding="utf-8" ?><lead><ad><id>x1</id><reference></reference><city>Villetest</city><postalCode>00000</postalCode></ad><contact><phone>${o.tel ?? '0611223344'}</phone><email>${o.email ?? 'alex.exemple@example.test'}</email><date>${o.date ?? '2026-11-28T09:30:00+01:00'}</date></contact></lead> -->
    <div>Ses coordonnées</div><div>${o.nom ?? 'Alex Exemple'}</div><div>Téléphone : 06 11 22 33 44</div><div>E-mail : ${o.email ?? 'alex.exemple@example.test'}</div><div>RÉFÉRENCE : EX_00001</div></body></html>`
});
export const figaro = (o = {}) => nouveau({
  expediteur: '"Figaro Immobilier" <leads@immobilier.lefigaro.fr>', sujet: 'Figaro Immobilier vous adresse un contact - Annonce EX_00002',
  corps_texte: ['Voici ses coordonnées :', 'Email :', o.email ?? 'sam.exemple@example.test', 'Nom :', o.nom ?? 'Sam Exemple', 'Téléphone :', o.tel ?? '0699887766',
    'Son message :', o.message ?? 'Je souhaite visiter ce bien. (message inventé)', 'Conseil : répondez vite', 'Nom :', 'Critère'].join('\n')
});
export const avendrealouer = (o = {}) => nouveau({
  expediteur: '"AVendreALouer.fr" <noreply@site.avendrealouer.fr>', sujet: 'Un particulier est intéressé par un de vos biens',
  corps_texte: ['Informations contact', `Nom : ${o.nom ?? 'Robin Exemple'}`, `Email : ${o.email ?? 'robin.exemple@example.test'}`, 't&eacute;l&eacute;phone : 0644556677',
    'Message :', o.message ?? 'Bonjour, ce bien est-il disponible ? (message inventé)', 'Caractéristiques', 'Maison 5 pièces'].join('\n')
});
export const brut = (entetes = {}) => Object.entries({ From: 'x@example.test', To: AGENT, ...entetes }).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\ncorps';
