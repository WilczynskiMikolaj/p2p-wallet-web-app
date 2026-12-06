begin;
create table if not exists public.profiles (
  id uuid primary key references auth.users,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  created_at timestamptz not null default now()
);
create table if not exists public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references public.profiles,
  balance_minor bigint not null default 0 check (balance_minor between 0 and 9007199254740991),
  currency text not null default 'PLN' check (currency = 'PLN'),
  status text not null default 'active' check (status in ('active','blocked')),
  created_at timestamptz not null default now()
);
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  sender_wallet_id uuid references public.wallets,
  recipient_wallet_id uuid not null references public.wallets,
  kind text not null check (kind in ('transfer','test_credit')),
  amount_minor bigint not null check (amount_minor between 1 and 9007199254740991),
  title text not null check (char_length(title) between 1 and 140),
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists public.wallet_api_limits (
  user_id uuid not null references public.profiles, action text not null,
  window_start timestamptz not null, hits integer not null,
  primary key(user_id, action)
);
create table if not exists public.user_roles (
  user_id uuid primary key references public.profiles,
  role text not null default 'user' check (role in ('user','admin'))
);
alter table public.user_roles enable row level security;
alter table public.profiles enable row level security;
alter table public.wallet_api_limits enable row level security;
alter table public.wallets enable row level security;
alter table public.transactions enable row level security;
revoke all on public.user_roles from public, anon, authenticated;
grant select on public.user_roles to authenticated;
grant select on public.profiles to authenticated;
create policy web_read_own_profile on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy web_read_own_role on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()));
create policy web_private_roles on public.user_roles as restrictive for select to authenticated
  using (user_id = (select auth.uid()));

-- Deferred until the shared signup triggers have had a chance to provision the account.
create function public.web_complete_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id,display_name) values
    (new.id,coalesce(nullif(left(btrim(new.raw_user_meta_data->>'display_name'),60),''),'Użytkownik'))
    on conflict (id) do nothing;
  insert into public.user_roles (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.wallets (user_id) values (new.id) on conflict (user_id) do nothing;
  return null;
end
$$;
revoke all on function public.web_complete_signup() from public, anon, authenticated;
create constraint trigger web_complete_signup after insert on auth.users
  deferrable initially deferred for each row execute function public.web_complete_signup();

insert into public.profiles (id,display_name)
  select id,coalesce(nullif(left(btrim(raw_user_meta_data->>'display_name'),60),''),'Użytkownik')
  from auth.users on conflict (id) do nothing;
insert into public.user_roles (user_id) select id from public.profiles on conflict (user_id) do nothing;
insert into public.wallets (user_id) select id from public.profiles on conflict (user_id) do nothing;
commit;
