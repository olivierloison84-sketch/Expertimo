// Vérifie sur un vrai Postgres (PGlite) : supabase-notifications-report-alertes.sql (alertes au-delà du plafond
// reportées au lieu d'être perdues) et supabase-fiche-heartbeat-durcissement-2.sql. Données inventées.
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const A1 = '11111111-1111-1111-1111-111111111111', A2 = '22222222-2222-2222-2222-222222222222', X = '99999999-9999-9999-9999-999999999999';
const db = new PGlite();
await db.exec(`
create schema auth; create role anon; create role authenticated; create role service_role;
alter default privileges in schema public grant all on tables to anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid', true),'')::uuid $$;
insert into auth.users values ('${A1}'), ('${A2}');
create table public.agent_fiches(agent_user_id uuid, filename text unique, label text);
create table public.fiche_views(id bigserial primary key, client_nom text, bien_adresse text, evenement text, fiche_path text, agent_id uuid, created_at timestamptz default now());
alter table public.fiche_views enable row level security;
grant usage on schema auth to anon, authenticated; grant select on public.agent_fiches to authenticated;
insert into public.agent_fiches values ('${A1}','a-FINAL.html','12 rue des Lilas'), ('${A2}','b-FINAL.html','1 rue B'), ('${A1}','court.html','Lien court');`);
const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
await db.exec(rd('supabase-agent-profiles.sql').replace(/create policy/g, '-- create policy').replace(/^\s*on public\.agent_profiles.*$/gm, '').replace(/^\s*(to|using|with check).*$/gm, '').replace(/^-- create policy.*\n/gm, ''));
for (const f of ['supabase-fiche-sessions.sql', 'supabase-fiche-questions.sql', 'supabase-fiche-documents.sql', 'supabase-fiche-retours.sql', 'supabase-vendeur.sql']) await db.exec(rd(f).split('-- Rétention : suppression automatique après 12 mois (à exécuter')[0]);
await db.exec(rd('supabase-notifications.sql').split('-- Planification (pg_cron)')[0]);
await db.exec(rd('supabase-notifications-v2.sql').split('-- Planification : résumé')[0]);
await db.exec(rd('supabase-notifications-participation.sql'));
await db.exec(rd('supabase-notifications-score-participation.sql').split('-- Planification')[0]);
const report = rd('supabase-notifications-report-alertes.sql');
await db.exec(report);
const hb = rd('supabase-fiche-heartbeat-durcissement-2.sql');
await db.exec(hb.split('-- Rétention')[0]); await db.exec(hb.split('-- Rétention')[0]);   // rejouable (hors pg_cron)

let bad = 0; const ok = (c, m) => { if (!c) { console.log('FAIL', m); bad++; } else console.log('ok', m); };
const q = async (s, p) => (await db.query(s, p)).rows;
const asSvc = async f => { await db.exec(`reset role; set role service_role`); try { return await f(); } finally { await db.exec(`reset role`); } };
const due = () => asSvc(() => q(`select * from public.notif_alertes_dues()`));
const marque = rows => asSvc(async () => { for (const x of rows) await db.query(`select public.notif_alerte_marque($1,$2)`, [x.agent_user_id, x.cle]); });
const P = '/fiches/a-FINAL.html';
const doc = (nom, minutes) => db.query(`insert into public.fiche_demandes_documents(fiche_path, client_nom, docs, created_at) values ($1, $2, '{DPE}', now() - ($3 || ' minutes')::interval)`, [P, nom, String(minutes)]);
const vieillir = h => db.exec(`update public.fiche_demandes_documents set created_at = created_at - interval '${h} hours';
  update public.fiche_retours set created_at = created_at - interval '${h} hours'; update public.fiche_views set created_at = created_at - interval '${h} hours';
  update public.notif_alertes_envoyees set sent_at = sent_at - interval '${h} hours';
  update public.notif_parametres set valeur = valeur - interval '${h} hours'; update public.agent_notif_prefs set updated_at = updated_at - interval '${h} hours'`);
const vider = () => db.exec(`delete from public.fiche_demandes_documents; delete from public.fiche_retours; delete from public.fiche_views; delete from public.notif_alertes_envoyees;
  delete from public.fiche_sessions; delete from public.fiche_questions`);

await db.exec(`insert into public.agent_profiles(user_id, prenom, email) values ('${A1}','Olivier','o@x.fr'), ('${A2}','Zoé','z@x.fr');
  insert into public.agent_notif_prefs(user_id, alertes_actives, resume_lundi, updated_at) values ('${A1}', true, false, now() - interval '1 hour'), ('${A2}', true, false, now() - interval '1 hour');
  update public.notif_parametres set valeur = now() - interval '1 hour'`);

// ───── Report des alertes ─────
for (const role of ['anon', 'authenticated']) {
  await db.exec(`reset role; set role ${role}`);
  let refus = 0; for (const s of ['select * from public.notif_alertes_dues()', 'select * from public.notif_parametres']) { try { await db.query(s); } catch (e) { refus++; } }
  ok(refus === 2, role + ' : ni notif_alertes_dues() ni notif_parametres');
}
await db.exec('reset role');

