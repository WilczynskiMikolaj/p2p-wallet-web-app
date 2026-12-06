begin;
create table if not exists public.payment_requests (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references public.profiles,
  amount_minor bigint not null check (amount_minor between 1 and 100000000),
  title text not null check (char_length(btrim(title)) between 1 and 140),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  paid_transaction_id uuid unique references public.transactions,
  created_at timestamptz not null default now()
);
alter table public.payment_requests add column if not exists cancelled_at timestamptz;
alter table public.payment_requests add constraint web_request_single_outcome
  check (cancelled_at is null or paid_transaction_id is null);
create table if not exists public.stage5_admin_events (
  operation_id uuid primary key,
  occurred_at timestamptz not null default clock_timestamp(),
  actor_id uuid not null,
  target_id uuid not null,
  action text not null check (action in ('block','unblock','credit')),
  amount_minor bigint not null
);
create index if not exists web_request_owner_time on public.payment_requests(recipient_user_id, created_at desc, id desc);
create index if not exists web_admin_event_time on public.stage5_admin_events(occurred_at desc, operation_id desc);
alter table public.payment_requests enable row level security;
alter table public.stage5_admin_events enable row level security;
revoke all on public.payment_requests, public.stage5_admin_events from public, anon, authenticated;
grant select, insert(id, recipient_user_id, amount_minor, title) on public.payment_requests to authenticated;
create policy web_own_requests on public.payment_requests for select to authenticated
  using (recipient_user_id = (select auth.uid()));
create policy web_private_requests on public.payment_requests as restrictive for select to authenticated
  using (recipient_user_id = (select auth.uid()));
create policy web_create_own_request on public.payment_requests for insert to authenticated
  with check (recipient_user_id = (select auth.uid()));
create policy web_valid_request on public.payment_requests as restrictive for insert to authenticated
  with check (recipient_user_id = (select auth.uid()) and exists
    (select 1 from public.wallets w where w.user_id = (select auth.uid()) and w.status = 'active'));

-- Only the link holder can look up this id. Never return the payer or their wallet.
create function public.web_request_details(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',r.id,'recipient_user_id',r.recipient_user_id,
    'display_name',p.display_name,'amount_minor',r.amount_minor,'title',r.title,
    'expires_at',r.expires_at,'status',case when r.paid_transaction_id is not null then 'paid'
      when r.cancelled_at is not null then 'cancelled' when r.expires_at <= now() then 'expired'
      else 'pending' end)
  from public.payment_requests r join public.profiles p on p.id=r.recipient_user_id
  where r.id=p_id and auth.uid() is not null
$$;

