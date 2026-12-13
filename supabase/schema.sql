-- =====================================================================
-- Music King: database schema and game rules for Supabase
-- Paste this whole file into Supabase > SQL Editor and click Run.
-- It is safe to run again: it drops and recreates the functions.
-- =====================================================================

-- ---------- Settings (change the timings here) ----------
create or replace function public._cfg_pick_time()   returns interval language sql immutable as $$ select interval '5 minutes' $$;
create or replace function public._cfg_listen_time() returns interval language sql immutable as $$ select interval '30 seconds' $$;
create or replace function public._cfg_quiz_time()   returns interval language sql immutable as $$ select interval '30 seconds' $$;
-- Extra time so the wheel animation and slow phones don't eat into a player's clock
create or replace function public._cfg_grace()       returns interval language sql immutable as $$ select interval '3 seconds' $$;
create or replace function public._cfg_spin_anim()   returns interval language sql immutable as $$ select interval '6 seconds' $$;

-- ---------- Tables ----------
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Player',
  avatar_url   text,
  created_at   timestamptz not null default now()
);

-- The fixed genre list for the wheel. Edit names/colours here before launch.
create table if not exists public.genres (
  id    int primary key,
  name  text not null unique,
  color text not null
);
insert into public.genres (id, name, color) values
  (1,  'Pop',        '#FF5D8F'),
  (2,  'Rock',       '#E94F37'),
  (3,  'Hip-Hop',    '#F6AE2D'),
  (4,  'R&B',        '#9B5DE5'),
  (5,  'Country',    '#C28E5C'),
  (6,  'Reggae',     '#2BB673'),
  (7,  'Jazz',       '#3A86FF'),
  (8,  'Electronic', '#00BBF9'),
  (9,  'Soul',       '#F15BB5'),
  (10, 'Gospel',     '#FEE440'),
  (11, 'Latin',      '#FB8500'),
  (12, 'Afrobeats',  '#06D6A0')
on conflict (id) do nothing;

create table if not exists public.matches (
  id           uuid primary key default gen_random_uuid(),
  invite_code  text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  player1      uuid not null references public.profiles(id) on delete cascade,
  player2      uuid references public.profiles(id) on delete cascade,
  status       text not null default 'invited' check (status in ('invited','active','finished','cancelled')),
  winner       uuid references public.profiles(id),
  round_no     int  not null default 0,
  version      bigint not null default 0,          -- bumped on every change; clients listen for it
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  finished_at  timestamptz
);

create table if not exists public.rounds (
  id         uuid primary key default gen_random_uuid(),
  match_id   uuid not null references public.matches(id) on delete cascade,
  round_no   int  not null,
  spinner    uuid not null references public.profiles(id),
  phase      text not null default 'spin' check (phase in ('spin','pick','listen','reveal')),
  genre_id   int references public.genres(id),
  spun_at    timestamptz,
  outcome    text check (outcome in ('draw','p1','p2')),
  created_at timestamptz not null default now(),
  unique (match_id, round_no)
);

-- One row per player per round.
--   "song_*" columns = the song THIS player picked (secret until the reveal)
--   "listen_*" columns = THIS player listening to the OPPONENT's song
create table if not exists public.entries (
  round_id        uuid not null references public.rounds(id) on delete cascade,
  player          uuid not null references public.profiles(id),
  song_status     text not null default 'pending' check (song_status in ('pending','ready','forfeit')),
  pick_deadline   timestamptz,
  track_id        bigint,
  title           text,
  artist          text,
  artwork_url     text,
  preview_url     text,
  track_url       text,
  options         jsonb,          -- 4 quiz choices shown to the opponent
  correct_option  int,
  vetoed_count    int not null default 0,
  listen_status   text not null default 'waiting' check (listen_status in ('waiting','listening','quiz','done')),
  listen_deadline timestamptz,
  quiz_deadline   timestamptz,
  answer          text check (answer in ('yes','no')),
  quiz_choice     int,
  quiz_correct    boolean,
  knows           boolean,        -- final verdict: did this player know the opponent's song?
  veto_used       boolean not null default false,
  primary key (round_id, player)
);

