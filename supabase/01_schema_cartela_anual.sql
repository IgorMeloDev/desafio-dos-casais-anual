-- DESAFIO DAS BOLINHAS — CARTELAS ANUAIS E SALAS PRIVADAS
-- Execute uma única vez no SQL Editor do Supabase.
-- Cada conta pertence a um desafio. Individual = 1 cartela; casal = 2 cartelas.
-- Cada cartela tem 365/366 valores (R$ 1, 2, 5 ou 10) cuja soma é a meta individual.

create sequence if not exists public.challenge_room_code_seq start 1;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  room_code text not null unique,
  room_name text not null check (char_length(trim(room_name)) between 2 and 60),
  mode text not null check (mode in ('individual', 'couple')),
  target_total integer not null check (target_total > 0),
  target_per_member integer not null check (target_per_member > 0),
  challenge_year integer not null check (challenge_year between 2024 and 2100),
  invite_token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 40),
  role text not null check (role in ('owner', 'partner')),
  created_at timestamptz not null default now(),
  unique (room_id, user_id)
);
create index if not exists room_members_room_id_idx on public.room_members(room_id);

create table if not exists public.challenge_cards (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  challenge_year integer not null,
  target_amount integer not null check (target_amount > 0),
  day_values integer[] not null,
  created_at timestamptz not null default now(),
  unique (room_id, user_id)
);
create index if not exists challenge_cards_room_id_idx on public.challenge_cards(room_id);

