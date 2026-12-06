'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchLiveMumbaiWeather,
  fetchSimulationState,
  resetSimulationScenario,
  runSimulationScenario,
  SIMULATION_WS_URL,
  type LiveWeatherSnapshot,
  type SimulationRiskLevel,
  type SimulationSnapshot,
} from '@/lib/simulationApi';
import styles from './simulation.module.css';

const SimulatedRiskMap = dynamic(
  () => import('./SimulatedRiskMap').then((mod) => mod.SimulatedRiskMap),
  {
    ssr: false,
    loading: () => <div className={styles.mapFrame} aria-label="Loading Mumbai flood risk map" />,
  }
);

const STUDY_AREAS = [
  { id: 'borivali', name: 'Borivali' },
  { id: 'kandivali', name: 'Kandivali' },
  { id: 'malad', name: 'Malad' },
  { id: 'goregaon', name: 'Goregaon' },
  { id: 'jogeshwari', name: 'Jogeshwari' },
  { id: 'andheri', name: 'Andheri' },
  { id: 'vile_parle', name: 'Vile Parle' },
  { id: 'santacruz', name: 'Santacruz' },
  { id: 'bandra', name: 'Bandra' },
];

const INTENSITY_PRESETS = [
  { label: 'Light rain · 10 mm/h', value: 10 },
  { label: 'Moderate rain · 20 mm/h', value: 20 },
  { label: 'Heavy rain · 30 mm/h', value: 30 },
  { label: 'Very heavy rain · 50 mm/h', value: 50 },
  { label: 'Extreme cloudburst · 80 mm/h', value: 80 },
];

const DURATIONS = [1, 3, 6, 12, 24] as const;

const PREV_24H_PRESETS = [
  { label: 'Dry · 0 mm', value: 0 },
  { label: 'Light showers · 15 mm', value: 15 },
  { label: 'Some rainfall · 40 mm', value: 40 },
  { label: 'Wet ground · 75 mm', value: 75 },
  { label: 'Saturated · 110 mm', value: 110 },
];

function riskBannerClass(level?: SimulationRiskLevel): string {
  if (level === 'Low') return styles.riskLow;
  if (level === 'Moderate') return styles.riskModerate;
  if (level === 'High') return styles.riskHigh;
  if (level === 'Very high') return styles.riskVeryHigh;
  return styles.riskNeutral;
}

function riskIcon(level?: SimulationRiskLevel): string {
  if (level === 'Low') return '●';
  if (level === 'Moderate') return '◆';
  if (level === 'High' || level === 'Very high') return '▲';
  return '○';
}

