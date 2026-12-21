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

-- 4) Grupos de leitura: cada grupo segue um plano e mostra um ranking do progresso (sem chat)
--    Ninguém lê estas tabelas direto; tudo passa pelas funções abaixo, que conferem se você é membro.
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null check (char_length(name) between 1 and 60),
  plan text not null,
  owner uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists group_members_user on public.group_members(user_id);
create table if not exists public.group_join_tries (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  fails int not null default 0,
  primary key (user_id, day)
);
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_join_tries enable row level security;

-- Tamanho do código do grupo: mude o 6 aqui se quiser outro tamanho
create or replace function public.new_group_code() returns text
language plpgsql set search_path = public as $$
declare n int := 6; c text;
begin
  loop
    c := lpad(floor(random() * power(10, n))::bigint::text, n, '0');
    exit when not exists (select 1 from groups where code = c);
  end loop;
  return c;
end $$;

create or replace function public.create_group(p_name text, p_plan text, p_display text) returns json
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_name text := btrim(p_name); v_disp text := btrim(p_display); g groups;
begin
  if uid is null then return json_build_object('ok', false, 'error', 'unauthenticated'); end if;
  if v_name = '' or char_length(v_name) > 60 or v_disp = '' or char_length(v_disp) > 40 or p_plan !~ '^[a-z0-9]{1,20}$' then
    return json_build_object('ok', false, 'error', 'invalid'); end if;
  if (select count(*) from groups where owner = uid) >= 10 then return json_build_object('ok', false, 'error', 'limit'); end if;
  if (select count(*) from group_members where user_id = uid) >= 20 then return json_build_object('ok', false, 'error', 'limit'); end if;
  insert into groups (code, name, plan, owner) values (new_group_code(), v_name, p_plan, uid) returning * into g;
  insert into group_members (group_id, user_id, display_name) values (g.id, uid, v_disp);
  return json_build_object('ok', true, 'id', g.id, 'code', g.code, 'plan', g.plan);
end $$;

create or replace function public.join_group(p_code text, p_display text) returns json
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_disp text := btrim(p_display); g groups; f int;
begin
  if uid is null then return json_build_object('ok', false, 'error', 'unauthenticated'); end if;
  if v_disp = '' or char_length(v_disp) > 40 then return json_build_object('ok', false, 'error', 'invalid'); end if;
  select fails into f from group_join_tries where user_id = uid and day = current_date;
  if coalesce(f, 0) >= 15 then return json_build_object('ok', false, 'error', 'too_many'); end if;
  select * into g from groups where code = btrim(p_code);
  if g.id is null then
    insert into group_join_tries (user_id) values (uid) on conflict do nothing;
    update group_join_tries set fails = fails + 1 where user_id = uid and day = current_date;
    return json_build_object('ok', false, 'error', 'not_found');
  end if;
  if exists (select 1 from group_members where group_id = g.id and user_id = uid) then
    return json_build_object('ok', true, 'id', g.id, 'plan', g.plan, 'already', true); end if;
  if (select count(*) from group_members where group_id = g.id) >= 100 then return json_build_object('ok', false, 'error', 'full'); end if;
  if (select count(*) from group_members where user_id = uid) >= 20 then return json_build_object('ok', false, 'error', 'limit'); end if;
  insert into group_members (group_id, user_id, display_name) values (g.id, uid, v_disp);
  return json_build_object('ok', true, 'id', g.id, 'plan', g.plan);
end $$;

create or replace function public.my_groups()
returns table (id uuid, name text, code text, plan text, is_owner boolean, members bigint, my_name text)
language sql stable security definer set search_path = public as $$
  select g.id, g.name, g.code, g.plan, g.owner = auth.uid(),
         (select count(*) from group_members x where x.group_id = g.id), m.display_name
  from group_members m join groups g on g.id = m.group_id
  where m.user_id = auth.uid()
  order by m.joined_at;
$$;

