// Adapt a finished Vite build to a single-file Worker on hosts that ignore _headers.
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { hostingHeaders } from "./hosting-headers.mjs";

const paths = ["index.html","health","demo-etap4.mp4", ...(await readdir("dist/assets")).map(name=>"assets/"+name)];
const types = {html:"text/html; charset=utf-8",js:"text/javascript; charset=utf-8",css:"text/css; charset=utf-8",mp4:"video/mp4",health:"application/json"};
const files = {};
for (const path of paths) {
  const extension = path.split(".").pop();
  files["/"+path] = { mime:types[extension] ?? "application/octet-stream", data:(await readFile("dist/"+path)).toString("base64") };
}
function serve(request) {
  const path = new URL(request.url).pathname;
  const headers = new Headers(policy);
  if (!["GET","HEAD"].includes(request.method)) {
    headers.set("Allow","GET, HEAD");
    return new Response(null,{status:405,headers});
  }
  const route = ["/","/demo","/login","/register","/auth/callback"].includes(path) ||
    /^\/app(?:\/|$)/.test(path) || /^\/pay\/[^/]+\/?$/.test(path);
  const file = files[route ? "/index.html" : path];
  if (!file) return new Response(null,{status:404,headers});
  headers.set("Content-Type",file.mime);
  headers.set("Cache-Control",path.startsWith("/assets/") ? "public,max-age=31536000,immutable" : "no-cache");
  const bytes = Uint8Array.from(atob(file.data), ch => ch.charCodeAt(0));
  headers.set("Content-Length",String(bytes.length));
  return new Response(request.method==="HEAD" ? null : bytes,{headers});
}
await mkdir("dist/server",{recursive:true});
await writeFile("dist/server/index.js", "const files="+JSON.stringify(files)+";\nconst policy="+
  JSON.stringify(hostingHeaders("'self' https://*.supabase.co"))+";\nexport default { fetch: "+serve.toString()+" };\n");