create table if not exists public.challenge_marks (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.challenge_cards(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day_index integer not null check (day_index between 1 and 366),
  amount integer not null check (amount in (1, 2, 5, 10)),
  marked_on date not null default (timezone('America/Fortaleza', now()))::date,
  marked_at timestamptz not null default now(),
  unique (card_id, day_index),
  unique (card_id, marked_on)
);
create index if not exists challenge_marks_card_id_idx on public.challenge_marks(card_id);

-- Verifica o tamanho, as denominações e a soma exata de uma cartela.
create or replace function public.valid_annual_card(p_values integer[], p_target integer, p_year integer)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_days integer;
begin
  if p_values is null or p_target is null or p_year is null then
    return false;
  end if;
  v_days := extract(doy from make_date(p_year, 12, 31))::integer;
  if cardinality(p_values) <> v_days then
    return false;
  end if;
  if exists (select 1 from unnest(p_values) as u(value) where u.value not in (1, 2, 5, 10)) then
    return false;
  end if;
  if (select coalesce(sum(u.value), 0) from unnest(p_values) as u(value)) <> p_target then
    return false;
  end if;
  return true;
end;
$$;

-- Função auxiliar para políticas RLS.
create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.room_members as rm
    where rm.room_id = p_room_id and rm.user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_room_member(uuid) from public;
grant execute on function public.is_room_member(uuid) to authenticated;
revoke all on function public.valid_annual_card(integer[], integer, integer) from public;
grant execute on function public.valid_annual_card(integer[], integer, integer) to authenticated;

-- Cria sala e cartela do primeiro participante.
create or replace function public.create_room(
  p_room_name text,
  p_display_name text,
  p_mode text,
  p_target_total integer,
  p_challenge_year integer,
  p_day_values integer[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_number bigint;
  v_code text;
  v_room_id uuid;
  v_invite_token uuid;
  v_days integer;
  v_target_per_member integer;
begin
  if v_user_id is null then
    raise exception 'Entre na sua conta antes de criar um desafio.';
  end if;
  if exists (select 1 from public.room_members where user_id = v_user_id) then
    raise exception 'Esta conta já participa de um desafio. Use outra conta para criar uma nova sala.';
  end if;
  if p_room_name is null or char_length(trim(p_room_name)) < 2 or char_length(trim(p_room_name)) > 60 then
    raise exception 'Informe um nome de desafio entre 2 e 60 caracteres.';
  end if;
  if p_display_name is null or char_length(trim(p_display_name)) < 1 or char_length(trim(p_display_name)) > 40 then
    raise exception 'Informe seu nome entre 1 e 40 caracteres.';
  end if;
  if p_mode not in ('individual', 'couple') then
    raise exception 'Escolha a modalidade individual ou casal.';
  end if;
  if p_challenge_year < 2024 or p_challenge_year > 2100 then
    raise exception 'Ano do desafio inválido.';
  end if;

  v_days := extract(doy from make_date(p_challenge_year, 12, 31))::integer;
  if p_mode = 'individual' then
    v_target_per_member := p_target_total;
  else
    if p_target_total % 2 <> 0 then
      raise exception 'A meta do casal precisa ser divisível igualmente por duas pessoas.';
    end if;
    v_target_per_member := p_target_total / 2;
  end if;
  if v_target_per_member < v_days or v_target_per_member > v_days * 10 then
    raise exception 'A meta por cartela deve ficar entre R$ % e R$ % para este ano.', v_days, v_days * 10;
  end if;
  if not public.valid_annual_card(p_day_values, v_target_per_member, p_challenge_year) then
    raise exception 'A cartela enviada não tem a quantidade de bolinhas ou a soma correta.';
  end if;

  v_number := nextval('public.challenge_room_code_seq');
  v_code := case when v_number < 1000 then lpad(v_number::text, 3, '0') else v_number::text end;

  insert into public.rooms (room_code, room_name, mode, target_total, target_per_member, challenge_year)
  values (v_code, trim(p_room_name), p_mode, p_target_total, v_target_per_member, p_challenge_year)
  returning id, invite_token into v_room_id, v_invite_token;

  insert into public.room_members (user_id, room_id, display_name, role)
  values (v_user_id, v_room_id, trim(p_display_name), 'owner');

  insert into public.challenge_cards (room_id, user_id, challenge_year, target_amount, day_values)
  values (v_room_id, v_user_id, p_challenge_year, v_target_per_member, p_day_values);

  return jsonb_build_object(
    'room_id', v_room_id,
    'room_code', v_code,
    'room_name', trim(p_room_name),
    'mode', p_mode,
    'target_total', p_target_total,
    'target_per_member', v_target_per_member,
    'challenge_year', p_challenge_year,
    'invite_token', v_invite_token
  );
end;
$$;

-- Retorna apenas os dados mínimos para que o convidado gere a própria cartela.
create or replace function public.get_invite_details(p_invite_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.rooms%rowtype;
  v_member_count integer;
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para aceitar o convite.';
  end if;
  select * into v_room from public.rooms where invite_token = p_invite_token;
  if v_room.id is null or v_room.mode <> 'couple' then
    raise exception 'Convite inválido ou não disponível para esta modalidade.';
  end if;
  select count(*) into v_member_count from public.room_members where room_id = v_room.id;
  if v_member_count >= 2 then
    raise exception 'Este desafio já está completo.';
  end if;
  return jsonb_build_object(
    'room_code', v_room.room_code,
    'mode', v_room.mode,
    'target_total', v_room.target_total,
    'target_per_member', v_room.target_per_member,
    'challenge_year', v_room.challenge_year
  );
end;
$$;

-- Segundo participante entra na sala e recebe a segunda cartela anual.
create or replace function public.join_room(
  p_invite_token uuid,
  p_display_name text,
  p_day_values integer[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_member_count integer;
begin
  if v_user_id is null then
    raise exception 'Entre na sua conta antes de aceitar o convite.';
  end if;
  if exists (select 1 from public.room_members where user_id = v_user_id) then
    raise exception 'Esta conta já participa de um desafio.';
  end if;
  if p_display_name is null or char_length(trim(p_display_name)) < 1 or char_length(trim(p_display_name)) > 40 then
    raise exception 'Informe seu nome entre 1 e 40 caracteres.';
  end if;

  select * into v_room from public.rooms where invite_token = p_invite_token for update;
  if v_room.id is null or v_room.mode <> 'couple' then
    raise exception 'Convite inválido ou não disponível.';
  end if;
  select count(*) into v_member_count from public.room_members where room_id = v_room.id;
  if v_member_count >= 2 then
    raise exception 'Este desafio já está completo.';
  end if;
  if not public.valid_annual_card(p_day_values, v_room.target_per_member, v_room.challenge_year) then
    raise exception 'A cartela do segundo participante não corresponde à meta deste desafio.';
  end if;

  insert into public.room_members (user_id, room_id, display_name, role)
  values (v_user_id, v_room.id, trim(p_display_name), 'partner');
  insert into public.challenge_cards (room_id, user_id, challenge_year, target_amount, day_values)
  values (v_room.id, v_user_id, v_room.challenge_year, v_room.target_per_member, p_day_values);

  return jsonb_build_object(
    'room_id', v_room.id,
    'room_code', v_room.room_code,
    'room_name', v_room.room_name,
    'mode', v_room.mode,
    'target_total', v_room.target_total,
    'target_per_member', v_room.target_per_member,
    'challenge_year', v_room.challenge_year
  );
end;
$$;

-- O criador pode recuperar o convite depois de fechar o navegador.
create or replace function public.get_my_room_invite()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  select jsonb_build_object(
    'room_id', r.id,
    'room_code', r.room_code,
    'room_name', r.room_name,
    'invite_token', r.invite_token
  ) into v_result
  from public.rooms as r
  join public.room_members as rm on rm.room_id = r.id
  where rm.user_id = (select auth.uid()) and rm.role = 'owner' and r.mode = 'couple';

  if v_result is null then
    raise exception 'Não foi possível recuperar o convite deste desafio.';
  end if;
  return v_result;
end;
$$;

revoke all on function public.create_room(text, text, text, integer, integer, integer[]) from public;
revoke all on function public.get_invite_details(uuid) from public;
revoke all on function public.join_room(uuid, text, integer[]) from public;
revoke all on function public.get_my_room_invite() from public;
grant execute on function public.create_room(text, text, text, integer, integer, integer[]) to authenticated;
grant execute on function public.get_invite_details(uuid) to authenticated;
grant execute on function public.join_room(uuid, text, integer[]) to authenticated;
grant execute on function public.get_my_room_invite() to authenticated;

-- Bloqueia acesso anônimo e libera apenas leitura dos dados da própria sala.
revoke all on table public.rooms from anon, authenticated;
revoke all on table public.room_members from anon, authenticated;
revoke all on table public.challenge_cards from anon, authenticated;
revoke all on table public.challenge_marks from anon, authenticated;
grant select on table public.rooms, public.room_members, public.challenge_cards, public.challenge_marks to authenticated;
grant insert, delete on table public.challenge_marks to authenticated;

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.challenge_cards enable row level security;
alter table public.challenge_marks enable row level security;

drop policy if exists "Members can view their room" on public.rooms;
create policy "Members can view their room" on public.rooms
for select to authenticated using ((select public.is_room_member(id)));

drop policy if exists "Members can view people in their room" on public.room_members;
create policy "Members can view people in their room" on public.room_members
for select to authenticated using ((select public.is_room_member(room_id)));

drop policy if exists "Members can view cards in their room" on public.challenge_cards;
create policy "Members can view cards in their room" on public.challenge_cards
for select to authenticated using ((select public.is_room_member(room_id)));

drop policy if exists "Members can view marks in their room" on public.challenge_marks;
create policy "Members can view marks in their room" on public.challenge_marks
for select to authenticated using (
  exists (
    select 1 from public.challenge_cards as c
    where c.id = challenge_marks.card_id and (select public.is_room_member(c.room_id))
  )
);

drop policy if exists "Each person can mark their own card" on public.challenge_marks;
create policy "Each person can mark their own card" on public.challenge_marks
for insert to authenticated with check (
  user_id = (select auth.uid())
  and marked_on = (timezone('America/Fortaleza', now()))::date
  and exists (
    select 1 from public.challenge_cards as c
    where c.id = challenge_marks.card_id
      and c.user_id = (select auth.uid())
      and c.day_values[challenge_marks.day_index] = challenge_marks.amount
  )
);

drop policy if exists "Each person can undo own mark" on public.challenge_marks;
create policy "Each person can undo own mark" on public.challenge_marks
for delete to authenticated using (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.challenge_cards as c
    where c.id = challenge_marks.card_id and c.user_id = (select auth.uid())
  )
);

-- Realtime para a outra pessoa ver as marcações sem atualizar a página.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'challenge_marks'
     ) then
    alter publication supabase_realtime add table public.challenge_marks;
  end if;
end $$;

-- Importante: não exponha chave Secret/service_role no navegador ou no GitHub.
