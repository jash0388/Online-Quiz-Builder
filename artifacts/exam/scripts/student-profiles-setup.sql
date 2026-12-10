-- ============================================================================
-- Sphoorthy Online Exam Portal — Student profile table setup
-- Run this ONCE in Supabase → SQL Editor for project cqjjbvccldipkqqtqzqc.
-- ============================================================================

create table if not exists public.student_profiles (
  uid          text primary key,            -- Firebase Auth UID
  email        text not null,
  name         text not null,
  roll_number  text not null,
  phone        text not null,
  father_name  text not null,
  father_phone text not null,
  college      text not null default 'Sphoorthy Engineering College',
  college_location text,
  requested_role text not null default 'student',
  is_approved boolean not null default false,
  completed_at timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.student_profiles
  add column if not exists college_location text,
  add column if not exists requested_role text not null default 'student',
  add column if not exists is_approved boolean not null default false;

alter table public.student_profiles enable row level security;

-- Profile access is routed through the token-verifying server endpoint.
drop policy if exists "profiles_anon_select" on public.student_profiles;
drop policy if exists "profiles_anon_insert" on public.student_profiles;
drop policy if exists "profiles_anon_update" on public.student_profiles;
drop policy if exists "profiles_anon_delete" on public.student_profiles;
revoke all on public.student_profiles from anon, authenticated;