-- Songs already played between a pair of players (never allowed again for that pair)
create table if not exists public.used_songs (
  pair_key  text   not null,
  track_id  bigint not null,
  norm_key  text   not null,     -- normalised "title|artist" so re-releases of the same song are caught
  used_at   timestamptz not null default now(),
  primary key (pair_key, track_id)
);
-- How many games a pair may play per week (chosen by the challenger, agreed by accepting)
alter table public.matches add column if not exists games_per_week int not null default 1;
do $$ begin
  alter table public.matches add constraint matches_games_per_week check (games_per_week between 1 and 7);
exception when duplicate_object then null; end $$;

create index if not exists used_songs_norm on public.used_songs (pair_key, norm_key);
create index if not exists matches_p1 on public.matches (player1);
create index if not exists matches_p2 on public.matches (player2);

-- ---------- Row level security ----------
-- Clients may read profiles, genres and their own match rows directly.
-- Everything secret (songs, answers) is only reachable through the functions below.
alter table public.profiles   enable row level security;
alter table public.genres     enable row level security;
alter table public.matches    enable row level security;
alter table public.rounds     enable row level security;
alter table public.entries    enable row level security;
alter table public.used_songs enable row level security;

drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable" on public.profiles for select to authenticated using (true);
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "genres readable" on public.genres;
create policy "genres readable" on public.genres for select to anon, authenticated using (true);

drop policy if exists "players read own matches" on public.matches;
create policy "players read own matches" on public.matches for select to authenticated
  using (auth.uid() = player1 or auth.uid() = player2);

-- ---------- Profiles are created automatically on first Google sign-in ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name',''),
             nullif(new.raw_user_meta_data->>'name',''),
             split_part(coalesce(new.email,'Player'),'@',1)),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture'))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Internal helpers (not callable by the app) ----------
create or replace function public._pair_key(a uuid, b uuid) returns text
language sql immutable as $$ select least(a::text, b::text) || ':' || greatest(a::text, b::text) $$;

create or replace function public._norm(t text) returns text
language sql immutable as $$
  select trim(regexp_replace(lower(regexp_replace(coalesce(t,''), '\s*[\(\[].*?[\)\]]', '', 'g')), '[^a-z0-9]+', ' ', 'g'))
$$;

create or replace function public._bump(p_match uuid) returns void
language sql as $$ update public.matches set version = version + 1 where id = p_match $$;

-- Lock the match row (so two players acting at once are handled one at a time) and check membership
create or replace function public._lock_match(p_match uuid) returns public.matches
language plpgsql as $$
declare m public.matches; uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Please sign in first.'; end if;
  select * into m from public.matches where id = p_match for update;
  if not found then raise exception 'Game not found.'; end if;
  if uid <> m.player1 and uid is distinct from m.player2 then raise exception 'You are not in this game.'; end if;
  return m;
end $$;

create or replace function public._current_round(m public.matches) returns public.rounds
language sql as $$ select * from public.rounds where match_id = m.id and round_no = m.round_no $$;

create or replace function public._new_round(p_match uuid, p_no int, p_spinner uuid) returns void
language plpgsql as $$
declare v_round uuid; m public.matches;
begin
  select * into m from public.matches where id = p_match;
  insert into public.rounds (match_id, round_no, spinner) values (p_match, p_no, p_spinner) returning id into v_round;
  insert into public.entries (round_id, player) values (v_round, m.player1), (v_round, m.player2);
  update public.matches set round_no = p_no where id = p_match;
end $$;

-- Moves a round forward whenever enough has happened. Called after every action.
create or replace function public._advance(p_round uuid) returns void
language plpgsql as $$
declare
  r public.rounds; m public.matches;
  e public.entries; o public.entries;
  e1 public.entries; e2 public.entries;
  v_p1 boolean; v_p2 boolean; v_outcome text;
