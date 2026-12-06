// Transport for a local browser test. The browser uses the normal Supabase SDK.
// Each test session has its own authenticated PostgreSQL connection and auth.uid().
import type { BrowserContext, Route } from "playwright";
import type pg from "pg";
import { randomBytes } from "node:crypto";

type TestAccount = {
  id: string;
  email: string;
  password: string;
  db: pg.Client;
};
export async function connectAccount(
  context: BrowserContext,
  account: TestAccount,
) {
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({
      exp: expiry,
      sub: account.id,
      role: "authenticated",
      aal: "aal1",
    }),
    randomBytes(32).toString("base64url"),
  ].join(".");
  const user = {
    id: account.id,
    email: account.email,
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: new Date().toISOString(),
  };
  const authorized = (route: Route) =>
    route.request().headers().authorization === "Bearer " + token;
  await context.route("**/auth/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/auth/v1/token") {
      const body = route.request().postDataJSON();
      if (body.email === account.email && body.password === account.password) {
        await route.fulfill({
          json: {
            access_token: token,
            token_type: "bearer",
            expires_in: 3600,
            expires_at: expiry,
            refresh_token: randomBytes(16).toString("hex"),
            user,
          },
        });
        return;
      }
    }
    if (path === "/auth/v1/user" && authorized(route)) {
      await route.fulfill({ json: user });
      return;
    }
    await route.fulfill({
      status: 401,
      json: { message: "Nieprawidłowa sesja testowa" },
    });
  });

  // Fixed SQL statements mirror only the PostgREST contracts exercised by this scenario.
  const reads: Record<string, string> = {
    profiles: "select display_name from public.profiles where id=$1",
    user_roles: "select role from public.user_roles where user_id=$1",
    wallets: "select balance_minor,status from public.wallets where user_id=$1",
    payment_requests:
      "select id,title,amount_minor,expires_at,paid_transaction_id,cancelled_at from public.payment_requests where recipient_user_id=$1 order by created_at desc,id desc limit 26",
  };
  const rpc: Record<string, { sql: string; params: string[]; list?: true }> = {
    web_admin_accounts: {
      sql: "select to_jsonb(x) as value from public.web_admin_accounts($1) x",
      params: ["p_offset"],
      list: true,
    },
    web_admin_events: {
      sql: "select to_jsonb(x) as value from public.web_admin_events($1) x",
      params: ["p_offset"],
      list: true,
    },
    web_admin_apply: {
      sql: "select public.web_admin_apply($1,$2,$3,$4) as value",
      params: ["p_operation", "p_target", "p_action", "p_amount_minor"],
    },
    web_create_request: {
      sql: "select public.web_create_request($1,$2,$3) as value",
      params: ["p_id", "p_amount_minor", "p_title"],
    },
    web_request_details: {
      sql: "select public.web_request_details($1) as value",
      params: ["p_id"],
    },
    web_pay_request: {
      sql: "select public.web_pay_request($1,$2,$3,$4) as value",
      params: [
        "p_id",
        "p_expected_recipient",
        "p_expected_amount",
        "p_expected_title",
      ],
    },
    web_wallet_history: {
      sql: "select to_jsonb(x) as value from public.web_wallet_history($1,$2) x",
      params: ["p_before_time", "p_before_id"],
      list: true,
    },
  };
  let previous: Promise<unknown> = Promise.resolve();
  function query(sql: string, values: unknown[]) {
    const next = previous.then(() => account.db.query(sql, values));
    previous = next.catch(() => {});
    return next;
  }
  await context.route("**/rest/v1/**", async (route) => {
    if (!authorized(route)) {
      await route.fulfill({ status: 401, json: { message: "Brak sesji" } });
      return;
    }
    const req = route.request(),
      url = new URL(req.url()),
      name = url.pathname.split("/").pop()!;
    try {
      if (req.method() === "GET" && Object.hasOwn(reads, name)) {
        const { rows } = await query(
          "select to_jsonb(x) as value from (" + reads[name] + ") x",
          [account.id],
        );
        const values = rows.map((r) => r.value);
        await route.fulfill({
          json: name === "payment_requests" ? values : values[0],
        });
      } else if (req.method() === "POST" && Object.hasOwn(rpc, name)) {
        const op = rpc[name],
          args = req.postDataJSON();
        const { rows } = await query(
          op.sql,
          op.params.map((k) => args[k]),
        );
        await route.fulfill({
          json: op.list ? rows.map((r) => r.value) : rows[0].value,
        });
      } else {
        await route.fulfill({
          status: 404,
          json: { message: "Nieobsługiwane żądanie testowe" },
        });
      }
    } catch (e) {
      const err = e as Error & { code?: string };
      await route.fulfill({
        status: 400,
        json: { code: err.code, message: err.message },
      });
    }
  });
}