for (const [i, nom] of ['Ana', 'Bob', 'Cléo', 'Dan', 'Eve'].entries()) await doc(nom, 10 - i);
let d = await due();
ok(d.length === 3 && d.map(x => x.client_nom).join() === 'Ana,Bob,Cléo', 'plafond : 3 alertes sur 5, les plus anciennes d\'abord');
await marque(d);
ok((await due()).length === 0, 'plafond atteint : rien de plus dans les 24 h');
await vieillir(25);
d = await due();
ok(d.length === 2 && d.map(x => x.client_nom).join() === 'Dan,Eve', '25 h plus tard : les 2 alertes au-delà du plafond sont reportées, pas perdues');
await marque(d);
ok((await due()).length === 0, 'une fois envoyées : plus rien (pas de doublon)');

await vider();
await db.exec(`update public.notif_parametres set valeur = now() - interval '1 hour'; update public.agent_notif_prefs set updated_at = now() - interval '1 hour'`);
await doc('Avant', 120);
ok((await due()).length === 0, 'événement antérieur à la mise en place du report : jamais repêché');
await db.exec(`update public.notif_parametres set valeur = now() - interval '3 days'; update public.agent_notif_prefs set updated_at = now() - interval '20 minutes'`);
ok((await due()).length === 0, 'événement antérieur à la dernière modification des préférences (alertes coupées) : pas repêché');
await doc('Récent', 25);
d = await due(); ok(d.length === 1 && d[0].client_nom === 'Récent', 'mais un événement de moins de 30 min part comme avant');
await vider();
await db.exec(`update public.notif_parametres set valeur = now() - interval '30 days'; update public.agent_notif_prefs set updated_at = now() - interval '30 days'`);
await doc('Vieux', 8 * 24 * 60);
ok((await due()).length === 0, 'au-delà de 7 jours : plus d\'alerte');
await doc('Report', 3 * 24 * 60);
d = await due(); ok(d.length === 1 && d[0].client_nom === 'Report' && d[0].type === 'documents', 'dans les 7 jours : alerte reportée envoyée');
await db.query(`insert into public.fiche_retours(fiche_path, client_nom, reponses, created_at) values ($1, 'Rita', '{prix}', now() - interval '2 days')`, [P]);
d = await due(); ok(d.length === 2 && d[0].type === 'documents' && d[1].type === 'retour_visite', 'retours de visite aussi reportés, priorités inchangées');

// Offres : inchangées (30 minutes, hors plafond)
await vider();
await db.query(`insert into public.fiche_views(client_nom, evenement, fiche_path, created_at) values ('Olga', 'offre_soumise', $1, now() - interval '40 minutes')`, [P]);
ok((await due()).length === 0, 'offre de plus de 30 min : pas reportée (inchangé)');
for (const [i, nom] of ['F1', 'F2', 'F3', 'F4'].entries()) await doc(nom, 5 + i);
await marque((await due()).slice(0, 3));
await db.query(`insert into public.fiche_views(client_nom, evenement, fiche_path, created_at) values ('Oscar', 'offre_soumise', $1, now() - interval '2 minutes')`, [P]);
d = await due(); ok(d.length === 1 && d[0].type === 'offre', 'plafond atteint : l\'offre passe quand même (inchangé)');

// Participation : une ancienne participation n'est pas renvoyée après un e-mail plus récent
await vider();
const crush = s => 'crush_termine:' + JSON.stringify({ v: 1, m: 'solo', s, c: ['quotidien'], w: ['dpe'], a: 'AAAABBAA' });
await db.query(`insert into public.fiche_views(client_nom, evenement, fiche_path, created_at) values ('Marie', $2, $1, now() - interval '27 hours'), ('Marie', $3, $1, now() - interval '26 hours')`, [P, crush(70), crush(90)]);
const k = (await q(`select id from public.fiche_views where evenement = $1`, [crush(90)]))[0].id;
await db.query(`insert into public.notif_alertes_envoyees(agent_user_id, cle, sent_at) values ($1, $2, now() - interval '25 hours')`, [A1, 'part:' + P + '|marie|' + k]);
ok((await due()).length === 0, 'participation plus ancienne que le dernier e-mail : pas renvoyée, même après 24 h');
await db.query(`insert into public.fiche_views(client_nom, evenement, fiche_path) values ('Marie', $2, $1)`, [P, crush(95)]);
d = await due(); ok(d.length === 1 && d[0].type === 'crush' && JSON.parse(d[0].detail).s === 95, 'nouvelle participation après 24 h : une alerte');

const avant = (await q(`select valeur from public.notif_parametres`))[0].valeur;
await db.exec(report);
ok(+(await q(`select valeur from public.notif_parametres`))[0].valeur === +avant, 'fichier rejouable : la date de mise en place ne bouge pas');

