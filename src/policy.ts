import { uuid } from "./wallet/domain";

export function safeNext(value: string | null): string {
  if (value?.startsWith("/pay/") && uuid.test(value.slice(5))) return value;
  return value && /^\/app(?:\/[a-z0-9_-]+)*\/?$/.test(value) ? value : "/app";
}

export function validateSignup(name: string, password: string): string | null {
  if (Array.from(name.trim()).length < 1 || Array.from(name.trim()).length > 60)
    return "Nazwa musi mieć od 1 do 60 znaków.";
  if (password.length < 12) return "Hasło musi mieć co najmniej 12 znaków.";
  return null;
}

export function isAdmin(role: unknown): boolean {
  return role === "admin";
}
