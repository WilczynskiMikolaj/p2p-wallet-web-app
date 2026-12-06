import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { expect, inject, it } from "vitest";

const load = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
const migrations = "../../supabase/migrations/";

it.each(["nowa baza", "wspólna baza z danymi"])(
  "stosuje migracje i zachowuje konta • %s",
  async (mode) => {
    const config = inject("testPostgres");
    const admin = new pg.Client({ ...config, database: "postgres" });
    const database = "migration_" + randomUUID().replaceAll("-", "");
    const db = new pg.Client({ ...config, database });
    const actor = randomUUID(),
      request = randomUUID(),
      event = randomUUID();
    await admin.connect();
    try {
      await admin.query("create database " + database);
      await db.connect();
      await db.query(await load("../support/auth.sql"));
      if (mode === "wspólna baza z danymi") {
        await db.query(await load("../support/stage1.sql"));
        // Public contracts from the existing mobile project, before any web migration.
        await db.query(`
        create table public.user_roles(user_id uuid primary key references public.profiles, role text not null default 'user' check(role in ('user','admin')));
        create table public.payment_requests(id uuid primary key default gen_random_uuid(),recipient_user_id uuid not null references public.profiles,amount_minor bigint not null check(amount_minor between 1 and 100000000),title text not null check(char_length(btrim(title)) between 1 and 140),expires_at timestamptz not null default now()+interval '15 minutes',paid_transaction_id uuid unique references public.transactions,created_at timestamptz not null default now());
        create table public.stage5_admin_events(operation_id uuid primary key,occurred_at timestamptz not null default clock_timestamp(),actor_id uuid not null,target_id uuid not null,action text not null check(action in ('credit','block','unblock')),amount_minor bigint not null);
        create function public.mobile_signup() returns trigger language plpgsql as $$
        begin
          insert into public.profiles(id,display_name) values(new.id,'Profil mobilny');
          insert into public.user_roles(user_id) values(new.id);
          insert into public.wallets(user_id) values(new.id);
          return new;
        end $$;
        create trigger mobile_signup after insert on auth.users for each row execute function public.mobile_signup();
      `);
        await db.query("insert into auth.users(id) values($1)", [actor]);
        await db.query(
          "update public.user_roles set role='admin' where user_id=$1",
          [actor],
        );
        await db.query(
          "update public.wallets set balance_minor=700 where user_id=$1",
          [actor],
        );
        await db.query(
          "insert into public.payment_requests(id,recipient_user_id,amount_minor,title) values($1,$2,250,'Parking')",
          [request, actor],
        );
        await db.query(
          "insert into public.stage5_admin_events(operation_id,actor_id,target_id,action,amount_minor) values($1,$2,$2,'credit',700)",
          [event, actor],
        );
      }
      for (const file of [
        "202611240001_stage1_accounts.sql",
        "202611250001_stage2_transfers.sql",
        "202611300001_stage3_requests_admin.sql",
        "202611300002_stage4_limits.sql",
      ]) {
        await db.query(await load(migrations + file));
      }
      if (mode === "wspólna baza z danymi") {
        const row = await db.query(
          "select role,display_name,balance_minor from public.user_roles join public.wallets using(user_id) join public.profiles on profiles.id=user_id where user_id=$1",
          [actor],
        );
        expect(row.rows[0]).toEqual({
          role: "admin",
          display_name: "Profil mobilny",
          balance_minor: "700",
        });
        expect(
          (
            await db.query(
              "select id,amount_minor,cancelled_at from public.payment_requests",
            )
          ).rows,
        ).toEqual([{ id: request, amount_minor: "250", cancelled_at: null }]);
        expect(
          (
            await db.query(
              "select operation_id from public.stage5_admin_events",
            )
          ).rows,
        ).toEqual([{ operation_id: event }]);
      }
      const next = randomUUID();
      await db.query(
        "insert into auth.users(id,raw_user_meta_data) values($1,$2)",
        [next, { display_name: "Zosia", role: "admin" }],
      );
      const row = await db.query(
        "select role,display_name,balance_minor from public.user_roles join public.wallets using(user_id) join public.profiles on profiles.id=user_id where user_id=$1",
        [next],
      );
      expect(row.rows).toEqual([
        {
          role: "user",
          display_name: mode === "nowa baza" ? "Zosia" : "Profil mobilny",
          balance_minor: "0",
        },
      ]);
    } finally {
      await db.end();
      try {
        await admin.query("drop database if exists " + database);
      } finally {
        await admin.end();
      }
    }
  },
);
