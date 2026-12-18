-- =====================================================================
-- SQUAD COMMAND: BAED · BBA · IT Football Command
-- Hardened Multi-University PostgreSQL / Supabase Schema (V5 - Final)
-- Run ONCE on a FRESH Supabase project via SQL Editor.
-- Browser code must use ONLY the publishable/anon key.
-- Never expose service_role in frontend code.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. ENUMS
-- ---------------------------------------------------------------------
create type public.team_role as enum (
  'head_coach',
  'assistant_coach',
  'captain',
  'analyst',
  'player'
);

create type public.membership_state as enum (
  'pending',
  'active',
  'rejected',
  'suspended'
);

create type public.account_state as enum (
  'active',
  'suspended'
);

-- ---------------------------------------------------------------------
-- 2. CORE TABLES (Dependency-Ordered)
-- ---------------------------------------------------------------------
create table public.universities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) >= 3),
  country text not null check (length(trim(country)) >= 2),
  join_code text not null unique default upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 10)),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities(id) on delete cascade,
  name text not null check (length(trim(name)) >= 2),
  created_at timestamptz not null default now(),
  unique (university_id, name),
  unique (id, university_id)
);

-- Configurable assessment weights per team (default: 25/20/15/15/10/15 = 100%)
create table public.assessment_weight_configs (
  team_id uuid primary key references public.teams(id) on delete cascade,
  technical_weight numeric(5,2) not null default 25.00 check (technical_weight >= 0 and technical_weight <= 100),
  fitness_weight numeric(5,2) not null default 20.00 check (fitness_weight >= 0 and fitness_weight <= 100),
  tactical_weight numeric(5,2) not null default 15.00 check (tactical_weight >= 0 and tactical_weight <= 100),
  consistency_weight numeric(5,2) not null default 15.00 check (consistency_weight >= 0 and consistency_weight <= 100),
  attendance_weight numeric(5,2) not null default 10.00 check (attendance_weight >= 0 and attendance_weight <= 100),
  teamwork_weight numeric(5,2) not null default 15.00 check (teamwork_weight >= 0 and teamwork_weight <= 100),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  constraint assessment_weights_sum_100 check (
    technical_weight + fitness_weight + tactical_weight +
    consistency_weight + attendance_weight + teamwork_weight = 100.00
  )
);

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text,
  nickname text,
  avatar_path text,
  account_status public.account_state not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.team_memberships (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  university_id uuid not null references public.universities(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.team_role not null default 'player',
  status public.membership_state not null default 'pending',
  department text,
  position text,
  jersey_number integer check (jersey_number is null or (jersey_number >= 1 and jersey_number <= 99)),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint team_memberships_team_university_fk
    foreign key (team_id, university_id) references public.teams(id, university_id) on delete cascade,
  unique (team_id, user_id),
  unique (id, team_id)
);

-- Enforce strictly ONE active Head Coach per team
create unique index one_head_coach_per_team
  on public.team_memberships(team_id)
  where role = 'head_coach' and status = 'active';

create index memberships_user_idx on public.team_memberships(user_id);
create index memberships_team_idx on public.team_memberships(team_id);
create index memberships_university_idx on public.team_memberships(university_id);
create index memberships_team_status_idx on public.team_memberships(team_id, status);

create table public.team_member_permissions (
  id uuid primary key default gen_random_uuid(),
  membership_id uuid not null references public.team_memberships(id) on delete cascade,
  permission_key text not null check (length(trim(permission_key)) >= 2),
  granted_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (membership_id, permission_key)
);

create table public.assistant_player_scopes (
  assistant_membership_id uuid not null references public.team_memberships(id) on delete cascade,
  player_membership_id uuid not null references public.team_memberships(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  granted_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (assistant_membership_id, player_membership_id),
  check (assistant_membership_id <> player_membership_id),
  constraint scope_assistant_same_team_fk
    foreign key (assistant_membership_id, team_id) references public.team_memberships(id, team_id) on delete cascade,
  constraint scope_player_same_team_fk
    foreign key (player_membership_id, team_id) references public.team_memberships(id, team_id) on delete cascade
);

-- ---------------------------------------------------------------------
-- 3. FOOTBALL & OPERATIONS TABLES
-- ---------------------------------------------------------------------
create table public.training_sessions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  title text not null check (length(trim(title)) >= 2),
  starts_at timestamptz not null,
  location text,
  notes text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (id, team_id)
);

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  team_id uuid not null references public.teams(id) on delete cascade,
  player_user_id uuid not null references auth.users(id),
  status text not null check (status in ('present', 'absent', 'late', 'excused')),
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default now(),
  unique (session_id, player_user_id),
  constraint attendance_session_same_team_fk
    foreign key (session_id, team_id) references public.training_sessions(id, team_id) on delete cascade
);

create table public.assessments (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  player_user_id uuid not null references auth.users(id),
  technical numeric(5,2) check (technical is null or (technical >= 0 and technical <= 100)),
  fitness numeric(5,2) check (fitness is null or (fitness >= 0 and fitness <= 100)),
  tactical numeric(5,2) check (tactical is null or (tactical >= 0 and tactical <= 100)),
  consistency numeric(5,2) check (consistency is null or (consistency >= 0 and consistency <= 100)),
  attendance numeric(5,2) check (attendance is null or (attendance >= 0 and attendance <= 100)),
  teamwork numeric(5,2) check (teamwork is null or (teamwork >= 0 and teamwork <= 100)),
  overall_score numeric(5,2) check (overall_score is null or (overall_score >= 0 and overall_score <= 100)),
  coach_notes text,
  player_feedback text,
  is_published boolean not null default false,
  assessed_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.performance_history (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  player_user_id uuid not null references auth.users(id),
  overall_score numeric(5,2) not null check (overall_score >= 0 and overall_score <= 100),
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default now()
);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  title text not null check (length(trim(title)) >= 2),
  description text,
  due_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (id, team_id)
);

