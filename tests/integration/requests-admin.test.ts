import { randomUUID } from "node:crypto";
import type pg from "pg";
import { expect } from "vitest";
import { balances, dbTest, overlapping } from "../support/database";

async function create(client: pg.Client, amount = 450, title = "Bilet") {
  return (
    await client.query("select public.web_create_request($1,$2,$3) as id", [
      randomUUID(),
      amount,
      title,
    ])
  ).rows[0].id as string;
}
async function pay(client: pg.Client, id: string) {
  const view = await details(client, id);
  return client.query("select public.web_pay_request($1,$2,$3,$4) as result", [
    id,
    view.recipient_user_id,
    view.amount_minor,
    view.title,
  ]);
}
const details = async (client: pg.Client, id: string) =>
  (await client.query("select public.web_request_details($1) as request", [id]))
    .rows[0].request;
const admin = (
  c: pg.Client,
  id: string,
  target: string,
  action: string,
  amount: number,
) =>
  c.query("select public.web_admin_apply($1,$2,$3,$4)", [
    id,
    target,
    action,
    amount,
  ]);

dbTest(
  "dwie sesje płatników konkurują o jedną prośbę; księgowanie następuje raz",
  async ({ db }) => {
    const owner = await db.account(0);
    const a = await db.account(500);
    const b = await db.account(500);
    const id = await create(await db.login(owner.id));
    const first = await db.login(a.id),
      second = await db.login(b.id);
    const [booked, rejected] = await overlapping(
      db.owner,
      first,
      second,
      async () =>
        (await pay(first, id)).rows[0].result.transaction_id as string,
      async () => (await pay(second, id)).rows[0].result.error,
    );
    expect(rejected).toBe("REQUEST_UNAVAILABLE");
    expect(await balances(db.owner, a.id, b.id, owner.id)).toEqual([
      50, 500, 450,
    ]);
    expect(
      (
        await db.owner.query(
          "select paid_transaction_id from public.payment_requests",
        )
      ).rows,
    ).toEqual([{ paid_transaction_id: booked }]);
    expect(
      (await db.owner.query("select id from public.transactions")).rows,
    ).toEqual([{ id: booked }]);
  },
);

dbTest(
  "odrzuca własną, wygasłą i anulowaną prośbę oraz płatność bez środków lub z blokadą",
  async ({ db }) => {
    const owner = await db.account(0),
      payer = await db.account(100);
    const a = await db.login(owner.id),
      b = await db.login(payer.id);
    const id = await create(a);
    await expect(
      b.query("select public.web_pay_request($1,$2,100,$3) as result", [
        id,
        owner.id,
        "Bilet",
      ]),
    ).resolves.toMatchObject({
      rows: [{ result: { error: "REQUEST_CHANGED" } }],
    });
    expect((await pay(a, id)).rows[0].result.error).toBe("SELF_TRANSFER");
    expect((await pay(b, id)).rows[0].result.error).toBe("INSUFFICIENT_FUNDS");
    await db.owner.query(
      "update public.wallets set status='blocked' where user_id=$1",
      [payer.id],
    );
    expect((await pay(b, id)).rows[0].result.error).toBe("SENDER_UNAVAILABLE");
    await db.owner.query(
      "update public.payment_requests set expires_at=now() where id=$1",
      [id],
    );
    expect((await details(b, id)).status).toBe("expired");
    expect((await pay(b, id)).rows[0].result.error).toBe("REQUEST_UNAVAILABLE");
    const cancelled = await create(a);
    await expect(
      b.query("select public.web_cancel_request($1)", [cancelled]),
    ).rejects.toThrow("REQUEST_UNAVAILABLE");
    await a.query("select public.web_cancel_request($1)", [cancelled]);
    expect((await details(b, cancelled)).status).toBe("cancelled");
    expect((await pay(b, cancelled)).rows[0].result.error).toBe(
      "REQUEST_UNAVAILABLE",
    );
    expect(await balances(db.owner, owner.id, payer.id)).toEqual([0, 100]);
    expect(
      (await db.owner.query("select id from public.transactions")).rowCount,
    ).toBe(0);
  },
);

