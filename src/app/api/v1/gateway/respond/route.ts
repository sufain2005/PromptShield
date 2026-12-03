import { NextRequest, NextResponse } from "next/server";
import { processGatewayHttpRequest } from "@/lib/gateway/engine";

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Request body must be valid JSON." } },
      { status: 400 }
    );
  }

  const result = await processGatewayHttpRequest({
    authorizationHeader: req.headers.get("authorization"),
    delegationTokenHeader: req.headers.get("x-promptshield-user-token"),
    rawBody,
    clientIp: req.headers.get("x-forwarded-for"),
  });

  return NextResponse.json(result, { status: result.httpStatus });
}
