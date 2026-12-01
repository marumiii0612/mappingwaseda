create table public.fieldwork_days (
  date date primary key,
  revision integer not null default 0,
  data jsonb not null
);

alter table public.fieldwork_days enable row level security;
revoke all on public.fieldwork_days from anon, authenticated;
grant select, insert, update on public.fieldwork_days to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fieldwork-photos', 'fieldwork-photos', false, 1048576,
        array['image/jpeg', 'image/png', 'image/webp']);
