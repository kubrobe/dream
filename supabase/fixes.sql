-- Dream: rules the website only checked in the browser, now enforced by the database.
-- HOW TO USE: SQL Editor -> paste -> Run (after schema.sql). Safe to run again.
--
-- 1. Questions to the teacher: only students who bought the course, at most 3 per course.
-- 2. Community messages: the author name always comes from the sender's profile (it could be faked before).

create or replace function public.check_question()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.enrollments e where e.user_id = new.user_id and e.course_id = new.course_id) then
    raise exception 'buy the course first' using errcode = '42501';
  end if;
  if (select count(*) from public.questions q where q.user_id = new.user_id and q.course_id = new.course_id) >= 3 then
    raise exception 'question limit reached' using errcode = 'P0001', hint = 'limit 3';
  end if;
  new.answer := '';  -- students cannot write the teacher's answer
  return new;
end;
$$;
drop trigger if exists questions_check on public.questions;
create trigger questions_check before insert on public.questions
  for each row execute function public.check_question();

create or replace function public.message_author()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select coalesce(nullif(p.full_name, ''), 'Student') into new.author from public.profiles p where p.id = new.user_id;
  if new.author is null then new.author := 'Student'; end if;
  return new;
end;
$$;
drop trigger if exists messages_author on public.messages;
create trigger messages_author before insert on public.messages
  for each row execute function public.message_author();
