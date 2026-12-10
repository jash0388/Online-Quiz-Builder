-- Exam access codes, admin applications, and private location records.
-- Apply only after reviewing the pull request and configuring the API secrets.

alter table public.admins
  add column if not exists college text,
  add column if not exists college_location text;

alter table public.student_profiles
  add column if not exists is_approved boolean not null default false,
  add column if not exists requested_role text not null default 'student',
  add column if not exists college_location text;

update public.admins a
set college_location = p.college_location
from public.student_profiles p
where lower(p.email) = lower(a.email)
  and a.college_location is null
  and p.college_location is not null;

alter table public.exams
  add column if not exists created_by text;

alter table public.exam_submissions
  add column if not exists exam_code text;

create table if not exists public.exam_access_codes (
  code text primary key check (code ~ '^[A-Z0-9]{6}$'),
  exam_id uuid not null references public.exams(id) on delete cascade,
  created_by_admin_email text not null references public.admins(email),
  college_snapshot text not null,
  college_location_snapshot text,
  is_active boolean not null default true,
  used_by text,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists exam_access_codes_exam_idx
  on public.exam_access_codes (exam_id, is_active, created_by_admin_email);

create table if not exists public.exam_locations (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique references public.exam_submissions(id) on delete cascade,
  exam_id uuid not null references public.exams(id) on delete cascade,
  user_id text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_m double precision not null check (accuracy_m >= 0),
  captured_at timestamptz not null,
  ip_address inet,
  device_token text,
  created_at timestamptz not null default now()
);

-- A code produces at most one final result, even if a client retries submit.
create unique index if not exists exam_submissions_exam_code_unique
  on public.exam_submissions (exam_code)
  where exam_code is not null;

alter table public.exam_access_codes enable row level security;
alter table public.exam_locations enable row level security;

-- No browser/anon policies are created for these tables. The API uses the
-- server-only service-role key after validating Firebase ID tokens.
revoke all on public.exam_access_codes from anon, authenticated;
revoke all on public.exam_locations from anon, authenticated;
revoke all on public.student_profiles from anon, authenticated;
revoke all on public.admins from anon, authenticated;
grant select (email, is_super, college) on public.admins to anon, authenticated;
grant all on public.exam_access_codes to service_role;
grant all on public.exam_locations to service_role;
grant all on public.student_profiles to service_role;
grant all on public.admins to service_role;

-- Retire every code as soon as its exam is disabled. Re-enabling an exam does
-- not reactivate old codes; an admin must create a fresh batch.
create or replace function public.disable_exam_access_codes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.is_active is distinct from new.is_active and new.is_active = false then
    update public.exam_access_codes set is_active = false where exam_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists exams_disable_access_codes on public.exams;
create trigger exams_disable_access_codes
after update of is_active on public.exams
for each row execute function public.disable_exam_access_codes();

-- The head admin is fixed by the server and seeded here. Any pre-existing
-- super-admin retains their current role but cannot read student locations.
insert into public.admins (email, is_super, added_by, college)
values ('jashwanth038@gmail.com', true, 'system', 'Sphoorthy Engineering College')
on conflict (email) do update set is_super = true;

-- Atomic submit: result and precise location either both persist or neither do.
create or replace function public.submit_exam_with_location(
  p_submission jsonb,
  p_location jsonb,
  p_ip_address inet,
  p_device_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  saved public.exam_submissions%rowtype;
begin
  insert into public.exam_submissions (
    exam_id, user_id, student_name, roll_number, student_phone,
    father_name, father_phone, college, answers, student_answers,
    score, total_marks, violations, time_used_seconds, status,
    submitted_at, exam_title, exam_code
  ) values (
    (p_submission->>'exam_id')::uuid,
    p_submission->>'user_id',
    p_submission->>'student_name',
    p_submission->>'roll_number',
    p_submission->>'student_phone',
    p_submission->>'father_name',
    p_submission->>'father_phone',
    p_submission->>'college',
    coalesce(p_submission->'answers', '{}'::jsonb),
    coalesce(p_submission->'student_answers', '{}'::jsonb),
    (p_submission->>'score')::numeric,
    (p_submission->>'total_marks')::numeric,
    coalesce((p_submission->>'violations')::integer, 0),
    coalesce((p_submission->>'time_used_seconds')::integer, 0),
    coalesce(p_submission->>'status', 'completed'),
    coalesce((p_submission->>'submitted_at')::timestamptz, now()),
    p_submission->>'exam_title',
    p_submission->>'exam_code'
  ) returning * into saved;

  insert into public.exam_locations (
    submission_id, exam_id, user_id, latitude, longitude,
    accuracy_m, captured_at, ip_address, device_token
  ) values (
    saved.id,
    saved.exam_id,
    saved.user_id,
    (p_location->>'latitude')::double precision,
    (p_location->>'longitude')::double precision,
    (p_location->>'accuracy')::double precision,
    (p_location->>'capturedAt')::timestamptz,
    p_ip_address,
    p_device_token
  );

  return to_jsonb(saved);
end;
$$;

revoke all on function public.submit_exam_with_location(jsonb, jsonb, inet, text)
  from public, anon, authenticated;
grant execute on function public.submit_exam_with_location(jsonb, jsonb, inet, text)
  to service_role;

create or replace function public.approve_exam_registration(p_uid text, p_role text, p_head_email text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  applicant public.student_profiles%rowtype;
begin
  if lower(coalesce(p_head_email, '')) <> 'jashwanth038@gmail.com' then
    raise exception 'Only the head admin can approve registrations.' using errcode = '42501';
  end if;
  if p_role not in ('student', 'admin') then
    raise exception 'Invalid role.' using errcode = '22023';
  end if;
  select * into applicant from public.student_profiles where uid = p_uid for update;
  if not found then raise exception 'Registration not found.' using errcode = 'P0002'; end if;
  if p_role = 'admin' and (nullif(trim(applicant.college), '') is null or nullif(trim(applicant.college_location), '') is null) then
    raise exception 'Admin requests need a college name and location.' using errcode = '22023';
  end if;

  update public.student_profiles
  set is_approved = true, requested_role = p_role
  where uid = p_uid;

  if p_role = 'admin' then
    insert into public.admins (email, is_super, added_by, college, college_location)
    values (lower(applicant.email), false, 'jashwanth038@gmail.com', applicant.college, applicant.college_location)
    on conflict (email) do update
      set college = excluded.college,
          college_location = excluded.college_location,
          added_by = excluded.added_by;
  end if;
end;
$$;

revoke all on function public.approve_exam_registration(text, text, text)
  from public, anon, authenticated;
grant execute on function public.approve_exam_registration(text, text, text)
  to service_role;

create or replace function public.save_exam_profile(p_uid text, p_email text, p_profile jsonb)
returns public.student_profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  saved public.student_profiles%rowtype;
begin
  if p_uid is null or p_uid = '' or lower(coalesce(p_email, '')) <> lower(coalesce(p_profile->>'email', '')) then
    raise exception 'The profile does not match the signed-in account.' using errcode = '42501';
  end if;
  insert into public.student_profiles as current_profile (
    uid, email, name, roll_number, phone, father_name, father_phone,
    college, college_location, requested_role, is_approved
  ) values (
    p_uid, lower(p_email), p_profile->>'name', p_profile->>'roll_number',
    p_profile->>'phone', p_profile->>'father_name', p_profile->>'father_phone',
    p_profile->>'college', nullif(trim(p_profile->>'college_location'), ''),
    case when p_profile->>'requested_role' = 'admin' then 'admin' else 'student' end,
    false
  )
  on conflict (uid) do update set
    email = excluded.email,
    name = excluded.name,
    roll_number = excluded.roll_number,
    phone = excluded.phone,
    father_name = excluded.father_name,
    father_phone = excluded.father_phone,
    college = excluded.college,
    college_location = excluded.college_location,
    requested_role = case when current_profile.is_approved then current_profile.requested_role else excluded.requested_role end,
    is_approved = current_profile.is_approved,
    updated_at = now()
  returning * into saved;
  return saved;
end;
$$;

revoke all on function public.save_exam_profile(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_exam_profile(text, text, jsonb)
  to service_role;
