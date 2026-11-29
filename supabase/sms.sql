-- Run once in Supabase > SQL Editor (after schema.sql). Adds the SMS inbox.

-- One secret token per user. The phone's SMS forwarder sends it with every message.
create table if not exists public.sms_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
alter table public.sms_tokens enable row level security;
create policy "own token select" on public.sms_tokens for select using (auth.uid() = user_id);
create policy "own token insert" on public.sms_tokens for insert with check (auth.uid() = user_id);
create policy "own token update" on public.sms_tokens for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own token delete" on public.sms_tokens for delete using (auth.uid() = user_id);

-- Queue of parsed SMS waiting for the app to pick up. The app deletes the raw text once it has fetched a row.
create table if not exists public.sms_inbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  dedupe_key text not null,
  parsed jsonb,
  raw text,
  status text not null default 'new',   -- new | fetched
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
alter table public.sms_inbox enable row level security;
create policy "own inbox select" on public.sms_inbox for select using (auth.uid() = user_id);
create policy "own inbox update" on public.sms_inbox for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own inbox delete" on public.sms_inbox for delete using (auth.uid() = user_id);
-- No insert policy: only the sms-ingest edge function (service role) adds rows.
