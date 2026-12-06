import { hostingHeaders } from "./hosting-headers.mjs";
// Temporary HTTPS staging for development and CI. Only .stage/dist is served.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build, preview } from "vite";

export const origin = "https://127.0.0.1:4173";
const root = resolve(".stage");
const out = resolve(root, "dist");
const cmd = process.argv[2];
if (cmd === "prepare") {
  await mkdir(root, { recursive: true, mode: 0o700 });
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "2",
      "-subj",
      "/CN=wallet-staging.local",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      resolve(root, "tls.key"),
      "-out",
      resolve(root, "tls.crt"),
    ],
    { stdio: "pipe" },
  );
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (Boolean(url) !== Boolean(key))
    throw new Error("Podaj obie publiczne zmienne Supabase.");
  if (url && new URL(url).protocol !== "https:")
    throw new Error("Staging wymaga Supabase pod HTTPS.");
  const api = new URL(url || origin).origin;
  await build({
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(api),
      "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(
        key || "public-test-key",
      ),
    },
    build: { outDir: out, emptyOutDir: true },
  });
  const headers = hostingHeaders("'self' " + api);
  await writeFile(resolve(root, "headers.json"), JSON.stringify(headers));
  // These two files also configure a static Pages deployment of exactly this build.
  await writeFile(
    resolve(out, "_headers"),
    "/*\n" +
      Object.entries(headers)
        .map(([k, v]) => "  " + k + ": " + v)
        .join("\n") +
      "\n",
  );
  console.log("Zbudowano staging w .stage/dist");
} else if (cmd === "serve") {
  const instance = await preview({
    build: { outDir: out },
    preview: {
      host: "127.0.0.1",
      port: 4173,
      strictPort: true,
      headers: JSON.parse(
        await readFile(resolve(root, "headers.json"), "utf8"),
      ),
      https: {
        minVersion: "TLSv1.2",
        key: await readFile(resolve(root, "tls.key")),
        cert: await readFile(resolve(root, "tls.crt")),
      },
    },
  });
  instance.printUrls();
  process.on("SIGTERM", () => instance.httpServer.close());
} else {
  throw new Error("Użycie: node scripts/staging.mjs prepare|serve");
}