create function public.web_create_request(p_id uuid, p_amount_minor bigint, p_title text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  clean_title text := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_id is null or p_amount_minor is null or p_amount_minor not between 1 and 100000000
     or clean_title is null or char_length(clean_title) not between 1 and 140 then
    raise exception 'INVALID_REQUEST';
  end if;
  insert into public.payment_requests(id,recipient_user_id,amount_minor,title)
    values(p_id,actor,p_amount_minor,clean_title) on conflict(id) do nothing;
  if not exists (select 1 from public.payment_requests where id=p_id and recipient_user_id=actor
                    and amount_minor=p_amount_minor and title=clean_title) then
    raise exception 'KEY_CONFLICT';
  end if;
  return p_id;
end
$$;

create function public.web_cancel_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.payment_requests set cancelled_at=clock_timestamp()
  where id=p_id and recipient_user_id=auth.uid() and paid_transaction_id is null
    and cancelled_at is null and expires_at>clock_timestamp();
  if not found then raise exception 'REQUEST_UNAVAILABLE'; end if;
end
$$;

create function public.web_pay_request(p_id uuid, p_expected_recipient uuid, p_expected_amount bigint, p_expected_title text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  request public.payment_requests%rowtype;
  result jsonb;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  select * into request from public.payment_requests where id=p_id for update;
  if not found or request.paid_transaction_id is not null or request.cancelled_at is not null
     or request.expires_at <= clock_timestamp() then raise exception 'REQUEST_UNAVAILABLE'; end if;
  if (request.recipient_user_id,request.amount_minor,request.title) is distinct from
     (p_expected_recipient,p_expected_amount,p_expected_title) then raise exception 'REQUEST_CHANGED'; end if;
  -- A fresh internal key prevents a user-supplied transfer key matching a QR settlement.
  result := public.web_transfer(request.recipient_user_id,request.amount_minor,request.title,gen_random_uuid());
  if result ? 'error' then return result; end if;
  -- A wallet lock can outlast the request. Raising here rolls back the ledger and balances.
  if request.expires_at <= clock_timestamp() then raise exception 'REQUEST_UNAVAILABLE'; end if;
  update public.payment_requests set paid_transaction_id=(result->>'transaction_id')::uuid where id=p_id;
  return result;
end
$$;

create function public.web_require_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.user_roles where user_id=auth.uid() and role='admin') then
    raise insufficient_privilege using message='ADMIN_REQUIRED';
  end if;
end
$$;
revoke all on function public.web_require_admin() from public, anon, authenticated;

create function public.web_admin_accounts(p_offset integer default 0)
returns table(user_id uuid, display_name text, status text, balance_minor bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.web_require_admin();
  return query select p.id,p.display_name,w.status,w.balance_minor
    from public.profiles p join public.wallets w on w.user_id=p.id
    order by p.id limit 26 offset greatest(p_offset,0);
end
$$;
create function public.web_admin_events(p_offset integer default 0)
returns setof public.stage5_admin_events
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.web_require_admin();
  return query select e.* from public.stage5_admin_events e order by occurred_at desc,operation_id desc
    limit 26 offset greatest(p_offset,0);
end
$$;
create function public.web_admin_apply(p_operation uuid,p_target uuid,p_action text,p_amount_minor bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  prior public.stage5_admin_events%rowtype;
  wallet public.wallets%rowtype;
begin
  perform public.web_require_admin();
  if p_operation is null or p_target is null or p_action is null or p_action not in ('block','unblock','credit')
     or p_amount_minor is null or (p_action='credit' and p_amount_minor not between 1 and 9007199254740991)
     or (p_action<>'credit' and p_amount_minor<>0) then raise exception 'INVALID_OPERATION'; end if;
  -- The primary key serializes retries even when two admins reuse an operation id.
  insert into public.stage5_admin_events(operation_id,actor_id,target_id,action,amount_minor)
    values(p_operation,actor,p_target,p_action,p_amount_minor) on conflict(operation_id) do nothing;
  if not found then
    select * into strict prior from public.stage5_admin_events where operation_id=p_operation;
    if (prior.actor_id,prior.target_id,prior.action,prior.amount_minor)
       is distinct from (actor,p_target,p_action,p_amount_minor) then raise exception 'KEY_CONFLICT'; end if;
    return p_operation;
  end if;
  select * into wallet from public.wallets where user_id=p_target for update;
  if not found then raise exception 'WALLET_MISSING'; end if;
  if p_action='credit' then
    if wallet.status <> 'active' or wallet.balance_minor > 9007199254740991-p_amount_minor then
      raise exception 'RECIPIENT_UNAVAILABLE';
    end if;
    update public.wallets set balance_minor=balance_minor+p_amount_minor where id=wallet.id;
    insert into public.transactions(recipient_wallet_id,kind,amount_minor,title,idempotency_key)
      values(wallet.id,'test_credit',p_amount_minor,'Zasilenie testowe','web:admin:'||p_operation::text);
  else
    update public.wallets set status=case when p_action='block' then 'blocked' else 'active' end
      where id=wallet.id;
  end if;
  return p_operation;
end
$$;
revoke all on function public.web_request_details(uuid),public.web_create_request(uuid,bigint,text),
  public.web_cancel_request(uuid),public.web_pay_request(uuid,uuid,bigint,text),public.web_admin_accounts(integer),
  public.web_admin_events(integer),public.web_admin_apply(uuid,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.web_request_details(uuid),public.web_create_request(uuid,bigint,text),
  public.web_cancel_request(uuid),public.web_pay_request(uuid,uuid,bigint,text),public.web_admin_accounts(integer),
  public.web_admin_events(integer),public.web_admin_apply(uuid,uuid,text,bigint) to authenticated;
notify pgrst, 'reload schema';
commit;
