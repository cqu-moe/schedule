import { describe, it, expect } from "vitest";
import { errorResponse } from "./error";

describe("errorResponse", () => {
  it("returns structured error JSON", async () => {
    const res = errorResponse("BAD_REQUEST", "Invalid input", 400);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      detail: { error: { code: "BAD_REQUEST", message: "Invalid input" } },
    });
  });
});