begin
  select * into r from public.rounds where id = p_round;
  select * into m from public.matches where id = r.match_id;

  if r.phase = 'pick' then
    if not exists (select 1 from public.entries where round_id = r.id and song_status = 'pending') then
      update public.rounds set phase = 'listen' where id = r.id;
      r.phase := 'listen';
    end if;
  end if;

  if r.phase <> 'listen' then return; end if;

  -- Start (or finish) each player's listening turn when the opponent's song is ready
  for e in select * from public.entries where round_id = r.id and listen_status = 'waiting' loop
    select * into o from public.entries where round_id = r.id and player <> e.player;
    if o.song_status = 'forfeit' then
      -- Opponent never picked a song: their song counts as "known", so they can't score with it
      update public.entries set listen_status = 'done', knows = true
        where round_id = r.id and player = e.player;
    elsif o.song_status = 'ready' and e.song_status <> 'pending' then
      update public.entries set listen_status = 'listening',
             listen_deadline = now() + public._cfg_listen_time()
        where round_id = r.id and player = e.player;
    end if;
  end loop;

  -- Both finished? Score the round.
  if exists (select 1 from public.entries where round_id = r.id and listen_status <> 'done') then return; end if;

  select * into e1 from public.entries where round_id = r.id and player = m.player1;
  select * into e2 from public.entries where round_id = r.id and player = m.player2;
  -- A player scores when they KNEW the opponent's song and the opponent did NOT know theirs
  v_p1 := coalesce(e1.knows, false) and not coalesce(e2.knows, false);
  v_p2 := coalesce(e2.knows, false) and not coalesce(e1.knows, false);
  v_outcome := case when v_p1 then 'p1' when v_p2 then 'p2' else 'draw' end;

  update public.rounds set phase = 'reveal', outcome = v_outcome where id = r.id;

  if v_outcome = 'draw' then
    -- Spin alternates, including after a draw
    perform public._new_round(m.id, r.round_no + 1,
      case when r.spinner = m.player1 then m.player2 else m.player1 end);
  else
    update public.matches set status = 'finished', finished_at = now(),
      winner = case when v_p1 then m.player1 else m.player2 end
    where id = m.id;
  end if;
end $$;

-- Applies any expired clocks. Running out of time always counts against the slow player.
create or replace function public._apply_timeouts(p_round uuid) returns boolean
language plpgsql as $$
declare n int := 0; k int;
begin
  update public.entries set song_status = 'forfeit'
   where round_id = p_round and song_status = 'pending'
     and pick_deadline is not null and now() > pick_deadline + public._cfg_grace();
  get diagnostics k = row_count; n := n + k;

  update public.entries set listen_status = 'done', knows = false
   where round_id = p_round and listen_status = 'listening'
     and now() > listen_deadline + public._cfg_grace();
  get diagnostics k = row_count; n := n + k;

  update public.entries set listen_status = 'done', quiz_correct = false, knows = false
   where round_id = p_round and listen_status = 'quiz'
     and now() > quiz_deadline + public._cfg_grace();
  get diagnostics k = row_count; n := n + k;

  if n > 0 then perform public._advance(p_round); end if;
  return n > 0;
end $$;

-- =====================================================================
-- Functions the app calls
-- =====================================================================

create or replace function public.ensure_profile() returns void
language plpgsql security definer set search_path = public as $$
declare u record;
begin
  select * into u from auth.users where id = auth.uid();
  if not found then raise exception 'Please sign in first.'; end if;
  insert into public.profiles (id, display_name, avatar_url)
  values (u.id,
    coalesce(nullif(u.raw_user_meta_data->>'full_name',''), nullif(u.raw_user_meta_data->>'name',''),
             split_part(coalesce(u.email,'Player'),'@',1)),
    coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture'))
  on conflict (id) do nothing;
end $$;

-- Start a private game. p_games_per_week (1-7) is how often this pair may play each week.
drop function if exists public.create_match();
create or replace function public.create_match(p_games_per_week int default 1) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); m public.matches;
begin
  if uid is null then raise exception 'Please sign in first.'; end if;
  if p_games_per_week is null or p_games_per_week not between 1 and 7 then
    raise exception 'Games per week must be between 1 and 7.';
  end if;
  insert into public.matches (player1, games_per_week) values (uid, p_games_per_week) returning * into m;
  return jsonb_build_object('id', m.id, 'invite_code', m.invite_code);
