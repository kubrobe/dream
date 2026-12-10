-- Dream: 20 analytics queries over the Dream database.
-- Run any of them in the Supabase SQL Editor. Most use search_log (500k rows); the rest join the app's own tables.
-- Techniques used: GROUP BY, JOIN, LEFT JOIN, CTE, window functions, FILTER, percentiles, CASE, date buckets.

-- 1. Size of every Dream table
select relname as table_name, n_live_tup as rows
from pg_stat_user_tables where schemaname = 'public' order by n_live_tup desc;

-- 2. Top 10 search terms of all time (case-insensitive)
select lower(query) as term, count(*) as searches
from search_log group by 1 order by searches desc limit 10;

-- 3. Searches per language, with share of total
select lang, count(*) as searches, round(100.0 * count(*) / sum(count(*)) over (), 1) as pct
from search_log group by lang order by searches desc;

-- 4. Searches per section in the last 30 days
select section, count(*) as searches
from search_log where created_at >= now() - interval '30 days'
group by section order by searches desc;

-- 5. Searches that found nothing: the content Dream is missing
select lower(query) as term, count(*) as zero_result_searches
from search_log where results = 0 group by 1 order by 2 desc limit 15;

-- 6. Zero-result rate per section
select section,
       count(*) filter (where results = 0) as zero,
       count(*) as total,
       round(100.0 * count(*) filter (where results = 0) / count(*), 2) as zero_pct
from search_log group by section order by zero_pct desc;

-- 7. Busiest hours of the day in Tashkent time
select extract(hour from created_at at time zone 'Asia/Tashkent')::int as hour_tashkent, count(*) as searches
from search_log group by 1 order by 1;

-- 8. Searches per week, with the change from the previous week (window function LAG)
with weekly as (
  select date_trunc('week', created_at)::date as week, count(*) as n from search_log group by 1
)
select week, n, n - lag(n) over (order by week) as change_vs_prev_week
from weekly order by week;

-- 9. 7-day moving average of daily searches (window frame)
with daily as (select created_at::date as day, count(*) as n from search_log group by 1)
select day, n, round(avg(n) over (order by day rows between 6 preceding and current row), 1) as avg_7d
from daily order by day desc limit 30;

-- 10. Top 3 terms in each language (window function ROW_NUMBER)
select lang, term, n from (
  select lang, lower(query) as term, count(*) as n,
         row_number() over (partition by lang order by count(*) desc) as rnk
  from search_log group by lang, lower(query)
) t where rnk <= 3 order by lang, rnk;

-- 11. Median and 90th percentile of results per search, per section
select section,
       percentile_cont(0.5) within group (order by results) as median_results,
       percentile_cont(0.9) within group (order by results) as p90_results
from search_log group by section;

-- 12. How people type the same term (case variants of 'topik')
select query as typed_as, count(*) from search_log
where lower(query) = 'topik' group by query order by 2 desc;

-- 13. Courses with their lesson count and total minutes (JOIN + GROUP BY)
select c.id, c.title_en, count(l.id) as lessons, coalesce(sum(l.minutes), 0) as total_minutes,
       count(l.id) filter (where l.free) as free_lessons
from courses c left join lessons l on l.course_id = c.id
group by c.id, c.title_en order by c.sort;

-- 14. Revenue per teacher with the 85/15 split (JOIN enrollments -> courses)
select c.teacher, count(e.user_id) as sales,
       coalesce(sum(e.price_uzs), 0) as revenue_uzs,
       coalesce(sum(e.teacher_share), 0) as teacher_gets_uzs,
       coalesce(sum(e.platform_fee), 0) as dream_gets_uzs
from courses c left join enrollments e on e.course_id = c.id
group by c.teacher order by revenue_uzs desc;

-- 15. Ledger check: every enrollment has exactly 2 payout rows that add up to the price (should return 0 rows)
select e.user_id, e.course_id, e.price_uzs, coalesce(sum(p.amount_uzs), 0) as paid_out, count(p.id) as ledger_rows
from enrollments e left join payouts p on p.user_id = e.user_id and p.course_id = e.course_id
group by e.user_id, e.course_id, e.price_uzs
having count(p.id) <> 2 or coalesce(sum(p.amount_uzs), 0) <> e.price_uzs;

-- 16. Fact cards by verification status per section (how much is checked against a source)
select kind, section,
       count(*) filter (where status = 'verified') as verified,
       count(*) filter (where status = 'check') as needs_check,
       count(*) filter (where status = 'tip') as tips
from cards group by kind, section order by kind, section;

-- 17. Roadmap progress: share of students who finished each roadmap step
select c.id, c.title_en,
       count(p.user_id) as students_done,
       round(100.0 * count(p.user_id) / nullif((select count(*) from profiles), 0), 1) as pct_of_students
from cards c left join progress p on p.card_id = c.id
where c.kind = 'roadmap' group by c.id, c.title_en, c.sort order by c.sort;

-- 18. Universities by number of interested students (consent only)
select u.name, u.city_en, count(i.user_id) as interested
from universities u left join interests i on i.university_id = u.id and i.consent
group by u.id, u.name, u.city_en order by interested desc, u.sort;

-- 19. Most active community rooms
select room_id, count(*) as messages, count(distinct user_id) as people, max(created_at) as last_message
from messages group by room_id order by messages desc;

-- 20. Search terms rising fastest: last 14 days vs the 14 days before (CTE + FILTER)
with w as (
  select lower(query) as term,
         count(*) filter (where created_at >= now() - interval '14 days') as recent,
         count(*) filter (where created_at <  now() - interval '14 days'
                            and created_at >= now() - interval '28 days') as before
  from search_log where created_at >= now() - interval '28 days'
  group by 1
)
select term, before, recent, round(100.0 * (recent - before) / nullif(before, 0), 1) as growth_pct
from w where before >= 50 order by growth_pct desc limit 10;
