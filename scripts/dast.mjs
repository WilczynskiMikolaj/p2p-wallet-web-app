// Bounded passive acceptance scan: GET only, fixed loopback staging, no redirects.
import https from "node:https";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const origin = "https://127.0.0.1:4173";
const ca = await readFile(".stage/tls.crt");
const index = await readFile(".stage/dist/index.html");
const assets = [
  ...index.toString().matchAll(/(?:src|href)="(\/assets\/[A-Za-z0-9._-]+)"/g),
].map((m) => m[1]);
const pages = [
  "/",
  "/login",
  "/register",
  "/app",
  "/app/admin",
  "/pay/11111111-2222-4333-8444-555555555555",
];
const paths = [...pages, "/health", ...new Set(assets)];
const digest = (data) => createHash("sha256").update(data).digest("hex");
const observations = [];
function read(path) {
  return new Promise((ok, fail) => {
    const req = https.get(
      origin + path,
      { ca, minVersion: "TLSv1.2", timeout: 5000 },
      (res) => {
        const protocol = res.socket.getProtocol();
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", fail);
        res.on("end", () =>
          ok({
            status: res.statusCode,
            protocol,
            h: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", fail);
  });
}
for (const path of paths) {
  try {
    const { status, protocol, h, body } = await read(path);
    const csp = new Set(
      String(h["content-security-policy"])
        .split(";")
        .map((v) => v.trim()),
    );
    const checks = {
      success: status === 200,
      tls: ["TLSv1.2", "TLSv1.3"].includes(protocol),
      hsts: /max-age=[1-9]\d*/i.test(h["strict-transport-security"] ?? ""),
      noSniff: h["x-content-type-options"] === "nosniff",
      noReferrer: h["referrer-policy"] === "no-referrer",
      csp: [
        "script-src 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "base-uri 'none'",
      ].every((v) => csp.has(v)),
    };
    if (pages.includes(path)) {
      checks.spa =
        /text\/html/.test(h["content-type"]) && digest(body) === digest(index);
      checks.noMixedContent = !/(?:src|href|action)\s*=\s*["']http:\/\//i.test(
        body.toString(),
      );
    } else if (path === "/health") {
      checks.health = JSON.parse(body.toString()).status === "ok";
    } else {
      checks.asset =
        digest(body) === digest(await readFile(".stage/dist" + path));
    }
    observations.push({
      path,
      status,
      protocol,
      checks,
      pass: Object.values(checks).every(Boolean),
    });
  } catch (e) {
    observations.push({ path, pass: false, error: e.message });
  }
}
const passed = observations.every((r) => r.pass) && assets.length > 0;
const report = {
  timestamp: new Date().toISOString(),
  origin,
  method: "GET",
  artifactSha256: digest(index),
  passed,
  observations,
};
await mkdir("test-results", { recursive: true });
await writeFile(
  "test-results/dast.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.log(
  `DAST: ${passed ? "PASS" : "FAIL"} (${observations.filter((r) => r.pass).length}/${observations.length} odpowiedzi), test-results/dast.json`,
);
if (!passed) process.exitCode = 1;
