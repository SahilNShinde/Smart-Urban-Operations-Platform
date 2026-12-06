'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Activity, Ambulance, ArrowUpRight, Hospital as HospitalIcon, Radio, Route, Waves } from 'lucide-react';
import { AmbulanceRouteMap, type RoadRoute } from './emergency-routes/AmbulanceRouteMap';
import { acceptReservation, checkinReservation, createEmergency, createReservation, fetchHospitalSnapshot, formatHoldExpiry, rankHospitals, WS_BASE_URL, type DashboardSnapshot, type RankedHospital } from '@/lib/hospitalApi';
import { fetchSimulationState, runSimulationScenario, SIMULATION_WS_URL, type SimulationSnapshot } from '@/lib/simulationApi';
import styles from './page.module.css';

const pickup = { latitude: 19.2045, longitude: 72.8376 };
const unitId = 'AMB-KW-DEMO';
const network = ['HOSP-001', 'HOSP-002', 'HOSP-003'];
const inNetwork = (id: string) => network.includes(id);
const minute = (n: number | undefined | null) => n == null ? '—' : Math.ceil(n) + ' min';
const clock = (n: Date) => n.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });

export default function Home() {
  const [data, setData] = useState<DashboardSnapshot>();
  const [ranking, setRanking] = useState<RankedHospital[]>([]);
  const [road, setRoad] = useState<RoadRoute | null>(null);
  const [rain, setRain] = useState<SimulationSnapshot>();
  const [updated, setUpdated] = useState<Date>();
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useRef<() => Promise<void>>(async () => {});
  const lock = useRef(false);

  useEffect(() => {
    let alive = true;
    let pending: Promise<void> | undefined;
    let queued = false;
    function sync(): Promise<void> {
      if (pending) { queued = true; return pending; }
      pending = (async () => {
        do {
          queued = false;
          try {
            const snapshot = await fetchHospitalSnapshot();
            const result = await rankHospitals({ ...pickup, required_specialization: 'Trauma', requires_icu: false, limit: 50 });
            if (alive) {
              setData(snapshot); setRanking(result.ranked_hospitals.filter(h => inNetwork(h.hospital_id)));
              setUpdated(new Date()); setError('');
            }
          } catch { if (alive) setError('Decision feed unavailable. Waiting to reconnect.'); }
        } while (alive && queued);
      })().finally(() => { pending = undefined; });
      return pending;
    }
    async function weather() {
      try {
        const state = await fetchSimulationState();
        if (alive) setRain(state);
      } catch { if (alive) setRain(undefined); }
    }
    refresh.current = sync;
    void sync(); void weather();
    const timer = setInterval(() => { void sync(); void weather(); }, 15000);
    const ws = new WebSocket(WS_BASE_URL + '/ws/hospitals');
    ws.onmessage = () => { if (alive) void sync(); };
    const rainSocket = new WebSocket(SIMULATION_WS_URL);
    rainSocket.onmessage = () => { if (alive) void weather(); };
    return () => { alive = false; clearInterval(timer); ws.close(); rainSocket.close(); };
  }, []);

  const incident = data?.emergencies.find(e => e.ambulance_id === unitId);
  const unit = data?.ambulances.find(a => a.ambulance_id === unitId);
  const booking = data?.reservations.find(r => r.request_id === incident?.request_id && ['PENDING','CONFIRMED','COMPLETED'].includes(r.status));
  const best = ranking[0];
  const hospitals = (data?.hospitals ?? []).filter(h => inNetwork(h.hospital_id));
  const target = hospitals.find(h => h.hospital_id === (booking?.hospital_id ?? best?.hospital_id));
  const active = incident && !['COMPLETED','CANCELLED'].includes(incident.status);
  const action = !active ? 'Start situation' : !booking ? 'Request recommended bed' : booking.status === 'PENDING' ? 'Confirm demo admission' : 'Check in patient';
  async function simulateRain(rate: number) {
    const state = await runSimulationScenario({study_area: 'kandivali', rain_intensity_mmh: rate, duration_hours: 1, custom_total_mm: null, previous_24h_mm: 0});
    setRain(state);
  }
  async function advance() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setActionError('');
    try {
      if (!active) { await createEmergency({ ambulance_id: unitId, patient_latitude: pickup.latitude, patient_longitude: pickup.longitude, severity: 'Critical', required_specialization: 'Trauma', requires_icu: false, patient_notes: 'Demo · Kandivali West road incident' });
        if (data?.overview.demo_mode) await simulateRain(4);
      }
      else if (!booking && best) await createReservation({ request_id: incident.request_id, hospital_id: best.hospital_id });
      else if (booking?.status === 'PENDING') await acceptReservation(booking.reservation_id);
      else if (booking?.status === 'CONFIRMED') await checkinReservation(booking.reservation_id);
    } catch (e) { setActionError(e instanceof Error ? e.message : 'Action failed.'); }
    finally { await refresh.current(); lock.current = false; setBusy(false); }
  }
  const assigned = booking && booking.status !== 'COMPLETED';
  const phase = incident?.status.replaceAll('_', ' ').toLowerCase() ?? 'Awaiting dispatch';
  const localRain = rain?.scenario.study_area === 'kandivali' ? rain.scenario : undefined;
  const chosen = ranking.find(h => h.hospital_id === target?.hospital_id);
  return <div data-overview className={styles.board}>
    <header className={styles.bar}><strong>Smart Urban Operation</strong><span>{data?.overview.demo_mode ? 'DEMO FEED' : 'OPERATIONS'}</span>{updated ? clock(updated) + ' IST' : 'Connecting…'}</header>
    <header className={styles.hero}><h1>{active ? 'Kandivali West emergency' : 'Mumbai operations overview'}</h1><small>{phase}</small></header>
    <div className={styles.summary}>{[
      ['Traffic',minute(road?.eta_minutes ?? chosen?.eta_minutes),road ? 'Mapbox driving traffic' : chosen?.eta_source ?? 'Awaiting estimate'],
      ['Rainfall',localRain ? localRain.rain_intensity_mmh+' mm/h' : '—',localRain ? localRain.rainfall_risk+' · Kandivali simulation' : 'Awaiting Kandivali scenario'],
      ['Ambulance',unit?.status.replaceAll('_',' ') ?? 'Standby',unit?.call_sign ?? 'Kandivali West pickup'],
      ['Hospital network',data ? hospitals.reduce((sum,h)=>sum+h.available_emergency_beds,0)+' ER beds' : '—',hospitals.length+' hospitals reporting']
    ].map(([label,value,note])=><section key={label}><small>{label}</small><strong>{value}</strong><p>{note}</p></section>)}</div>
    {error && <p role="alert">{error}</p>}
    <div className={styles.grid}><section className={styles.mapCard}><small><Route size={16}/> WESTERN SUBURBS</small><h2>Western suburbs map</h2>
      <AmbulanceRouteMap origin={assigned && unit ? unit : pickup} originLabel={assigned ? 'Ambulance position' : 'Kandivali West pickup'} facilities={hospitals} destination={target} hospitalName={target?.name} onRoute={setRoad}/>
    </section><div className={styles.side}><section className={styles.decision}><small><Activity size={16}/> SITUATION CONTROL</small>
      <p>{!incident ? 'Scenario ready · Kandivali West collision' : booking ? 'Receiving hospital' : 'Recommended hospital'}</p><h2>{target?.name ?? (updated ? 'No eligible hospital' : 'Evaluating hospitals…')}</h2>
      <div className={styles.metric}>{minute(assigned ? unit?.eta_minutes ?? road?.eta_minutes ?? booking.eta_minutes : road?.eta_minutes ?? best?.eta_minutes)}</div>
      <p>{booking?.status === 'COMPLETED' ? 'Case completed' : 'Estimated travel time'}</p>
      <p>{booking ? 'Bed ' + booking.status.toLowerCase() + (booking.bed_code ? ' · ' + booking.bed_code : '') : 'Eligible trauma hospitals ranked by travel time (60%) and capacity (40%).'}</p>
      {assigned && <p>Hold until {formatHoldExpiry(booking.expires_at)}</p>}
      <button disabled={busy || !updated || !!error || (!!active && !booking && !best)} onClick={advance}>{busy ? 'Updating…' : action} <ArrowUpRight size={16}/></button>
      {active && data?.overview.demo_mode && <button disabled={busy} onClick={async()=>{setBusy(true);try{await simulateRain(localRain?.rainfall_risk === 'High risk' ? 9 : 22);}catch{setActionError('Rainfall scenario update failed.');}finally{setBusy(false);}}}>Simulate {localRain?.rainfall_risk === 'High risk' ? 'easing' : 'heavy'} rain</button>}
      {actionError && <p role="alert">{actionError}</p>}</section>    <section className={styles.updates}><small><Radio size={16}/> MODEL UPDATES</small><div className={styles.feeds}>
      {[[Route,'Traffic',best?.eta_source ?? 'Awaiting route estimate','/traffic'],[Ambulance,'Ambulance',unit ? unitId + ' · ' + phase : 'Pickup staged · Kandivali West','/emergency-routes'],[HospitalIcon,'Hospitals',updated ? ranking.length + ' eligible · ' + hospitals.length + ' in network' : 'Awaiting inventory','/hospitals'],[Waves,'Rainfall scenario',localRain?.rainfall_risk ?? 'Awaiting Kandivali scenario','/simulation']].map(([Icon,label,value,href])=>{const Symbol = Icon as typeof Route;return <Link key={String(label)} href={String(href)}><Symbol size={20}/><strong>{String(label)}</strong><span>{String(value)}</span><ArrowUpRight size={14}/></Link>;})}
    </div></section></div></div>
    <section className={styles.panel}><small><HospitalIcon size={16}/> HOSPITAL NETWORK</small><h2>Destination comparison</h2>
      <div className={styles.cards}>{[...hospitals].sort((a,b) => (ranking.find(h=>h.hospital_id===a.hospital_id)?.rank ?? 99)-(ranking.find(h=>h.hospital_id===b.hospital_id)?.rank ?? 99)).map(h => {
        const r = ranking.find(x=>x.hospital_id===h.hospital_id);
        return <article key={h.hospital_id} className={h.hospital_id===target?.hospital_id ? styles.selected : ''}><small>{h.hospital_id===target?.hospital_id ? booking ? 'RECEIVING' : 'RECOMMENDED' : r ? 'ALTERNATE' : 'UNAVAILABLE'}</small><h3>{h.name}</h3><b>{minute(r?.eta_minutes)}</b> · {h.available_emergency_beds} ER beds<p>{r ? r.eta_source + ' · ' + r.suitability_score + '/100' : 'Outside current eligible ranking'}</p></article>;
      })}</div></section>

  </div>;
}
