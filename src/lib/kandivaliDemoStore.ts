'use client';

import { useSyncExternalStore } from 'react';
import type { ReplayMode, ReplayRun } from './kandivaliScenario';

const path = '/api/kandivali-demo';
type Snapshot = { run: ReplayRun | null; serverTime: number; revision: number };

let snapshot: Snapshot | null = null;
let clockOffsetMs = 0;
let stream: EventSource | null = null;
const listeners = new Set<() => void>();

function accept(next: Snapshot) {
  if (snapshot && (next.serverTime < snapshot.serverTime ||
    (next.serverTime === snapshot.serverTime && next.revision < snapshot.revision))) return;
  snapshot = next;
  clockOffsetMs = next.serverTime - Date.now();
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stream) {
    stream = new EventSource(path);
    stream.onmessage = event => accept(JSON.parse(event.data) as Snapshot);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stream?.close();
      stream = null;
    }
  };
}

export function useKandivaliDemoRun() {
  const current = useSyncExternalStore(subscribe, () => snapshot, () => null);
  return { run: current?.run ?? null, clockOffsetMs };
}

export async function setKandivaliDemoRun(mode: ReplayMode | null) {
  const response = await fetch(path, mode === null ? { method: 'DELETE' } : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.detail === 'string' ? error.detail : 'Could not update the Kandivali demo.');
  }
  accept(await response.json() as Snapshot);
}
