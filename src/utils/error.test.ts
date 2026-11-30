import { describe, it, expect } from "vitest";
import { errorResponse, entitlementErrorResponse } from "./error";
import { EntitlementError } from "../services/entitlements";

describe("errorResponse", () => {
  it("returns structured error JSON", async () => {
    const res = errorResponse("BAD_REQUEST", "Invalid input", 400);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      detail: { error: { code: "BAD_REQUEST", message: "Invalid input" } },
    });
  });
});

describe("entitlementErrorResponse", () => {
  it("maps an EntitlementError to its code, message and status", async () => {
    const res = entitlementErrorResponse(new EntitlementError("FEATURE_NOT_ENABLED", 403, "共享链接未开通"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      detail: { error: { code: "FEATURE_NOT_ENABLED", message: "共享链接未开通" } },
    });
  });

  it("rethrows anything that is not an EntitlementError", () => {
    const other = new Error("boom");
    expect(() => entitlementErrorResponse(other)).toThrow(other);
    expect(() => entitlementErrorResponse("not an error")).toThrow("not an error");
  });
});
