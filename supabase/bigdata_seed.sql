-- Dream: fill search_log with 500,000 SYNTHETIC searches for the Big Data experiment.
-- HOW TO USE: SQL Editor -> paste -> Run (after bigdata.sql). Takes about a minute on the free plan.
-- Safe to run again: it only adds rows until there are 500,000 seed rows.
-- Every row has source = 'seed', so real searches can always be told apart:
--   delete from public.search_log where source = 'seed';   -- removes only the generated data
--
-- How the data looks (made to look like real use, not uniform noise):
--   * 60 search terms; a few are searched very often (TOPIK, visa D-2, GKS...), most rarely (a Zipf-like curve)
--   * languages: about 55% Uzbek, 30% Russian, 15% English
--   * spread over the last 180 days, more in the evening (Tashkent time) and more near admission deadlines
--   * about 8% of searches find nothing (results = 0) - those are the questions Dream does not answer yet

select setseed(0.42);

with terms(i, q, section) as (
  values
  (1,'topik','roadmap'),(2,'visa d-2','roadmap'),(3,'gks scholarship','roadmap'),(4,'ielts','roadmap'),
  (5,'hangul','courses'),(6,'seoul national university','universities'),(7,'dormitory','guide'),
  (8,'bank account','guide'),(9,'arc card','guide'),(10,'apostille','roadmap'),(11,'tuition fee','universities'),
  (12,'part-time job','guide'),(13,'korean alphabet','courses'),(14,'yonsei','universities'),(15,'korea university','universities'),
  (16,'d-4 visa','roadmap'),(17,'bank statement','roadmap'),(18,'health insurance','guide'),(19,'sim card','guide'),
  (20,'topik ii','courses'),(21,'deadline','roadmap'),(22,'recommendation letter','roadmap'),(23,'study plan','roadmap'),
  (24,'kaist','universities'),(25,'busan','universities'),(26,'scholarship','roadmap'),(27,'translation','roadmap'),
  (28,'airport','guide'),(29,'t-money','guide'),(30,'grammar','courses'),(31,'speaking club','rooms'),
  (32,'roommate','rooms'),(33,'skku','universities'),(34,'hanyang','universities'),(35,'interview','roadmap'),
  (36,'portfolio','roadmap'),(37,'certificate','roadmap'),(38,'exchange','roadmap'),(39,'master','roadmap'),
  (40,'language school','courses'),(41,'pusan national university','universities'),(42,'kyung hee','universities'),
  (43,'housing','guide'),(44,'phone plan','guide'),(45,'hospital','guide'),(46,'alien registration','guide'),
  (47,'topik i','courses'),(48,'listening','courses'),(49,'vocabulary','courses'),(50,'teacher','courses'),
  (51,'chat','rooms'),(52,'friends','rooms'),(53,'cost of living','guide'),(54,'food','guide'),
  (55,'subway','guide'),(56,'naver map','guide'),(57,'kakaotalk','guide'),(58,'weather','guide'),
  (59,'military service','guide'),(60,'halal food','guide')
),
gen as (
  select g,
         -- Zipf-like pick: small i much more often than large i
         1 + floor(60 * power(random(), 2.2))::int as i,
         random() as rl, random() as rz, random() as rd, random() as rh, random() as rs
  from generate_series(1, greatest(0, 500000 - (select count(*) from public.search_log where source = 'seed'))) g
)
insert into public.search_log (query, section, lang, results, source, created_at)
select
  case when gen.rs < 0.25 then initcap(t.q) when gen.rs < 0.32 then upper(t.q) else t.q end,  -- people type differently
  t.section,
  case when gen.rl < 0.55 then 'uz' when gen.rl < 0.85 then 'ru' else 'en' end,
  case when gen.rz < 0.08 then 0 else 1 + floor(gen.rz * 12)::int end,
  'seed',
  -- day: more recent days a bit busier; hour: peak around 20:00-23:00 Tashkent (15-18 UTC)
  date_trunc('day', now()) - make_interval(days => floor(180 * power(gen.rd, 1.3))::int)
    + make_interval(hours => (case when gen.rh < 0.45 then 14 + floor(gen.rh / 0.45 * 5) else floor((gen.rh - 0.45) / 0.55 * 24) end)::int,
                    mins => floor(random() * 60)::int)
from gen join terms t on t.i = least(gen.i, 60);

analyze public.search_log;

select count(*) as seed_rows, pg_size_pretty(pg_total_relation_size('public.search_log')) as table_size
from public.search_log where source = 'seed';
