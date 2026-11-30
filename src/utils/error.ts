export function errorResponse(code: string, message: string, status: number): Response {
  return Response.json(
    { detail: { error: { code, message } } },
    { status },
  );
}
