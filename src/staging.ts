export type StageConfig = { url: string; key: string };
export const stageStorage = "wallet-staging-supabase";

export function parseStageConfig(url: string, key: string): StageConfig {
  const cleanUrl = url.trim().replace(/\/$/, "");
  const cleanKey = key.trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(cleanUrl))
    throw new Error(
      "Wpisz adres HTTPS projektu testowego w domenie supabase.co.",
    );
  if (!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(cleanKey)) {
    try {
      const parts = cleanKey.split(".");
      if (
        parts.length !== 3 ||
        JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")))
          .role !== "anon"
      )
        throw new Error();
    } catch {
      throw new Error("Użyj klucza publicznego publishable lub anon.");
    }
  }
  return { url: cleanUrl, key: cleanKey };
}
