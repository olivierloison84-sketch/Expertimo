// Un compte en lecture seule (abonnement inactif) peut supprimer ses fiches, jamais celles d'un autre.
// Lancer : node tests/suppression-lecture-seule.test.js   (données entièrement inventées, aucun accès réseau)
const Module = require('module'), assert = require('assert'), fs = require('fs'), path = require('path');

const state = { agents: { u1: { subscription_status: 'inactive' } }, fiches: {}, prive: {}, githubSupprimes: [], abonnementLu: 0 };
function db() {
  return {
    auth: { getUser: async (jwt) => ({ data: { user: jwt === 'jwt-u1' ? { id: 'u1' } : null }, error: jwt === 'jwt-u1' ? null : {} }) },
    from(t) {
      if (t === 'agents') state.abonnementLu++;
      const q = { f: [] };
      const chain = {
        select() { return chain; },
        delete() { q.del = true; return chain; },
        eq(k, v) { q.f.push([k, v]); return chain; },
        maybeSingle: async () => ({ data: t === 'agent_fiches' ? (state.fiches[q.f[0][1]] || null) : (state.agents[q.f[0][1]] || null), error: null }),
        then(res, rej) {
          if (q.del) { const reg = t === 'agent_fiches' ? state.fiches : state.prive; delete reg[q.f[0][1]]; }
          return Promise.resolve({ data: null, error: null }).then(res, rej);
        }
      };
      return chain;
    }
  };
}
const orig = Module._load;
Module._load = function (req, ...a) {
  if (req === '@supabase/supabase-js') return { createClient: db };
  return orig.call(this, req, ...a);
};
process.env.SUPABASE_SECRET_KEY = 'sb'; process.env.GITHUB_TOKEN = 'gh';
global.fetch = async (url, opts) => {
  if (opts && opts.method === 'DELETE') { state.githubSupprimes.push(decodeURIComponent(url.split('/').pop())); return { ok: true, status: 200, json: async () => ({}) }; }
  return { ok: true, status: 200, json: async () => ({ sha: 'abc' }) };
};
const handler = require('../api/fiche-delete.js');

function appeler(body, jwt) {
  return new Promise(resolve => {
    const res = { c: 0, h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.c = c; return this; }, json(j) { resolve({ c: this.c, j }); }, end() { resolve({ c: this.c }); } };
    handler({ method: 'POST', headers: { origin: 'https://app.privency.fr', authorization: jwt ? 'Bearer ' + jwt : '' }, body }, res);
  });
}

(async () => {
  state.fiches['a-1-FINAL.html'] = { agent_user_id: 'u1' };
  state.fiches['autre-FINAL.html'] = { agent_user_id: 'u2' };
  state.prive['a-1-FINAL.html'] = { filename: 'a-1-FINAL.html' };

  let r = await appeler({ filename: 'a-1-FINAL.html' }, 'jwt-u1');
  assert.equal(r.c, 200, 'compte inactif : suppression de sa propre fiche acceptée');
  assert.ok(!state.fiches['a-1-FINAL.html'] && !state.prive['a-1-FINAL.html'], 'fiche et données privées effacées');
  assert.deepEqual(state.githubSupprimes, ['a-1-FINAL.html'], 'fichier retiré du dépôt');
  assert.equal(state.abonnementLu, 0, 'l\'abonnement n\'est pas consulté pour supprimer');

  r = await appeler({ filename: 'autre-FINAL.html' }, 'jwt-u1');
  assert.equal(r.c, 403, 'la fiche d\'un autre agent reste interdite');
  assert.ok(state.fiches['autre-FINAL.html'], 'fiche de l\'autre agent intacte');

  r = await appeler({ filename: 'a-1-FINAL.html' }, 'jwt-inconnu');
  assert.equal(r.c, 401, 'sans session valide : refusé');

  // Côté écran : plus de garde « lecture seule » dans supprimerFiche, mais toujours dans la création et la modification.
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8');
  const debut = app.indexOf('async function supprimerFiche(');
  const corps = app.slice(debut, debut + app.slice(debut).search(/\r?\n\}\r?\n/));
  assert.ok(debut > 0 && !/_lectureSeule\(\)/.test(corps), 'supprimerFiche ne bloque pas la lecture seule');
  assert.ok((app.match(/if \(_lectureSeule\(\)\) return;/g) || []).length >= 5, 'les autres actions gardent la lecture seule');

  console.log('ok suppression en lecture seule');
})().catch(e => { console.error(e); process.exit(1); });
