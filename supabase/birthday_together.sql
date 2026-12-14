-- KeepMemo "Birthday together": friends add a photo and a few words to one
-- birthday page; the birthday person opens it on the day.
--
-- Run this in the same Supabase project as date_invitations.sql (SQL editor).
-- Like the invitations, the browser and the app use only the public anon
-- key: the tables are closed, and every read and write goes through the
-- functions below. Each link carries a random token; only its SHA-256 hash
-- is stored, so a database leak does not reveal working links.
--
-- Three tokens per book:
--   contributor  friends add entries          together.html?c=...
--   gift         the birthday person reads    birthday.html?g=...
--   owner        the organizer's app manages  (never in a link)
--
-- Everything is deleted 30 days after the birthday (opens_on).

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.keepmemo_birthday_books (
  id uuid primary key,
  contributor_token_hash text not null unique,
  gift_token_hash text not null unique,
  owner_token_hash text not null,
  person_name text not null,
  organizer_name text not null default '',
  message text not null default '',
  opens_on date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.keepmemo_birthday_entries (
  id uuid primary key,
  book_id uuid not null references public.keepmemo_birthday_books(id) on delete cascade,
  from_name text not null,
  words text not null default '',
  -- A small JPEG/PNG/WebP as a data URL, resized on the phone first.
  photo text,
  created_at timestamptz not null default now()
);

create index if not exists keepmemo_birthday_entries_book
  on public.keepmemo_birthday_entries (book_id, created_at);

alter table public.keepmemo_birthday_books enable row level security;
alter table public.keepmemo_birthday_entries enable row level security;
revoke all on public.keepmemo_birthday_books from anon, authenticated;
revoke all on public.keepmemo_birthday_entries from anon, authenticated;

-- Limits, in one place.
-- 40 entries a book; words up to 600 characters; a photo up to ~350 KB.
create or replace function public.keepmemo_birthday_hash(p_token text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
$$;

create or replace function public.keepmemo_birthday_cleanup()
returns void
language sql
security definer
set search_path = public, extensions
as $$
  delete from public.keepmemo_birthday_books
  where opens_on < current_date - 30;
$$;

create or replace function public.keepmemo_birthday_entries_json(p_book_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'from_name', e.from_name,
    'words', e.words,
    'photo', e.photo,
    'created_at', e.created_at
  ) order by e.created_at), '[]'::jsonb)
  from public.keepmemo_birthday_entries e
  where e.book_id = p_book_id;
$$;

create or replace function public.keepmemo_create_birthday_book(
  p_book_id uuid,
  p_contributor_token text,
  p_gift_token text,
  p_owner_token text,
  p_book jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_person text := trim(coalesce(p_book->>'person_name', ''));
  v_organizer text := trim(coalesce(p_book->>'organizer_name', ''));
  v_message text := trim(coalesce(p_book->>'message', ''));
  v_opens date;
begin
  perform public.keepmemo_birthday_cleanup();
  if length(coalesce(p_contributor_token, '')) < 30
     or length(coalesce(p_gift_token, '')) < 30
     or length(coalesce(p_owner_token, '')) < 30 then
    raise exception 'Invalid birthday book credentials';
  end if;
  if length(v_person) < 1 or length(v_person) > 60
     or length(v_organizer) > 60 or length(v_message) > 500 then
    raise exception 'Invalid birthday book text';
  end if;
  begin
    v_opens := (p_book->>'opens_on')::date;
  exception when others then
    raise exception 'Invalid birthday date';
  end;
  if v_opens is null or v_opens < current_date - 1 or v_opens > current_date + 400 then
    raise exception 'Invalid birthday date';
  end if;

  insert into public.keepmemo_birthday_books (
    id, contributor_token_hash, gift_token_hash, owner_token_hash,
    person_name, organizer_name, message, opens_on
  ) values (
    p_book_id,
    public.keepmemo_birthday_hash(p_contributor_token),
    public.keepmemo_birthday_hash(p_gift_token),
    public.keepmemo_birthday_hash(p_owner_token),
    v_person, v_organizer, v_message, v_opens
  ) on conflict (id) do nothing;

  if not exists (
    select 1 from public.keepmemo_birthday_books
    where id = p_book_id
      and owner_token_hash = public.keepmemo_birthday_hash(p_owner_token)
  ) then
    raise exception 'Birthday book could not be created';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- What a friend sees before adding: whose birthday, from whom, how many.
create or replace function public.keepmemo_get_birthday_book(p_contributor_token text)
returns jsonb
language sql
security definer
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'person_name', b.person_name,
    'organizer_name', b.organizer_name,
    'message', b.message,
    'opens_on', b.opens_on,
    'entry_count', (select count(*) from public.keepmemo_birthday_entries e where e.book_id = b.id),
    -- Friends can add until the day after the birthday.
    'open', current_date <= b.opens_on + 1
  )
  from public.keepmemo_birthday_books b
  where b.contributor_token_hash = public.keepmemo_birthday_hash(p_contributor_token);
$$;

