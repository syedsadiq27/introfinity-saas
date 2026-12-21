import { NextResponse } from 'next/server';

export function GET() {
  return NextResponse.json(
    { status: 'ok', service: 'website' },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
  );
}
