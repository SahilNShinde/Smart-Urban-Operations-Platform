import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const backend = (process.env.NEXT_PUBLIC_HOSPITAL_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

function isSameOrigin(request: NextRequest) {
  try {
    const origin = new URL(request.headers.get('origin') ?? '');
    return origin.host === request.headers.get('host') && origin.protocol === request.nextUrl.protocol;
  } catch {
    return false;
  }
}

async function forward(request: NextRequest, method: 'GET' | 'POST' | 'DELETE', body?: string) {
  try {
    const upstream = await fetch(backend + '/api/demo/kandivali' + (method === 'GET' ? '/events' : ''), {
      method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      signal: request.signal,
      body,
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch {
    return Response.json({ detail: 'Could not connect to the demo backend.' }, { status: 502 });
  }
}

export function GET(request: NextRequest) {
  return forward(request, 'GET');
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return Response.json({ detail: 'Invalid request origin.' }, { status: 403 });
  const data = await request.json().catch(() => null);
  if (data?.mode !== 'normal' && data?.mode !== 'fast') {
    return Response.json({ detail: 'Choose normal or fast demo mode.' }, { status: 400 });
  }
  return forward(request, 'POST', JSON.stringify({ mode: data.mode }));
}

export function DELETE(request: NextRequest) {
  if (!isSameOrigin(request)) return Response.json({ detail: 'Invalid request origin.' }, { status: 403 });
  return forward(request, 'DELETE');
}