export default function SimulationPage() {
  const [snapshot, setSnapshot] = useState<SimulationSnapshot | null>(null);
  const [studyArea, setStudyArea] = useState('andheri');
  const [intensity, setIntensity] = useState(30);
  const [duration, setDuration] = useState<number>(3);
  const [prev24h, setPrev24h] = useState(40);
  const [customMode, setCustomMode] = useState(false);
  const [customTotal, setCustomTotal] = useState('90');

  const [autoUpdate, setAutoUpdate] = useState(true);
  const [showTrafficLayer, setShowTrafficLayer] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [weather, setWeather] = useState<LiveWeatherSnapshot | null>(null);
  const [weatherStatus, setWeatherStatus] = useState('');

  const initializedRef = useRef(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applySnapshot = useCallback((next: SimulationSnapshot) => {
    setSnapshot(next);
    setStudyArea(next.scenario.study_area);
    setDuration(next.scenario.duration_hours);
    setPrev24h(next.scenario.previous_24h_mm);
    setCustomMode(next.scenario.is_custom);
    if (next.scenario.is_custom) {
      setCustomTotal(String(next.scenario.total_mm));
    } else {
      setIntensity(next.scenario.rain_intensity_mmh);
    }
  }, []);

  // Initial backend fetch + real-time WebSocket stream
  useEffect(() => {
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout>;
    let socket: WebSocket | null = null;

    void fetchSimulationState()
      .then((state) => {
        if (!active) return;
        initializedRef.current = true;
        applySnapshot(state);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load rainfall scenario.');
      });

    void fetchLiveMumbaiWeather()
      .then((w) => {
        if (active) setWeather(w);
      })
      .catch(() => {
        // Optional live weather banner
      });

    function connect() {
      if (!active) return;
      socket = new WebSocket(SIMULATION_WS_URL);
      socket.onopen = () => {
        if (!active) {
          socket?.close();
          return;
        }
        setWsConnected(true);
      };
      socket.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data);
          const next = parsed?.data?.simulation as SimulationSnapshot | undefined;
          if (next) {
            initializedRef.current = true;
            applySnapshot(next);
            setError('');
          }
        } catch {
          // Ignore malformed frame
        }
      };
      socket.onclose = () => {
        if (active) {
          setWsConnected(false);
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
      socket.onerror = () => {
        if (active) setWsConnected(false);
      };
    }

    const initTimer = setTimeout(connect, 50);

    // Refresh live Mapbox corridor ETA & weather every 60 seconds while tab is visible
    const liveRefreshTimer = setInterval(() => {
      if (document.hidden) return;
      void fetchLiveMumbaiWeather().then((w) => {
        if (active) setWeather(w);
      }).catch(() => {});
    }, 60_000);

    return () => {
      active = false;
      clearTimeout(initTimer);
      clearTimeout(reconnectTimer);
      clearInterval(liveRefreshTimer);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.close();
      }
    };
  }, [applySnapshot]);

  const parsedCustom = customTotal.trim() === '' ? NaN : Number(customTotal);
  const customValid = !customMode || (Number.isFinite(parsedCustom) && parsedCustom >= 0 && parsedCustom <= 2000);

  const executeSimulation = useCallback(
    async (areaOverride?: string) => {
      if (!customValid) return;
      setBusy(true);
      setError('');
      try {
        const next = await runSimulationScenario({
          study_area: areaOverride ?? studyArea,
          rain_intensity_mmh: intensity,
          duration_hours: duration,
          custom_total_mm: customMode ? parsedCustom : null,
          previous_24h_mm: prev24h,
        });
        applySnapshot(next);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not run simulation.');
      } finally {
        setBusy(false);
      }
    },
    [studyArea, intensity, duration, customMode, parsedCustom, prev24h, customValid, applySnapshot]
  );

  // Real-time auto-simulation whenever controls change
  const scheduleRealtimeRun = useCallback(
    (nextValues: {
      area?: string;
      intensity?: number;
      duration?: number;
      prev24h?: number;
      customMode?: boolean;
      customTotal?: string;
    }) => {
      if (!autoUpdate) return;
      const useCustom = nextValues.customMode ?? customMode;
      const totalStr = nextValues.customTotal ?? customTotal;
      const customNum = totalStr.trim() === '' ? NaN : Number(totalStr);
      if (useCustom && (!Number.isFinite(customNum) || customNum < 0 || customNum > 2000)) return;

      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        void runSimulationScenario({
          study_area: nextValues.area ?? studyArea,
          rain_intensity_mmh: nextValues.intensity ?? intensity,
          duration_hours: nextValues.duration ?? duration,
          custom_total_mm: useCustom ? customNum : null,
          previous_24h_mm: nextValues.prev24h ?? prev24h,
        })
          .then((next) => {
            setSnapshot(next);
            setError('');
          })
          .catch((err) => {
            setError(err instanceof Error ? err.message : 'Simulation update failed.');
          });
      }, 150);
    },
    [autoUpdate, customMode, customTotal, studyArea, intensity, duration, prev24h]
  );

  async function handleReset() {
    setBusy(true);
    setError('');
    setWeatherStatus('');
    try {
      const next = await resetSimulationScenario();
      applySnapshot(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset simulation.');
    } finally {
      setBusy(false);
    }
  }

  async function syncLiveWeather() {
    setWeatherStatus('Checking live Mumbai rainfall…');
    try {
      const live = await fetchLiveMumbaiWeather();
      setWeather(live);
      if (!live.available || live.rain_mmh === null || live.past_24h_mm === null) {
        setWeatherStatus('Live Mumbai weather feed is currently unavailable.');
        return;
      }
      const nextTotal = Math.round(live.rain_mmh * duration * 10) / 10;
      const nextPrev = Math.min(500, Math.round(live.past_24h_mm));
      setCustomMode(true);
      setCustomTotal(String(nextTotal));
      setPrev24h(nextPrev);
      setWeatherStatus(
        `Synced live Mumbai weather: ${live.rain_mmh} mm/h now · ${nextPrev} mm past 24 h`
      );
      const next = await runSimulationScenario({
        study_area: studyArea,
        rain_intensity_mmh: live.rain_mmh,
        duration_hours: duration,
        custom_total_mm: nextTotal,
        previous_24h_mm: nextPrev,
      });
      applySnapshot(next);
    } catch {
      setWeatherStatus('Could not reach live weather service.');
    }
  }

  const displayedTotal = customMode ? (customValid ? parsedCustom : null) : intensity * duration;
  const effectiveIntensity =
    displayedTotal !== null ? Math.round((displayedTotal / duration) * 10) / 10 : null;
  const selectedResult = snapshot?.selected_result ?? snapshot?.areas[studyArea];

  return (
    <div data-rainfall-simulator className={styles.page}>
      <nav className={styles.topNav} aria-label="Rainfall simulator navigation">
        <Link href="/" className={styles.brand}>
          Smart Urban Operations
        </Link>
        <span className={styles.activeTab}>What If It Rains?</span>
        <div className={styles.navRight}>
          <span className={styles.livePill} role="status">
            <span className={wsConnected ? styles.liveDot : styles.offlineDot} />
            {wsConnected ? 'Live Updates Active' : 'Connecting…'}
          </span>
          <span className={styles.langLabel}>English ▾</span>
        </div>
      </nav>

      <div className={styles.content}>
        <div className={styles.eyebrow}>MUMBAI &nbsp;/&nbsp; RAINFALL SIMULATOR</div>
        <h1 className={styles.title}>What if it rains?</h1>
        <p className={styles.subtitle}>
          Explore how a spell of rain could change waterlogging risk in your area.
        </p>

        <div className={styles.disclosure}>
          <span>Hypothetical scenario &nbsp;·&nbsp; Not a forecast or official warning</span>
          <span className={styles.disclosureMeta}>
            {weather?.available
              ? `Live Mumbai weather: ${weather.rain_mmh} mm/h · ${weather.temperature_c ?? '—'}°C`
              : snapshot?.traffic.corridor_eta_minutes != null
                ? `Corridor drive time: ${snapshot.traffic.corridor_eta_minutes} min`
                : 'Live weather & road conditions'}
          </span>
        </div>

        {error && (
          <div role="alert" className={styles.errorNote}>
            {error}
          </div>
        )}

        <div className={styles.grid}>
          {/* Left Panel: Build a scenario */}
          <section className={styles.card} aria-label="Build a scenario">
            <h2 className={styles.cardTitle}>Build a scenario</h2>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="sim-study-area">
                Study area
              </label>
              <select
                id="sim-study-area"
                className={styles.selectInput}
                value={studyArea}
                onChange={(e) => {
                  const next = e.target.value;
                  setStudyArea(next);
                  scheduleRealtimeRun({ area: next });
                }}
              >
                {STUDY_AREAS.map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.name}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="sim-intensity">
                {customMode ? 'Custom total rainfall (mm)' : 'Rain intensity'}
              </label>
              {customMode ? (
                <div className={styles.customInputWrap}>
                  <input
                    id="sim-intensity"
                    type="number"
                    min={0}
                    max={2000}
                    step="any"
                    className={styles.numberInput}
                    value={customTotal}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomTotal(val);
                      scheduleRealtimeRun({ customTotal: val, customMode: true });
                    }}
                  />
                  <span className={styles.unitSuffix}>mm</span>
                </div>
              ) : (
                <select
                  id="sim-intensity"
                  className={styles.selectInput}
                  value={intensity}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setIntensity(next);
                    scheduleRealtimeRun({ intensity: next, customMode: false });
                  }}
                >
                  {INTENSITY_PRESETS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              )}
              <div className={styles.linkRow}>
                <button
                  type="button"
                  className={styles.textBtn}
                  onClick={() => {
                    const nextCustom = !customMode;
                    setCustomMode(nextCustom);
                    if (nextCustom) {
                      const presetTotal = String(intensity * duration);
                      setCustomTotal(presetTotal);
                      scheduleRealtimeRun({ customMode: true, customTotal: presetTotal });
                    } else {
                      scheduleRealtimeRun({ customMode: false });
                    }
                  }}
                >
                  {customMode ? 'Use rain intensity preset' : 'Use custom rainfall'}
                </button>
                {customMode &&
                  [60, 120].map((val) => (
                    <button
                      key={val}
                      type="button"
                      className={styles.textBtn}
                      onClick={() => {
                        setCustomTotal(String(val));
                        scheduleRealtimeRun({ customMode: true, customTotal: String(val) });
                      }}
                    >
                      {val} mm
                    </button>
                  ))}
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <span className={styles.fieldLabel}>Duration</span>
              <div className={styles.durationGrid} role="group" aria-label="Duration">
                {DURATIONS.map((h) => {
                  const active = duration === h;
                  return (
                    <button
                      key={h}
                      type="button"
                      aria-pressed={active}
                      className={`${styles.durationBtn} ${active ? styles.durationBtnActive : ''}`}
                      onClick={() => {
                        setDuration(h);
                        scheduleRealtimeRun({ duration: h });
                      }}
                    >
                      {h} h
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="sim-prev24">
                Previous 24 hours
              </label>
              <select
                id="sim-prev24"
                className={styles.selectInput}
                value={
                  PREV_24H_PRESETS.some((p) => p.value === prev24h) ? String(prev24h) : 'custom'
                }
                onChange={(e) => {
                  if (e.target.value === 'custom') return;
                  const next = Number(e.target.value);
                  setPrev24h(next);
                  scheduleRealtimeRun({ prev24h: next });
                }}
              >
                {PREV_24H_PRESETS.map((p) => (
                  <option key={p.value} value={String(p.value)}>
                    {p.label}
                  </option>
                ))}
                {!PREV_24H_PRESETS.some((p) => p.value === prev24h) && (
                  <option value="custom">Live observed · {prev24h} mm</option>
                )}
              </select>
              <div className={styles.linkRow}>
                <button type="button" className={styles.textBtn} onClick={syncLiveWeather}>
                  Sync live Mumbai rainfall
                </button>
              </div>
              {weatherStatus && (
                <p className={styles.mapCaption} role="status">
                  {weatherStatus}
                </p>
              )}
            </div>

            <hr className={styles.divider} />

            <span className={styles.fieldLabel}>Assumed rainfall</span>
            <div className={styles.assumedRow}>
              <strong className={styles.assumedTotal}>
                {displayedTotal !== null ? `${displayedTotal} mm` : '—'}
              </strong>
              <span className={styles.assumedFormula}>
                {effectiveIntensity !== null
                  ? `${effectiveIntensity} mm/h × ${duration} ${duration === 1 ? 'hour' : 'hours'}`
                  : 'Enter 0 mm or more'}
              </span>
            </div>

            <button
              type="button"
              className={styles.primaryBtn}
              disabled={busy || !customValid}
              onClick={() => void executeSimulation()}
            >
              {busy ? 'Simulating…' : 'Simulate scenario  →'}
            </button>

            <div className={styles.resetWrap}>
              <button type="button" className={styles.textBtn} onClick={handleReset}>
                Reset inputs
              </button>
            </div>

            <label className={styles.autoToggle}>
              <span>Real-time live updates</span>
              <input
                type="checkbox"
                checked={autoUpdate}
                onChange={(e) => setAutoUpdate(e.target.checked)}
              />
            </label>
          </section>

          {/* Center Panel: Live Mapbox Simulated Risk Map */}
          <section className={styles.card} aria-label="Simulated risk map">
            <div className={styles.mapHeader}>
              <div>
                <h2>Simulated risk map</h2>
                <div className={styles.mapSub}>WESTERN MUMBAI &nbsp;/&nbsp; NINE STUDY AREAS</div>
              </div>
              <button
                type="button"
                aria-pressed={showTrafficLayer}
                className={styles.trafficToggle}
                onClick={() => setShowTrafficLayer((v) => !v)}
              >
                {showTrafficLayer ? 'Live road traffic: ON' : 'Live road traffic: OFF'}
              </button>
            </div>

            <SimulatedRiskMap
              geojson={snapshot?.geojson}
              selectedArea={selectedResult}
              showTrafficLayer={showTrafficLayer}
              onSelectArea={(areaId) => {
                setStudyArea(areaId);
                scheduleRealtimeRun({ area: areaId });
              }}
            />

            <p className={styles.mapCaption}>
              Neighborhood study areas · Click any neighborhood on the map to inspect
            </p>
            <hr className={styles.divider} />

            <div className={styles.legendGrid} aria-label="Risk level legend">
              <div className={styles.legendItem}>
                <span className={styles.swatch} style={{ background: '#22a65b' }} />
                <span>Low</span>
              </div>
              <div className={styles.legendItem}>
                <span className={styles.swatch} style={{ background: '#eab308' }} />
                <span>Moderate</span>
              </div>
              <div className={styles.legendItem}>
                <span className={styles.swatch} style={{ background: '#f97316' }} />
                <span>High</span>
              </div>
              <div className={styles.legendItem}>
                <span className={styles.swatch} style={{ background: '#dc2626' }} />
                <span>Very high</span>
              </div>
              <div className={styles.legendItem}>
                <span className={styles.swatch} style={{ background: '#bfcad2' }} />
                <span>Not simulated</span>
              </div>
              <div className={styles.legendItem}>
                <span className={styles.swatch} style={{ background: '#697786' }} />
                <span>No data</span>
              </div>
            </div>
          </section>

          {/* Right Panel: Illustrative Result */}
          <section className={`${styles.card} ${styles.resultCard}`} aria-label="Scenario result">
            <div className={styles.resultStamp}>
              ILLUSTRATIVE RESULT &nbsp;/&nbsp; END OF HOUR {snapshot?.scenario.duration_hours ?? duration}
            </div>
            <h2 className={styles.resultArea}>
              {selectedResult?.name ??
                STUDY_AREAS.find((a) => a.id === studyArea)?.name ??
                'Andheri'}
            </h2>

            <div className={`${styles.riskBanner} ${riskBannerClass(selectedResult?.risk_level)}`}>
              <span>{riskIcon(selectedResult?.risk_level)}</span>
              <span>
                {selectedResult
                  ? `${selectedResult.risk_level} estimated risk`
                  : 'Loading simulation…'}
              </span>
            </div>

            {snapshot && <p>Rainfall intensity: {snapshot.scenario.rain_intensity_mmh} mm/h · {snapshot.scenario.rainfall_risk}</p>}
            {selectedResult && (
              <div className={styles.metricsRow}>
                <div className={styles.metricBox}>
                  <small>Risk index</small>
                  <strong>{selectedResult.risk_score} / 100</strong>
                </div>
                <div className={styles.metricBox}>
                  <small>Pooling est.</small>
                  <strong>{selectedResult.estimated_waterlogging_cm} cm</strong>
                </div>
                <div className={styles.metricBox}>
                  <small>Drain load</small>
                  <strong>{selectedResult.drainage_load_pct}%</strong>
                </div>
              </div>
            )}

            <h3 className={styles.sectionHeading}>Scenario assumptions</h3>
            <p className={styles.sectionBody}>
              {snapshot
                ? `${snapshot.scenario.total_mm} mm over ${snapshot.scenario.duration_hours} ${
                    snapshot.scenario.duration_hours === 1 ? 'hour' : 'hours'
                  } at ${snapshot.scenario.rain_intensity_mmh} mm/h. Previous 24 hours: ${
                    snapshot.scenario.previous_24h_mm
                  } mm, counted separately.`
                : 'Loading scenario parameters…'}
            </p>

            <hr className={styles.divider} />

            <h3 className={styles.sectionHeading}>Why this estimate?</h3>
            <p className={styles.sectionBody}>
              {selectedResult?.why_estimate ??
                'Rainfall is assessed alongside local terrain and mapped drainage characteristics.'}
              {selectedResult?.projected_corridor_eta_minutes != null &&
                snapshot?.traffic.corridor_eta_minutes != null && (
                  <>
                    {' '}
                    Current Borivali–Bandra baseline travel time is{' '}
                    {snapshot.traffic.corridor_eta_minutes} min (projected{' '}
                    {selectedResult.projected_corridor_eta_minutes} min under{' '}
                    {selectedResult.delay_multiplier}× waterlogging slowdown).
                  </>
                )}
            </p>

            <hr className={styles.divider} />

            <h3 className={styles.sectionHeading}>Precautions</h3>
            <p className={styles.sectionBody}>
              {selectedResult?.precautions ??
                'Check official advisories before travelling through low-lying corridors.'}
            </p>

            <div className={styles.advisoryLinks}>
              <Link href="/flood-weather" className={styles.advisoryLink}>
                Flood &amp; Weather Watch &nbsp;↗
              </Link>
              <Link href="/hospitals" className={styles.advisoryLink}>
                Hospital bed impact &nbsp;↗
              </Link>
              <Link href="/traffic" className={styles.advisoryLink}>
                Traffic Overview &nbsp;↗
              </Link>
              <Link href="/emergency-routes" className={styles.advisoryLink}>
                Ambulance dispatch &nbsp;→
              </Link>
            </div>
          </section>
        </div>

        <footer className={styles.footer}>
          <span>Smart Urban Operations Platform &nbsp;/&nbsp; Mumbai</span>
          <span>
            {snapshot?.simulated_at
              ? `Updated ${new Date(snapshot.simulated_at).toLocaleTimeString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                })} IST`
              : ''}
          </span>
        </footer>
      </div>
    </div>
  );
}