end $$;

-- What the invite link shows before accepting
create or replace function public.get_invite(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.matches; p public.profiles;
begin
  select * into m from public.matches where invite_code = p_code;
  if not found then raise exception 'This invite link is not valid.'; end if;
  select * into p from public.profiles where id = m.player1;
  return jsonb_build_object('id', m.id, 'status', m.status, 'games_per_week', m.games_per_week,
    'is_mine', m.player1 = auth.uid(),
    'already_in', auth.uid() in (m.player1, m.player2),
    'host', jsonb_build_object('name', p.display_name, 'avatar', p.avatar_url));
end $$;

-- Accept a challenge (agreeing to its games-per-week). Player 1 (the inviter) spins first.
create or replace function public.accept_match(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); m public.matches; v_played int;
begin
  if uid is null then raise exception 'Please sign in first.'; end if;
  select * into m from public.matches where invite_code = p_code for update;
  if not found then raise exception 'This invite link is not valid.'; end if;
  if m.player2 = uid then return m.id; end if;
  if m.status <> 'invited' then raise exception 'This game has already started or ended.'; end if;
  if m.player1 = uid then raise exception 'You can''t accept your own invite. Send the link to your opponent.'; end if;

  if exists (select 1 from public.matches x
              where x.status = 'active' and x.id <> m.id
                and public._pair_key(x.player1, x.player2) = public._pair_key(m.player1, uid)) then
    raise exception 'You already have a game in progress with this player. Finish that one first.';
  end if;
  select count(*) into v_played from public.matches x
   where x.status = 'finished'
     and public._pair_key(x.player1, x.player2) = public._pair_key(m.player1, uid)
     and date_trunc('week', x.started_at) = date_trunc('week', now());
  if v_played >= m.games_per_week then
    raise exception 'You two have already played % game(s) this week, which is the limit on this invite. Challenge each other again next week, or send an invite with more games per week.', v_played;
  end if;

  update public.matches set player2 = uid, status = 'active', started_at = now() where id = m.id;
  perform public._new_round(m.id, 1, m.player1);
  perform public._bump(m.id);
  return m.id;
end $$;

create or replace function public.cancel_match(p_match uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.matches;
begin
  m := public._lock_match(p_match);
  if m.status <> 'invited' or m.player1 <> auth.uid() then
    raise exception 'Only an unanswered invite can be cancelled.';
  end if;
  update public.matches set status = 'cancelled' where id = m.id;
  perform public._bump(m.id);
end $$;

-- Spin the wheel. The server picks the genre so both screens land on the same one.
create or replace function public.spin(p_match uuid) returns int
language plpgsql security definer set search_path = public as $$
declare m public.matches; r public.rounds; g int;
begin
  m := public._lock_match(p_match);
  if m.status <> 'active' then raise exception 'This game is not active.'; end if;
  r := public._current_round(m);
  if r.phase <> 'spin' then raise exception 'The wheel has already been spun this round.'; end if;
  if r.spinner <> auth.uid() then raise exception 'It''s not your turn to spin.'; end if;

  select id into g from public.genres order by random() limit 1;
  update public.rounds set genre_id = g, spun_at = now(), phase = 'pick' where id = r.id;
  update public.entries set pick_deadline = now() + public._cfg_spin_anim() + public._cfg_pick_time()
   where round_id = r.id;
  perform public._bump(m.id);
  return g;
end $$;

-- Lock in a song. p_track: {trackId,title,artist,artworkUrl,previewUrl,trackUrl}
-- p_decoys: 3 wrong answers [{title,artist}, ...] for the opponent's quiz
create or replace function public.submit_pick(p_match uuid, p_track jsonb, p_decoys jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.matches; r public.rounds; e public.entries;
  v_pair text; v_norm text; v_track bigint; v_title text; v_artist text;
  v_opts jsonb := '[]'::jsonb; v_pos int; d jsonb; i int := 0; v_seen text[] := '{}';
begin
  m := public._lock_match(p_match);
  if m.status <> 'active' then raise exception 'This game is not active.'; end if;
  r := public._current_round(m);
  if r.phase not in ('pick','listen') then raise exception 'It''s not time to pick a song.'; end if;
  select * into e from public.entries where round_id = r.id and player = auth.uid();
  if e.song_status <> 'pending' then raise exception 'You''ve already locked in a song.'; end if;
  if now() > e.pick_deadline + public._cfg_grace() then raise exception 'Time is up for picking a song.'; end if;

  v_track  := (p_track->>'trackId')::bigint;
  v_title  := nullif(trim(p_track->>'title'), '');
  v_artist := nullif(trim(p_track->>'artist'), '');
  if v_track is null or v_title is null or coalesce(p_track->>'previewUrl','') = '' then
    raise exception 'That song can''t be played. Please choose another.';
  end if;

  v_pair := public._pair_key(m.player1, m.player2);
  v_norm := public._norm(v_title) || '|' || public._norm(v_artist);
  if exists (select 1 from public.used_songs where pair_key = v_pair and (track_id = v_track or norm_key = v_norm)) then
    raise exception 'That song has already been played between you two. Pick a different one.';
  end if;

  -- Build the 4 quiz options with the real song in a random position
  v_seen := array[public._norm(v_title)];
  for d in select * from jsonb_array_elements(coalesce(p_decoys, '[]'::jsonb)) loop
    exit when jsonb_array_length(v_opts) = 3;
    if nullif(trim(d->>'title'),'') is not null and not (public._norm(d->>'title') = any(v_seen)) then
      v_opts := v_opts || jsonb_build_array(jsonb_build_object('title', d->>'title', 'artist', coalesce(d->>'artist','')));
      v_seen := v_seen || public._norm(d->>'title');
    end if;
  end loop;
  if jsonb_array_length(v_opts) < 3 then raise exception 'Couldn''t build the quiz for that song. Please try again.'; end if;

  v_pos := floor(random() * 4)::int;
  v_opts := (select jsonb_agg(x order by ord) from (
              select value as x, (ordinality - 1) + case when ordinality - 1 >= v_pos then 1 else 0 end as ord
                from jsonb_array_elements(v_opts) with ordinality
              union all
              select jsonb_build_object('title', v_title, 'artist', coalesce(v_artist,'')), v_pos) s);

  insert into public.used_songs (pair_key, track_id, norm_key) values (v_pair, v_track, v_norm);

  update public.entries set
    song_status = 'ready', track_id = v_track, title = v_title, artist = v_artist,
    artwork_url = p_track->>'artworkUrl', preview_url = p_track->>'previewUrl', track_url = p_track->>'trackUrl',
    options = v_opts, correct_option = v_pos
  where round_id = r.id and player = auth.uid();

  perform public._advance(r.id);
  perform public._bump(m.id);
end $$;

-- After hearing the clip: 'yes' (then quiz) or 'no'
create or replace function public.answer(p_match uuid, p_answer text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.matches; r public.rounds; e public.entries;
begin
  m := public._lock_match(p_match);
  r := public._current_round(m);
  select * into e from public.entries where round_id = r.id and player = auth.uid();
  if r.phase <> 'listen' or e.listen_status <> 'listening' then raise exception 'You can''t answer right now.'; end if;
  if now() > e.listen_deadline + public._cfg_grace() then raise exception 'Time is up.'; end if;

  if p_answer = 'no' then
    update public.entries set answer = 'no', knows = false, listen_status = 'done'
     where round_id = r.id and player = auth.uid();
  elsif p_answer = 'yes' then
    update public.entries set answer = 'yes', listen_status = 'quiz', quiz_deadline = now() + public._cfg_quiz_time()
     where round_id = r.id and player = auth.uid();
  else
    raise exception 'Answer must be yes or no.';
  end if;

  perform public._advance(r.id);
  perform public._bump(m.id);
end $$;

-- Prove it: pick the right song from 4 options
create or replace function public.answer_quiz(p_match uuid, p_choice int) returns boolean
language plpgsql security definer set search_path = public as $$
declare m public.matches; r public.rounds; e public.entries; o public.entries; v_ok boolean;
begin
  m := public._lock_match(p_match);
  r := public._current_round(m);
  select * into e from public.entries where round_id = r.id and player = auth.uid();
  select * into o from public.entries where round_id = r.id and player <> auth.uid();
  if r.phase <> 'listen' or e.listen_status <> 'quiz' then raise exception 'There''s no quiz to answer right now.'; end if;
  if now() > e.quiz_deadline + public._cfg_grace() then raise exception 'Time is up.'; end if;

  v_ok := (p_choice = o.correct_option);
  update public.entries set quiz_choice = p_choice, quiz_correct = v_ok, knows = v_ok, listen_status = 'done'
   where round_id = r.id and player = auth.uid();

  perform public._advance(r.id);
  perform public._bump(m.id);
  return v_ok;
end $$;

-- Veto the opponent's song (doesn't fit the genre). One per player per round.
-- The opponent gets a fresh 5 minutes to pick again; both players re-listen once the new song is in.
create or replace function public.veto(p_match uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.matches; r public.rounds; e public.entries; o public.entries;
begin
  m := public._lock_match(p_match);
  r := public._current_round(m);
  select * into e from public.entries where round_id = r.id and player = auth.uid();
  select * into o from public.entries where round_id = r.id and player <> auth.uid();
  if r.phase <> 'listen' or e.listen_status <> 'listening' then raise exception 'You can only veto while listening.'; end if;
  if e.veto_used then raise exception 'You''ve already used your veto this round.'; end if;
  if now() > e.listen_deadline + public._cfg_grace() then raise exception 'Time is up.'; end if;

  update public.entries set veto_used = true, listen_status = 'waiting', listen_deadline = null
   where round_id = r.id and player = e.player;

  update public.entries set
    song_status = 'pending', pick_deadline = now() + public._cfg_pick_time(), vetoed_count = vetoed_count + 1,
    track_id = null, title = null, artist = null, artwork_url = null, preview_url = null, track_url = null,
    options = null, correct_option = null,
    -- if they were mid-listen, pause them: they get a fresh clock after re-picking
    listen_status   = case when listen_status in ('listening','quiz') then 'waiting' else listen_status end,
    listen_deadline = case when listen_status in ('listening','quiz') then null else listen_deadline end,
    quiz_deadline   = case when listen_status in ('listening','quiz') then null else quiz_deadline end,
    answer          = case when listen_status in ('listening','quiz') then null else answer end
  where round_id = r.id and player = o.player;

  perform public._bump(m.id);
end $$;

-- Either player's app calls this when a clock runs out
create or replace function public.resolve_timeouts(p_match uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare m public.matches; r public.rounds; v boolean;
begin
  m := public._lock_match(p_match);
  if m.status <> 'active' then return false; end if;
  r := public._current_round(m);
  v := public._apply_timeouts(r.id);
  if v then perform public._bump(m.id); end if;
  return v;
end $$;

-- Everything one player is allowed to see about a game, right now
create or replace function public._reveal_entry(e public.entries) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'song', case when e.song_status = 'ready' then jsonb_build_object(
              'title', e.title, 'artist', e.artist, 'artwork', e.artwork_url, 'url', e.track_url) end,
    'forfeit', e.song_status = 'forfeit',
    'knew', e.knows, 'answer', e.answer, 'quiz_correct', e.quiz_correct,
    'timed_out', e.answer is null and coalesce(e.knows,false) = false and e.song_status <> 'pending',
    'vetoed_count', e.vetoed_count)
$$;

create or replace function public.get_state(p_match uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); m public.matches; r public.rounds;
  e public.entries; o public.entries; v_opp uuid; v_hist jsonb; v_players jsonb; v_round jsonb := null;
begin
  if uid is null then raise exception 'Please sign in first.'; end if;
  select * into m from public.matches where id = p_match;
  if not found then raise exception 'Game not found.'; end if;
  if uid <> m.player1 and uid is distinct from m.player2 then raise exception 'You are not in this game.'; end if;
  v_opp := case when uid = m.player1 then m.player2 else m.player1 end;

  select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name, 'avatar', p.avatar_url,
                    'slot', case when p.id = m.player1 then 1 else 2 end) order by (p.id = m.player1) desc)
    into v_players from public.profiles p where p.id in (m.player1, m.player2);

  if m.round_no > 0 then
    r := public._current_round(m);
    select * into e from public.entries where round_id = r.id and player = uid;
    select * into o from public.entries where round_id = r.id and player = v_opp;
    v_round := jsonb_build_object(
      'no', r.round_no, 'phase', r.phase, 'spinner', r.spinner, 'genre_id', r.genre_id, 'spun_at', r.spun_at,
      'mine', jsonb_build_object(
        'song_status', e.song_status, 'pick_deadline', e.pick_deadline, 'vetoed_count', e.vetoed_count,
        'song', case when e.song_status = 'ready' then jsonb_build_object(
                  'title', e.title, 'artist', e.artist, 'artwork', e.artwork_url) end,
        'listen_status', e.listen_status, 'listen_deadline', e.listen_deadline, 'quiz_deadline', e.quiz_deadline,
        'answer', e.answer, 'veto_used', e.veto_used,
        'clip_url', case when e.listen_status in ('listening','quiz') then o.preview_url end,
        'options',  case when e.listen_status = 'quiz' then o.options end),
      'opponent', jsonb_build_object(
        'song_status', o.song_status, 'pick_deadline', o.pick_deadline, 'vetoed_count', o.vetoed_count,
        'listen_status', o.listen_status, 'listen_deadline', o.listen_deadline, 'quiz_deadline', o.quiz_deadline,
        'veto_used', o.veto_used));
  end if;

  select coalesce(jsonb_agg(h order by n desc), '[]'::jsonb) into v_hist from (
    select rr.round_no as n, jsonb_build_object(
      'no', rr.round_no, 'genre', g.name, 'genre_id', g.id, 'outcome', rr.outcome,
      'p1', public._reveal_entry(e1), 'p2', public._reveal_entry(e2)) as h
    from public.rounds rr
    join public.genres g on g.id = rr.genre_id
    join public.entries e1 on e1.round_id = rr.id and e1.player = m.player1
    join public.entries e2 on e2.round_id = rr.id and e2.player = m.player2
    where rr.match_id = m.id and rr.phase = 'reveal') s;

  return jsonb_build_object(
    'server_now', now(), 'me', uid,
    'match', jsonb_build_object('id', m.id, 'status', m.status, 'invite_code', m.invite_code, 'games_per_week', m.games_per_week,
              'player1', m.player1, 'player2', m.player2, 'winner', m.winner, 'round_no', m.round_no,
              'version', m.version),
    'players', v_players, 'round', v_round, 'history', v_hist);
end $$;

-- Home screen list, with a "your turn" flag
create or replace function public.list_my_matches() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v jsonb;
begin
  if uid is null then raise exception 'Please sign in first.'; end if;
  select coalesce(jsonb_agg(x order by s desc), '[]'::jsonb) into v from (
    select coalesce(m.finished_at, m.started_at, m.created_at) as s, jsonb_build_object(
      'id', m.id, 'status', m.status, 'invite_code', m.invite_code, 'round_no', m.round_no, 'games_per_week', m.games_per_week,
      'winner', m.winner, 'created_at', m.created_at, 'finished_at', m.finished_at,
      'opponent', (select jsonb_build_object('id', p.id, 'name', p.display_name, 'avatar', p.avatar_url)
                     from public.profiles p
                    where p.id = case when m.player1 = uid then m.player2 else m.player1 end),
      'your_turn', m.status = 'active' and exists (
         select 1 from public.rounds r join public.entries e on e.round_id = r.id and e.player = uid
          where r.match_id = m.id and r.round_no = m.round_no
            and ((r.phase = 'spin' and r.spinner = uid)
              or (r.phase in ('pick','listen') and e.song_status = 'pending')
              or e.listen_status in ('listening','quiz')))) as x
    from public.matches m
    where uid in (m.player1, m.player2) and m.status <> 'cancelled') t;
  return v;
end $$;

-- Monthly season leaderboard: 1 point per game won, plus win rate. Ranked by points, then win rate. p_month = any date in the month (default: this month, UTC)
create or replace function public.get_leaderboard(p_month date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_start timestamptz; v_end timestamptz; v_rows jsonb;
begin
  v_start := date_trunc('month', coalesce(p_month, (now() at time zone 'utc')::date)::timestamp) at time zone 'utc';
  v_end := v_start + interval '1 month';
  with fm as (
    select * from public.matches where status = 'finished' and finished_at >= v_start and finished_at < v_end),
  parts as (
    select player1 as pid, winner from fm union all select player2, winner from fm)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', display_name, 'avatar', avatar_url,
            'points', pts, 'played', played, 'losses', played - pts,
            'win_rate', round(100.0 * pts / nullif(played, 0)))
          order by pts desc, (pts::numeric / nullif(played, 0)) desc nulls last, display_name), '[]'::jsonb)
    into v_rows
    from (select p.id, p.display_name, p.avatar_url,
                 count(*) filter (where parts.winner = parts.pid) as pts, count(*) as played
            from parts join public.profiles p on p.id = parts.pid
           group by p.id, p.display_name, p.avatar_url) t;
  return jsonb_build_object('month', to_char(v_start at time zone 'utc', 'YYYY-MM'), 'rows', v_rows);
