import { NextResponse } from "next/server";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

export async function GET() {
  const ok = !globalThis[Symbol.for('9router.httpState')]?.draining;
  return NextResponse.json({ ok }, { status:ok?200:503, headers:{...CORS_HEADERS,'Cache-Control':'no-store'} });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}
