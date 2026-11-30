import { EntitlementError } from "../services/entitlements";

export function errorResponse(code: string, message: string, status: number): Response {
  return Response.json(
    { detail: { error: { code, message } } },
    { status },
  );
}

/** Map an EntitlementError to its JSON error response; rethrow anything else. */
export function entitlementErrorResponse(error: unknown): Response {
  if (error instanceof EntitlementError) {
    return errorResponse(error.code, error.message, error.status);
  }
  throw error;
}