-- Ranking: só o nome escolhido, quantos dias do plano a pessoa leu e quando marcou por último
create or replace function public.group_ranking(p_group uuid)
returns table (user_id uuid, display_name text, done int, last_at timestamptz, is_owner boolean, is_me boolean)
language sql stable security definer set search_path = public as $$
  select m.user_id, m.display_name,
         coalesce(jsonb_array_length(case when jsonb_typeof(d.value->'done') = 'array' then d.value->'done' end), 0),
         d.updated_at, m.user_id = g.owner, m.user_id = auth.uid()
  from groups g
  join group_members m on m.group_id = g.id
  left join user_data d on d.user_id = m.user_id and d.kind = 'plan' and d.key = g.plan
  where g.id = p_group
    and exists (select 1 from group_members me where me.group_id = g.id and me.user_id = auth.uid())
  order by 3 desc, d.updated_at asc nulls last, m.joined_at;
$$;

create or replace function public.rename_in_group(p_group uuid, p_display text) returns json
language plpgsql security definer set search_path = public as $$
declare v_disp text := btrim(p_display);
begin
  if v_disp = '' or char_length(v_disp) > 40 then return json_build_object('ok', false, 'error', 'invalid'); end if;
  update group_members set display_name = v_disp where group_id = p_group and user_id = auth.uid();
  return json_build_object('ok', found);
end $$;

-- Sair do grupo. Se o dono sair, o membro mais antigo vira dono; se ninguém sobrar, o grupo é apagado.
create or replace function public.leave_group(p_group uuid) returns json
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); nxt uuid;
begin
  delete from group_members where group_id = p_group and user_id = uid;
  if not found then return json_build_object('ok', false); end if;
  select m.user_id into nxt from group_members m where m.group_id = p_group order by m.joined_at limit 1;
  if nxt is null then delete from groups where id = p_group;
  else update groups set owner = nxt where id = p_group and owner = uid; end if;
  return json_build_object('ok', true);
end $$;

-- Só o dono: remover alguém, trocar o código (o antigo para de funcionar) ou apagar o grupo
create or replace function public.remove_member(p_group uuid, p_user uuid) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from groups where id = p_group and owner = auth.uid()) or p_user = auth.uid() then
    return json_build_object('ok', false, 'error', 'forbidden'); end if;
  delete from group_members where group_id = p_group and user_id = p_user;
  return json_build_object('ok', true);
end $$;

create or replace function public.new_code_for_group(p_group uuid) returns json
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  update groups set code = new_group_code() where id = p_group and owner = auth.uid() returning code into c;
  if c is null then return json_build_object('ok', false, 'error', 'forbidden'); end if;
  return json_build_object('ok', true, 'code', c);
end $$;

create or replace function public.delete_group(p_group uuid) returns json
language plpgsql security definer set search_path = public as $$
begin
  delete from groups where id = p_group and owner = auth.uid();
  return json_build_object('ok', found);
end $$;

revoke all on function public.new_group_code() from public, anon, authenticated;
revoke all on function public.create_group(text, text, text) from public, anon;
revoke all on function public.join_group(text, text) from public, anon;
revoke all on function public.my_groups() from public, anon;
revoke all on function public.group_ranking(uuid) from public, anon;
revoke all on function public.rename_in_group(uuid, text) from public, anon;
revoke all on function public.leave_group(uuid) from public, anon;
revoke all on function public.remove_member(uuid, uuid) from public, anon;
revoke all on function public.new_code_for_group(uuid) from public, anon;
revoke all on function public.delete_group(uuid) from public, anon;
grant execute on function public.create_group(text, text, text) to authenticated;
grant execute on function public.join_group(text, text) to authenticated;
grant execute on function public.my_groups() to authenticated;
grant execute on function public.group_ranking(uuid) to authenticated;
grant execute on function public.rename_in_group(uuid, text) to authenticated;
grant execute on function public.leave_group(uuid) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.new_code_for_group(uuid) to authenticated;
grant execute on function public.delete_group(uuid) to authenticated;
