'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { API_BASE_URL } from '@/lib/hospitalApi';
import styles from './traffic.module.css';

const TrafficLeafletMap = dynamic(
  () => import('./TrafficLeafletMap').then((mod) => mod.TrafficLeafletMap),
  {
    ssr: false,
    loading: () => <div className={styles.leafletLoading}>Loading Mumbai traffic map...</div>,
  }
);

type Zone = { id: string; name: string; latitude: number; longitude: number };
type Catalog = { zones: Zone[]; connections: Record<string, string[]> };
type Comparison = { id: string; eta_minutes: number | null; status?: 'estimated' | 'no_route' | 'unavailable' };
type LiveTraffic = {
  source: string;
  checked_at: string;
  comparisons: Comparison[];
  route: { geometry: { coordinates: Point[] }; distance: number; eta_minutes: number } | null;
};
type Analytics = { comparisons: Comparison[]; hourly: (number | null)[] };
type Point = [number, number];

const hourLabel = (hour: number) => String(hour).padStart(2, '0') + ':00';
const etaLabel = (eta: number | null) => eta === null ? 'No hourly record' : eta.toFixed(2) + ' min';
const label = (zone: Zone) => zone.name.split(',')[0];

export default function TrafficPage() {
  const [mode, setMode] = useState<'live' | 'historical'>('live');
  const [live, setLive] = useState<LiveTraffic>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [origin, setOrigin] = useState('104');
  const [destination, setDestination] = useState('584');
  const [day, setDay] = useState('weekdays');
  const [hour, setHour] = useState(9);
  const [analytics, setAnalytics] = useState<Analytics>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  const [fallbackNotice, setFallbackNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const isLive = mode === 'live';

    async function load() {
      try {
        const query = new URLSearchParams({ origin, destination, day, hour: String(hour) });
        const endpoint = isLive ? 'live' : 'analytics';
        const [zones, results] = await Promise.all([
          fetch(API_BASE_URL + '/api/traffic/zones', { signal: controller.signal }),
          fetch(API_BASE_URL + '/api/traffic/' + endpoint + '?' + query, { signal: controller.signal, cache: 'no-store' }),
        ]);
        if (!zones.ok) throw new Error('Traffic zones could not load.');
        const nextCatalog = await zones.json() as Catalog;
        if (controller.signal.aborted) return;
        setCatalog(nextCatalog);
        if (isLive && results.status === 503) {
          const fallbackRes = await fetch(API_BASE_URL + '/api/traffic/analytics?' + query, {
            signal: controller.signal,
            cache: 'no-store',
          });
          if (controller.signal.aborted) return;
          if (fallbackRes.ok) {
            const fallbackData = await fallbackRes.json() as Analytics;
            if (!controller.signal.aborted) {
              setLive(undefined);
              setAnalytics(fallbackData);
              setError('');
              setFallbackNotice('Live road updates are currently unavailable — showing typical corridor travel times.');
            }
            return;
          }
          throw new Error('Live traffic updates are unavailable.');
        }
        if (!results.ok) throw new Error(isLive ? 'Live traffic updates are unavailable.' : 'Typical travel times could not load.');
        if (isLive) {
          const data = await results.json() as LiveTraffic;
          if (!controller.signal.aborted) {
            setLive(data);
            setAnalytics(undefined);
            setFallbackNotice('');
          }
        } else {
          const data = await results.json() as Analytics;
          if (!controller.signal.aborted) {
            setAnalytics(data);
            setLive(undefined);
            setFallbackNotice('');
          }
        }
        if (!controller.signal.aborted) setError('');
      } catch (err) {
        if (!controller.signal.aborted) {
          setLive(undefined);
          setFallbackNotice('');
          setError(err instanceof Error ? err.message : 'Traffic data could not load.');
        }
      }
    }

    void load();
    const timer = isLive ? setInterval(() => { if (!document.hidden) void load(); }, 60_000) : undefined;
    return () => { controller.abort(); clearInterval(timer); };
  }, [mode, origin, destination, day, hour, refresh]);

  const zones = catalog?.zones ?? [];
  const start = zones.find(zone => zone.id === origin);
  const choices = (catalog?.connections[origin] ?? []).flatMap(id => zones.filter(zone => zone.id === id));
  const selectedZone = choices.find(zone => zone.id === destination);
  const rows = [...((mode === 'live' && live ? live : analytics)?.comparisons ?? [])].sort((a, b) =>
    Number(b.id === destination) - Number(a.id === destination) ||
    (a.eta_minutes ?? Infinity) - (b.eta_minutes ?? Infinity)
  );
  const weekday = day === 'weekdays' ? 'Weekday' : 'Weekend';
  const values = analytics?.hourly ?? [];
  const ceiling = Math.max(30, Math.ceil(Math.max(0, ...values.map(v => v ?? 0)) / 30) * 30);

  return <div data-traffic-analytics className={styles.page}>
    <div className={styles.header}><Link href="/">Smart Urban Operations</Link><span>Mumbai · IST</span></div>
    <div className={styles.content}>
      <div className={styles.intro}>
        <div><h1>Traffic analytics</h1><p>Explore typical road travel times between Mumbai locations.</p></div>
        <div className={styles.modes} aria-label="Traffic data mode">
          <button aria-pressed={mode === 'live'} onClick={() => { setError(''); setMode('live'); }}>Live Traffic</button>
          <button aria-pressed={mode === 'historical'} onClick={() => { setError(''); setFallbackNotice(''); setMode('historical'); }}>Typical Hours</button>
        </div>
      </div>
      <section className={styles.filters} aria-label="Trip filters">
        <label>Origin<select aria-label="Origin" value={origin} disabled={!catalog} onChange={event => {
          const next = event.target.value;
          setOrigin(next);
          const nextDest = catalog?.connections[next]?.[0];
          if (nextDest) setDestination(nextDest);
        }}>{zones.map(zone => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></label>
        <label>Destination<select aria-label="Destination" value={destination} disabled={!catalog} onChange={event => setDestination(event.target.value)}>
          {choices.map(zone => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></label>
        <label>Day type<select disabled={mode === 'live'} aria-label="Day type" value={day} onChange={event => setDay(event.target.value)}>
          <option value="weekdays">Weekday</option><option value="weekends">Weekend</option></select></label>
        <label>Departure · IST<select disabled={mode === 'live'} aria-label="Departure · IST" value={hour} onChange={event => setHour(Number(event.target.value))}>
          {Array.from({ length: 24 }, (_, index) => <option key={index} value={index}>{hourLabel(index)}</option>)}</select></label>
      </section>
      {error && <p role="alert" className={styles.error}>{error} <button onClick={() => setRefresh(value => value + 1)}>Retry</button></p>}
      {!error && fallbackNotice && (
        <p role="status" className={styles.error}>
          {fallbackNotice}{' '}
          <button onClick={() => { setFallbackNotice(''); setMode('historical'); }}>Switch to Typical Hours</button>
        </p>
      )}
      <div className={styles.grid}>
        <section className={styles.card}><h2>Trip map</h2><p>Mumbai corridor origin and destination zones</p>
          <TrafficLeafletMap
            origin={start}
            choices={choices}
            destination={destination}
            route={live?.route?.geometry.coordinates}
            onSelectDestination={setDestination}
          />
          <p>{live?.route ? 'Selected trip follows the live road route.' : 'Lines connect the selected areas.'}</p>
          <div className={styles.legend}><span>Selected trip</span><span>Other destinations</span></div>
        </section>
        <div className={styles.results}>
          <section className={styles.card}><h2>Compare destinations</h2>
            <p>{start ? `From ${label(start)} · ${mode === 'live' && live ? 'Current traffic' : `${weekday} ${hourLabel(hour)} IST`}` : 'Loading supported zones…'}</p>
            {!(mode === 'live' && live ? live : analytics) && !error && <p role="status">Loading travel times…</p>}
            {rows.map(row => <button className={styles.comparison} type="button" key={row.id}
              aria-pressed={row.id === destination} onClick={() => setDestination(row.id)}>
              <strong>{zones.find(zone => zone.id === row.id)?.name}</strong>
              <small>Zone {row.id}</small><b>{mode === 'live' && row.eta_minutes === null ? (row.status === 'no_route' ? 'No route' : 'Unavailable') : etaLabel(row.eta_minutes)}</b>
            </button>)}
          </section>
          {mode === 'live' && !fallbackNotice ? <section className={styles.card}>
            <h2>Current road trip</h2>
            <p>{selectedZone?.name || 'Choose a destination'}</p>
            {live && <>
              <p className={styles.readout}>{live.route
                ? `${etaLabel(live.route.eta_minutes)} · ${(live.route.distance / 1000).toFixed(1)} km`
                : 'Road geometry unavailable for this trip.'}</p>
              <p>{live.source === 'Mapbox driving traffic' ? 'Live road traffic' : live.source} · Checked {new Date(live.checked_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</p>
            </>}
            <button className={styles.refresh} onClick={() => setRefresh(value => value + 1)}>Refresh traffic</button>
          </section> : <section className={styles.card}><h2>Travel time by hour</h2>
            <p>{selectedZone ? `${label(selectedZone)} · ${weekday}s · ${values.filter(value => value !== null).length} hourly records` : 'Select a trip to view the hourly profile.'}</p>
            {analytics && <>
              <div className={styles.chart} aria-label="Hourly travel-time estimates">
                <div className={styles.axis}>{[ceiling, ceiling * 2 / 3, ceiling / 3, 0].map(value => <span key={value}>{value}</span>)}</div>
                <div className={styles.plot}>{values.map((value, slot) => <button key={slot}
                  aria-label={hourLabel(slot) + ' IST · ' + etaLabel(value)} aria-pressed={slot === hour}
                  title={hourLabel(slot) + ' · ' + etaLabel(value)} onClick={() => setHour(slot)}>
                  {value !== null && <span style={{ height: `${value / ceiling * 100}%` }} />}
                </button>)}</div>
              </div>
              <div className={styles.timeAxis}><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span></div>
              <p className={styles.readout}>{hourLabel(hour)} IST · {etaLabel(values[hour])}</p>
            </>}
          </section>}
        </div>
      </div>
      {mode === 'historical' ? <footer className={styles.footer}>Mumbai Corridor Travel Times · Historical road averages.<br />
        Estimates reflect the selected direction, day type and departure hour.</footer> : <footer className={styles.footer}>Live route and travel times refresh automatically every minute while open.</footer>}
    </div>
  </div>;
}
