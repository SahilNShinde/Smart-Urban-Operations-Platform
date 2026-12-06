'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  createEmergency, createReservation, fetchHospitalSnapshot, fetchNearestHospitals, formatHoldExpiry,
  rankHospitals, checkinReservation, WS_BASE_URL, type DashboardSnapshot, type HospitalRankingResponse, type SeverityLevel,
} from '@/lib/hospitalApi';
import { fetchHospitalFloodImpact, type HospitalFloodImpactItem } from '@/lib/floodApi';
import { AmbulanceLocationSharing } from './AmbulanceLocationSharing';
import { AmbulanceRouteMap, type RoadRoute } from './AmbulanceRouteMap';
import styles from './routes.module.css';

const pickup = { latitude: 19.237581, longitude: 72.839492 };
const preview = { ...pickup, required_specialization: 'General Emergency', requires_icu: false };

function friendlyEtaSource(src?: string | null): string {
  if (!src) return 'Awaiting route';
  if (src === 'Mapbox driving traffic' || src === 'Mapbox Directions') return 'Live road traffic';
  if (src === '2019 historical car traffic') return 'Typical road traffic';
  if (src === 'Distance-based estimate') return 'Estimated drive time';
  return src;
}

export default function EmergencyRoutesPage() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [requestId, setRequestId] = useState('');
  const [ranking, setRanking] = useState<HospitalRankingResponse | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);

  const demoMode = snapshot?.overview.demo_mode === true;
  const [choice, setChoice] = useState('');
  const [routeRevision, setRouteRevision] = useState(0);
  const [roadRoute, setRoadRoute] = useState<RoadRoute | null>(null);
  const [pickupOpen, setPickupOpen] = useState(false);
  const [ambulanceInput, setAmbulanceInput] = useState('');
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');
  const [gpsStatus, setGpsStatus] = useState('');
  const [floodByHospital, setFloodByHospital] = useState<Record<string, HospitalFloodImpactItem>>({});

  const syncFromSnapshot = useCallback((next: DashboardSnapshot) => {
    setSnapshot(next);
    const isDemo = next.overview.demo_mode === true;
    const stored = typeof window !== 'undefined' ? sessionStorage.getItem('care-incident') || '' : '';
    if (stored && !next.emergencies.some(e => e.request_id === stored)) {
      sessionStorage.removeItem('care-incident');
      setRequestId('');
      setRanking(null);
    } else if (stored) {
      setRequestId(prev => prev || stored);
    }
    if (isDemo) {
      setAmbulanceInput(prev => prev || 'AMB-104');
      setLatInput(prev => prev || String(pickup.latitude));
      setLngInput(prev => prev || String(pickup.longitude));
    } else if (!stored) {
      setPickupOpen(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | null = null;
    void fetchHospitalFloodImpact()
      .then(impact => {
        if (!active) return;
        const map: Record<string, HospitalFloodImpactItem> = {};
        for (const item of impact.hospitals) map[item.hospital_id] = item;
        setFloodByHospital(map);
      })
      .catch(() => {});

    void fetchHospitalSnapshot().then(data => {
      if (active) syncFromSnapshot(data);
    }).catch(() => { /* WebSocket reconnect will populate once backend is reachable. */ });
    function connect() {
      if (!active) return;
      socket = new WebSocket(WS_BASE_URL + '/ws/hospitals');
      socket.onopen = () => {
        if (!active) {
          socket?.close();
          return;
        }
        setConnected(true);
      };
      socket.onmessage = event => {
        if (!active) return;
        try {
          const next = JSON.parse(event.data).data?.snapshot as DashboardSnapshot | undefined;
          if (next) {
            syncFromSnapshot(next);
            setConnected(true);
          }
        } catch {
          // ignore malformed frames
        }
      };
      socket.onerror = () => {
        if (active) setConnected(false);
      };
      socket.onclose = () => {
        if (active) {
          setConnected(false);
          timer = setTimeout(connect, 3000);
        }
      };
    }
    const initTimer = setTimeout(connect, 50);
    return () => {
      active = false;
      clearTimeout(initTimer);
      clearTimeout(timer);
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.close();
      }
    };
  }, [syncFromSnapshot]);

  useEffect(() => {
    let active = true;
    {
      if (!requestId && !demoMode) return;
      const query = requestId ? fetchNearestHospitals(requestId) : rankHospitals(preview);
      query.then(result => {
        if (active) setRanking(result);
      }).catch(err => {
        if (active) { setRanking(null); setError(err.message); }
      });
    }
    return () => { active = false; };
  }, [requestId, snapshot, revision, demoMode]);

  function selectIncident(id: string) {
    setRanking(null);
    setError('');
    setRequestId(id);
    setChoice('');
    setRoadRoute(null);
    sessionStorage.setItem('care-incident', id);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const incident = await createEmergency({
        ambulance_id: ambulanceInput.trim(),
        patient_latitude: Number(latInput),
        patient_longitude: Number(lngInput),
        required_specialization: String(data.get('capability')).trim(),
        severity: data.get('severity') as SeverityLevel,
        requires_icu: data.has('icu'),
      });
      setPickupOpen(false);
      selectIncident(incident.request_id);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  function fillPickupFromGps() {
    if (!navigator.geolocation) {
      setGpsStatus('Location sharing requires browser permission.');
      return;
    }
    setGpsStatus('Reading device GPS…');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLatInput(coords.latitude.toFixed(6));
        setLngInput(coords.longitude.toFixed(6));
        setGpsStatus('Pickup coordinates filled from GPS.');
      },
      err => setGpsStatus(err.code === 1 ? 'Location permission denied.' : err.message),
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  }


  const incident = snapshot?.emergencies.find(e => e.request_id === requestId);
  const unit = snapshot?.ambulances.find(a => a.ambulance_id === (incident?.ambulance_id || (demoMode ? 'AMB-104' : undefined)));
  const reservations = (snapshot?.reservations || []).filter(r => r.request_id === requestId)
    .sort((a,b) => b.created_at.localeCompare(a.created_at));
  const hold = reservations.find(r => ['PENDING','CONFIRMED','COMPLETED'].includes(r.status));
  const rows = ranking?.ranked_hospitals || [];
  const selected = rows.find(h => h.hospital_id === (hold?.hospital_id || choice)) || (!hold ? rows[0] : undefined);
  const name = hold?.hospital_name || selected?.name;
  const origin = hold?.status === 'CONFIRMED' && unit
    ? { latitude: unit.latitude, longitude: unit.longitude }
    : incident
      ? { latitude: incident.patient_latitude, longitude: incident.patient_longitude }
      : demoMode ? pickup : undefined;
  const destination = hold ? snapshot?.hospitals.find(h => h.hospital_id === hold.hospital_id) : selected;
  const roadMinutes = roadRoute?.eta_minutes;
  const eta = hold?.status === 'COMPLETED' ? 0 : hold?.status === 'CONFIRMED'
    ? unit?.eta_minutes ?? hold.eta_minutes : hold?.eta_minutes ?? roadMinutes ?? selected?.eta_minutes;
  const location = incident
    ? (incident.patient_latitude === pickup.latitude && incident.patient_longitude === pickup.longitude
      ? 'Link Road, Borivali West, Mumbai' : [incident.patient_latitude, incident.patient_longitude].join(', '))
    : demoMode ? 'Link Road, Borivali West, Mumbai' : 'Enter patient pickup';
  const status = hold?.status || reservations[0]?.status;
  const stage = { PENDING: 'Awaiting hospital acceptance', CONFIRMED: 'Bed confirmed',
    COMPLETED: 'Handover complete', CANCELLED: 'Reservation cancelled', EXPIRED: 'Reservation expired',
    REJECTED: 'Hospital declined' };
  async function act() {
    setBusy(true);
    setError('');
    try {
      if (hold?.status === 'CONFIRMED') {
        await checkinReservation(hold.reservation_id);
      } else if (!hold && selected) {
        let id = requestId;
        if (!id && demoMode) {
          const created = await createEmergency({ ambulance_id: 'AMB-104', patient_latitude: pickup.latitude,
            patient_longitude: pickup.longitude, severity: 'High', required_specialization: preview.required_specialization,
            requires_icu: false });
          id = created.request_id;
          selectIncident(id);
          setChoice(selected.hospital_id);
        }
        if (!id) return;
        await createReservation({
          request_id: id, hospital_id: selected.hospital_id, expected_route_eta_minutes: roadMinutes,
        });
      }
      setSnapshot(await fetchHospitalSnapshot());
    } catch (err) {
      setError((err as Error).message);
      setRouteRevision(n => n + 1);
    }
    finally { setBusy(false); setRevision(n => n + 1); }
  }

  return <div data-ambulance-care className={styles.page}>
    <div className={styles.bar}><Link href="/">Urban Operations</Link><span>/　 Ambulance care</span><small>Mumbai　 ·　 Ambulance dispatch</small></div>
    <div className={styles.content}>
      <h1>Find a hospital bed</h1><p className={styles.intro}>Choose a hospital near the patient and coordinate the ambulance handover.</p>
      <details className={styles.pickup} open={pickupOpen} onToggle={e => setPickupOpen(e.currentTarget.open)}><summary><span><small>PATIENT PICKUP</small><strong>{location}</strong></span><span>Bed needed　 {incident?.requires_icu ? 'ICU' : incident?.required_specialization || 'General Emergency'}</span></summary>
        <label>Review incident <select value={requestId} onChange={e => selectIncident(e.target.value)}>
          <option value="">{demoMode ? "New Borivali pickup" : "Choose or create an incident"}</option>{snapshot?.emergencies.map(e => <option key={e.request_id} value={e.request_id}>{e.request_id} · {e.ambulance_id}</option>)}
        </select></label>
      <form onSubmit={submit} className={styles.form}>
        <label>Ambulance ID<input name="ambulance" value={ambulanceInput} onChange={e => setAmbulanceInput(e.target.value)} placeholder="e.g. AMB-201" required minLength={2} maxLength={32} /></label>
        <label>Incident latitude<input type="number" step="any" min="-90" max="90" name="latitude" value={latInput} onChange={e => setLatInput(e.target.value)} placeholder="19.1136" required /></label>
        <label>Incident longitude<input type="number" step="any" min="-180" max="180" name="longitude" value={lngInput} onChange={e => setLngInput(e.target.value)} placeholder="72.8492" required /></label>
        <button type="button" className={styles.gpsFillBtn} onClick={fillPickupFromGps}>Use current GPS</button>
        <label>Required capability<input name="capability" defaultValue="General Emergency" required maxLength={80} /></label>
        <label>Severity<select name="severity" defaultValue="High"><option>Moderate</option><option>High</option><option>Critical</option></select></label>
        <label><span><input type="checkbox" name="icu" /> ICU required</span></label>
        <button disabled={busy || !snapshot}>Create incident</button>
      </form>
      {gpsStatus && <p role="status">{gpsStatus}</p>}
      </details>
      <section className={styles.route}><div><h2>Route conditions <small>{hold?.status === 'CONFIRMED' ? 'Ambulance live location → selected hospital' : 'Patient pickup → selected hospital'}</small></h2>
        <AmbulanceRouteMap key={routeRevision} origin={origin} originLabel={hold?.status === 'CONFIRMED' ? 'Ambulance live location' : 'Patient pickup'} destination={destination} hospitalName={name} onRoute={setRoadRoute} />
      </div>
        <aside><h2>Ambulance tracking</h2><b>{connected ? (snapshot?.overview.demo_mode ? 'Sample live tracking active' : 'Live dispatch active') : 'Dispatch feed disconnected'}</b>
          <p>{unit?.ambulance_id || (demoMode ? 'AMB-104' : 'No assigned ambulance')}　·　{unit?.status.replaceAll('_',' ').toLowerCase() || 'Waiting for location'}</p>
          <p>Last update　{unit ? new Date(unit.updated_at).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata'}) + ' IST' : '—'}</p>
          {hold?.status === 'CONFIRMED' && unit?.status === 'EN_ROUTE' && (
            <AmbulanceLocationSharing key={requestId} ambulanceId={hold.ambulance_id} requestId={requestId} />
          )}
          <hr/><strong>{hold ? "Current route preview" : "Pickup → hospital"}</strong>
          {roadRoute && <p>{roadMinutes} min · {(roadRoute.distance / 1000).toFixed(1)} km by road<br/>Live road traffic</p>}
          {destination && floodByHospital[destination.hospital_id]?.nearest_zone && (
            <p>
              Flood corridor ({floodByHospital[destination.hospital_id].nearest_zone}):{' '}
              <strong>
                {floodByHospital[destination.hospital_id].flood_risk_label ||
                  floodByHospital[destination.hospital_id].flood_risk_level}
              </strong>{' '}
              · <Link href="/flood-weather">Flood Watch →</Link>
            </p>
          )}
        </aside></section>
      <div className={styles.grid}><section className={styles.list}><h2>Hospitals with vacant beds</h2>
        <p>{ranking ? rows.length + ' matches　·　Ranked by ETA and available capacity' : requestId || demoMode ? 'Loading hospital availability…' : 'Create or select an incident to rank hospitals.'}</p>
        {ranking && !rows.length && <p role="status">No eligible hospital. Contact dispatch for alternatives.</p>}
        {rows.map(h => { const on = selected?.hospital_id === h.hospital_id; return <button type="button" aria-pressed={on} disabled={!!hold || busy} key={h.hospital_id} onClick={() => { if (!on) { setRoadRoute(null); setChoice(h.hospital_id); } }} className={on ? styles.selected : styles.row}>
          <span className={styles.radio} style={{backgroundImage:'url(/ambulance-care/'+(on?'705ab':'efac9')+'.svg)'}}>{on && <Image src="/ambulance-care/222e3.svg" alt="" width={12} height={12} />}</span>
          <span><strong>{h.name}</strong><small>{h.distance_km} km from pickup</small></span>
          <span className={styles.beds}><b>{h.available_emergency_beds} ER beds</b><small>{h.eta_minutes} min drive</small></span>
        </button>; })}
        <footer>Availability is confirmed by the receiving hospital.<small>A vacant bed alone does not confirm admission.</small></footer>
      </section><div className={styles.right}><section className={styles.eta}><small>EXPECTED HOSPITAL ARRIVAL</small><h3>{eta == null ? '—' : eta + ' min'}</h3>
        <p>{hold?.status === 'CONFIRMED' ? 'Ambulance → hospital' : 'From pickup'}　·　{name || 'Choose a hospital'}</p><hr/><div className={styles.split}><span>Travel basis<strong>{hold ? 'Ambulance trip estimate' : roadRoute ? 'Live road route' : friendlyEtaSource(selected?.eta_source)}</strong></span><span>{hold?.status === 'CONFIRMED' ? 'Remaining travel time' : 'Pickup → hospital'}<strong>{eta == null ? '—' : eta + ' min'}</strong></span></div>
      </section><section className={styles.admit}><h2>Admission coordination</h2><h4>{status ? stage[status] : 'Ready to request'}</h4>
        <p>{hold?.status === 'CONFIRMED' ? <>Reserved bed {hold.bed_code} · Hold until <time dateTime={hold.expires_at}>{formatHoldExpiry(hold.expires_at)}</time></> : hold?.status === 'PENDING' ? 'The receiving hospital is reviewing the request.' : hold?.status === 'COMPLETED' ? 'The hospital has checked in the patient.' : 'Send the selected hospital your bed request and pickup details.'}</p>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy || !snapshot || (hold ? hold.status !== 'CONFIRMED' : !selected)} onClick={act}>{busy ? 'Updating…' : hold?.status === 'CONFIRMED' ? 'Check in at hospital' : hold?.status === 'PENDING' ? 'Request sent' : hold?.status === 'COMPLETED' ? 'Checked in' : 'Request admission　→'}</button>
        {hold?.status === 'PENDING' && <Link href="/hospitals">Open hospital operator dashboard →</Link>}
      </section></div></div>
      <p className={styles.note}>Travel estimates exclude patient loading and hospital handover time.</p>
    </div></div>;
}
