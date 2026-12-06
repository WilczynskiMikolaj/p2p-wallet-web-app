import { build } from "vite";
import { writeFile } from "node:fs/promises";
import { hostingHeaders } from "./hosting-headers.mjs";

await build({ mode: "hosted-stage" });
const headers = hostingHeaders("'self' https://*.supabase.co");
await writeFile(
  "dist/_headers",
  "/*\n" +
    Object.entries(headers)
      .map(([k, v]) => "  " + k + ": " + v)
      .join("\n") +
    "\n",
);
await writeFile(
  "dist/health",
  JSON.stringify({ status: "ok", application: "P2P Wallet Web" }),
);
