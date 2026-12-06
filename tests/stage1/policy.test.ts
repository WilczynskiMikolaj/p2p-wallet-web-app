import { describe, it, expect } from "vitest";
import { safeNext, validateSignup, isAdmin } from "../../src/policy";

describe("routing and authorization", () => {
  it("rejects external and protocol-relative redirects", () => {
    for (const path of [
      "https://evil.test",
      "//evil.test",
      "/app\\evil",
      "/application",
    ])
      expect(safeNext(path)).toBe("/app");
  });

  it("keeps an internal destination", () =>
    expect(safeNext("/app/profile")).toBe("/app/profile"));

  it("przywraca tylko lokalny adres prośby z prawidłowym UUID", () => {
    const path = "/pay/a554b819-582c-45cb-a1cf-e1bec93918ea";
    expect(safeNext(path)).toBe(path);
    for (const invalid of ["/pay/", "/pay/inny", path + "?next=//host", "//host" + path])
      expect(safeNext(invalid)).toBe("/app");
  });

  it("fails closed on missing or forged roles", () => {
    for (const role of [null, undefined, "user", "ADMIN", {}, true])
      expect(isAdmin(role)).toBe(false);
    expect(isAdmin("admin")).toBe(true);
  });

  it("validates names and password length", () => {
    expect(validateSignup(" ", "longpassword123")).not.toBeNull();
    expect(validateSignup("A".repeat(61), "longpassword123")).not.toBeNull();
    expect(validateSignup("Jan", "short")).not.toBeNull();
    expect(validateSignup("Jan", "longpassword123")).toBeNull();
  });
});
