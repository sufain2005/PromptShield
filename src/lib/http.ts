import { NextResponse } from "next/server";
import { AuthorizationError } from "@/lib/session";

export function apiErrorResponse(err: unknown) {
  if (err instanceof AuthorizationError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.statusCode }
    );
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message } },
    { status: 500 }
  );
}
