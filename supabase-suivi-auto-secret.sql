-- Secret d'appel de la fonction suivi-auto : généré et gardé dans le coffre Supabase, jamais affiché.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'suivi_auto_secret')
 where not exists (select 1 from vault.secrets where name = 'suivi_auto_secret');

create or replace function public.suivi_auto_secret() returns text language sql security definer set search_path to '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'suivi_auto_secret'
$$;
revoke all on function public.suivi_auto_secret() from public, anon, authenticated;
grant execute on function public.suivi_auto_secret() to service_role;
