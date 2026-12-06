import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { dbTest, overlapping, balances } from "../support/database";

dbTest(
  "limit tworzenia jest wspólny dla RPC i INSERT, atomowy i osobny dla każdego konta",
  async ({ db }) => {
    const a = await db.account(0),
      b = await db.account(0);
    const c = await db.login(a.id),
      concurrent = await db.login(a.id),
      other = await db.login(b.id);
    const create = (id: string) =>
      c.query("select public.web_create_request($1,100,'Bilet')", [id]);
    const first = randomUUID();
    await create(first);
    for (let i = 1; i < 9; i++) await create(randomUUID());
    await overlapping(
      db.owner,
      c,
      concurrent,
      async () => {
        await create(randomUUID());
        return true;
      },
      async () => {
        await expect(
          concurrent.query(
            "insert into public.payment_requests(recipient_user_id,amount_minor,title) values ($1,1,'Abonament')",
            [a.id],
          ),
        ).rejects.toMatchObject({ code: "PT429" });
        return true;
      },
    );
    await create(first); // a replay creates no extra row
    expect(
      (await c.query("select id from public.payment_requests")).rowCount,
    ).toBe(10);
    await other.query("select public.web_create_request($1,1,'Bilet')", [
      randomUUID(),
    ]);
    await db.owner.query(
      "update public.wallet_api_limits set window_start=now()-interval '2 minutes' where user_id=$1 and action='web:create'",
      [a.id],
    );
    await create(randomUUID());
    expect(
      (await c.query("select id from public.payment_requests")).rowCount,
    ).toBe(11);
  },
);

dbTest(
  "próby odczytu i odmowy zapłaty zużywają osobne limity",
  async ({ db }) => {
    const a = await db.account(500),
      c = await db.login(a.id),
      id = randomUUID();
    const pay = () =>
      c.query("select public.web_pay_request($1,$2,1,'Bilet') as r", [
        id,
        a.id,
      ]);
    for (let i = 0; i < 15; i++)
      expect((await pay()).rows[0].r.error).toBe("REQUEST_UNAVAILABLE");
    await expect(pay()).rejects.toMatchObject({ code: "PT429" });
    for (let i = 0; i < 60; i++)
      await c.query("select public.web_request_details($1)", [id]);
    await expect(
      c.query("select public.web_request_details($1)", [id]),
    ).rejects.toMatchObject({ code: "PT429" });
    expect(await balances(db.owner, a.id)).toEqual([500]);
    expect((await db.owner.query("select id from transactions")).rowCount).toBe(
      0,
    );
  },
);

dbTest(
  "przekroczenie limitu administratora lub anulowania wycofuje całą operację",
  async ({ db }) => {
    const a = await db.account(0),
      b = await db.account(0),
      c = await db.login(a.id);
    await db.owner.query(
      "update public.user_roles set role='admin' where user_id=$1",
      [a.id],
    );
    const id = randomUUID();
    await c.query("select public.web_create_request($1,1,'X')", [id]);
    await db.owner.query(
      "insert into wallet_api_limits values ($1,'web:cancel',date_trunc('minute',now()),10),($1,'web:admin',date_trunc('minute',now()),10)",
      [a.id],
    );
    await expect(
      c.query("select public.web_cancel_request($1)", [id]),
    ).rejects.toMatchObject({ code: "PT429" });
    await expect(
      c.query("select public.web_admin_apply($1,$2,'credit',100)", [
        randomUUID(),
        b.id,
      ]),
    ).rejects.toMatchObject({ code: "PT429" });
    expect(
      (
        await c.query("select cancelled_at from payment_requests where id=$1", [
          id,
        ])
      ).rows[0].cancelled_at,
    ).toBeNull();
    expect(await balances(db.owner, b.id)).toEqual([0]);
    expect(
      (await db.owner.query("select operation_id from stage5_admin_events"))
        .rowCount,
    ).toBe(0);
  },
);

dbTest(
  "RLS i granty chronią zapisy w cudzym imieniu, prywatne liczniki i cofniętą rolę",
  async ({ db }) => {
    const a = await db.account(0),
      b = await db.account(0);
    const client = await db.login(a.id),
      guest = await db.login(null);
    await db.owner.query(
      "create policy legacy_reads on public.payment_requests for select to authenticated using(true)",
    );
    await db.owner.query(
      "create policy legacy_inserts on public.payment_requests for insert to authenticated with check(true)",
    );
    const insert =
      "insert into public.payment_requests(recipient_user_id,amount_minor,title) values($1,100,'Bilet')";
    await expect(client.query(insert, [b.id])).rejects.toMatchObject({
      code: "42501",
    });
    await db.owner.query(insert, [b.id]);
    expect(
      (await client.query("select id from public.payment_requests")).rowCount,
    ).toBe(0);
    for (const role of [guest, client]) {
      for (const sql of [
        "select * from public.wallet_api_limits",
        "delete from public.wallet_api_limits",
        "select web_wallet_private.take_slot('web:admin',1)",
      ]) {
        await expect(role.query(sql)).rejects.toMatchObject({ code: "42501" });
      }
    }
    await db.owner.query(
      "update user_roles set role='admin' where user_id=$1",
      [a.id],
    );
    await client.query("select * from public.web_admin_accounts()");
    await db.owner.query("update user_roles set role='user' where user_id=$1", [
      a.id,
    ]);
    await expect(
      client.query("select * from public.web_admin_accounts()"),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      client.query("select * from public.web_admin_events()"),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      client.query("select public.web_admin_apply($1,$2,'credit',1)", [
        randomUUID(),
        b.id,
      ]),
    ).rejects.toMatchObject({ code: "42501" });
  },
);