create or replace function public.keepmemo_add_birthday_entry(
  p_contributor_token text,
  p_entry_id uuid,
  p_from_name text,
  p_words text,
  p_photo text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_book public.keepmemo_birthday_books;
  v_from text := trim(coalesce(p_from_name, ''));
  v_words text := trim(coalesce(p_words, ''));
  v_photo text := nullif(trim(coalesce(p_photo, '')), '');
begin
  select * into v_book
  from public.keepmemo_birthday_books
  where contributor_token_hash = public.keepmemo_birthday_hash(p_contributor_token);
  if v_book.id is null then
    raise exception 'This birthday page could not be found';
  end if;
  if current_date > v_book.opens_on + 1 then
    raise exception 'This birthday page is closed';
  end if;
  if length(v_from) < 1 or length(v_from) > 60 or length(v_words) > 600 then
    raise exception 'Invalid entry text';
  end if;
  if v_words = '' and v_photo is null then
    raise exception 'Add a photo or a few words';
  end if;
  if v_photo is not null and (
       length(v_photo) > 350000
       or v_photo !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$'
     ) then
    raise exception 'The photo is too big or not a picture';
  end if;
  if (select count(*) from public.keepmemo_birthday_entries where book_id = v_book.id) >= 40 then
    raise exception 'This birthday page is full';
  end if;

  insert into public.keepmemo_birthday_entries (id, book_id, from_name, words, photo)
  values (p_entry_id, v_book.id, v_from, v_words, v_photo)
  on conflict (id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

-- The organizer's view: the book and every entry.
create or replace function public.keepmemo_get_birthday_book_owner(
  p_book_id uuid,
  p_owner_token text
) returns jsonb
language sql
security definer
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'person_name', b.person_name,
    'opens_on', b.opens_on,
    'entries', public.keepmemo_birthday_entries_json(b.id)
  )
  from public.keepmemo_birthday_books b
  where b.id = p_book_id
    and b.owner_token_hash = public.keepmemo_birthday_hash(p_owner_token);
$$;

create or replace function public.keepmemo_remove_birthday_entry(
  p_book_id uuid,
  p_owner_token text,
  p_entry_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.keepmemo_birthday_entries e
  using public.keepmemo_birthday_books b
  where e.id = p_entry_id
    and e.book_id = b.id
    and b.id = p_book_id
    and b.owner_token_hash = public.keepmemo_birthday_hash(p_owner_token);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.keepmemo_delete_birthday_book(
  p_book_id uuid,
  p_owner_token text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.keepmemo_birthday_books
  where id = p_book_id
    and owner_token_hash = public.keepmemo_birthday_hash(p_owner_token);
  return jsonb_build_object('ok', true);
end;
$$;

-- The birthday person's page. Before the day it only says a surprise is
-- waiting (a day early, so every time zone gets it on the day).
create or replace function public.keepmemo_get_birthday_gift(p_gift_token text)
returns jsonb
language sql
security definer
set search_path = public, extensions
as $$
  select case
    when current_date < b.opens_on - 1 then jsonb_build_object(
      'ready', false,
      'person_name', b.person_name,
      'opens_on', b.opens_on
    )
    else jsonb_build_object(
      'ready', true,
      'person_name', b.person_name,
      'organizer_name', b.organizer_name,
      'message', b.message,
      'opens_on', b.opens_on,
      'entries', public.keepmemo_birthday_entries_json(b.id)
    )
  end
  from public.keepmemo_birthday_books b
  where b.gift_token_hash = public.keepmemo_birthday_hash(p_gift_token);
$$;

revoke all on function public.keepmemo_birthday_hash(text) from public;
revoke all on function public.keepmemo_birthday_cleanup() from public;
revoke all on function public.keepmemo_birthday_entries_json(uuid) from public;
revoke all on function public.keepmemo_create_birthday_book(uuid, text, text, text, jsonb) from public;
revoke all on function public.keepmemo_get_birthday_book(text) from public;
revoke all on function public.keepmemo_add_birthday_entry(text, uuid, text, text, text) from public;
revoke all on function public.keepmemo_get_birthday_book_owner(uuid, text) from public;
revoke all on function public.keepmemo_remove_birthday_entry(uuid, text, uuid) from public;
revoke all on function public.keepmemo_delete_birthday_book(uuid, text) from public;
revoke all on function public.keepmemo_get_birthday_gift(text) from public;

grant execute on function public.keepmemo_create_birthday_book(uuid, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.keepmemo_get_birthday_book(text) to anon, authenticated;
grant execute on function public.keepmemo_add_birthday_entry(text, uuid, text, text, text) to anon, authenticated;
grant execute on function public.keepmemo_get_birthday_book_owner(uuid, text) to anon, authenticated;
grant execute on function public.keepmemo_remove_birthday_entry(uuid, text, uuid) to anon, authenticated;
grant execute on function public.keepmemo_delete_birthday_book(uuid, text) to anon, authenticated;
grant execute on function public.keepmemo_get_birthday_gift(text) to anon, authenticated;