// ───── fiche_heartbeat ─────
await vider();
const beat = (sess, path, duree, onglets = {}, agent = X) => db.query(`select public.fiche_heartbeat($1, $2, 'Marie', '12 rue', $3, $4, $5)`, [sess, path, agent, duree, JSON.stringify(onglets)]);
const sess = id => q(`select * from public.fiche_sessions where session_id = $1`, [id]).then(r => r[0]);
await db.exec(`reset role; set role anon`);
await beat('sessinconnue', '/fiches/inconnue-FINAL.html', 15);
await beat('sessionA0001', P, 15, { marche: 15 });
await beat('sessionEN001', '/fiches/a-EN-FINAL.html', 15);
await beat('sessioncourt', '/fiches/court.html', 15);
await beat('sessCourtEN1', '/fiches/court-EN.html', 15);
await db.exec('reset role');
ok(!(await sess('sessinconnue')), 'fiche non inscrite : rien enregistré');
const s1 = await sess('sessionA0001');
ok(s1 && s1.agent_id === A1, 'p_agent du visiteur ignoré : agent lu dans agent_fiches');
ok(!!(await sess('sessionEN001')) && !!(await sess('sessioncourt')) && !!(await sess('sessCourtEN1')), 'versions anglaises et liens courts inscrits acceptés');

await beat('sessionB0001', P, 14400, { marche: 14400 });
let s = await sess('sessionB0001');
ok(s.duree_sec === 60 && s.onglets.marche === 60, 'première mesure plafonnée à 60 s (au lieu de 4 h)');
await db.exec(`update public.fiche_sessions set started_at = now() - interval '100 seconds' where session_id = 'sessionB0001'`);
await beat('sessionB0001', P, 14400, { marche: 14400, prix: 90 });
s = await sess('sessionB0001');
ok(s.duree_sec >= 159 && s.duree_sec <= 161 && s.onglets.marche === s.duree_sec && s.onglets.prix === 90, 'durée et rubriques plafonnées au temps écoulé + 60 s : ' + s.duree_sec);
await db.exec(`update public.fiche_sessions set started_at = now() - interval '10 minutes' where session_id = 'sessionA0001'`);
await beat('sessionA0001', P, 300, { marche: 200 });
s = await sess('sessionA0001');
ok(s.duree_sec === 300 && s.onglets.marche === 200, 'visite normale (5 min de lecture en 10 min) : inchangée');
await beat('sessionA0001', P, 120);
ok((await sess('sessionA0001')).duree_sec === 300, 'la durée ne recule jamais (inchangé)');

await db.exec(`delete from public.fiche_sessions`);
for (let i = 0; i < 60; i++) await beat('plafond' + String(i).padStart(3, '0'), P, 15);
await beat('plafond060', P, 15);
ok(Number((await q(`select count(*) n from public.fiche_sessions where fiche_path = $1`, [P]))[0].n) === 60 && !(await sess('plafond060')), '61e nouvelle session de l\'heure sur la fiche : refusée');
await db.exec(`update public.fiche_sessions set started_at = now() - interval '10 minutes' where session_id = 'plafond000'`);
await beat('plafond000', P, 120);
ok((await sess('plafond000')).duree_sec === 120, 'plafond atteint : une session déjà ouverte continue d\'être mesurée');
await beat('autrefiche1', '/fiches/b-FINAL.html', 15);
ok(!!(await sess('autrefiche1')), 'le plafond est par fiche : les autres fiches ne sont pas touchées');
await db.exec(`update public.fiche_sessions set started_at = started_at - interval '61 minutes'`);
await beat('plafond061', P, 15);
ok(!!(await sess('plafond061')), 'une heure plus tard : de nouveau accepté');

ok(/cron\.schedule\('purge-fiche-sessions', '55 3 \* \* \*', \$\$delete from public\.fiche_sessions where started_at < now\(\) - interval '12 months'\$\$\)/.test(hb), 'purge à 12 mois programmée chaque nuit');

// ───── Retour arrière ─────
const ra = rd('supabase-retour-arriere-report-heartbeat.sql').replace(/^select cron\.unschedule.*$/m, '');
await db.exec(ra); await db.exec(ra);   // rejouable
await beat('apresretour1', '/fiches/inconnue-FINAL.html', 14400);
ok((await sess('apresretour1'))?.duree_sec === 14400, 'retour arrière : ancien heartbeat rétabli (fiche inconnue acceptée, 4 h acceptées)');
ok((await q(`select to_regclass('public.notif_parametres') t`))[0].t === null, 'retour arrière : table notif_parametres retirée');
await vider(); await doc('Après', 5);
d = await due(); ok(d.length === 1 && d[0].client_nom === 'Après', 'retour arrière : ancienne notif_alertes_dues fonctionnelle');

if (bad) { console.log(bad + ' échec(s)'); process.exit(1); }
console.log('Tous les tests passent.');
