import { randomUUID, createHash, X509Certificate } from "node:crypto";
import { readFile, mkdir } from "node:fs/promises";
import { expect } from "vitest";
import { chromium, type Page } from "playwright";
import { PNG } from "pngjs";
import jsQR from "jsqr";
import { createServer } from "vite";
import { balances, dbTest } from "../support/database";
import { connectAccount } from "./backend";

async function login(page: Page, email: string, password: string) {
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Hasło").fill(password);
  await page.getByRole("button", { name: /Zaloguj się/ }).click();
}

dbTest(
  "dwa konta: zasilenie, utworzenie prośby, odczyt QR, powrót po logowaniu, zapłata i historia",
  async ({ db }) => {
    const anna = await db.account(0),
      jan = await db.account(0);
    await db.owner.query(
      "update public.profiles set display_name='Anna' where id=$1",
      [anna.id],
    );
    await db.owner.query(
      "update public.profiles set display_name='Jan' where id=$1",
      [jan.id],
    );
    await db.owner.query(
      "update public.user_roles set role='admin' where user_id=$1",
      [anna.id],
    );
    const staged = process.env.WALLET_HTTPS_STAGE === "1";
    const server = staged
      ? null
      : await createServer({
          define: {
            "import.meta.env.VITE_SUPABASE_URL": "window.location.origin",
            "import.meta.env.VITE_SUPABASE_ANON_KEY":
              JSON.stringify("public-test-key"),
          },
          server: { host: "127.0.0.1", port: 0 },
          logLevel: "error",
        });
    const cert = staged
      ? new X509Certificate(await readFile(".stage/tls.crt"))
      : null;
    const spki =
      cert &&
      createHash("sha256")
        .update(cert.publicKey.export({ type: "spki", format: "der" }))
        .digest("base64");
    const browser = await chromium.launch({
      args: spki ? ["--ignore-certificate-errors-spki-list=" + spki] : [],
      executablePath: process.env.CHROMIUM_PATH,
    });
    try {
      await server?.listen();
      const origin =
        server?.resolvedUrls!.local[0] ?? "https://127.0.0.1:4173/";
      async function demoFrame(page: Page, filename: string) {
        if (process.env.WALLET_DEMO !== "1") return;
        await mkdir("test-results/demo", { recursive: true });
        await page.screenshot({
          path: "test-results/demo/" + filename + ".png",
        });
      }
      const owner = await browser.newContext({
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const payer = await browser.newContext();
      const password = randomUUID();
      await connectAccount(owner, {
        ...anna,
        email: "anna@example.test",
        password,
        db: await db.login(anna.id),
      });
      await connectAccount(payer, {
        ...jan,
        email: "jan@example.test",
        password,
        db: await db.login(jan.id),
      });
      const a = await owner.newPage(),
        b = await payer.newPage();
      await a.goto(origin + "app/admin");
      await login(a, "anna@example.test", password);
      const janRow = a.getByRole("row").filter({ hasText: jan.id }).first();
      await janRow.getByRole("button", { name: "Zasil testowo" }).click();
      await a.getByLabel("Kwota (PLN)").fill("50,00");
      await a.getByRole("button", { name: "Sprawdź dane zasilenia" }).click();
      await a.getByRole("button", { name: "Zatwierdź operację" }).click();
      await a.getByText(/^Zapisano operację/).waitFor();
      await a.getByRole("link", { name: /Prośby o płatność/ }).click();
      await a.getByLabel("Kwota (PLN)").fill("12,30");
      await a.getByLabel("Tytuł prośby").fill("Bilet na koncert");
      await a.getByRole("button", { name: "Utwórz prośbę" }).click();
      const link = await a.getByLabel("Link do płatności").inputValue();
      const png = PNG.sync.read(await a.getByRole("img").screenshot());
      const decoded = jsQR(
        new Uint8ClampedArray(png.data),
        png.width,
        png.height,
      )?.data;
      expect(decoded).toBe(link);
      await a.getByRole("button", { name: "Kopiuj link" }).click();
      expect(await a.evaluate(() => navigator.clipboard.readText())).toBe(link);
      await demoFrame(a, "01-prosba");
      await b.goto(decoded!);
      await b.waitForURL(/\/login\?next=/);
      await login(b, "jan@example.test", password);
      await b.waitForURL(link);
      const confirm = b.getByRole("button", {
        name: "Potwierdź i zapłać 12,30 zł",
      });
      await confirm.waitFor();
      expect(await balances(db.owner, anna.id, jan.id)).toEqual([0, 5000]);
      await demoFrame(b, "02-potwierdzenie");
      await confirm.click();
      await b.getByText("Płatność zaksięgowana.").waitFor();
      await demoFrame(b, "03-wynik");
      await b.reload();
      await b.getByText("Opłacona", { exact: true }).waitFor();
      expect(await confirm.count()).toBe(0);
      // Focus refresh in the owner's tab picks up the payment without reloading.
      await a.evaluate(() => window.dispatchEvent(new Event("focus")));
      await a.getByText("Opłacona", { exact: true }).waitFor();
      expect(await balances(db.owner, anna.id, jan.id)).toEqual([1230, 3770]);
      for (const [page, direction, balance] of [
        [a, "Przychodzący", "12,30 zł"],
        [b, "Wychodzący", "37,70 zł"],
      ] as const) {
        await page
          .getByRole("navigation")
          .getByRole("link", { name: /Historia/ })
          .click();
        const entry = page
          .getByRole("row")
          .filter({ hasText: "Bilet na koncert" });
        await entry.getByText(direction).waitFor();
        await page.getByRole("link", { name: /Przegląd/ }).click();
        await page.getByText(balance, { exact: true }).waitFor();
      }
      await a.getByRole("link", { name: /Administracja/ }).click();
      for (const action of ["Zablokuj", "Odblokuj"]) {
        await janRow.getByRole("button", { name: action, exact: true }).click();
        await a.getByRole("button", { name: "Zatwierdź operację" }).click();
        await a.getByText(/^Zapisano operację/).waitFor();
      }
      await a
        .getByRole("cell", { name: "Odblokowanie", exact: true })
        .waitFor();
      await demoFrame(a, "04-audyt");
      expect(
        (
          await db.owner.query(
            "select action from public.stage5_admin_events order by occurred_at",
          )
        ).rows.map((r) => r.action),
      ).toEqual(["credit", "block", "unblock"]);
    } finally {
      await browser.close();
      await server?.close();
    }
  },
);
