-- Dream: the Big Data part of the database (PostgreSQL on Supabase).
-- HOW TO USE: Supabase dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- Run it AFTER schema.sql. Safe to run again: it never deletes rows.
--
-- What it adds:
--   search_log      every search on the website / app (the big table, 500k rows after bigdata_seed.sql)
--   payouts         money ledger: who gets what from each purchase (teacher 85%, platform 15%)
--   enroll_course() a purchase as ONE transaction: enrollment + two ledger rows (trigger), all or nothing
--   log_search()    the only way to write to search_log (the API calls it)
--   search_insights() the numbers behind GET /api/insights/search

-- ---------- tables ----------

create table if not exists public.search_log (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users (id) on delete set null,  -- null = not signed in
  query      text not null check (char_length(query) between 1 and 120),
  section    text not null check (section in ('roadmap', 'guide', 'courses', 'universities', 'rooms')),
  lang       text not null check (lang in ('uz', 'en', 'ru')),
  results    int  not null default 0 check (results >= 0),
  source     text not null default 'web' check (source in ('web', 'android', 'seed')),
  created_at timestamptz not null default now()
);

-- One row per party per purchase. Always 2 rows per enrollment, and they add up to the price.
create table if not exists public.payouts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  course_id  text not null,
  party      text not null check (party in ('teacher', 'platform')),
  amount_uzs bigint not null check (amount_uzs >= 0),
  created_at timestamptz not null default now(),
  foreign key (user_id, course_id) references public.enrollments (user_id, course_id) on delete cascade,
  unique (user_id, course_id, party)
);

alter table public.search_log enable row level security;
alter table public.payouts    enable row level security;

-- Raw search logs are not readable through the public API (no select policy).
-- A student can read the payout rows of their own purchases.
drop policy if exists "own payouts read" on public.payouts;
create policy "own payouts read" on public.payouts for select to authenticated using (auth.uid() = user_id);

-- ---------- writing a search ----------

create or replace function public.log_search(p_query text, p_section text, p_lang text, p_results int, p_source text default 'web')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.search_log (user_id, query, section, lang, results, source)
  values (auth.uid(), left(trim(p_query), 120), p_section, p_lang, greatest(coalesce(p_results, 0), 0),
          case when p_source in ('web', 'android') then p_source else 'web' end);
end;
$$;
revoke all on function public.log_search(text, text, text, int, text) from public;
grant execute on function public.log_search(text, text, text, int, text) to anon, authenticated;

-- ---------- a purchase = one transaction ----------
-- A Postgres function runs inside one transaction: if any statement fails, everything is rolled back,
-- so there is never an enrollment without its two payout rows (or the other way round).

create or replace function public.enroll_course(p_course_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_price   bigint;
  v_fee     bigint;
  v_teacher bigint;
  v_new     boolean;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;

  -- 1) read the price from the database and lock the course row while we use it
  select price_uzs into v_price from public.courses where id = p_course_id for share;
  if not found then
    raise exception 'course not found' using errcode = 'P0002';
  end if;

  -- 2) the money rule: platform 15% (rounded down), teacher the rest. Same as server/money.mjs.
  v_fee := floor(v_price * 15 / 100.0);
  v_teacher := v_price - v_fee;

  -- 3) the enrollment (a student can buy a course only once)
  insert into public.enrollments (user_id, course_id, price_uzs, platform_fee, teacher_share)
  values (v_uid, p_course_id, v_price, v_fee, v_teacher)
  on conflict (user_id, course_id) do nothing;
  v_new := found;

  -- 4) the two ledger rows are written by the trigger below, inside this same transaction
  return jsonb_build_object('course_id', p_course_id, 'price_uzs', v_price, 'platform_fee', v_fee,
                            'teacher_share', v_teacher, 'already_enrolled', not v_new);
end;
$$;
revoke all on function public.enroll_course(text) from public;
grant execute on function public.enroll_course(text) to authenticated;

-- Every enrollment gets its two payout rows, also when the Android app inserts the enrollment directly.
-- A trigger runs inside the transaction of the INSERT that fired it, so it is still all or nothing.
create or replace function public.write_payouts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.platform_fee + new.teacher_share <> new.price_uzs then
    raise exception 'split does not add up to the price';
  end if;
  insert into public.payouts (user_id, course_id, party, amount_uzs) values
    (new.user_id, new.course_id, 'teacher', new.teacher_share),
    (new.user_id, new.course_id, 'platform', new.platform_fee)
  on conflict (user_id, course_id, party) do nothing;
  return new;
end;
$$;
drop trigger if exists enrollments_write_payouts on public.enrollments;
create trigger enrollments_write_payouts after insert on public.enrollments
  for each row execute function public.write_payouts();

-- Purchases made before this file was run get their ledger rows too.
insert into public.payouts (user_id, course_id, party, amount_uzs)
select user_id, course_id, 'teacher', teacher_share from public.enrollments
union all
select user_id, course_id, 'platform', platform_fee from public.enrollments
on conflict (user_id, course_id, party) do nothing;

-- ---------- the numbers for /api/insights/search ----------

-- gid = GROUPING() bitmask (1 = column not in this set): 15 query, 14 query+zero, 23 lang, 27 section, 29 day, 31 total.
-- One scan of the time range with GROUPING SETS instead of five separate GROUP BYs:
-- the anon role has a 3 s statement limit on Supabase, and 120k+ rows per month must fit in it.
create or replace function public.search_insights(p_days int default 30)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with params as (select least(greatest(p_days, 1), 365) as days),
  g as (
    select lower(s.query) as q, s.lang, s.section, s.created_at::date as day, (s.results = 0) as zero,
           grouping(lower(s.query), s.lang, s.section, s.created_at::date, (s.results = 0)) as gid,
           count(*) as n
    from public.search_log s, params
    where s.created_at >= now() - make_interval(days => params.days)
    group by grouping sets ((lower(s.query)), (lower(s.query), (s.results = 0)), (s.lang), (s.section), (s.created_at::date), ())
  )
  select jsonb_build_object(
    'days', (select days from params),
    'total', coalesce((select n from g where gid = 31), 0),
    'all_time', (select count(*) from public.search_log),
    'top_queries', coalesce((select jsonb_agg(jsonb_build_object('query', q, 'n', n) order by n desc)
        from (select q, n from g where gid = 15 order by n desc limit 10) t), '[]'),
    'zero_results', coalesce((select jsonb_agg(jsonb_build_object('query', q, 'n', n) order by n desc)
        from (select q, n from g where gid = 14 and zero order by n desc limit 10) t), '[]'),
    'by_lang', coalesce((select jsonb_object_agg(lang, n) from g where gid = 23), '{}'),
    'by_section', coalesce((select jsonb_object_agg(section, n) from g where gid = 27), '{}'),
    'per_day', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'n', n) order by day) from g where gid = 29), '[]')
  );
$$;
revoke all on function public.search_insights(int) from public;
grant execute on function public.search_insights(int) to anon, authenticated;

-- ---------- indexes (the experiment in index_experiment.sql measures what they change) ----------
create index if not exists search_log_query_time_idx   on public.search_log (lower(query), created_at);
create index if not exists search_log_section_time_idx on public.search_log (section, created_at);
create index if not exists search_log_time_idx         on public.search_log (created_at);
