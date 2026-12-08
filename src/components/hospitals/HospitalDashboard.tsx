'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Activity,
  Ambulance,
  BedDouble,
  Building2,
  CheckCircle2,
  Clock,
  HeartPulse,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Siren,
  Sparkles,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { useKandivaliDemoRun } from '@/lib/kandivaliDemoStore';
import { getReplayTrip, kandivaliReplay, kandivaliScenario, replayDestination } from '@/lib/kandivaliScenario';
import {
  fetchHospitalFloodImpact,
  type HospitalFloodImpactItem,
} from '@/lib/floodApi';
import {
  acceptReservation,
  cancelReservation,
  checkinReservation,
  fetchHospitalSnapshot,
  formatHoldExpiry,
  registerHospital,
  rejectReservation,
  triggerDemoTick,
  updateHospitalBeds,
  WS_BASE_URL,
  type DashboardSnapshot,
  type Hospital,
  type HospitalBedUpdatePayload,
  type HospitalRegisterPayload,
  type ReadinessStatus,
  type Reservation,
} from '@/lib/hospitalApi';
import { EditBedsModal, RegisterHospitalModal } from './HospitalModals';
import styles from './HospitalDashboard.module.css';

const HospitalMap = dynamic(
  () => import('./HospitalMap').then((mod) => mod.HospitalMap),
  {
    ssr: false,
    loading: () => (
      <div
        style={{
          height: 460,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-secondary)',
          border: '1px solid var(--border-color)',
          borderRadius: 12,
        }}
      >
        Loading Mumbai Hospital Map...
      </div>
    ),
  }
);

function readinessVariant(status: ReadinessStatus) {
  if (status === 'Ready') return 'green';
  if (status === 'Limited') return 'yellow';
  if (status === 'Critical') return 'orange';
  return 'red';
}

function reservationVariant(status: Reservation['status']) {
  if (status === 'CONFIRMED' || status === 'COMPLETED') return 'green';
  if (status === 'PENDING') return 'yellow';
  if (status === 'EXPIRED') return 'orange';
  return 'red';
}

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.floor((new Date(expiresAtIso).getTime() - nowMs) / 1000);
  if (diffSec <= 0) return 'Expiring...';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

