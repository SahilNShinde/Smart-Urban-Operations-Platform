export const kandivaliScenario = {
  name: 'Kandivali West',
  latitude: 19.2045,
  longitude: 72.8341,
};

// Fixed replay inputs keep the demo repeatable and independent of the live feed.
export const kandivaliReplay = {
  incidentId: 'DEMO-KW-01',
  unit: 'AMB-KW',
  bedCode: 'ER-DEMO-01',
  rainMmh: 12,
  traffic: 'Moderate',
  trafficFactor: 1.20,
  rainFactor: 1.10,
  hospitals: [
    { id: 'HOSP-003', label: 'Apex · Borivali', beds: 4, clearRoadMinutes: 12, x: 374, y: 43 },
    { id: 'HOSP-002', label: 'Kokilaben · Andheri', beds: 14, clearRoadMinutes: 24, x: 289, y: 210 },
    { id: 'HOSP-001', label: 'Lilavati · Bandra', beds: 12, clearRoadMinutes: 44, x: 298, y: 347 },
  ],
};

export const replayHospitals = kandivaliReplay.hospitals.map(hospital => ({
  ...hospital,
  eta: Math.round(hospital.clearRoadMinutes * kandivaliReplay.trafficFactor * kandivaliReplay.rainFactor),
}));

export const replayDestination = [...replayHospitals]
  .filter(hospital => hospital.beds > 0)
  .sort((a, b) => a.eta - b.eta)[0];

export const replayDurationsMs = {
  normal: replayDestination.eta * 60_000,
  fast: 10_000,
};
export type ReplayMode = keyof typeof replayDurationsMs;
export type ReplayRun = {
  startedAt: number;
  endsAt: number;
  mode: ReplayMode;
  patientStatus: 'en_route' | 'arrived';
  bedStatus: 'reserved' | 'occupied';
};

export const replayClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function getReplayTrip(run: ReplayRun, now: number) {
  const durationMs = run.endsAt - run.startedAt;
  const arrived = run.patientStatus === 'arrived';
  const remainingMs = arrived ? 0 : Math.min(durationMs, Math.max(0, run.endsAt - now));
  const seconds = Math.ceil(remainingMs / 1_000);
  return {
    mode: run.mode,
    arrived,
    bedOccupied: run.bedStatus === 'occupied',
    progress: 1 - remainingMs / durationMs,
    countdown: [Math.floor(seconds / 60), seconds % 60].map(part => String(part).padStart(2, '0')).join(':'),
    arrival: replayClock.format(run.endsAt),
  };
}

export type ReplayTrip = ReturnType<typeof getReplayTrip>;
export const pickupMarker = { x: 328, y: 91 };
export const replayRoute = [
  { x: 353, y: 78 },
  { x: 366, y: 69 },
  { x: 366, y: 60 },
  { x: replayDestination.x + 6, y: replayDestination.y + 6 },
];

const routeSegments = replayRoute.slice(1).map((end, index) => {
  const start = replayRoute[index];
  return { start, end, length: Math.hypot(end.x - start.x, end.y - start.y) };
});
const routeLength = routeSegments.reduce((total, segment) => total + segment.length, 0);

export function ambulancePosition(progress: number) {
  let distance = progress * routeLength;
  for (const { start, end, length } of routeSegments) {
    if (distance <= length) {
      const fraction = distance / length;
      return { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
    }
    distance -= length;
  }
  return replayRoute[replayRoute.length - 1];
}
