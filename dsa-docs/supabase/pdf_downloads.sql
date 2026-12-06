-- Optional Supabase table to log per-user PDF downloads & traffic attribution.
-- Run this in your Supabase SQL Editor if you want to query which signed-in user
-- or referrer downloaded each PDF handbook.

create table if not exists public.pdf_downloads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  user_email text,
  user_name text,
  note_id text not null,
  note_title text not null,
  note_category text,
  file_name text,
  download_source text,
  referrer text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  page_path text
);

alter table public.pdf_downloads enable row level security;

-- Allow both anonymous and signed-in visitors to insert download logs
create policy "Allow insert pdf_downloads"
  on public.pdf_downloads
  for insert
  to anon, authenticated
  with check (true);

-- Restrict reading download logs to service role / dashboard only
create policy "Allow user to read own downloads"
  on public.pdf_downloads
  for select
  to authenticated
  using (auth.uid() = user_id);

create index if not exists idx_pdf_downloads_note_id on public.pdf_downloads(note_id);
create index if not exists idx_pdf_downloads_created_at on public.pdf_downloads(created_at desc);