create table public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  player_user_id uuid not null references auth.users(id),
  submission text,
  completed_at timestamptz,
  unique (assignment_id, player_user_id)
);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  opponent text not null check (length(trim(opponent)) >= 2),
  kickoff_at timestamptz not null,
  venue text,
  home_score integer check (home_score is null or home_score >= 0),
  away_score integer check (away_score is null or away_score >= 0),
  status text not null default 'scheduled' check (status in ('scheduled', 'completed', 'cancelled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (id, team_id)
);

-- Match statistics per player / match entry
create table public.match_statistics (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null,
  team_id uuid not null references public.teams(id) on delete cascade,
  player_user_id uuid not null references auth.users(id),
  minutes_played integer not null default 0 check (minutes_played >= 0 and minutes_played <= 150),
  goals integer not null default 0 check (goals >= 0),
  assists integer not null default 0 check (assists >= 0),
  yellow_cards integer not null default 0 check (yellow_cards >= 0 and yellow_cards <= 2),
  red_cards integer not null default 0 check (red_cards >= 0 and red_cards <= 1),
  rating numeric(4,2) check (rating is null or (rating >= 0 and rating <= 10.00)),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (match_id, player_user_id),
  constraint match_stats_same_team_fk
    foreign key (match_id, team_id) references public.matches(id, team_id) on delete cascade
);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  title text not null check (length(trim(title)) >= 2),
  body text not null,
  published boolean not null default false,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.injury_reports (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  player_user_id uuid not null references auth.users(id),
  description text not null check (length(trim(description)) >= 3),
  status text not null default 'reported' check (status in ('reported', 'reviewing', 'cleared', 'recovering')),
  reported_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  university_id uuid references public.universities(id) on delete set null,
  team_id uuid references public.teams(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  table_name text not null,
  record_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index training_sessions_team_idx on public.training_sessions(team_id, starts_at desc);
create index attendance_team_player_idx on public.attendance(team_id, player_user_id);
create index assessments_team_player_idx on public.assessments(team_id, player_user_id);
create index performance_team_player_idx on public.performance_history(team_id, player_user_id, recorded_at desc);
create index assignments_team_idx on public.assignments(team_id, due_at);
create index matches_team_idx on public.matches(team_id, kickoff_at desc);
create index match_stats_team_player_idx on public.match_statistics(team_id, player_user_id);
create index announcements_team_idx on public.announcements(team_id, created_at desc);
create index injury_reports_team_player_idx on public.injury_reports(team_id, player_user_id);
create index audit_team_time_idx on public.audit_logs(team_id, created_at desc);

-- ---------------------------------------------------------------------
-- 4. SAFE UTILITIES & TRIGGER FUNCTIONS
-- ---------------------------------------------------------------------
create or replace function public.safe_parse_uuid(p_text text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p_text::uuid;
exception when others then
  return null;
end;
$$;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_auth_user();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute procedure public.set_updated_at();

create trigger assessment_weights_set_updated_at
  before update on public.assessment_weight_configs
  for each row execute procedure public.set_updated_at();

-- SECURITY INVOKER ensures current_user accurately identifies authenticated/anon
create or replace function public.guard_profile_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.user_id is distinct from old.user_id then
      raise exception 'user_id cannot be modified.';
    end if;
    if new.account_status is distinct from old.account_status then
      raise exception 'You are not allowed to modify account_status.';
    end if;
    if new.created_at is distinct from old.created_at then
      raise exception 'created_at cannot be modified.';
    end if;
    if new.avatar_path is not null
       and new.avatar_path <> ''
       and new.avatar_path not like (auth.uid()::text || '/%') then
      raise exception 'avatar_path must reside inside your own user folder.';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_guard_profile_update
  before update on public.profiles
  for each row execute procedure public.guard_profile_update();

create or replace function public.guard_university_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.id is distinct from old.id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'Protected university ownership fields cannot be modified.';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_guard_university_update
  before update on public.universities
  for each row execute procedure public.guard_university_update();

create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Audit logs are permanent and cannot be modified or deleted.';
end;
$$;

create trigger trg_audit_no_update_delete
  before update or delete on public.audit_logs
  for each row execute procedure public.prevent_audit_mutation();

-- Automatic server-side audit trigger for tables containing team_id
create or replace function public.log_table_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team_id uuid;
  v_university_id uuid;
  v_record_id text;
begin
  if tg_op = 'DELETE' then
    v_team_id := old.team_id;
    v_record_id := old.id::text;
  else
    v_team_id := new.team_id;
    v_record_id := new.id::text;
  end if;

  select university_id into v_university_id
  from public.teams
  where id = v_team_id;

  insert into public.audit_logs (
    university_id, team_id, actor_user_id, action, table_name, record_id, details
  ) values (
    v_university_id,
    v_team_id,
    auth.uid(),
    lower(tg_table_name || '_' || tg_op),
    tg_table_name,
    v_record_id,
    jsonb_build_object('op', tg_op)
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

-- Dedicated audit trigger for assignment_submissions (resolves team_id via assignments)
create or replace function public.log_assignment_submission_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment_id uuid;
  v_record_id text;
  v_team_id uuid;
  v_university_id uuid;
begin
  if tg_op = 'DELETE' then
    v_assignment_id := old.assignment_id;
    v_record_id := old.id::text;
  else
    v_assignment_id := new.assignment_id;
    v_record_id := new.id::text;
  end if;

  select a.team_id, t.university_id
    into v_team_id, v_university_id
  from public.assignments a
  join public.teams t on t.id = a.team_id
  where a.id = v_assignment_id;

  insert into public.audit_logs (
    university_id, team_id, actor_user_id, action, table_name, record_id, details
  ) values (
    v_university_id,
    v_team_id,
    auth.uid(),
    lower('assignment_submissions_' || tg_op),
    'assignment_submissions',
    v_record_id,
    jsonb_build_object('op', tg_op, 'assignment_id', v_assignment_id)
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger trg_audit_training_sessions
  after insert or update or delete on public.training_sessions
  for each row execute procedure public.log_table_audit();

create trigger trg_audit_attendance
  after insert or update or delete on public.attendance
  for each row execute procedure public.log_table_audit();

create trigger trg_audit_assessments
  after insert or update or delete on public.assessments
  for each row execute procedure public.log_table_audit();

create trigger trg_audit_performance_history
  after insert or update or delete on public.performance_history
  for each row execute procedure public.log_table_audit();

create trigger trg_audit_assignments
  after insert or update or delete on public.assignments
  for each row execute procedure public.log_table_audit();

create trigger trg_audit_assignment_submissions
  after insert or update or delete on public.assignment_submissions
  for each row execute procedure public.log_assignment_submission_audit();

create trigger trg_audit_matches
  after insert or update or delete on public.matches
  for each row execute procedure public.log_table_audit();

create trigger trg_audit_match_statistics
  after insert or update or delete on public.match_statistics
  for each row execute procedure public.log_table_audit();

create trigger trg_audit_announcements
  after insert or update or delete on public.announcements
  for each row execute procedure public.log_table_audit();

create trigger trg_audit_injury_reports
  after insert or update or delete on public.injury_reports
  for each row execute procedure public.log_table_audit();

-- ---------------------------------------------------------------------
-- 5. PROTECTED AUTHORIZATION HELPERS
-- ---------------------------------------------------------------------
create or replace function public.is_active_member(p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.team_memberships m
    join public.profiles p on p.user_id = m.user_id
    where m.team_id = p_team
      and m.user_id = auth.uid()
      and m.status = 'active'
      and p.account_status = 'active'
  );
$$;

-- Strictly verifies target user is an ACTIVE PLAYER (never staff) in p_team
create or replace function public.is_target_player_in_team(p_team uuid, p_player_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.team_memberships m
    join public.profiles p on p.user_id = m.user_id
    where m.team_id = p_team
      and m.user_id = p_player_user_id
      and m.role = 'player'
      and m.status = 'active'
      and p.account_status = 'active'
  );
$$;

create or replace function public.has_team_role(p_team uuid, p_roles public.team_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.team_memberships m
    join public.profiles p on p.user_id = m.user_id
    where m.team_id = p_team
      and m.user_id = auth.uid()
      and m.status = 'active'
      and p.account_status = 'active'
      and m.role = any(p_roles)
  );
$$;

create or replace function public.is_scoped_assistant_for_player(p_team uuid, p_player_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.team_memberships am
    join public.assistant_player_scopes aps on aps.assistant_membership_id = am.id
    join public.team_memberships pm on pm.id = aps.player_membership_id
    join public.profiles p on p.user_id = am.user_id
    where am.team_id = p_team
      and pm.team_id = p_team
      and am.user_id = auth.uid()
      and pm.user_id = p_player_user_id
      and am.role = 'assistant_coach'
      and am.status = 'active'
      and pm.role = 'player'
      and pm.status = 'active'
      and p.account_status = 'active'
  );
$$;

create or replace function public.can_manage_team(p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_team_role(p_team, array['head_coach']::public.team_role[])
    or exists (
      select 1
      from public.team_memberships m
      join public.team_member_permissions perm on perm.membership_id = m.id
      join public.profiles p on p.user_id = m.user_id
      where m.team_id = p_team
        and m.user_id = auth.uid()
        and m.status = 'active'
        and p.account_status = 'active'
        and perm.permission_key = 'manage_team'
    );
$$;

-- ---------------------------------------------------------------------
-- 6. TRANSACTIONAL RPCs (Preserved Frontend Signatures + Weight/Ranking Helpers)
-- ---------------------------------------------------------------------
create or replace function public.bootstrap_university_head_coach(
  p_university_name text,
  p_country text,
  p_team_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_university uuid;
  v_team uuid;
  v_membership uuid;
begin
  if v_uid is null then
    raise exception 'Sign in before creating a university.';
  end if;

  if length(trim(coalesce(p_university_name, ''))) < 3
     or length(trim(coalesce(p_team_name, ''))) < 2
     or length(trim(coalesce(p_country, ''))) < 2 then
    raise exception 'Complete all university and team details.';
  end if;

  if exists (
    select 1 from public.team_memberships
    where user_id = v_uid and role = 'head_coach' and status = 'active'
  ) then
    raise exception 'This account already has a founding Head Coach membership.';
  end if;

  insert into public.universities (name, country, created_by)
  values (trim(p_university_name), trim(p_country), v_uid)
  returning id into v_university;

  insert into public.teams (university_id, name)
  values (v_university, trim(p_team_name))
  returning id into v_team;

  insert into public.assessment_weight_configs (team_id, updated_by)
  values (v_team, v_uid)
  on conflict (team_id) do nothing;

  insert into public.team_memberships (team_id, university_id, user_id, role, status, approved_by, approved_at)
  values (v_team, v_university, v_uid, 'head_coach', 'active', v_uid, now())
  returning id into v_membership;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v_university, v_team, v_uid, 'university_bootstrapped', 'universities', v_university::text,
    jsonb_build_object('university_name', trim(p_university_name), 'founding_head_coach', v_uid)
  );

  return jsonb_build_object(
    'university_id', v_university,
    'team_id', v_team,
    'membership_id', v_membership,
    'role', 'head_coach'
  );
end;
$$;

create or replace function public.request_team_membership(
  p_join_code text,
  p_department text default null,
  p_position text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_team uuid;
  v_university uuid;
  v_existing public.team_memberships%rowtype;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first.';
  end if;

  select t.id, t.university_id into v_team, v_university
  from public.teams t
  join public.universities u on u.id = t.university_id
  where upper(u.join_code) = upper(trim(coalesce(p_join_code, '')))
  limit 1;

  if v_team is null then
    raise exception 'Invalid university join code.';
  end if;

  select * into v_existing
  from public.team_memberships
  where team_id = v_team and user_id = v_uid
  for update;

  if found then
    if v_existing.status in ('active', 'suspended') then
      raise exception 'Membership already exists with status: %', v_existing.status;
    end if;
    if v_existing.status = 'pending' then
      return v_existing.id;
    end if;
    update public.team_memberships
    set status = 'pending',
        role = 'player',
        department = nullif(trim(p_department), ''),
        position = nullif(trim(p_position), '')
    where id = v_existing.id
    returning id into v_id;
  else
    insert into public.team_memberships (team_id, university_id, user_id, role, status, department, position)
    values (v_team, v_university, v_uid, 'player', 'pending', nullif(trim(p_department), ''), nullif(trim(p_position), ''))
    returning id into v_id;
  end if;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id)
  values (v_university, v_team, v_uid, 'membership_requested', 'team_memberships', v_id::text);

  return v_id;
end;
$$;

create or replace function public.approve_team_member(
  p_membership_id uuid,
  p_role public.team_role
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.team_memberships%rowtype;
begin
  select * into v from public.team_memberships where id = p_membership_id for update;
  if not found then
    raise exception 'Membership not found.';
  end if;

  if not public.has_team_role(v.team_id, array['head_coach']::public.team_role[]) then
    raise exception 'Only the Head Coach can approve members and staff.';
  end if;

  if v.status not in ('pending', 'rejected') then
    raise exception 'Membership is not awaiting approval.';
  end if;

  if p_role = 'head_coach' then
    raise exception 'A second Head Coach cannot be assigned through staff approval.';
  end if;

  update public.team_memberships
  set role = p_role, status = 'active', approved_by = auth.uid(), approved_at = now()
  where id = p_membership_id;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v.university_id, v.team_id, auth.uid(), 'membership_approved', 'team_memberships', p_membership_id::text,
    jsonb_build_object('role', p_role, 'target_user_id', v.user_id)
  );
end;
$$;

create or replace function public.reject_team_member(p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.team_memberships%rowtype;
begin
  select * into v from public.team_memberships where id = p_membership_id for update;
  if not found then
    raise exception 'Membership not found.';
  end if;

  if not public.has_team_role(v.team_id, array['head_coach']::public.team_role[]) then
    raise exception 'Only the Head Coach can reject membership requests.';
  end if;

  if v.status <> 'pending' then
    raise exception 'Only pending requests can be rejected.';
  end if;

  update public.team_memberships set status = 'rejected' where id = p_membership_id;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v.university_id, v.team_id, auth.uid(), 'membership_rejected', 'team_memberships', p_membership_id::text,
    jsonb_build_object('target_user_id', v.user_id)
  );
end;
$$;

create or replace function public.update_member_role(
  p_membership_id uuid,
  p_new_role public.team_role,
  p_new_status public.membership_state default 'active'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.team_memberships%rowtype;
begin
  select * into v from public.team_memberships where id = p_membership_id for update;
  if not found then
    raise exception 'Membership not found.';
  end if;

  if not public.has_team_role(v.team_id, array['head_coach']::public.team_role[]) then
    raise exception 'Only the Head Coach can update member roles or status.';
  end if;

  if p_new_role = 'head_coach' or v.role = 'head_coach' then
    raise exception 'Use transfer_head_coach to change Head Coach authority.';
  end if;

  update public.team_memberships
  set role = p_new_role, status = p_new_status
  where id = p_membership_id;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v.university_id, v.team_id, auth.uid(), 'membership_updated', 'team_memberships', p_membership_id::text,
    jsonb_build_object('old_role', v.role, 'new_role', p_new_role, 'old_status', v.status, 'new_status', p_new_status)
  );
end;
$$;

create or replace function public.transfer_head_coach(
  p_team_id uuid,
  p_new_head_coach_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.team_memberships%rowtype;
  v_new public.team_memberships%rowtype;
begin
  if not public.has_team_role(p_team_id, array['head_coach']::public.team_role[]) then
    raise exception 'Only the current active Head Coach can transfer authority.';
  end if;

  if p_new_head_coach_user_id = v_uid then
    raise exception 'You are already the Head Coach.';
  end if;

  select * into v_old
  from public.team_memberships
  where team_id = p_team_id and user_id = v_uid and role = 'head_coach' and status = 'active'
  for update;

  select * into v_new
  from public.team_memberships
  where team_id = p_team_id and user_id = p_new_head_coach_user_id and status = 'active'
  for update;

  if not found then
    raise exception 'Target user must already be an active member of this team.';
  end if;

  -- Demote old coach first so the unique index remains valid.
  update public.team_memberships set role = 'assistant_coach' where id = v_old.id;
  update public.team_memberships set role = 'head_coach', approved_by = v_uid, approved_at = now() where id = v_new.id;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v_old.university_id, p_team_id, v_uid, 'head_coach_transferred', 'team_memberships', v_new.id::text,
    jsonb_build_object('from_user_id', v_uid, 'to_user_id', p_new_head_coach_user_id)
  );
end;
$$;

create or replace function public.grant_team_permission(
  p_membership_id uuid,
  p_permission_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.team_memberships%rowtype;
begin
  select * into v from public.team_memberships where id = p_membership_id;
  if not found then
    raise exception 'Membership not found.';
  end if;

  if not public.has_team_role(v.team_id, array['head_coach']::public.team_role[]) then
    raise exception 'Only the Head Coach can grant permissions.';
  end if;

  if length(trim(coalesce(p_permission_key, ''))) < 2 then
    raise exception 'Invalid permission key.';
  end if;

  insert into public.team_member_permissions (membership_id, permission_key, granted_by)
  values (p_membership_id, trim(p_permission_key), auth.uid())
  on conflict (membership_id, permission_key) do nothing;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v.university_id, v.team_id, auth.uid(), 'permission_granted', 'team_member_permissions', p_membership_id::text,
    jsonb_build_object('permission_key', trim(p_permission_key))
  );
end;
$$;

create or replace function public.revoke_team_permission(
  p_membership_id uuid,
  p_permission_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.team_memberships%rowtype;
begin
  select * into v from public.team_memberships where id = p_membership_id;
  if not found then
    raise exception 'Membership not found.';
  end if;

  if not public.has_team_role(v.team_id, array['head_coach']::public.team_role[]) then
    raise exception 'Only the Head Coach can revoke permissions.';
  end if;

  delete from public.team_member_permissions
  where membership_id = p_membership_id and permission_key = trim(p_permission_key);

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v.university_id, v.team_id, auth.uid(), 'permission_revoked', 'team_member_permissions', p_membership_id::text,
    jsonb_build_object('permission_key', trim(p_permission_key))
  );
end;
$$;

create or replace function public.assign_assistant_player_scope(
  p_assistant_membership_id uuid,
  p_player_membership_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_asst public.team_memberships%rowtype;
  v_player public.team_memberships%rowtype;
begin
  select * into v_asst from public.team_memberships where id = p_assistant_membership_id;
  select * into v_player from public.team_memberships where id = p_player_membership_id;

  if v_asst.id is null or v_player.id is null or v_asst.team_id <> v_player.team_id then
    raise exception 'Assistant and player must belong to the same team.';
  end if;

  if not public.has_team_role(v_asst.team_id, array['head_coach']::public.team_role[]) then
    raise exception 'Only the Head Coach can assign assistant player scopes.';
  end if;

  if v_asst.role <> 'assistant_coach' or v_asst.status <> 'active' then
    raise exception 'Target staff account must be an active assistant_coach.';
  end if;

  if v_player.role <> 'player' or v_player.status <> 'active' then
    raise exception 'Scoped target must be an active player account.';
  end if;

  insert into public.assistant_player_scopes (assistant_membership_id, player_membership_id, team_id, granted_by)
  values (p_assistant_membership_id, p_player_membership_id, v_asst.team_id, auth.uid())
  on conflict (assistant_membership_id, player_membership_id) do nothing;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v_asst.university_id, v_asst.team_id, auth.uid(), 'assistant_scope_assigned', 'assistant_player_scopes',
    p_assistant_membership_id::text,
    jsonb_build_object('player_membership_id', p_player_membership_id)
  );
end;
$$;

create or replace function public.remove_assistant_player_scope(
  p_assistant_membership_id uuid,
  p_player_membership_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_asst public.team_memberships%rowtype;
begin
  select * into v_asst from public.team_memberships where id = p_assistant_membership_id;
  if not found then
    raise exception 'Assistant membership not found.';
  end if;

  if not public.has_team_role(v_asst.team_id, array['head_coach']::public.team_role[]) then
    raise exception 'Only the Head Coach can remove assistant player scopes.';
  end if;

  delete from public.assistant_player_scopes
  where assistant_membership_id = p_assistant_membership_id
    and player_membership_id = p_player_membership_id;

  insert into public.audit_logs (university_id, team_id, actor_user_id, action, table_name, record_id, details)
  values (
    v_asst.university_id, v_asst.team_id, auth.uid(), 'assistant_scope_removed', 'assistant_player_scopes',
    p_assistant_membership_id::text,
    jsonb_build_object('player_membership_id', p_player_membership_id)
  );
end;
$$;

-- Hardened client audit RPC:
-- Preserves exact frontend signature while preventing spoofed table_name / record_id.
create or replace function public.write_audit_event(
  p_team_id uuid,
  p_action text,
  p_table_name text,
  p_record_id text,
  p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_university uuid;
  v_allowed_actions text[] := array[
    'viewed_report',
    'downloaded_document',
    'submitted_feedback',
    'ui_export'
  ];
begin
  if not public.is_active_member(p_team_id) then
    raise exception 'Not authorized.';
  end if;

  if not (p_action = any(v_allowed_actions)) then
    raise exception 'Action % is not permitted from the client.', p_action;
  end if;

  if pg_column_size(coalesce(p_details, '{}'::jsonb)) > 2048 then
    raise exception 'Audit details payload exceeds size limit.';
  end if;

  select university_id into v_university from public.teams where id = p_team_id;

  insert into public.audit_logs (
    university_id, team_id, actor_user_id, action, table_name, record_id, details
  ) values (
    v_university,
    p_team_id,
    auth.uid(),
    'client_' || p_action,
    'client_event',
    null,
    jsonb_build_object(
      'source', 'client_rpc',
      'trusted', false,
      'client_table_hint', left(coalesce(p_table_name, ''), 64),
      'client_record_hint', left(coalesce(p_record_id, ''), 128),
      'payload', coalesce(p_details, '{}'::jsonb)
    )
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 7. SAFE VIEWS, ROSTER FUNCTION & PLAYER RANKINGS
-- ---------------------------------------------------------------------
create or replace view public.my_team_memberships
with (security_invoker = true) as
select
  m.id as membership_id,
  m.team_id,
  m.university_id,
  m.role,
  m.status as membership_status,
  t.name as team_name,
  u.name as university_name
from public.team_memberships m
join public.teams t on t.id = m.team_id
join public.universities u on u.id = m.university_id
where m.user_id = auth.uid();

create or replace function public.get_squad_profiles(p_team_id uuid)
returns table (
  team_id uuid,
  user_id uuid,
  full_name text,
  nickname text,
  avatar_path text,
  role public.team_role,
  "position" text,
  jersey_number integer,
  department text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_member(p_team_id) then
    raise exception 'Not authorized to view this squad roster.';
  end if;

  return query
  select
    m.team_id,
    m.user_id,
    p.full_name,
    p.nickname,
    p.avatar_path,
    m.role,
    m.position,
    m.jersey_number,
    m.department
  from public.team_memberships m
  join public.profiles p on p.user_id = m.user_id
  where m.team_id = p_team_id
    and m.status = 'active'
    and p.account_status = 'active';
end;
$$;

-- Player rankings per team (derived from latest performance_history scores)
create or replace function public.get_team_player_rankings(p_team_id uuid)
returns table (
  rank_position bigint,
  player_user_id uuid,
  full_name text,
  nickname text,
  "position" text,
  jersey_number integer,
  latest_score numeric(5,2),
  recorded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_member(p_team_id) then
    raise exception 'Not authorized to view player rankings for this team.';
  end if;

  return query
  with latest_scores as (
    select distinct on (ph.player_user_id)
      ph.player_user_id,
      ph.overall_score,
      ph.recorded_at
    from public.performance_history ph
    where ph.team_id = p_team_id
    order by ph.player_user_id, ph.recorded_at desc
  )
  select
    rank() over (order by ls.overall_score desc nulls last, p.full_name asc) as rank_position,
    ls.player_user_id,
    p.full_name,
    p.nickname,
    m.position,
    m.jersey_number,
    ls.overall_score as latest_score,
    ls.recorded_at
  from latest_scores ls
  join public.team_memberships m
    on m.team_id = p_team_id and m.user_id = ls.player_user_id and m.role = 'player' and m.status = 'active'
  join public.profiles p
    on p.user_id = ls.player_user_id and p.account_status = 'active'
  order by rank_position asc, p.full_name asc;
end;
$$;

create or replace view public.my_published_assessments
with (security_invoker = true) as
select
  id, team_id, player_user_id, technical, fitness, tactical, consistency,
  attendance, teamwork, overall_score, player_feedback, is_published, created_at
from public.assessments
where player_user_id = auth.uid() and is_published = true;

-- ---------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY (RLS)
-- ---------------------------------------------------------------------
alter table public.universities enable row level security;
alter table public.teams enable row level security;
alter table public.assessment_weight_configs enable row level security;
alter table public.profiles enable row level security;
alter table public.team_memberships enable row level security;
alter table public.team_member_permissions enable row level security;
alter table public.assistant_player_scopes enable row level security;
alter table public.training_sessions enable row level security;
alter table public.attendance enable row level security;
alter table public.assessments enable row level security;
alter table public.performance_history enable row level security;
alter table public.assignments enable row level security;
alter table public.assignment_submissions enable row level security;
alter table public.matches enable row level security;
alter table public.match_statistics enable row level security;
alter table public.announcements enable row level security;
alter table public.injury_reports enable row level security;
alter table public.audit_logs enable row level security;

create policy profiles_read_self on public.profiles
  for select to authenticated using (user_id = auth.uid());
create policy profiles_update_self on public.profiles
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy universities_read_member on public.universities
  for select to authenticated
  using (exists (
    select 1 from public.team_memberships m
    where m.university_id = id and m.user_id = auth.uid() and m.status = 'active'
  ));
create policy universities_update_headcoach on public.universities
  for update to authenticated
  using (exists (
    select 1 from public.team_memberships m
    where m.university_id = id and m.user_id = auth.uid() and m.role = 'head_coach' and m.status = 'active'
  ))
  with check (exists (
    select 1 from public.team_memberships m
    where m.university_id = id and m.user_id = auth.uid() and m.role = 'head_coach' and m.status = 'active'
  ));

create policy teams_read_member on public.teams
  for select to authenticated using (public.is_active_member(id));

-- Assessment Weights
create policy weights_read_team on public.assessment_weight_configs
  for select to authenticated using (public.is_active_member(team_id));
create policy weights_manage_staff on public.assessment_weight_configs
  for all to authenticated
  using (public.has_team_role(team_id, array['head_coach', 'assistant_coach', 'analyst']::public.team_role[]))
  with check (public.has_team_role(team_id, array['head_coach', 'assistant_coach', 'analyst']::public.team_role[]));

-- Read-only via RLS; all mutations require audited RPCs
create policy memberships_read_own_or_team on public.team_memberships
  for select to authenticated
  using (user_id = auth.uid() or public.is_active_member(team_id));

create policy permissions_read_team on public.team_member_permissions
  for select to authenticated
  using (exists (
    select 1 from public.team_memberships m
    where m.id = membership_id and public.is_active_member(m.team_id)
  ));

create policy scopes_read_staff on public.assistant_player_scopes
  for select to authenticated
  using (public.has_team_role(team_id, array['head_coach', 'assistant_coach']::public.team_role[]));

create policy sessions_read_team on public.training_sessions
  for select to authenticated using (public.is_active_member(team_id));
create policy sessions_manage_staff on public.training_sessions
  for all to authenticated
  using (public.has_team_role(team_id, array['head_coach', 'assistant_coach']::public.team_role[]))
  with check (public.has_team_role(team_id, array['head_coach', 'assistant_coach']::public.team_role[]));

-- Attendance: Head Coach has full team access; Assistant Coach is strictly scoped
create policy attendance_read_own_or_staff on public.attendance
  for select to authenticated
  using (
    player_user_id = auth.uid()
    or public.has_team_role(team_id, array['head_coach', 'analyst']::public.team_role[])
    or public.is_scoped_assistant_for_player(team_id, player_user_id)
  );
create policy attendance_manage_staff on public.attendance
  for all to authenticated
  using (
    public.has_team_role(team_id, array['head_coach']::public.team_role[])
    or public.is_scoped_assistant_for_player(team_id, player_user_id)
  )
  with check (
    (
      public.has_team_role(team_id, array['head_coach']::public.team_role[])
      or public.is_scoped_assistant_for_player(team_id, player_user_id)
    )
    and public.is_target_player_in_team(team_id, player_user_id)
  );

create policy assessments_read_own_published_or_staff on public.assessments
  for select to authenticated
  using (
    (player_user_id = auth.uid() and is_published = true)
    or public.has_team_role(team_id, array['head_coach', 'analyst']::public.team_role[])
    or public.is_scoped_assistant_for_player(team_id, player_user_id)
  );
create policy assessments_manage_coaches on public.assessments
  for all to authenticated
  using (
    public.has_team_role(team_id, array['head_coach']::public.team_role[])
    or public.is_scoped_assistant_for_player(team_id, player_user_id)
  )
  with check (
    (
      public.has_team_role(team_id, array['head_coach']::public.team_role[])
      or public.is_scoped_assistant_for_player(team_id, player_user_id)
    )
    and public.is_target_player_in_team(team_id, player_user_id)
  );

create policy performance_read_own_or_staff on public.performance_history
  for select to authenticated
  using (
    player_user_id = auth.uid()
    or public.has_team_role(team_id, array['head_coach', 'assistant_coach', 'analyst']::public.team_role[])
  );
create policy performance_insert_staff on public.performance_history
  for insert to authenticated
  with check (
    public.has_team_role(team_id, array['head_coach', 'assistant_coach', 'analyst']::public.team_role[])
    and public.is_target_player_in_team(team_id, player_user_id)
  );

create policy assignments_read_team on public.assignments
  for select to authenticated using (public.is_active_member(team_id));
create policy assignments_manage_staff on public.assignments
  for all to authenticated
  using (public.has_team_role(team_id, array['head_coach', 'assistant_coach']::public.team_role[]))
  with check (public.has_team_role(team_id, array['head_coach', 'assistant_coach']::public.team_role[]));

create policy submissions_read_own_or_staff on public.assignment_submissions
  for select to authenticated
  using (
    player_user_id = auth.uid()
    or exists (
      select 1 from public.assignments a
      where a.id = assignment_id
        and public.has_team_role(a.team_id, array['head_coach', 'assistant_coach']::public.team_role[])
    )
  );
create policy submissions_insert_own on public.assignment_submissions
  for insert to authenticated
  with check (
    player_user_id = auth.uid()
    and exists (
      select 1 from public.assignments a
      where a.id = assignment_id and public.is_active_member(a.team_id)
    )
  );
create policy submissions_update_own on public.assignment_submissions
  for update to authenticated
  using (
    player_user_id = auth.uid()
    and exists (
      select 1 from public.assignments a
      where a.id = assignment_id and public.is_active_member(a.team_id)
    )
  )
  with check (
    player_user_id = auth.uid()
    and exists (
      select 1 from public.assignments a
      where a.id = assignment_id and public.is_active_member(a.team_id)
    )
  );

create policy matches_read_team on public.matches
  for select to authenticated using (public.is_active_member(team_id));
create policy matches_manage_coach on public.matches
  for all to authenticated
  using (public.has_team_role(team_id, array['head_coach']::public.team_role[]))
  with check (public.has_team_role(team_id, array['head_coach']::public.team_role[]));

create policy match_stats_read_team on public.match_statistics
  for select to authenticated using (public.is_active_member(team_id));
create policy match_stats_manage_staff on public.match_statistics
  for all to authenticated
  using (public.has_team_role(team_id, array['head_coach', 'assistant_coach', 'analyst']::public.team_role[]))
  with check (
    public.has_team_role(team_id, array['head_coach', 'assistant_coach', 'analyst']::public.team_role[])
    and public.is_target_player_in_team(team_id, player_user_id)
  );

create policy announcements_read_published on public.announcements
  for select to authenticated
  using (
    public.is_active_member(team_id)
    and (published or public.has_team_role(team_id, array['head_coach', 'assistant_coach', 'captain']::public.team_role[]))
  );
create policy announcements_manage_staff on public.announcements
  for all to authenticated
  using (public.has_team_role(team_id, array['head_coach', 'assistant_coach']::public.team_role[]))
  with check (public.has_team_role(team_id, array['head_coach', 'assistant_coach']::public.team_role[]));

create policy injury_insert_own on public.injury_reports
  for insert to authenticated
  with check (player_user_id = auth.uid() and public.is_active_member(team_id));
create policy injury_read_own_or_staff on public.injury_reports
  for select to authenticated
  using (
    player_user_id = auth.uid()
    or public.has_team_role(team_id, array['head_coach']::public.team_role[])
    or public.is_scoped_assistant_for_player(team_id, player_user_id)
  );
create policy injury_manage_staff on public.injury_reports
  for update to authenticated
  using (
    public.has_team_role(team_id, array['head_coach']::public.team_role[])
    or public.is_scoped_assistant_for_player(team_id, player_user_id)
  )
  with check (
    (
      public.has_team_role(team_id, array['head_coach']::public.team_role[])
      or public.is_scoped_assistant_for_player(team_id, player_user_id)
    )
    and public.is_target_player_in_team(team_id, player_user_id)
  );

create policy audit_read_headcoach on public.audit_logs
  for select to authenticated
  using (public.has_team_role(team_id, array['head_coach']::public.team_role[]));

-- ---------------------------------------------------------------------
-- 9. SUPABASE STORAGE BUCKETS & POLICIES (Safe UUID + Full CRUD Guards)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('team-docs', 'team-docs', false)
on conflict (id) do nothing;

create policy avatars_public_read on storage.objects
  for select to public using (bucket_id = 'avatars');
create policy avatars_owner_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy avatars_owner_update on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy avatars_owner_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy team_docs_member_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'team-docs'
    and public.safe_parse_uuid((storage.foldername(name))[1]) is not null
    and public.is_active_member(public.safe_parse_uuid((storage.foldername(name))[1]))
  );
create policy team_docs_staff_write on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'team-docs'
    and public.safe_parse_uuid((storage.foldername(name))[1]) is not null
    and public.has_team_role(
      public.safe_parse_uuid((storage.foldername(name))[1]),
      array['head_coach', 'assistant_coach']::public.team_role[]
    )
  );
create policy team_docs_staff_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'team-docs'
    and public.safe_parse_uuid((storage.foldername(name))[1]) is not null
    and public.has_team_role(
      public.safe_parse_uuid((storage.foldername(name))[1]),
      array['head_coach', 'assistant_coach']::public.team_role[]
    )
  )
  with check (
    bucket_id = 'team-docs'
    and public.safe_parse_uuid((storage.foldername(name))[1]) is not null
    and public.has_team_role(
      public.safe_parse_uuid((storage.foldername(name))[1]),
      array['head_coach', 'assistant_coach']::public.team_role[]
    )
  );
create policy team_docs_staff_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'team-docs'
    and public.safe_parse_uuid((storage.foldername(name))[1]) is not null
    and public.has_team_role(
      public.safe_parse_uuid((storage.foldername(name))[1]),
      array['head_coach', 'assistant_coach']::public.team_role[]
    )
  );

-- ---------------------------------------------------------------------
-- 10. GRANTS & FUNCTION EXECUTION LOCKDOWN
-- ---------------------------------------------------------------------
revoke all on function public.safe_parse_uuid(text) from public, anon;
grant execute on function public.safe_parse_uuid(text) to authenticated;

revoke all on function public.is_active_member(uuid) from public, anon;
grant execute on function public.is_active_member(uuid) to authenticated;

revoke all on function public.is_target_player_in_team(uuid, uuid) from public, anon;
grant execute on function public.is_target_player_in_team(uuid, uuid) to authenticated;

revoke all on function public.has_team_role(uuid, public.team_role[]) from public, anon;
grant execute on function public.has_team_role(uuid, public.team_role[]) to authenticated;

revoke all on function public.is_scoped_assistant_for_player(uuid, uuid) from public, anon;
grant execute on function public.is_scoped_assistant_for_player(uuid, uuid) to authenticated;

revoke all on function public.can_manage_team(uuid) from public, anon;
grant execute on function public.can_manage_team(uuid) to authenticated;

revoke all on function public.get_squad_profiles(uuid) from public, anon;
grant execute on function public.get_squad_profiles(uuid) to authenticated;

revoke all on function public.get_team_player_rankings(uuid) from public, anon;
grant execute on function public.get_team_player_rankings(uuid) to authenticated;

revoke all on function public.bootstrap_university_head_coach(text, text, text) from public, anon;
grant execute on function public.bootstrap_university_head_coach(text, text, text) to authenticated;

revoke all on function public.request_team_membership(text, text, text) from public, anon;
grant execute on function public.request_team_membership(text, text, text) to authenticated;

revoke all on function public.approve_team_member(uuid, public.team_role) from public, anon;
grant execute on function public.approve_team_member(uuid, public.team_role) to authenticated;

revoke all on function public.reject_team_member(uuid) from public, anon;
grant execute on function public.reject_team_member(uuid) to authenticated;

revoke all on function public.update_member_role(uuid, public.team_role, public.membership_state) from public, anon;
grant execute on function public.update_member_role(uuid, public.team_role, public.membership_state) to authenticated;

revoke all on function public.transfer_head_coach(uuid, uuid) from public, anon;
grant execute on function public.transfer_head_coach(uuid, uuid) to authenticated;

revoke all on function public.grant_team_permission(uuid, text) from public, anon;
grant execute on function public.grant_team_permission(uuid, text) to authenticated;

revoke all on function public.revoke_team_permission(uuid, text) from public, anon;
grant execute on function public.revoke_team_permission(uuid, text) to authenticated;

revoke all on function public.assign_assistant_player_scope(uuid, uuid) from public, anon;
grant execute on function public.assign_assistant_player_scope(uuid, uuid) to authenticated;

revoke all on function public.remove_assistant_player_scope(uuid, uuid) from public, anon;
grant execute on function public.remove_assistant_player_scope(uuid, uuid) to authenticated;

revoke all on function public.write_audit_event(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.write_audit_event(uuid, text, text, text, jsonb) to authenticated;

grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update on public.universities to authenticated;
grant select on public.teams, public.team_memberships, public.team_member_permissions, public.assistant_player_scopes to authenticated;
grant select, insert, update, delete on public.assessment_weight_configs, public.training_sessions, public.attendance,
  public.assessments, public.assignments, public.assignment_submissions, public.matches, public.match_statistics,
  public.announcements, public.injury_reports to authenticated;
grant select, insert on public.performance_history to authenticated;
grant select on public.audit_logs to authenticated;
grant select on public.my_team_memberships, public.my_published_assessments to authenticated;