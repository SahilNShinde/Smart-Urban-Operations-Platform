'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ArrowRight, CircleCheck, RotateCcw } from 'lucide-react';
import { fetchHospitalSnapshot, rankHospitals, type DashboardSnapshot, type HospitalRankingResponse } from '@/lib/hospitalApi';
import { fetchPlatformStatus, type PlatformStatusResponse } from '@/lib/platformApi';
import { setKandivaliDemoRun, useKandivaliDemoRun } from '@/lib/kandivaliDemoStore';
import {
  getReplayTrip, kandivaliReplay, kandivaliScenario, replayClock as clock,
  replayDestination, replayDurationsMs, replayHospitals, type ReplayMode, type ReplayTrip,
} from '@/lib/kandivaliScenario';
import styles from './page.module.css';

const OverviewLeafletMap = dynamic(
  () => import('./OverviewLeafletMap').then((mod) => mod.OverviewLeafletMap),
  {
    ssr: false,
    loading: () => (
      <div className={styles.leafletLoading}>
        Loading Mumbai corridor map...
      </div>
    ),
  }
);

const navigation = [
  ['Overview', '/'], ['Traffic', '/traffic'], ['Rainfall', '/flood-weather'],
  ['Ambulance', '/emergency-routes'], ['Hospitals', '/hospitals'], ['AI Assist', '/ai-assistant'],
];

function OverviewMap({ trip, snapshot }: { trip: ReplayTrip | null; snapshot: DashboardSnapshot | null }) {
  return (
    <section className={styles.mapCard} aria-labelledby="overview-map">
      <div className={styles.heading}>
        <h2 id="overview-map">Mumbai corridor map</h2>
        <span className={styles.badge}>{trip ? 'SCHEMATIC DEMO ROUTE' : 'MUMBAI CORRIDOR'}</span>
      </div>
      <OverviewLeafletMap trip={trip} snapshot={snapshot} />
      <ul className={styles.legend}>
        <li>Green · {trip ? 'hospital / route' : 'hospital / selected corridor'}</li>
        <li>Amber · ambulance</li>
        <li>Coral · pickup</li>
      </ul>
    </section>
  );
}

function SituationControl({ trip, pending, error, onStart, onReset }: {
  trip: ReplayTrip | null;
  pending: boolean;
  error: string | null;
  onStart: (mode: ReplayMode) => void;
  onReset: () => void;
}) {
  return (
    <section className={styles.situation} aria-labelledby="situation-title">
      <p className={styles.eyebrow}>Situation control</p>
      <h2 id="situation-title">{trip ? trip.arrived ? 'Arrived' : 'Patient en route' : 'Scenario ready'}</h2>
      <p>Kandivali West · road collision</p>
      {trip ? (
        <>
          <div className={styles.dispatchSummary}>
            <div>
              <p className={styles.eyebrow}>Fastest eligible hospital</p>
              <p className={styles.destination}>{replayDestination.label}</p>
            </div>
            <div>
              <p className={styles.eyebrow}>{trip.mode === 'fast' ? 'Fast demo countdown' : 'ETA remaining'}</p>
              <strong className={styles.eta} role="timer">{trip.countdown}</strong>
              <p className={styles.hint}>{trip.arrived ? 'Arrived at' : 'Estimated arrival at'} {trip.arrival} IST</p>
            </div>
            <progress className={styles.tripProgress} aria-label="Ambulance route progress" max={1} value={trip.progress} />
          </div>
          <p className={styles.acknowledgement}><CircleCheck size={18} aria-hidden="true" /> {trip.bedOccupied
            ? `Patient checked in · ${kandivaliReplay.bedCode} occupied`
            : 'Hospital received the demo alert and confirmed an ER bed'}</p>
        </>
      ) : <p className={styles.hint}>Open the ready demo at the point where the patient is already on board.</p>}
      {error && <p className={styles.hint} role="alert">{error}</p>}
      {trip ? (
        <div className={styles.startActions}>
          <Link href="/hospitals#kandivali-demo-alert" className={styles.reset}>View hospital alert <ArrowRight size={16} aria-hidden="true" /></Link>
          <button type="button" className={styles.reset} onClick={onReset} disabled={pending}><RotateCcw size={16} aria-hidden="true" /> Reset demo</button>
        </div>
      ) : (
        <div className={styles.startActions}>
          <button type="button" className={styles.start} onClick={() => onStart('normal')} disabled={pending}>
            Start situation <ArrowRight size={16} aria-hidden="true" />
          </button>
          <button type="button" className={styles.fastStart} onClick={() => onStart('fast')} disabled={pending}>
            Fast demo · {replayDurationsMs.fast / 1_000} sec
          </button>
        </div>
      )}
    </section>
  );
}