export function HospitalDashboard() {
  const { run: demoRun, clockOffsetMs } = useKandivaliDemoRun();
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [toast, setToast] = useState<{
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  // Filters & Selection
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Active' | 'Inactive'>('ALL');
  const [readinessFilter, setReadinessFilter] = useState<string>('ALL');
  const [selectedHospitalId, setSelectedHospitalId] = useState<string | null>(null);

  // Modals & Map Picker
  const [registerOpen, setRegisterOpen] = useState(false);
  const [editingHospital, setEditingHospital] = useState<Hospital | null>(null);
  const [pickTarget, setPickTarget] = useState<'register' | null>(null);
  const [registerPickedCoords, setRegisterPickedCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);

  // Countdown clock tick for reservation expiry timers
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [floodByHospital, setFloodByHospital] = useState<
    Record<string, HospitalFloodImpactItem>
  >({});
  const wsRef = useRef<WebSocket | null>(null);

  const showToast = useCallback((kind: 'info' | 'success' | 'error', text: string) => {
    setToast({ kind, text });
  }, []);

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await fetchHospitalSnapshot();
      setSnapshot(data);
      setBackendError(null);
      setLoading(false);
    } catch (err) {
      setBackendError(
        err instanceof Error
          ? err.message
          : 'Unable to load live hospital updates.'
      );
      setLoading(false);
    }
  }, []);

  // Live update connection with auto-reconnect
  useEffect(() => {
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    void fetchHospitalFloodImpact()
      .then((impact) => {
        if (disposed) return;
        const nextMap: Record<string, HospitalFloodImpactItem> = {};
        for (const item of impact.hospitals) {
          nextMap[item.hospital_id] = item;
        }
        setFloodByHospital(nextMap);
      })
      .catch(() => {});

    void fetchHospitalSnapshot()
      .then((data) => {
        if (disposed) return;
        setSnapshot(data);
        setBackendError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (disposed) return;
        setBackendError(
          err instanceof Error
            ? err.message
            : 'Unable to load live hospital updates.'
        );
        setLoading(false);
      });

    function connectWs() {
      if (disposed) return;
      try {
        const ws = new WebSocket(`${WS_BASE_URL}/ws/hospitals`);
        wsRef.current = ws;

        ws.onopen = () => {
          if (disposed) {
            ws.close();
            return;
          }
          setWsConnected(true);
          setBackendError(null);
        };

        ws.onmessage = (evt) => {
          try {
            const payload = JSON.parse(evt.data);
            if (payload?.data?.snapshot) {
              setSnapshot(payload.data.snapshot as DashboardSnapshot);
              setLoading(false);
            }
            if (payload?.event === 'reservation_confirmed' && payload?.data?.ambulance_notification) {
              showToast('success', payload.data.ambulance_notification.message);
            } else if (payload?.event === 'reservation_expired') {
              showToast('info', 'Expired reservation automatically released back to hospital pool.');
            }
          } catch {
            // ignore malformed frames
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (!disposed) {
            reconnectTimer = setTimeout(connectWs, 3000);
          }
        };

        ws.onerror = () => {
          setWsConnected(false);
        };
      } catch {
        setWsConnected(false);
      }
    }

    const initialConnectTimer = setTimeout(connectWs, 50);

    return () => {
      disposed = true;
      clearTimeout(initialConnectTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.close();
      }
    };
  }, [showToast]);

  // Drive reservation expiry and the local demo from the same wall clock.
  useEffect(() => {
    const syncClock = () => setNowMs(Date.now());
    const id = window.setInterval(syncClock, 1_000);
    document.addEventListener('visibilitychange', syncClock);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', syncClock);
    };
  }, []);

  const filteredHospitals = useMemo(() => {
    if (!snapshot) return [];
    const term = searchTerm.trim().toLowerCase();
    return snapshot.hospitals.filter((h) => {
      if (statusFilter !== 'ALL' && h.emergency_status !== statusFilter) return false;
      if (readinessFilter !== 'ALL' && h.readiness_status !== readinessFilter) return false;
      if (!term) return true;
      return (
        h.name.toLowerCase().includes(term) ||
        h.city.toLowerCase().includes(term) ||
        h.hospital_id.toLowerCase().includes(term) ||
        h.specializations.some((s) => s.toLowerCase().includes(term))
      );
    });
  }, [snapshot, searchTerm, statusFilter, readinessFilter]);

  const handleMapPick = (lat: number, lng: number) => {
    if (pickTarget === 'register') {
      setRegisterPickedCoords({ lat, lng });
      setRegisterOpen(true);
    }
    setPickTarget(null);
  };

  async function handleRegisterHospital(payload: HospitalRegisterPayload) {
    const created = await registerHospital(payload);
    showToast('success', `Registered ${created.name} (${created.hospital_id}).`);
    await loadSnapshot();
  }

  async function handleUpdateBeds(hospitalId: string, payload: HospitalBedUpdatePayload) {
    const updated = await updateHospitalBeds(hospitalId, payload);
    showToast(
      'success',
      `Updated ${updated.name}: ${updated.available_beds} general / ${updated.available_emergency_beds} ER / ${updated.available_icu_beds} ICU beds available.`
    );
    await loadSnapshot();
  }

  async function handleOperatorAccept(reservationId: string) {
    try {
      const conf = await acceptReservation(reservationId);
      showToast(
        'success',
        `CONFIRMED: ${conf.bed_code} reserved at ${conf.hospital_name} and dispatched to ${conf.ambulance_id}.`
      );
      await loadSnapshot();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not accept reservation');
    }
  }

  async function handleOperatorReject(reservationId: string) {
    try {
      await rejectReservation(reservationId, 'ER intake overloaded — reroute recommended');
      showToast('info', 'Reservation rejected. Emergency returned to SEARCHING pool.');
      await loadSnapshot();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to reject reservation');
    }
  }

  async function handleCancelReservation(reservationId: string) {
    try {
      await cancelReservation(reservationId, 'Cancelled by dispatcher');
      showToast('info', 'Reservation cancelled and bed automatically released.');
      await loadSnapshot();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to cancel reservation');
    }
  }

  async function handleCheckin(reservationId: string) {
    try {
      await checkinReservation(reservationId);
      showToast('success', 'Ambulance checked in. Reserved hold converted to occupied bed.');
      await loadSnapshot();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to check in ambulance');
    }
  }

  async function handleQuickDemoTick() {
    try {
      await triggerDemoTick();
      await loadSnapshot();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Sample update failed');
    }
  }

  const overview = snapshot?.overview;
  const demoTrip = demoRun ? getReplayTrip(demoRun, nowMs + clockOffsetMs) : null;

  return (
    <div data-hospital-command className={styles.container}>
      <div className={styles.topBar}>
        <div className={styles.brandCrumb}>
          <Link href="/" className={styles.brandStrong}>Hospital Network</Link>
          {overview?.demo_mode && (
            <span
              className={styles.demoBanner}
              title={overview.demo_reason || 'Sample hospital data active'}
            >
              <Sparkles size={12} /> Sample Mode
            </span>
          )}
          <span
            className={`${styles.wsPill} ${wsConnected ? styles.wsOnline : styles.wsOffline}`}
          >
            {wsConnected ? <Wifi size={12} /> : <WifiOff size={12} />}
            {wsConnected ? 'Live Updates Active' : 'Reconnecting…'}
          </span>
        </div>

        <div className={styles.topActions}>
          {overview?.demo_mode && (
            <button type="button" className={styles.heroBtnGhost} onClick={handleQuickDemoTick}>
              <Activity size={14} /> Update Sample Data
            </button>
          )}
          <button type="button" className={styles.heroBtnGhost} onClick={loadSnapshot}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            type="button"
            className={styles.heroBtnPrimary}
            onClick={() => setRegisterOpen(true)}
          >
            <Plus size={15} /> Register Hospital
          </button>
        </div>
      </div>

      {/* Page Title & Mint Corridor Strip */}
      <div className={styles.headingBlock}>
        <h1 className={styles.pageTitle}>Find &amp; manage hospital beds</h1>
        <p className={styles.subtitle}>
          Monitor real-time capacity across Mumbai, coordinate ambulance handovers, and confirm emergency bed reservations.
        </p>
      </div>

      {demoTrip && (
        <section id="kandivali-demo-alert" aria-label="Kandivali West demo emergency" className={styles.demoAlert}>
          <Card
            title={`${kandivaliScenario.name} · Emergency alert`}
            action={<Badge variant="blue">Simulation</Badge>}
          >
            <p className={styles.demoAlertDetails}>
              <strong>{replayDestination.label}</strong> · Road collision · {kandivaliReplay.incidentId} · {kandivaliReplay.unit}
            </p>
            <dl className={styles.demoAlertStates}>
              <div>
                <dt>Hospital alert</dt>
                <dd><Badge>Acknowledged</Badge></dd>
              </div>
              <div>
                <dt>Patient arrival</dt>
                <dd role="status"><Badge variant={demoTrip.arrived ? 'green' : 'yellow'}>
                  {demoTrip.arrived ? 'Arrived · Checked in' : 'En route · Patient on board'}
                </Badge></dd>
                <dd>
                  {demoTrip.arrived
                    ? `Arrived at ${demoTrip.arrival} IST`
                    : <>{demoTrip.mode === 'fast' ? 'Fast demo' : 'ETA'} <span role="timer">{demoTrip.countdown}</span> · Expected at {demoTrip.arrival} IST</>}
                </dd>
              </div>
              <div>
                <dt>ER bed · {kandivaliReplay.bedCode}</dt>
                <dd role="status"><Badge variant={demoTrip.bedOccupied ? 'blue' : 'green'}>
                  {demoTrip.bedOccupied ? 'Occupied · Patient checked in' : 'Reserved for incoming patient'}
                </Badge></dd>
              </div>
            </dl>
          </Card>
        </section>
      )}

      <div className={styles.mintStrip}>
        <div>
          <div className={styles.mintLabel}>Active Corridor</div>
          <div className={styles.mintValue}>Bandra – Borivali, Mumbai</div>
        </div>
        <div className={styles.mintRight}>
          <div>
            <div className={styles.mintLabel}>Service Status</div>
            <div className={styles.mintValue}>
              {overview?.demo_mode
                ? 'Sample Mode'
                : overview
                  ? 'Live Hospital Network'
                  : 'Connecting...'}
            </div>
          </div>
          <div>
            <div className={styles.mintLabel}>Vacant Beds</div>
            <div className={styles.mintValue}>
              {overview ? `${overview.available_beds} general · ${overview.available_icu_beds} ICU` : '—'}
            </div>
          </div>
        </div>
      </div>

      {backendError && (
        <div className={`${styles.toast} ${styles.toastError}`}>
          <span>
            <strong>Connection Notice:</strong> {backendError} Please wait a moment and retry.
          </span>
          <button type="button" className={styles.secondaryBtn} onClick={loadSnapshot}>
            Retry
          </button>
        </div>
      )}

      {toast && (
        <div
          className={`${styles.toast} ${
            toast.kind === 'error'
              ? styles.toastError
              : toast.kind === 'success'
                ? styles.toastSuccess
                : styles.toastInfo
          }`}
        >
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* 8 Overview Cards */}
      <div className={styles.overviewGrid}>
        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Total Hospitals</div>
            <div className={styles.statValue}>{overview?.total_hospitals ?? '—'}</div>
          </div>
          <div className={styles.statIcon} style={{ background: '#dfeee1', color: '#09664f' }}>
            <Building2 size={20} />
          </div>
        </div>

        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Total Beds</div>
            <div className={styles.statValue}>{overview?.total_beds ?? '—'}</div>
          </div>
          <div className={styles.statIcon} style={{ background: '#eff4ee', color: '#41695b' }}>
            <BedDouble size={20} />
          </div>
        </div>

        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Occupied Beds</div>
            <div className={styles.statValue} style={{ color: '#c2410c' }}>
              {overview?.occupied_beds ?? '—'}
            </div>
          </div>
          <div className={styles.statIcon} style={{ background: '#ffedd5', color: '#c2410c' }}>
            <Activity size={20} />
          </div>
        </div>

        <div className={styles.statCardFeatured}>
          <div>
            <div className={styles.statLabel}>Available Beds</div>
            <div className={styles.statValue}>{overview?.available_beds ?? '—'}</div>
          </div>
          <div className={styles.statIcon} style={{ background: 'rgba(255,255,255,0.16)', color: '#bbf7d0' }}>
            <CheckCircle2 size={20} />
          </div>
        </div>

        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Available ICU Beds</div>
            <div className={styles.statValue} style={{ color: '#0369a1' }}>
              {overview?.available_icu_beds ?? '—'}
            </div>
          </div>
          <div className={styles.statIcon} style={{ background: '#e0f2fe', color: '#0369a1' }}>
            <HeartPulse size={20} />
          </div>
        </div>

        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Emergency Requests</div>
            <div className={styles.statValue} style={{ color: '#b91c1c' }}>
              {overview?.emergency_requests ?? '—'}
            </div>
          </div>
          <div className={styles.statIcon} style={{ background: '#fee2e2', color: '#b91c1c' }}>
            <Siren size={20} />
          </div>
        </div>

        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Incoming Ambulances</div>
            <div className={styles.statValue} style={{ color: '#6d28d9' }}>
              {overview?.incoming_ambulances ?? '—'}
            </div>
          </div>
          <div className={styles.statIcon} style={{ background: '#ede9fe', color: '#6d28d9' }}>
            <Ambulance size={20} />
          </div>
        </div>

        <div className={styles.statCard}>
          <div>
            <div className={styles.statLabel}>Pending Reservations</div>
            <div className={styles.statValue} style={{ color: '#b45309' }}>
              {overview?.pending_reservations ?? '—'}
            </div>
          </div>
          <div className={styles.statIcon} style={{ background: '#fef3c7', color: '#b45309' }}>
            <Clock size={20} />
          </div>
        </div>
      </div>

      {/* Interactive Hospital Map */}
      <Card title="Mumbai Hospital Location Map" className={styles.mapCard}>
        <HospitalMap
          hospitals={snapshot?.hospitals || []}
          emergencies={snapshot?.emergencies || []}
          ambulances={snapshot?.ambulances || []}
          rankedHospitals={[]}
          selectedHospitalId={selectedHospitalId}
          pickTarget={pickTarget}
          onSelectHospital={(h) => setSelectedHospitalId(h.hospital_id)}
          onPickCoords={handleMapPick}
        />
      </Card>

      {/* Reservation Operator Queue & Ambulance Confirmation Panel */}
      <div className={styles.twoCol}>
        <Card
          title="Emergency Room Reservation & Operator Approval"
          action={<Badge variant="yellow">{overview?.pending_reservations ?? 0} Pending</Badge>}
        >
          <div className={styles.warningNote}>
            <ShieldAlert size={14} style={{ display: 'inline', marginRight: 6 }} />
            <strong>Safety rule</strong>
            <p>A vacant bed requires operator approval. Approval locks the bed and notifies the ambulance team.
              Expired or cancelled holds are released automatically.</p>
          </div>

          <div className={styles.queueList}>
            {(!snapshot?.reservations || snapshot.reservations.length === 0) && (
              <div style={{ color: 'var(--text-secondary)', fontSize: '0.84rem' }}>
                No reservation requests yet. Incoming requests from ambulance dispatch appear here live.
              </div>
            )}
            {snapshot?.reservations.map((res) => (
              <div key={res.reservation_id} className={styles.resCard}>
                <div className={styles.resHeader}>
                  <div>
                    <strong style={{ fontSize: '0.86rem' }}>{res.hospital_name}</strong>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                      {res.reservation_id} &bull; Req: {res.request_id} &bull; Ambulance:{' '}
                      <strong>{res.ambulance_id}</strong> &bull; {res.required_specialization}
                      {res.requires_icu ? ' (ICU)' : ''}
                    </div>
                  </div>
                  <Badge variant={reservationVariant(res.status)}>{res.status}</Badge>
                </div>

                <div className={styles.rankMeta}>
                  <span>Distance: {res.distance_km} km</span>
                  <span>ETA: {res.eta_minutes} min</span>
                  <span>Score: {res.suitability_score}</span>
                  <span>
                    Bed Confirmed:{' '}
                    <strong>{res.bed_confirmed_for_dispatch ? `YES (${res.bed_code})` : 'NO'}</strong>
                  </span>
                  {(res.status === 'PENDING' || res.status === 'CONFIRMED') && (
                    <span style={{ color: '#b45309', fontWeight: 600 }}>
                      Expires in: {formatCountdown(res.expires_at, nowMs)}
                    </span>
                  )}
                  {res.status === 'CONFIRMED' && (
                    <span>Hold until <time dateTime={res.expires_at}>{formatHoldExpiry(res.expires_at)}</time></span>
                  )}
                </div>

                {res.rejection_reason && (
                  <div style={{ fontSize: '0.74rem', color: '#b91c1c' }}>
                    Note: {res.rejection_reason}
                  </div>
                )}

                <div className={styles.resActions}>
                  {res.status === 'PENDING' && (
                    <>
                      <button
                        type="button"
                        className={styles.acceptBtn}
                        onClick={() => handleOperatorAccept(res.reservation_id)}
                      >
                        <CheckCircle2 size={13} style={{ display: 'inline', marginRight: 4 }} />
                        Operator Accept &amp; Reserve Bed
                      </button>
                      <button
                        type="button"
                        className={styles.rejectBtn}
                        onClick={() => handleOperatorReject(res.reservation_id)}
                      >
                        <XCircle size={13} style={{ display: 'inline', marginRight: 4 }} />
                        Reject
                      </button>
                    </>
                  )}
                  {res.status === 'CONFIRMED' && (
                    <>
                      <button
                        type="button"
                        className={styles.acceptBtn}
                        onClick={() => handleCheckin(res.reservation_id)}
                      >
                        Ambulance Arrived (Admit)
                      </button>
                      <button
                        type="button"
                        className={styles.rejectBtn}
                        onClick={() => handleCancelReservation(res.reservation_id)}
                      >
                        Cancel &amp; Release Bed
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card
          title="Ambulance Dashboard"
          action={<Badge variant="blue">{snapshot?.ambulances.length ?? 0} Units</Badge>}
        >
          <div className={styles.feedTitle}><Ambulance size={17} aria-hidden="true" /> Hospital Confirmation Feed</div>
          <div className={styles.queueList}>
            {snapshot?.ambulances.length === 0 && <p className={styles.subtitle}>No ambulance units awaiting hospital confirmation.</p>}
            {snapshot?.ambulances.map((amb) => (
              <div key={amb.ambulance_id} className={styles.ambCard}>
                <div className={styles.resHeader}>
                  <strong style={{ fontSize: '0.86rem' }}>{amb.call_sign}</strong>
                  <Badge
                    variant={
                      amb.reservation_confirmed
                        ? 'green'
                        : amb.status === 'AVAILABLE'
                          ? 'blue'
                          : 'yellow'
                    }
                  >
                    {amb.status}
                  </Badge>
                </div>
                <div className={styles.rankMeta}>
                  <span>
                    Coords: {amb.latitude.toFixed(4)}, {amb.longitude.toFixed(4)}
                  </span>
                  {amb.eta_minutes !== null && amb.eta_minutes !== undefined && (
                    <span>ETA: {amb.eta_minutes} min</span>
                  )}
                </div>
                {amb.reservation_confirmed ? (
                  <div className={styles.ambConfirmedBox}>
                    CONFIRMED FOR INTAKE: {amb.target_hospital_name} &bull; Reserved Bed:{' '}
                    {amb.confirmed_bed_code}
                  </div>
                ) : amb.active_request_id ? (
                  <div className={styles.ambPendingBox}>
                    Emergency {amb.active_request_id}: Waiting for hospital operator confirmation
                    (no bed confirmed yet).
                  </div>
                ) : (
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    Unit available for dispatch.
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Searchable Hospital Registry & Live Bed Availability Table */}
      <Card
        title="Hospital Registry & Real-Time Bed Availability"
        action={
          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            {filteredHospitals.length} of {snapshot?.hospitals.length ?? 0} hospitals
          </span>
        }
      >
        <div className={styles.tableControls}>
          <div className={styles.searchInputWrap}>
            <Search size={16} color="var(--text-secondary)" />
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by hospital name, ID, city, or specialization (e.g. Cardiac, Bandra)..."
            />
          </div>
          <select
            className={styles.filterSelect}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'Active' | 'Inactive')}
          >
            <option value="ALL">All Emergency Statuses</option>
            <option value="Active">Active Only</option>
            <option value="Inactive">Inactive Only</option>
          </select>
          <select
            className={styles.filterSelect}
            value={readinessFilter}
            onChange={(e) => setReadinessFilter(e.target.value)}
          >
            <option value="ALL">All Readiness</option>
            <option value="Ready">Ready</option>
            <option value="Limited">Limited</option>
            <option value="Critical">Critical</option>
            <option value="Offline">Offline</option>
          </select>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Hospital</th>
                <th>Status</th>
                <th>Total / Occupied / Available</th>
                <th>Emergency Beds</th>
                <th>ICU Availability</th>
                <th>Specializations</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
                    Loading hospital availability...
                  </td>
                </tr>
              )}
              {!loading && filteredHospitals.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '24px' }}>
                    {snapshot?.hospitals.length
                      ? 'No hospitals match the current filters.'
                      : 'No hospitals registered yet. Click "Register Hospital" above to onboard a live facility.'}
                  </td>
                </tr>
              )}
              {!loading &&
                filteredHospitals.map((h) => {
                  const occColor =
                    h.occupancy_rate >= 85
                      ? 'var(--status-red)'
                      : h.occupancy_rate >= 70
                        ? 'var(--status-yellow)'
                        : 'var(--status-green)';
                  return (
                    <tr key={h.hospital_id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{h.name}</div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                          {h.hospital_id} &bull; {h.city} ({h.latitude.toFixed(3)},{' '}
                          {h.longitude.toFixed(3)})
                        </div>
                        {floodByHospital[h.hospital_id]?.nearest_zone && (
                          <div style={{ fontSize: '0.72rem', marginTop: 3 }}>
                            <Link
                              href="/flood-weather"
                              style={{
                                color:
                                  floodByHospital[h.hospital_id].flood_risk_level === 'Red' ||
                                  floodByHospital[h.hospital_id].flood_risk_level === 'Orange'
                                    ? '#dc2626'
                                    : floodByHospital[h.hospital_id].flood_risk_level === 'Yellow'
                                      ? '#b45309'
                                      : '#09664f',
                                textDecoration: 'none',
                                fontWeight: 600,
                              }}
                            >
                              Flood Watch ({floodByHospital[h.hospital_id].nearest_zone}):{' '}
                              {floodByHospital[h.hospital_id].flood_risk_label ||
                                floodByHospital[h.hospital_id].flood_risk_level}
                            </Link>
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <Badge variant={readinessVariant(h.readiness_status)}>
                            {h.readiness_status}
                          </Badge>
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                            ER: {h.emergency_status}
                          </span>
                          <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                            Updated {new Date(h.updated_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                          </span>
                        </div>
                      </td>
                      <td style={{ minWidth: 165 }}>
                        <div style={{ marginBottom: 4 }}>
                          <strong>{h.available_beds}</strong> free / {h.total_beds} total (
                          {h.occupied_beds} occ)
                        </div>
                        <ProgressBar progress={h.occupancy_rate} color={occColor} height="6px" />
                      </td>
                      <td>
                        <strong>{h.available_emergency_beds}</strong> / {h.total_emergency_beds}
                        {h.reserved_emergency_beds > 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#b45309', fontWeight: 600 }}>
                            {h.reserved_emergency_beds} reserved
                          </div>
                        )}
                      </td>
                      <td>
                        <strong>{h.available_icu_beds}</strong> / {h.total_icu_beds}
                        {h.reserved_icu_beds > 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#0369a1', fontWeight: 600 }}>
                            {h.reserved_icu_beds} reserved
                          </div>
                        )}
                      </td>
                      <td>
                        <div className={styles.specList}>
                          {h.specializations.map((sp) => (
                            <span key={sp} className={styles.specTag}>
                              {sp}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            style={{ padding: '5px 10px', fontSize: '0.75rem' }}
                            onClick={() => setEditingHospital(h)}
                          >
                            Update Beds
                          </button>
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            style={{ padding: '5px 10px', fontSize: '0.75rem' }}
                            onClick={() =>
                              handleUpdateBeds(h.hospital_id, {
                                emergency_status:
                                  h.emergency_status === 'Active' ? 'Inactive' : 'Active',
                              })
                            }
                          >
                            {h.emergency_status === 'Active' ? 'Set Inactive' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </Card>

      <RegisterHospitalModal
        open={registerOpen}
        pickedCoords={registerPickedCoords}
        onRequestMapPick={() => {
          setRegisterOpen(false);
          setPickTarget('register');
          showToast('info', 'Click anywhere on the map to select hospital coordinates.');
        }}
        onClose={() => setRegisterOpen(false)}
        onSubmit={handleRegisterHospital}
      />

      <EditBedsModal
        key={editingHospital?.hospital_id ?? 'closed'}
        hospital={editingHospital}
        onClose={() => setEditingHospital(null)}
        onSubmit={handleUpdateBeds}
      />
    </div>
  );
}
