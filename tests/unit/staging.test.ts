import { expect, it } from "vitest";
import { parseStageConfig } from "../../src/staging";
const url = "https://demo-project.supabase.co";
it("pozwala użyć publicznego klucza stagingu", () => {
  expect(parseStageConfig(url + "/", "sb_publishable_example")).toEqual({
    url,
    key: "sb_publishable_example",
  });
});
it.each([
  "http://demo-project.supabase.co",
  url + "/path",
  "https://demo-project.supabase.co.example.org",
  "https://other.invalid",
])("odrzuca nieprawidłową domenę %s", (value) => {
  expect(() => parseStageConfig(value, "sb_publishable_example")).toThrow();
});
it("odrzuca klucze serwerowe i błędne tokeny", () => {
  const role = Buffer.from(JSON.stringify({ role: "service_role" })).toString(
    "base64url",
  );
  for (const key of ["", "not-a-key", "sb_secret_example", "x." + role + ".y"])
    expect(() => parseStageConfig(url, key)).toThrow();
});
