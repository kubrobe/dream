-- Dream: index experiment on search_log (500,000 rows).
-- Question: how much faster do the two most common analytics queries get with the right index?
--
-- HOW TO USE: run each numbered block on its own in the SQL Editor (it shows the plan of the last statement).
-- The measured results are written up in docs/bigdata/INDEX_EXPERIMENT.md.
--
-- Query A: "how many times was 'topik' searched in the last 30 days?" (used by the insights page)
-- Query B: "searches per day in the Roadmap section over the last 7 days"

-- ===== 1. BEFORE: remove the experiment indexes =====
drop index if exists public.search_log_query_time_idx;
drop index if exists public.search_log_section_time_idx;
drop index if exists public.search_log_time_idx;
analyze public.search_log;

-- ===== 2. BEFORE, query A =====
explain (analyze, buffers)
select count(*) from public.search_log
where lower(query) = 'topik' and created_at >= now() - interval '30 days';

-- ===== 3. BEFORE, query B =====
explain (analyze, buffers)
select created_at::date as day, count(*) from public.search_log
where section = 'roadmap' and created_at >= now() - interval '7 days'
group by 1 order by 1;

-- ===== 4. create the indexes =====
-- A filters on lower(query) = ... AND a time range -> an expression index, equality column first, range second.
create index if not exists search_log_query_time_idx   on public.search_log (lower(query), created_at);
-- B filters on section = ... AND a time range -> same idea.
create index if not exists search_log_section_time_idx on public.search_log (section, created_at);
create index if not exists search_log_time_idx         on public.search_log (created_at);
analyze public.search_log;

-- ===== 5. AFTER, query A =====
explain (analyze, buffers)
select count(*) from public.search_log
where lower(query) = 'topik' and created_at >= now() - interval '30 days';

-- ===== 6. AFTER, query B =====
explain (analyze, buffers)
select created_at::date as day, count(*) from public.search_log
where section = 'roadmap' and created_at >= now() - interval '7 days'
group by 1 order by 1;

-- ===== 7. what the indexes cost on disk =====
select indexrelname as index, pg_size_pretty(pg_relation_size(indexrelid)) as size
from pg_stat_user_indexes where relname = 'search_log' order by 1;