dbTest(
  "wycofuje księgowanie, gdy nie można przypisać potwierdzenia do prośby",
  async ({ db }) => {
    const owner = await db.account(0),
      payer = await db.account(500);
    const id = await create(await db.login(owner.id));
    await db.owner.query(
      "alter table public.payment_requests add check (paid_transaction_id is null)",
    );
    await expect(pay(await db.login(payer.id), id)).rejects.toMatchObject({
      code: "23514",
    });
    expect(await balances(db.owner, owner.id, payer.id)).toEqual([0, 500]);
    expect(
      (await db.owner.query("select id from public.transactions")).rowCount,
    ).toBe(0);
  },
);

dbTest(
  "chroni role, cudze prośby, dziennik i wszystkie operacje administratora",
  async ({ db }) => {
    const owner = await db.account(0),
      user = await db.account(0);
    const a = await db.login(owner.id),
      b = await db.login(user.id),
      guest = await db.login(null);
    const id = await create(a);
    expect(
      (await b.query("select id from public.payment_requests")).rows,
    ).toEqual([]);
    expect((await details(b, id)).display_name).toBe("Test");
    expect(await details(b, randomUUID())).toBeNull();
    for (const sql of [
      "select public.web_request_details($1)",
      "select public.web_pay_request($1,null,null,null)",
    ])
      await expect(guest.query(sql, [id])).rejects.toMatchObject({
        code: "42501",
      });
    for (const sql of [
      "select * from public.web_admin_accounts()",
      "select * from public.web_admin_events()",
      "select * from public.stage5_admin_events",
      "delete from public.stage5_admin_events",
      "update public.user_roles set role='admin'",
      "update public.payment_requests set amount_minor=1",
    ])
      await expect(b.query(sql)).rejects.toMatchObject({ code: "42501" });
    await expect(
      admin(b, randomUUID(), owner.id, "credit", 1),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(create(a, 100000001)).rejects.toThrow("INVALID_REQUEST");
    await expect(create(a, 1, "   ")).rejects.toThrow("INVALID_REQUEST");
  },
);

dbTest(
  "ponowienie zasilenia zachowuje jedną operację, jedno zdarzenie i jeden wpis księgi",
  async ({ db }) => {
    const actor = await db.account(0),
      target = await db.account(15);
    await db.owner.query(
      "update public.user_roles set role='admin' where user_id=$1",
      [actor.id],
    );
    const a = await db.login(actor.id),
      b = await db.login(actor.id),
      key = randomUUID();
    await overlapping(
      db.owner,
      a,
      b,
      () => admin(a, key, target.id, "credit", 500),
      () => admin(b, key, target.id, "credit", 500),
    );
    await expect(admin(a, key, target.id, "credit", 400)).rejects.toThrow(
      "KEY_CONFLICT",
    );
    await admin(a, randomUUID(), target.id, "block", 0);
    await expect(
      admin(a, randomUUID(), target.id, "credit", 1),
    ).rejects.toThrow("RECIPIENT_UNAVAILABLE");
    await admin(a, randomUUID(), target.id, "unblock", 0);
    expect(await balances(db.owner, target.id)).toEqual([515]);
    const events = (await a.query("select * from public.web_admin_events()"))
      .rows;
    expect(events.map((e) => e.action)).toEqual(["unblock", "block", "credit"]);
    expect(events[2]).toMatchObject({
      operation_id: key,
      actor_id: actor.id,
      target_id: target.id,
      amount_minor: "500",
    });
    expect(
      (await db.owner.query("select kind from public.transactions")).rows,
    ).toEqual([{ kind: "test_credit" }]);
    await expect(
      a.query("delete from public.stage5_admin_events"),
    ).rejects.toMatchObject({ code: "42501" });
  },
);
