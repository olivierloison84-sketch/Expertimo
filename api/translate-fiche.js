const { MODELE_IA } = require('./_modele');
const { createClient } = require('@supabase/supabase-js');
const { verifierAbonnementActif } = require('./_abonnement');

const ALLOWED_ORIGIN_PREFIXES = [
  'https://app.privency.fr',
  'https://expertimo-phi.vercel.app',
  'https://olivierloison84-sketch.github.io',
  'http://localhost'
];

function originFromReferer(referer) {
  try {
    const u = new URL(referer);
    return u.protocol + '//' + u.host;
  } catch (e) {
    return '';
  }
}

const TEXT_FIELDS = [
  'quartier', 'chargesDetail', 'fort1', 'fort2', 'fort3',
  'vig1', 'vig2', 'vig3', 'historiqueLibre', 'tension', 'delai', 'description'
];

// Langues cibles supportées. Pour en ajouter une : une entrée ici + les traductions
// d'interface côté template (I18N dans index.html).
const TARGET_LANGS = {
  en: { name: 'un anglais professionnel et immobilier', register: 'le registre d\'une agence de luxe' },
  pt: { name: 'un portugais européen professionnel et immobilier', register: 'le registre d\'une agence de luxe, avec un ton formel (jamais de tutoiement)',
    glossary: [
      'écris « dossier » (jamais « dossiê »), « e-mail » (avec trait d\'union), « projeto » (orthographe actuelle)',
      '« compromis de vente » = « contrato-promessa de compra e venda » (jamais « promessa » seul)',
      '« charges de copropriété » = « encargos de condomínio » ; « copropriété » = « condomínio »',
      '« non meublé » = « não mobilado »',
      '« cave » (local de rangement en sous-sol) = « arrecadação » ; garde « cave » seulement pour une cave à vin ; ne laisse jamais croire à un parking',
      '« conseiller » = « consultor »'
    ] },
  es: { name: 'un espagnol professionnel et immobilier', register: 'le registre d\'une agence de luxe, avec un ton formel (usted, jamais de tutoiement)',
    glossary: [
      '« compromis de vente » = « promesa de compraventa »',
      '« copropriété » = « comunidad de propietarios » ; « charges de copropriété » = « gastos de comunidad »',
      '« conseiller » (agent) = toujours « asesor », jamais « agente » ni « consultor »',
      '« cave » (local de rangement en sous-sol) = « trastero » ; « bodega » seulement pour une cave à vin ; ne laisse jamais croire à un parking'
    ] }
};

function buildSystemPrompt(lang) {
  const L = TARGET_LANGS[lang] || TARGET_LANGS.en;
  return [
  'Tu traduis fidèlement des textes libres de fiches immobilières, du français vers',
  L.name + ', style agence de luxe (destiné à des',
  'agences de luxe et des clients étrangers). Réponds UNIQUEMENT avec un objet JSON',
  'valide, sans texte autour, sans balises markdown ```, rien d\'autre que le JSON.',
  '',
  'Tu reçois un objet JSON avec des champs texte libre (certains peuvent être des',
  'chaînes vides) et trois tableaux : "diags" (objets avec une clé "result"),',
  '"renovations" (objets avec une clé "desc") et "guide" (objets avec une clé "texte").',
  '',
  'Renvoie un objet JSON avec EXACTEMENT les mêmes clés que celles reçues, dans le',
  'même ordre, avec les tableaux "diags", "renovations" et "guide" de la MÊME LONGUEUR et',
  'dans le MÊME ORDRE que ceux reçus — traduis uniquement leur clé "result" /',
  '"desc" / "texte" respectivement.',
  '',
  'Règles strictes :',
  '- Traduis fidèlement le sens, sans l\'enjoliver ni le résumer, dans ' + L.name + ' (' + L.register + ').',
  '- Conserve tels quels les nombres, unités, montants et symboles (€, m², %, DPE,',
  '  dates) — ne les convertis pas et ne les traduis pas.',
  '- Un champ vide ("" ou absent) reste une chaîne vide dans la réponse — ne',
  '  l\'invente jamais.',
  '- Ne renvoie aucune clé supplémentaire, aucun commentaire, aucune explication.'
  ].concat(L.glossary ? ['', 'Glossaire imposé (à appliquer strictement) :'].concat(L.glossary.map(function(g) { return '- ' + g; })) : []).join('\n');
}

function isBlank(v) {
  return v === null || v === undefined || (typeof v === 'string' && !v.trim());
}