export default function Home() {
  const { run, clockOffsetMs } = useKandivaliDemoRun();
  const [pending, setPending] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [feed, setFeed] = useState<{
    status: PlatformStatusResponse | null;
    snapshot: DashboardSnapshot | null;
    ranking: HospitalRankingResponse | null;
  }>({ status: null, snapshot: null, ranking: null });

  useEffect(() => {
    function syncClock() { setNow(Date.now()); }
    const initial = window.setTimeout(syncClock, 0);
    const interval = window.setInterval(syncClock, 1_000);
    document.addEventListener('visibilitychange', syncClock);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', syncClock);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      function update<K extends keyof typeof feed>(key: K, value: (typeof feed)[K]) {
        if (!controller.signal.aborted) setFeed(previous => ({ ...previous, [key]: value }));
      }

      await Promise.all([
        fetchPlatformStatus(controller.signal)
          .then(value => update('status', value), () => update('status', null)),
        fetchHospitalSnapshot(controller.signal)
          .then(value => update('snapshot', value), () => update('snapshot', null)),
        rankHospitals({
          latitude: kandivaliScenario.latitude,
          longitude: kandivaliScenario.longitude,
          required_specialization: 'General Emergency',
          requires_icu: false,
        }, controller.signal).then(value => update('ranking', value), () => update('ranking', null)),
      ]);
      if (controller.signal.aborted) return;
      timer = setTimeout(refresh, 60_000);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  const { status, snapshot, ranking } = feed;
  const connected = Boolean(snapshot || status);
  const replayStartedAt = run?.startedAt ?? null;
  const replay = replayStartedAt !== null;
  const trip = run ? getReplayTrip(run, (now ?? run.startedAt) + clockOffsetMs) : null;

  async function changeReplay(mode: ReplayMode | null) {
    setPending(true);
    setDemoError(null);
    try {
      await setKandivaliDemoRun(mode);
      setNow(Date.now());
    } catch (error) {
      setDemoError(error instanceof Error ? error.message : 'Could not update the Kandivali demo.');
    } finally {
      setPending(false);
    }
  }

  const time = now === null ? '—' : clock.format(now);
  const traffic = status?.apis.traffic;
  const rain = status?.apis.flood_weather.open_meteo_live.rain_mmh;
  const units = snapshot?.ambulances.filter(unit => unit.status === 'AVAILABLE').length;
  const incidentCount = snapshot?.emergencies.filter(
    incident => incident.status !== 'COMPLETED' && incident.status !== 'CANCELLED',
  ).length ?? status?.apis.hospitals.active_emergencies;
  const beds = snapshot?.overview.available_emergency_beds ?? status?.apis.hospitals.available_emergency_beds;
  const accepting = snapshot?.overview.active_hospitals;
  const corridorEta = traffic?.sample_borivali_bandra_eta_min;
  const overviewMetrics = [
    { label: 'Traffic', value: connected ? corridorEta == null ? 'Monitoring' : `${Math.round(corridorEta)} min` : 'Normal flow', detail: 'Bandra–Borivali corridor', href: '/traffic' },
    { label: 'Rainfall', value: connected && rain == null ? 'Unavailable' : `${rain ?? 0} mm/h`, detail: connected ? 'Mumbai weather feed' : 'No risk · Kandivali', href: '/flood-weather' },
    { label: 'Ambulance', value: connected && units == null ? 'Unavailable' : `${units ?? 1} available`, detail: connected ? 'Corridor fleet' : 'Awaiting dispatch', href: '/emergency-routes' },
    { label: 'Hospital network', value: connected && beds == null ? 'Unavailable' : `${beds ?? 30} ER beds`, detail: connected ? accepting == null ? 'Hospital network feed' : `${accepting} hospitals accepting` : 'All three hospitals accepting', href: '/hospitals' },
  ];
  const metrics = replay ? [
    { label: 'Traffic', value: kandivaliReplay.traffic, detail: 'Kandivali West → Borivali' },
    { label: 'Rainfall', value: 'Moderate', detail: `${kandivaliReplay.rainMmh} mm/h · Kandivali West` },
    { label: 'Ambulance', value: trip?.arrived ? 'Arrived' : 'Patient on board', detail: `${kandivaliReplay.unit} · ${trip?.arrived ? replayDestination.label : 'en route'}` },
    { label: 'Hospital alert', value: 'Acknowledged', detail: `ER bed ${trip?.arrived ? 'occupied' : 'confirmed'} · ${replayDestination.label}` },
  ] : overviewMetrics;

  const updates = replay ? [
    [`${clock.format(replayStartedAt - 120_000)}　/　PICKUP`, `${kandivaliReplay.unit} picked up the patient in Kandivali West.`],
    [`${clock.format(replayStartedAt - 60_000)}　/　ALERT RECEIVED`, `${replayDestination.label} acknowledged the incoming patient.`],
    [`${clock.format(replayStartedAt)}　/　BED CONFIRMED`, trip?.mode === 'fast'
      ? `ER bed reserved. The ${replayDestination.eta}-minute trip is played in ${replayDurationsMs.fast / 1_000} seconds.`
      : 'ER bed reserved. ETA includes moderate rain and traffic.'],
  ] : [
    ['Traffic', connected ? traffic?.corridor_pairs ? 'Corridor ETAs available' : 'Traffic feed unavailable' : 'Corridor ETAs available'],
    ['Weather', connected ? rain == null ? 'Rainfall reading unavailable' : `${rain} mm/h across the Mumbai feed` : 'No rainfall over Kandivali'],
    ['Fleet', connected ? units == null ? 'Fleet feed unavailable' : `${units} units available for dispatch` : 'Unit AMB-KW available'],
  ];

  return (
    <div className={styles.dashboard}>
      <aside className={styles.sidebar}>
        <Link className={styles.brand} href="/">Smart Urban <br />Operation</Link>
        <nav aria-label="Workspaces">
          <p className={styles.navLabel}>Workspaces</p>
          <ul>
            {navigation.map(([label, href]) => (
              <li key={href}><Link href={href} aria-current={href === '/' ? 'page' : undefined}>{label}</Link></li>
            ))}
          </ul>
        </nav>
      </aside>

      <main className={styles.workspace}>
        <header className={styles.header}>
          <strong>Smart Urban Operation</strong>
          <span className={styles.mode}>{trip ? trip.mode === 'fast' ? 'FAST DEMO' : 'SIMULATED INCIDENT' : connected ? (snapshot?.overview.demo_mode ?? status?.apis.hospitals.demo_mode) ? 'DEMO FEED' : 'OPERATIONS FEED' : 'SCENARIO REPLAY'}</span>
          <span>{time} IST</span>
        </header>
        <div className={styles.heading}>
          <h1>Mumbai operations overview</h1>
          <span className={styles.badge} role="status">
            {trip ? `${kandivaliReplay.incidentId} · ${trip.arrived ? 'Arrived' : 'Patient en route'}` : incidentCount ? `${incidentCount} active ${incidentCount === 1 ? 'incident' : 'incidents'}` : connected && incidentCount == null ? 'Incident feed unavailable' : 'No active incident'}
          </span>
        </div>
        <ul className={styles.metrics} aria-label="Operations status">
          {metrics.map(metric => {
            const content = <><span className={styles.eyebrow}>{metric.label}</span><strong>{metric.value}</strong><span>{metric.detail}</span></>;
            return <li key={metric.label}>{'href' in metric && metric.href
              ? <Link className={styles.metric} href={metric.href}>{content}</Link>
              : <div className={styles.metric}>{content}</div>}</li>;
          })}
        </ul>
        <div className={styles.operations}>
          <OverviewMap trip={trip} snapshot={snapshot} />
          <div className={styles.panels}>
            <SituationControl trip={trip} pending={pending} error={demoError}
              onStart={changeReplay} onReset={() => changeReplay(null)} />
            <section className={styles.updates} aria-labelledby="updates-title">
              <h2 id="updates-title">{replay ? 'Incident timeline' : 'Model updates'}</h2>
              <ul>{updates.map(([label, description]) => <li key={label}>
                <p className={styles.eyebrow}>{!replay && status ? `${clock.format(new Date(status.checked_at))}　/　` : ''}{label}</p>
                <p>{description}</p>
              </li>)}
                {trip?.arrived && <li>
                  <p className={styles.eyebrow}>{trip.arrival}　/　ARRIVED</p>
                  <p>{kandivaliReplay.unit} reached {replayDestination.label}. Patient checked in and the reserved ER bed is now occupied.</p>
                </li>}
              </ul>
            </section>
          </div>
        </div>
        <ul className={styles.hospitals} aria-label="Corridor hospital comparison">
          {replayHospitals.map(hospital => {
            if (trip) {
              const selected = hospital.id === replayDestination.id;
              return <li key={hospital.id} className={`${styles.hospital} ${selected ? styles.selectedHospital : ''}`}>
                <span className={styles.eyebrow}>{hospital.label}</span>
                <strong>{selected ? trip.arrived ? 'Arrived' : `${trip.countdown} · Selected` : `${hospital.eta} min`}</strong>
                <span>{selected ? trip.arrived ? 'Patient checked in · ER bed occupied' : 'ER bed reserved for this patient' : `${hospital.beds} ER beds available`}</span>
              </li>;
            }
            const current = snapshot?.hospitals.find(item => item.hospital_id === hospital.id);
            const eta = ranking?.ranked_hospitals.find(item => item.hospital_id === hospital.id)?.eta_minutes;
            return <li key={hospital.id}><Link href="/hospitals" className={styles.hospital}>
              <span className={styles.eyebrow}>{hospital.label}</span>
              <strong>{connected ? current ? `${current.available_emergency_beds} ER beds available` : 'Bed count unavailable' : `${hospital.beds} ER beds available`}</strong>
              <span>Pickup ETA · {connected ? eta == null ? 'Unavailable' : `${Math.round(eta)} min` : `${hospital.eta} min`}</span>
            </Link></li>;
          })}
        </ul>
      </main>
    </div>
  );
}
