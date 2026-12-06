import { createClient } from "@supabase/supabase-js";

import { parseStageConfig, stageStorage } from "./staging";

export const stageSetup = import.meta.env.VITE_STAGE_SETUP === "true";
function tabConfig() {
  if (!stageSetup) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(stageStorage) ?? "null");
    return saved && parseStageConfig(saved.url, saved.key);
  } catch {
    return null;
  }
}
const tab = tabConfig();
const url = tab?.url ?? import.meta.env.VITE_SUPABASE_URL;
const key = tab?.key ?? import.meta.env.VITE_SUPABASE_ANON_KEY;

export const configured = Boolean(
  url && key && !url.includes("YOUR_PROJECT") && !key.includes("YOUR_PUBLIC"),
);

export const supabase = configured
  ? createClient(url, key, {
      auth: {
        storage: window.sessionStorage,
        storageKey: stageSetup
          ? "wallet-stage:" + new URL(url).host
          : "p2p-wallet-web-auth",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: "pkce",
      },
    })
  : null;
