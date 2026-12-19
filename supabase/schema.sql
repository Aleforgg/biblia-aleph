-- Bíblia Aleph: banco de dados dos usuários (Supabase)
-- Cole tudo no Supabase > SQL Editor > New query e clique em Run. Pode rodar de novo sem problema.

-- 1) Perfil de cada usuário (criado automaticamente no primeiro login com Google)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  name text,
  avatar_url text,
  plan text not null default 'free',          -- 'free' ou 'pro' (para cobrar no futuro)
  created_at timestamptz not null default now(),
  last_seen timestamptz
);
alter table public.profiles enable row level security;
drop policy if exists "perfil: ler o proprio" on public.profiles;
create policy "perfil: ler o proprio" on public.profiles for select using (auth.uid() = id);
-- o usuário NÃO pode mudar o próprio plano; só a função touch_profile atualiza last_seen

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, avatar_url)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
          new.raw_user_meta_data->>'avatar_url')
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- perfis de quem já tinha entrado antes deste script
insert into public.profiles (id, email, name, avatar_url)
select id, email, coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name'), raw_user_meta_data->>'avatar_url'
from auth.users on conflict (id) do nothing;

create or replace function public.touch_profile() returns public.profiles
language sql security definer set search_path = public as $$
  update public.profiles set last_seen = now() where id = auth.uid() returning *;
$$;
revoke all on function public.touch_profile() from public, anon;
grant execute on function public.touch_profile() to authenticated;

-- 2) Dados individuais: favoritos, anotações, planos, devocionais lidos, estudos salvos
create table if not exists public.user_data (
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  kind text not null,               -- fav, note, plan, dev, gst, stud
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, key)
);
alter table public.user_data enable row level security;
drop policy if exists "dados: so o dono" on public.user_data;
create policy "dados: so o dono" on public.user_data for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 3) Limite diário de estudos gerados com IA, por plano
create table if not exists public.usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  studies int not null default 0,
  primary key (user_id, day)
);
alter table public.usage enable row level security;
drop policy if exists "uso: ler o proprio" on public.usage;
create policy "uso: ler o proprio" on public.usage for select using (auth.uid() = user_id);

-- Mude os números aqui para ajustar o limite por dia de cada plano
create or replace function public.consume_study() returns json
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p text; lim int; used int;
begin
  if uid is null then return json_build_object('ok', false, 'error', 'unauthenticated'); end if;
  select plan into p from profiles where id = uid;
  lim := case coalesce(p, 'free') when 'pro' then 50 else 3 end;
  insert into usage (user_id, day, studies) values (uid, current_date, 0) on conflict do nothing;
  update usage set studies = studies + 1
    where user_id = uid and day = current_date and studies < lim
    returning studies into used;
  if used is null then return json_build_object('ok', false, 'error', 'quota', 'limit', lim, 'plan', coalesce(p,'free')); end if;
  return json_build_object('ok', true, 'used', used, 'limit', lim, 'plan', coalesce(p,'free'));
end $$;
revoke all on function public.consume_study() from public, anon;
grant execute on function public.consume_study() to authenticated;

-- devolve o crédito se a IA falhar
create or replace function public.refund_study() returns void
language sql security definer set search_path = public as $$
  update usage set studies = greatest(studies - 1, 0) where user_id = auth.uid() and day = current_date;
$$;
revoke all on function public.refund_study() from public, anon;
grant execute on function public.refund_study() to authenticated;
