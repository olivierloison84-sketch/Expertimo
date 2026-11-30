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
    'E-mail : favori.exemple@example.test', 'Ville : Villetest', 'Répondre dans la messagerie', 'Référence : 54321'].join('\n')
});
// Gabarit SeLoger : fiche du bien, coordonnées de l'acquéreur (adresse en lien + affichée, bouton « Répondre » et ses liens, numéro en lien + affiché),
// puis texte du pied et numéro du portail (un « tel: » de plus, jamais celui de l'acquéreur). o.tel / o.email = false : l'acquéreur n'en a pas.
export const seloger = (o = {}) => {
  const email = o.email ?? 'dominique.exemple@example.test', tel = o.tel ?? '0687654321';
  return nouveau({
    expediteur: 'SeLoger <contact@lead.seloger.com>', sujet: 'Un acquéreur est intéressé par un de vos biens',
    corps_texte: ['Acquéreur intéressé', `${o.nom ?? 'Dominique Exemple'} s'intéresse à ce`, 'bien', 'Appartement', `Ref. de l'annonce : ${o.ref ?? '1234_56789'}`,
      ...(o.email === false ? [] : [`mailto:${email}`, email, `mailto:${email}`, `mailto:${email}`]), 'Répondre',
      ...(o.tel === false ? [] : [`tel:${tel}`, `tel:${tel}`, tel]),
      'Pour répondre à cet acquéreur, utilisez les boutons ci-dessus.', 'Conseil : répondez vite', 'tel:+331 00 00 00 00'].join('\n'), ...o.sur
  });
};
// Même gabarit, en HTML seul : les liens mailto: / tel: sont des attributs href.
export const selogerHtml = (o = {}) => {
  const email = o.email ?? 'dominique.exemple@example.test', tel = o.tel ?? '0687654321';
  return nouveau({
    expediteur: 'SeLoger <contact@lead.seloger.com>', sujet: 'Un acquéreur est intéressé par un de vos biens', corps_texte: '',
    corps_html: `<html><body><div>Acquéreur intéressé</div><table><tr><td>Appartement</td></tr><tr><td>Ref. de l'annonce : ${o.ref ?? '1234_56789'}</td></tr></table>` +
      (o.email === false ? '' : `<table><tr><td>Email</td><td><a href="mailto:${email}">${email}</a></td></tr></table>`) +
      `<p>${o.nom ?? 'Dominique Exemple'} s'intéresse à ce bien</p>` +
      (o.email === false ? '<a href="#">Répondre</a>' : `<a href="mailto:${email}"><img src="x"></a><a href="mailto:${email}">Répondre</a>`) +
      (o.tel === false ? '' : `<a href="tel:${tel}"><img src="x"></a><a href="tel:${tel}">${tel}</a>`) +
      `<p>Pour répondre à cet acquéreur, utilisez les boutons ci-dessus. Conseil : <a href="tel:+33100000000">01 00 00 00 00</a></p></body></html>`
  });
};
export const bienici = (o = {}) => nouveau({
  expediteur: "Bien'ici <no_reply@bienici.com>", sujet: "Contact prospect-acquéreur pour votre annonce EX_00001 à Villetest",
  corps_html: `<html><body><!-- <?xml version="1.0" encoding="utf-8" ?><lead><ad><id>x1</id><reference></reference><city>Villetest</city><postalCode>00000</postalCode></ad><contact>${o.xml === false || o.tel === false ? '' : `<phone>${o.tel ?? '0611223344'}</phone>`}${o.xml === false || o.email === false ? '' : `<email>${o.email ?? 'alex.exemple@example.test'}</email>`}<date>${o.date ?? '2026-11-28T09:30:00+01:00'}</date></contact></lead> -->
    <div>Ses coordonnées</div><div>${o.nom ?? 'Alex Exemple'}</div>${o.tel === false ? '' : `<div>Téléphone : ${o.xml === false ? (o.tel ?? '06 11 22 33 44') : '06 11 22 33 44'}</div>`}${o.email === false ? '' : `<div>E-mail : ${o.email ?? 'alex.exemple@example.test'}</div>`}<div>RÉFÉRENCE : EX_00001</div>${o.pied ?? ''}</body></html>`
});
export const figaro = (o = {}) => nouveau({
  expediteur: '"Figaro Immobilier" <leads@immobilier.lefigaro.fr>', sujet: 'Figaro Immobilier vous adresse un contact - Annonce EX_00002',
  corps_texte: ['Voici ses coordonnées :', ...(o.email === false ? [] : ['Email :', o.email ?? 'sam.exemple@example.test']), 'Nom :', o.nom ?? 'Sam Exemple',
    ...(o.tel === false ? [] : ['Téléphone :', ...(o.tel === '' ? [] : [o.tel ?? '0699887766'])]),
    'Son message :', o.message ?? 'Je souhaite visiter ce bien. (message inventé)', 'Conseil : répondez vite', 'Nom :', 'Critère'].join('\n')
});
export const avendrealouer = (o = {}) => nouveau({
  expediteur: '"AVendreALouer.fr" <noreply@site.avendrealouer.fr>', sujet: 'Un particulier est intéressé par un de vos biens',
  corps_texte: ['Informations contact', `Nom : ${o.nom ?? 'Robin Exemple'}`, ...(o.email === false ? [] : [`Email : ${o.email ?? 'robin.exemple@example.test'}`]),
    ...(o.tel === false ? [] : [o.tel === '' ? 't&eacute;l&eacute;phone :' : `t&eacute;l&eacute;phone : ${o.tel ?? '0644556677'}`]),
    'Message :', o.message ?? 'Bonjour, ce bien est-il disponible ? (message inventé)', 'Caractéristiques', 'Maison 5 pièces'].join('\n')
});
export const brut = (entetes = {}) => Object.entries({ From: 'x@example.test', To: AGENT, ...entetes }).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\ncorps';
