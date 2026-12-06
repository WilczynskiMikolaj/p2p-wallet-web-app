begin;
create schema web_wallet_private;
revoke all on schema web_wallet_private from public, anon, authenticated;

-- One row per account and operation. Concurrent writers serialize on the primary key.
create function web_wallet_private.take_slot(p_action text, p_limit integer)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  minute_start timestamptz := date_trunc('minute',clock_timestamp());
begin
  if actor is null then raise insufficient_privilege; end if;
  insert into public.wallet_api_limits as l(user_id,action,window_start,hits)
    values(actor,p_action,minute_start,1)
  on conflict(user_id,action) do update set
    window_start=greatest(l.window_start,excluded.window_start),
    hits=case when l.window_start<excluded.window_start then 1 else l.hits+1 end
  where l.window_start<excluded.window_start or l.hits<p_limit;
  return found;
end
$$;

-- Apply the same title contract to RPC and direct inserts, including old clients.
create function web_wallet_private.validate_request() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.title := regexp_replace(new.title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if new.title is null or char_length(new.title) not between 1 and 140 or new.title ~ '[[:cntrl:]]' then
    raise exception 'INVALID_REQUEST';
  end if;
  return new;
end
$$;
create trigger web_validate_request before insert or update of title on public.payment_requests
  for each row execute function web_wallet_private.validate_request();

-- Row triggers also cover allowed direct INSERTs from the shared mobile client.
-- AFTER INSERT deliberately excludes an idempotent ON CONFLICT DO NOTHING retry.
create function web_wallet_private.limit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not web_wallet_private.take_slot(TG_ARGV[0],TG_ARGV[1]::integer) then
    raise sqlstate 'PT429' using message='RATE_LIMIT';
  end if;
  return null;
end
$$;
create trigger web_limit_request_create after insert on public.payment_requests
  for each row execute function web_wallet_private.limit_change('web:create',10);
create trigger web_limit_request_cancel after update of cancelled_at on public.payment_requests
  for each row when (old.cancelled_at is null and new.cancelled_at is not null)
  execute function web_wallet_private.limit_change('web:cancel',10);
create trigger web_limit_admin_write after insert on public.stage5_admin_events
  for each row execute function web_wallet_private.limit_change('web:admin',10);

alter function public.web_pay_request(uuid,uuid,bigint,text) set schema web_wallet_private;
alter function public.web_request_details(uuid) set schema web_wallet_private;
revoke all on all functions in schema web_wallet_private from public, anon, authenticated;

create function public.web_request_details(p_id uuid) returns jsonb
language plpgsql security definer volatile set search_path = '' as $$
begin
  if not web_wallet_private.take_slot('web:request-read',60) then
    raise sqlstate 'PT429' using message='RATE_LIMIT';
  end if;
  return web_wallet_private.web_request_details(p_id);
end
$$;
create function public.web_pay_request(p_id uuid,p_expected_recipient uuid,p_expected_amount bigint,p_expected_title text)
returns jsonb language plpgsql security definer volatile set search_path = '' as $$
begin
  if not web_wallet_private.take_slot('web:request-pay',15) then
    raise sqlstate 'PT429' using message='RATE_LIMIT';
  end if;
  -- Business refusals are returned after rolling back the inner operation.
  -- The outer counter commits even for a missing, expired or changed request.
  begin
    return web_wallet_private.web_pay_request(p_id,p_expected_recipient,p_expected_amount,p_expected_title);
  exception when raise_exception then
    if sqlerrm not in ('REQUEST_CHANGED','REQUEST_UNAVAILABLE') then raise; end if;
    return jsonb_build_object('error',sqlerrm);
  end;
end
$$;
revoke all on function public.web_request_details(uuid),public.web_pay_request(uuid,uuid,bigint,text)
  from public,anon,authenticated;
grant execute on function public.web_request_details(uuid),public.web_pay_request(uuid,uuid,bigint,text)
  to authenticated;
notify pgrst,'reload schema';
commit;
