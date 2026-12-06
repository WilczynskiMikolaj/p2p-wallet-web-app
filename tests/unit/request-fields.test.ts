import { describe, expect, it } from "vitest";
import { paymentRequestFields } from "../../src/wallet/domain";
import { validateSignup } from "../../src/policy";
describe("walidacja prośby", () => {
  it.each(["0", "1000000,01", "0.001", "-2", "1e3", "Infinity", ""])(
    "odrzuca kwotę %j",
    (value) => {
      expect(() => paymentRequestFields(value, "Bilet")).toThrow("kwotę");
    },
  );
  it.each([
    ["0,01", 1],
    ["1000000,00", 100000000],
  ] as const)("przyjmuje granicę %s", (text, amount) => {
    expect(paymentRequestFields(text, "  Łódź  ")).toEqual({
      amount,
      title: "Łódź",
    });
  });
  it.each([" ", "a".repeat(141), "A\nB", "A\u0000B"])(
    "odrzuca niedozwolony tytuł",
    (title) => {
      expect(() => paymentRequestFields("1", title)).toThrow("Tytuł");
    },
  );
  it("liczy znaki spoza BMP tak samo jak PostgreSQL", () => {
    expect(paymentRequestFields("1", "🎫".repeat(140)).title).toBe(
      "🎫".repeat(140),
    );
    expect(validateSignup("🎫".repeat(60), "abcdefghijkl")).toBeNull();
    expect(validateSignup("🎫".repeat(61), "abcdefghijkl")).toBeTruthy();
  });
});