end $$;

-- ---------- Permissions ----------
revoke all on function public._pair_key(uuid,uuid), public._norm(text), public._bump(uuid),
  public._lock_match(uuid), public._current_round(public.matches), public._new_round(uuid,int,uuid),
  public._advance(uuid), public._apply_timeouts(uuid), public._reveal_entry(public.entries)
  from public, anon, authenticated;

revoke all on function public.ensure_profile(), public.create_match(int), public.get_invite(text),
  public.accept_match(text), public.cancel_match(uuid), public.spin(uuid), public.submit_pick(uuid,jsonb,jsonb),
  public.answer(uuid,text), public.answer_quiz(uuid,int), public.veto(uuid), public.resolve_timeouts(uuid),
  public.get_state(uuid), public.list_my_matches(), public.get_leaderboard(date)
  from public, anon;
grant execute on function public.ensure_profile(), public.create_match(int), public.get_invite(text),
  public.accept_match(text), public.cancel_match(uuid), public.spin(uuid), public.submit_pick(uuid,jsonb,jsonb),
  public.answer(uuid,text), public.answer_quiz(uuid,int), public.veto(uuid), public.resolve_timeouts(uuid),
  public.get_state(uuid), public.list_my_matches(), public.get_leaderboard(date)
  to authenticated;

-- ---------- Realtime: tell both phones the instant a game changes ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'matches') then
    alter publication supabase_realtime add table public.matches;
  end if;
end $$;
