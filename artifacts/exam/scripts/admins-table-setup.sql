-- ============================================================================
-- Sphoorthy Online Exam Portal — Admin role table setup
-- Run this ONCE in Supabase → SQL Editor for project cqjjbvccldipkqqtqzqc.
-- ============================================================================

-- 1) Create the admins table (idempotent — safe to re-run)
create table if not exists public.admins (
  email       text primary key,
  is_super    boolean not null default false,
  college     text,
  added_by    text,
  college_location text,
  created_at  timestamptz not null default now()
);

-- 1b) Self-heal older versions of the table that may be missing columns
alter table public.admins
  add column if not exists is_super   boolean not null default false,
  add column if not exists college    text,
  add column if not exists added_by   text,
  add column if not exists college_location text,
  add column if not exists created_at timestamptz not null default now();

-- 2) Enable Row Level Security so the table is locked down by policy
alter table public.admins enable row level security;

-- Browser clients may check their own admin role, but all admin writes are
-- performed by the token-verifying server endpoint.
drop policy if exists "admins_anon_select" on public.admins;
create policy "admins_anon_select" on public.admins for select to anon, authenticated using (true);
drop policy if exists "admins_anon_insert" on public.admins;
drop policy if exists "admins_anon_update" on public.admins;
drop policy if exists "admins_anon_delete" on public.admins;
revoke all on public.admins from anon, authenticated;
grant select (email, is_super, college) on public.admins to anon, authenticated;

-- 4) Seed the first super-admin (Dr. Bala Ramallam)
insert into public.admins (email, is_super, added_by)
values ('drbalaramallam@sphoorthyengg.ac.in', true, 'system')
on conflict (email) do update
  set is_super = excluded.is_super;

insert into public.admins (email, is_super, added_by, college)
values ('jashwanth038@gmail.com', true, 'system', 'Sphoorthy Engineering College')
on conflict (email) do update
  set is_super = true;