module.exports = async function handler(req, res) {
  const originHeader = req.headers.origin || '';
  const refererHeader = req.headers.referer || '';
  const isAllowed = ALLOWED_ORIGIN_PREFIXES.some(function(prefix) {
    return originHeader.indexOf(prefix) === 0 || refererHeader.indexOf(prefix) === 0;
  });

  if (!isAllowed) {
    return res.status(403).json({ error: 'Origin not allowed' });
  }

  const allowedOrigin = originHeader || originFromReferer(refererHeader);

  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Lecture seule : un compte dont l'abonnement n'est pas actif ne peut plus générer de contenu de fiche.
  const authHeader = req.headers.authorization || '';
  const jwt = authHeader.indexOf('Bearer ') === 0 ? authHeader.slice(7).trim() : '';
  if (!jwt) {
    return res.status(401).json({ error: 'Authentification requise' });
  }
  if (!process.env.SUPABASE_SECRET_KEY) {
    return res.status(500).json({ error: 'Configuration serveur incomplète' });
  }
  const supabaseAdmin = createClient('https://hhqcumnatnslfjpsrmgb.supabase.co', process.env.SUPABASE_SECRET_KEY);
  const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
  const user = userData && userData.user;
  if (userErr || !user) {
    return res.status(401).json({ error: 'Session invalide ou expirée' });
  }
  const abo = await verifierAbonnementActif(supabaseAdmin, user.id);
  if (!abo.ok) {
    return res.status(abo.status).json({ error: abo.error, code: abo.code });
  }

  const input = req.body || {};
  const lang = Object.prototype.hasOwnProperty.call(TARGET_LANGS, input.lang) ? input.lang : 'en';

  const payload = {};
  TEXT_FIELDS.forEach(function(f) { payload[f] = typeof input[f] === 'string' ? input[f] : ''; });
  payload.diags = Array.isArray(input.diags)
    ? input.diags.map(function(d) { return { result: (d && typeof d.result === 'string') ? d.result : '' }; })
    : [];
  payload.renovations = Array.isArray(input.renovations)
    ? input.renovations.map(function(r) { return { desc: (r && typeof r.desc === 'string') ? r.desc : '' }; })
    : [];
  payload.guide = Array.isArray(input.guide)
    ? input.guide.slice(0, 12).map(function(g) { return { texte: (g && typeof g.texte === 'string') ? g.texte.slice(0, 2000) : '' }; })
    : [];

  // Rien à traduire : ne fait aucun appel inutile à l'API.
  const hasText = TEXT_FIELDS.some(function(f) { return !isBlank(payload[f]); })
    || payload.diags.some(function(d) { return !isBlank(d.result); })
    || payload.renovations.some(function(r) { return !isBlank(r.desc); })
    || payload.guide.some(function(g) { return !isBlank(g.texte); });

  if (!hasText) {
    return res.status(200).json(payload);
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'ANTHROPIC_API_KEY not configured on server' });
  }

  try {
    const body = {
      model: MODELE_IA,
      max_tokens: 9000,
      thinking: { type: 'between_tools' },
      output_config: { effort: 'low' },
      system: buildSystemPrompt(lang),
      messages: [
        { role: 'user', content: JSON.stringify(payload) }
      ]
    };

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(body)
    });

    const data = await response.json();

    if (!response.ok) {
      console.error('[api/translate-fiche] Anthropic error:', data);
      return res.status(response.status).json({ error: (data.error && data.error.message) || 'Erreur API Anthropic' });
    }

    const rawText = (data.content || []).filter(function(b) { return b && b.type === 'text'; }).map(function(b) { return b.text; }).join('');
    if (!rawText) {
      return res.status(502).json({ error: 'Réponse IA vide ou inattendue' });
    }

    const cleaned = rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();

    let translated;
    try {
      translated = JSON.parse(cleaned);
    } catch (e) {
      console.error('[api/translate-fiche] JSON parse failed:', cleaned);
      return res.status(502).json({ error: "L'IA n'a pas renvoyé un JSON valide, réessayez." });
    }

    if (!translated || typeof translated !== 'object' || Array.isArray(translated)) {
      return res.status(502).json({ error: 'Réponse IA invalide (pas un objet)' });
    }

    // Reconstruit un objet garanti conforme (mêmes clés, mêmes longueurs de tableaux
    // que la requête), au cas où le modèle omettrait ou déborderait légèrement.
    const result = {};
    TEXT_FIELDS.forEach(function(f) {
      result[f] = (typeof translated[f] === 'string') ? translated[f] : payload[f];
    });
    result.diags = payload.diags.map(function(d, i) {
      var t = Array.isArray(translated.diags) ? translated.diags[i] : null;
      return { result: (t && typeof t.result === 'string') ? t.result : d.result };
    });
    result.renovations = payload.renovations.map(function(r, i) {
      var t = Array.isArray(translated.renovations) ? translated.renovations[i] : null;
      return { desc: (t && typeof t.desc === 'string') ? t.desc : r.desc };
    });

    result.guide = payload.guide.map(function(g, i) {
      var t = Array.isArray(translated.guide) ? translated.guide[i] : null;
      return { texte: (t && typeof t.texte === 'string') ? t.texte : g.texte };
    });

    return res.status(200).json(result);
  } catch (err) {
    console.error('[api/translate-fiche] Error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
};
