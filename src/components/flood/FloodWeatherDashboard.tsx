'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudRain,
  Droplets,
  Flag,
  History,
  Hospital as HospitalIcon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  extractAdvisory,
  extractExplanation,
  fetchFloodZones,
  fetchHistoricalEvent,
  fetchHistoricalEvents,
  fetchHospitalFloodImpact,
  fetchLiveFlood,
  fetchSimulatorConfig,
  simulateFlood,
  type HistoricalEventDetail,
  type HistoricalEventSummary,
  type HospitalFloodImpactResponse,
  type LiveFloodResponse,
  type RiskCounts,
  type RiskLevel,
  type SimulateFloodResponse,
  type SimulatorConfigResponse,
  type ZoneMetadata,
  type ZoneRiskRecord,
} from '@/lib/floodApi';
import { fetchHospitalSnapshot, type Hospital } from '@/lib/hospitalApi';
import { PUBLIC_RISK_LABEL, RISK_HEX, type MapLayer } from './FloodZoneMap';
import styles from './FloodWeatherDashboard.module.css';

const FloodZoneMap = dynamic(
  () => import('./FloodZoneMap').then((m) => m.FloodZoneMap),
  {
    ssr: false,
    loading: () => (
      <div
        style={{
          height: 460,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#506962',
          border: '1px solid #d7e4dc',
          borderRadius: 12,
          background: '#f8fbf9',
        }}
      >
        Loading interactive map...
      </div>
    ),
  }
);

type ActiveTab = 'live' | 'historical' | 'simulate';
type SortKey = 'zone_name' | 'rainfall_1hr_mm' | 'rainfall_24hr_mm' | 'WRS' | 'risk_level';

interface SimInputsState {
  zone_name: string;
  intensity: number;
  duration: 1 | 3 | 6 | 12 | 24;
  previous_rainfall: number;
}

const KNOWN_LOCALITIES = [
  'Borivali',
  'Kandivali',
  'Malad',
  'Goregaon',
  'Jogeshwari',
  'Andheri',
  'Vile Parle',
  'Santacruz',
  'Bandra',
];

const RISK_ORDER: Record<RiskLevel, number> = {
  Green: 1,
  Yellow: 2,
  Orange: 3,
  Red: 4,
};

function publicRiskLabel(level: RiskLevel | string | null | undefined, unavailable = false): string {
  if (unavailable || !level) return 'Unavailable';
  return PUBLIC_RISK_LABEL[level] || String(level);
}

function riskPillClass(level: RiskLevel | string | null | undefined, unavailable = false): string {
  if (unavailable || !level) return styles.riskGrey;
  if (level === 'Green') return styles.riskGreen;
  if (level === 'Yellow') return styles.riskYellow;
  if (level === 'Orange') return styles.riskOrange;
  if (level === 'Red') return styles.riskRed;
  return styles.riskGrey;
}

function isValidZoneRecord(z: ZoneRiskRecord): boolean {
  return (
    Boolean(z.zone_name) &&
    typeof z.WRS === 'number' &&
    Number.isFinite(z.WRS) &&
    z.risk_level in PUBLIC_RISK_LABEL
  );
}

function computeValidCounts(zones: ZoneRiskRecord[]): {
  counts: RiskCounts;
  validCount: number;
  unavailableCount: number;
} {
  const counts: RiskCounts = { Green: 0, Yellow: 0, Orange: 0, Red: 0 };
  const validZones = zones.filter(isValidZoneRecord);
  validZones.forEach((z) => {
    counts[z.risk_level] += 1;
  });
  const totalExpected = Math.max(9, zones.length);
  return {
    counts,
    validCount: validZones.length,
    unavailableCount: Math.max(0, totalExpected - validZones.length),
  };
}

function formatScore(wrs: number | undefined | null): string {
  if (typeof wrs !== 'number' || !Number.isFinite(wrs)) return '—';
  return `${(wrs * 100).toFixed(1)}/100`;
}

function formatMm(val: number | undefined | null): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 'Unavailable';
  return `${val.toFixed(1)} mm`;
}

function formatLiveTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRawTimeLabel(iso: string | undefined): string {
  if (!iso) return '—';
  const match = iso.match(/T(\d{2}:\d{2})/);
  if (match) return match[1];
  return iso.slice(0, 16);
}

function formatHistoricalFrameLabel(iso: string | undefined): string {
  if (!iso) return '—';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
  if (!m) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${Number(m[3])} ${months[monthIdx]} ${m[1]}, ${m[4]}`;
}

export function FloodWeatherDashboard() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('live');
  const [selectedZoneName, setSelectedZoneName] = useState<string>('Andheri');
  const [mapLayer, setMapLayer] = useState<MapLayer>('risk');

  // Shared metadata
  const [zoneMetadata, setZoneMetadata] = useState<ZoneMetadata[]>([]);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [hospitalImpact, setHospitalImpact] = useState<HospitalFloodImpactResponse | null>(null);

  // Tab 1: Live Conditions
  const [liveData, setLiveData] = useState<LiveFloodResponse | null>(null);
  const [liveLoading, setLiveLoading] = useState<boolean>(true);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [lastSuccessFetchTime, setLastSuccessFetchTime] = useState<string | null>(null);
  const [trendWindowHours, setTrendWindowHours] = useState<6 | 24>(6);
  const [showLiveAdvanced, setShowLiveAdvanced] = useState<boolean>(false);
  const [showAllAreasTable, setShowAllAreasTable] = useState<boolean>(false);
  const [sortKey, setSortKey] = useState<SortKey>('WRS');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  // Tab 2: Past Rainfall Events
  const [eventsList, setEventsList] = useState<HistoricalEventSummary[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>('august_2020');
  const [eventDetail, setEventDetail] = useState<HistoricalEventDetail | null>(null);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [frameIndex, setFrameIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1);
  const [showHistoryTable, setShowHistoryTable] = useState<boolean>(false);
  const [showHistoryAdvanced, setShowHistoryAdvanced] = useState<boolean>(false);

  // Tab 3: What If It Rains?
  const [simConfig, setSimConfig] = useState<SimulatorConfigResponse | null>(null);
  const [draftInputs, setDraftInputs] = useState<SimInputsState>({
    zone_name: 'All',
    intensity: 15,
    duration: 6,
    previous_rainfall: 0,
  });
  const [submittedInputs, setSubmittedInputs] = useState<SimInputsState | null>(null);
  const [simResult, setSimResult] = useState<SimulateFloodResponse | null>(null);
  const [simLoading, setSimLoading] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);

  const liveAbortRef = useRef<AbortController | null>(null);
  const historyAbortRef = useRef<AbortController | null>(null);
  const simAbortRef = useRef<AbortController | null>(null);

  const localityOptions = useMemo(() => {
    if (zoneMetadata.length === 0) return KNOWN_LOCALITIES;
    const names = zoneMetadata.map((z) => z.zone_name);
    const ordered = KNOWN_LOCALITIES.filter((n) => names.includes(n));
    const extras = names.filter((n) => !KNOWN_LOCALITIES.includes(n));
    return [...ordered, ...extras];
  }, [zoneMetadata]);

  // Initial static metadata + hospital positions
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetchFloodZones(controller.signal).catch(() => ({ zones: [] })),
      fetchHospitalSnapshot().catch(() => ({ hospitals: [] })),
      fetchHospitalFloodImpact(undefined, controller.signal).catch(() => null),
      fetchSimulatorConfig(controller.signal).catch(() => null),
      fetchHistoricalEvents(controller.signal).catch(() => ({ events: [] })),
    ]).then(([zRes, hRes, impactRes, cfgRes, evRes]) => {
      if (controller.signal.aborted) return;
      if (zRes.zones.length > 0) setZoneMetadata(zRes.zones);
      if (hRes.hospitals.length > 0) setHospitals(hRes.hospitals);
      if (impactRes) setHospitalImpact(impactRes);
      if (cfgRes) setSimConfig(cfgRes);
      if (evRes.events.length > 0) {
        // Keep only the two catalogue events per specification
        const filtered = evRes.events.filter(
          (e) => e.event_id === 'august_2020' || e.event_id === 'august_2025'
        );
        const list = filtered.length > 0 ? filtered : evRes.events;
        setEventsList(list);
        setSelectedEventId((prev) =>
          list.some((e) => e.event_id === prev) ? prev : list[0].event_id
        );
      }
    });
    return () => controller.abort();
  }, []);

  // Unified live fetch handler (shared by auto polling & manual refresh button)
  const loadLiveConditions = useCallback(async () => {
    liveAbortRef.current?.abort();
    const controller = new AbortController();
    liveAbortRef.current = controller;
    await Promise.resolve();
    if (controller.signal.aborted) return;
    setLiveLoading(true);
    setLiveError(null);

    try {
      const [live, impact] = await Promise.all([
        fetchLiveFlood(controller.signal),
        fetchHospitalFloodImpact(undefined, controller.signal).catch(() => null),
      ]);
      if (controller.signal.aborted) return;
      setLiveData(live);
      if (impact) setHospitalImpact(impact);
      setLastSuccessFetchTime(
        new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) return;
      setLiveError(
        err instanceof Error ? err.message : 'Unable to reach live rainfall service.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setLiveLoading(false);
      }
    }
  }, []);

  // 300s polling scheduled AFTER completion while on Live Conditions tab; abort on exit
  useEffect(() => {
    if (activeTab !== 'live') {
      liveAbortRef.current?.abort();
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cycle = async () => {
      await loadLiveConditions();
      if (!cancelled) {
        timer = setTimeout(cycle, 300_000);
      }
    };

    void cycle();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      liveAbortRef.current?.abort();
    };
  }, [activeTab, loadLiveConditions]);

  // Historical event loader (fetch once per event; pause & reset to frame 0)
  const loadHistoricalEvent = useCallback(async (eventId: string) => {
    if (!eventId) return;
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;

    setIsPlaying(false);
    setEventDetail(null);
    setFrameIndex(0);
    setHistoryError(null);
    setHistoryLoading(true);

    try {
      const detail = await fetchHistoricalEvent(eventId, controller.signal);
      if (controller.signal.aborted) return;
      setEventDetail(detail);
      setFrameIndex(detail.timeline?.default_frame ?? 0);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) return;
      setHistoryError(
        err instanceof Error ? err.message : 'Failed to load past rainfall event.'
      );
    } finally {
      if (!controller.signal.aborted) setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'historical') {
      historyAbortRef.current?.abort();
      return;
    }
    return () => {
      historyAbortRef.current?.abort();
    };
  }, [activeTab]);

  // Historical playback loop: 1000 / speed ms; stop cleanly at end
  useEffect(() => {
    if (activeTab !== 'historical' || !isPlaying || !eventDetail?.snapshots?.length) {
      return;
    }
    const maxIdx = eventDetail.snapshots.length - 1;
    if (frameIndex >= maxIdx) {
      return;
    }
    const intervalMs = Math.max(120, Math.round(1000 / playSpeed));
    const id = setTimeout(() => {
      setFrameIndex((prev) => {
        if (prev + 1 >= maxIdx) {
          setIsPlaying(false);
          return maxIdx;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => clearTimeout(id);
  }, [activeTab, isPlaying, playSpeed, frameIndex, eventDetail]);

  // Simulator submission (keeps submitted scenario separate from draft inputs)
  const submitSimulation = useCallback(async (inputsToRun: SimInputsState) => {
    simAbortRef.current?.abort();
    const controller = new AbortController();
    simAbortRef.current = controller;
    setSimLoading(true);
    setSimError(null);

    try {
      const res = await simulateFlood(inputsToRun, controller.signal);
      if (controller.signal.aborted) return;
      setSimResult(res);
      setSubmittedInputs(inputsToRun);
      if (inputsToRun.zone_name !== 'All') {
        setSelectedZoneName(inputsToRun.zone_name);
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) return;
      setSimError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      if (!controller.signal.aborted) setSimLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'simulate') {
      simAbortRef.current?.abort();
    }
  }, [activeTab]);

  const handleTabChange = useCallback(
    (nextTab: ActiveTab) => {
      if (nextTab !== 'historical') {
        setIsPlaying(false);
      }
      setActiveTab(nextTab);
      if (nextTab === 'historical') {
        if (!eventDetail || eventDetail.event_id !== selectedEventId) {
          void loadHistoricalEvent(selectedEventId);
        }
      } else if (nextTab === 'simulate') {
        if (!simResult && !simLoading && !simError) {
          void submitSimulation(draftInputs);
        }
      }
    },
    [
      eventDetail,
      selectedEventId,
      loadHistoricalEvent,
      simResult,
      simLoading,
      simError,
      submitSimulation,
      draftInputs,
    ]
  );

  const handleSelectEvent = useCallback(
    (eventId: string) => {
      setSelectedEventId(eventId);
      void loadHistoricalEvent(eventId);
    },
    [loadHistoricalEvent]
  );

  // ================= LIVE DERIVED STATE =================
  const isLiveStaleOrError = Boolean(liveError || liveData?.stale);

  const liveValidZones = useMemo(() => {
    if (isLiveStaleOrError || !liveData?.zones) return [];
    return liveData.zones.filter(isValidZoneRecord);
  }, [liveData, isLiveStaleOrError]);

  const liveSummary = useMemo(() => {
    if (isLiveStaleOrError) {
      return {
        counts: { Green: 0, Yellow: 0, Orange: 0, Red: 0 } as RiskCounts,
        validCount: 0,
        unavailableCount: 9,
        avgRain1h: null as number | null,
      };
    }
    const { counts, validCount, unavailableCount } = computeValidCounts(liveValidZones);
    const finiteRain = liveValidZones
      .map((z) => z.rainfall_1hr_mm)
      .filter((v) => typeof v === 'number' && Number.isFinite(v));
    const avgRain1h =
      finiteRain.length > 0
        ? finiteRain.reduce((a, b) => a + b, 0) / finiteRain.length
        : null;
    return { counts, validCount, unavailableCount, avgRain1h };
  }, [liveValidZones, isLiveStaleOrError]);

  const liveSelectedZone = useMemo(() => {
    if (isLiveStaleOrError) return null;
    return (
      liveValidZones.find((z) => z.zone_name === selectedZoneName) ||
      liveValidZones[0] ||
      null
    );
  }, [liveValidZones, selectedZoneName, isLiveStaleOrError]);

  const liveTrendSeries = useMemo(() => {
    if (isLiveStaleOrError || !liveData?.trends?.length) return [];
    const targetName = liveSelectedZone?.zone_name || selectedZoneName;
    const filtered = liveData.trends
      .filter((r) => r.zone_name === targetName && Number.isFinite(r.rainfall_1hr_mm))
      .sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
    return filtered.slice(-trendWindowHours).map((r) => ({
      time: formatRawTimeLabel(r.timestamp),
      rainMm: Number(r.rainfall_1hr_mm.toFixed(1)),
      score: Math.round((r.WRS || 0) * 100),
    }));
  }, [liveData, liveSelectedZone, selectedZoneName, trendWindowHours, isLiveStaleOrError]);

  const sortedLiveZones = useMemo(() => {
    const arr = [...liveValidZones];
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'zone_name') {
        cmp = a.zone_name.localeCompare(b.zone_name);
      } else if (sortKey === 'risk_level') {
        cmp = (RISK_ORDER[a.risk_level] || 0) - (RISK_ORDER[b.risk_level] || 0);
      } else {
        cmp = (Number(a[sortKey]) || 0) - (Number(b[sortKey]) || 0);
      }
      return sortAsc ? cmp : -cmp;
    });
    return arr;
  }, [liveValidZones, sortKey, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'zone_name');
    }
  };

  // ================= PAST RAINFALL DERIVED STATE =================
  const selectedEventSummary = useMemo(
    () => eventsList.find((e) => e.event_id === selectedEventId) || null,
    [eventsList, selectedEventId]
  );

  const currentSnapshot = useMemo(() => {
    if (!eventDetail?.snapshots?.length) return null;
    const clamped = Math.max(0, Math.min(eventDetail.snapshots.length - 1, frameIndex));
    return eventDetail.snapshots[clamped];
  }, [eventDetail, frameIndex]);

  const currentFrameCounts = useMemo(
    () => computeValidCounts(currentSnapshot?.zones || []),
    [currentSnapshot]
  );

  const historySelectedZone = useMemo(() => {
    const rows = currentSnapshot?.zones || [];
    return rows.find((z) => z.zone_name === selectedZoneName) || rows[0] || null;
  }, [currentSnapshot, selectedZoneName]);

  // STRICTLY only frames 0..frameIndex so no future readings are shown as current
  const historyProgressionSeries = useMemo(() => {
    if (!eventDetail?.snapshots?.length) return [];
    const targetName = historySelectedZone?.zone_name || selectedZoneName;
    const clampedEnd = Math.max(0, Math.min(eventDetail.snapshots.length - 1, frameIndex));
    return eventDetail.snapshots.slice(0, clampedEnd + 1).map((snap) => {
      const z = snap.zones.find((row) => row.zone_name === targetName);
      return {
        time: formatRawTimeLabel(snap.timestamp),
        rainMm: z && Number.isFinite(z.rainfall_1hr_mm) ? Number(z.rainfall_1hr_mm.toFixed(1)) : 0,
        score: z && Number.isFinite(z.WRS) ? Number((z.WRS * 100).toFixed(1)) : 0,
      };
    });
  }, [eventDetail, frameIndex, historySelectedZone, selectedZoneName]);

  const peakFrameIdx = useMemo(() => {
    if (!eventDetail) return 0;
    const pf = eventDetail.timeline?.peak_frame;
    if (
      typeof pf === 'number' &&
      pf >= 0 &&
      pf < (eventDetail.snapshots?.length || 0)
    ) {
      return pf;
    }
    let bestIdx = 0;
    let bestWrs = -1;
    eventDetail.snapshots.forEach((snap, idx) => {
      const m =
        typeof snap.maximum_wrs === 'number'
          ? snap.maximum_wrs
          : Math.max(...snap.zones.map((z) => z.WRS || 0), 0);
      if (m > bestWrs) {
        bestWrs = m;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }, [eventDetail]);

  // ================= SIMULATOR DERIVED STATE =================
  const isDraftDirty = useMemo(() => {
    if (!submittedInputs) return false;
    return (
      draftInputs.zone_name !== submittedInputs.zone_name ||
      draftInputs.intensity !== submittedInputs.intensity ||
      draftInputs.duration !== submittedInputs.duration ||
      draftInputs.previous_rainfall !== submittedInputs.previous_rainfall
    );
  }, [draftInputs, submittedInputs]);

  const simValidZones = useMemo(
    () => (simResult?.zones || []).filter(isValidZoneRecord),
    [simResult]
  );

  const simSummaryCounts = useMemo(
    () => computeValidCounts(simValidZones),
    [simValidZones]
  );

  const simSelectedZone = useMemo(() => {
    return (
      simValidZones.find((z) => z.zone_name === selectedZoneName) ||
      simValidZones[0] ||
      null
    );
  }, [simValidZones, selectedZoneName]);

  const simHighestRiskZone = useMemo(() => {
    if (simValidZones.length === 0) return null;
    return simValidZones.reduce((best, cur) => (cur.WRS > best.WRS ? cur : best));
  }, [simValidZones]);

  const simCompareChartData = useMemo(() => {
    return [...simValidZones]
      .sort((a, b) => b.WRS - a.WRS)
      .map((z) => ({
        zone_name: z.zone_name,
        score: Number((z.WRS * 100).toFixed(1)),
        risk_level: z.risk_level,
        color: RISK_HEX[z.risk_level] || '#94A3B8',
      }));
  }, [simValidZones]);

  const hasSimReliabilityWarning = Boolean(
    (simResult?.exceeded_features && simResult.exceeded_features.length > 0) ||
      simValidZones.some((z) => z.out_of_training_range)
  );

  const intensityMin = simConfig?.intensity_range?.min ?? 0;
  const intensityMax = simConfig?.intensity_range?.max ?? 100;
  const durationChoices = (simConfig?.duration_options || [1, 3, 6, 12, 24]) as Array<
    1 | 3 | 6 | 12 | 24
  >;
  const prevRainPresets = simConfig?.previous_rainfall_presets || [0, 40, 120];
  const draftTotalNewRain = Math.round(draftInputs.intensity * draftInputs.duration);
  const submittedTotalNewRain = submittedInputs
    ? Math.round(submittedInputs.intensity * submittedInputs.duration)
    : null;

  return (
    <div className={styles.pageWrapper}>
      {/* Sub-Navigation Bar matching unified Forest-Green / Mint theme */}
      <div className={styles.subNavBar}>
        <div className={styles.subNavInner}>
          <div className={styles.brandGroup}>
            <div className={styles.brandBadge}>
              <CloudRain size={20} />
            </div>
            <div>
              <h1 className={styles.brandTitle}>Mumbai RainSafe</h1>
              <div className={styles.brandSubtitle}>
                Rainfall &amp; Waterlogging Risk &bull; Western Suburbs (Bandra – Borivali)
              </div>
            </div>
          </div>

          <div className={styles.tabRow} role="tablist" aria-label="Flood monitor sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'live'}
              className={`${styles.tabBtn} ${activeTab === 'live' ? styles.tabBtnActive : ''}`}
              onClick={() => handleTabChange('live')}
            >
              <Droplets size={15} /> Live Conditions
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'historical'}
              className={`${styles.tabBtn} ${activeTab === 'historical' ? styles.tabBtnActive : ''}`}
              onClick={() => handleTabChange('historical')}
            >
              <History size={15} /> Past Rainfall
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'simulate'}
              className={`${styles.tabBtn} ${activeTab === 'simulate' ? styles.tabBtnActive : ''}`}
              onClick={() => handleTabChange('simulate')}
            >
              <Sliders size={15} /> What If It Rains?
            </button>
          </div>
        </div>
      </div>

      <div className={styles.mainContainer}>
        {/* ===================== TAB 1: LIVE CONDITIONS ===================== */}
        {activeTab === 'live' && (
          <>
            <div className={styles.overviewBar}>
              <div className={styles.overviewLeft}>
                <div className={styles.overviewIconCircle}>
                  <CloudRain size={24} />
                </div>
                <div>
                  <h2 className={styles.overviewHeading}>Current rainfall conditions</h2>
                  <div className={styles.overviewSub}>
                    Mumbai Western Suburbs &bull;{' '}
                    {isLiveStaleOrError
                      ? '0 of 9 areas available (live feed paused)'
                      : `${liveSummary.validCount} of 9 areas reporting`}
                  </div>
                </div>
              </div>

              <div className={styles.overviewCenter}>
                <div className={styles.bigMetric}>
                  {liveSummary.avgRain1h !== null
                    ? `${liveSummary.avgRain1h.toFixed(1)} mm/hr`
                    : 'Unavailable'}
                </div>
                <div className={styles.bigMetricLabel}>
                  Average hourly rainfall accumulation
                </div>
              </div>

              <div className={styles.overviewRight}>
                <div className={styles.timeStack}>
                  <span>
                    Observation:{' '}
                    <strong>
                      {liveData?.timestamp ? formatLiveTimestamp(liveData.timestamp) : 'Unavailable'}
                    </strong>
                  </span>
                  <span>
                    Last fetched: <strong>{lastSuccessFetchTime || 'Pending'}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={loadLiveConditions}
                  disabled={liveLoading}
                >
                  <RefreshCw size={15} />
                  {liveLoading ? 'Refreshing...' : 'Refresh'}
                </button>
              </div>
            </div>

            {isLiveStaleOrError && (
              <div className={`${styles.alertBanner} ${styles.alertWarning}`} role="alert">
                <div>
                  <strong>Live rainfall update unavailable.</strong>{' '}
                  {liveError ||
                    liveData?.warning ||
                    'Current readings could not be verified. Current risk values have been cleared and areas are shown in grey.'}
                  {liveData?.timestamp && (
                    <span>
                      {' '}
                      Last older snapshot timestamp: {formatLiveTimestamp(liveData.timestamp)}.
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Four Risk Count Cards */}
            <div className={styles.riskGrid4}>
              <div className={`${styles.riskStatCard} ${styles.riskCardGreen}`}>
                <div className={styles.riskCardIcon} style={{ background: '#dcfce7', color: '#166534' }}>
                  <ShieldCheck size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Low Risk</span>
                  <span className={styles.riskStatValue}>
                    {isLiveStaleOrError ? '—' : liveSummary.counts.Green}
                  </span>
                  <span className={styles.riskStatSub}>Areas (0–24 score)</span>
                </div>
              </div>

              <div className={`${styles.riskStatCard} ${styles.riskCardYellow}`}>
                <div className={styles.riskCardIcon} style={{ background: '#fef9c3', color: '#854d0e' }}>
                  <AlertTriangle size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Moderate Risk</span>
                  <span className={styles.riskStatValue}>
                    {isLiveStaleOrError ? '—' : liveSummary.counts.Yellow}
                  </span>
                  <span className={styles.riskStatSub}>Areas (25–44 score)</span>
                </div>
              </div>

              <div className={`${styles.riskStatCard} ${styles.riskCardOrange}`}>
                <div className={styles.riskCardIcon} style={{ background: '#ffedd5', color: '#9a3412' }}>
                  <Droplets size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>High Risk</span>
                  <span className={styles.riskStatValue}>
                    {isLiveStaleOrError ? '—' : liveSummary.counts.Orange}
                  </span>
                  <span className={styles.riskStatSub}>Areas (45–74 score)</span>
                </div>
              </div>

              <div className={`${styles.riskStatCard} ${styles.riskCardRed}`}>
                <div className={styles.riskCardIcon} style={{ background: '#fee2e2', color: '#991b1b' }}>
                  <AlertTriangle size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Very High Risk</span>
                  <span className={styles.riskStatValue}>
                    {isLiveStaleOrError ? '—' : liveSummary.counts.Red}
                  </span>
                  <span className={styles.riskStatSub}>
                    {liveSummary.unavailableCount > 0
                      ? `${liveSummary.unavailableCount} unavailable`
                      : 'Areas (75–100 score)'}
                  </span>
                </div>
              </div>
            </div>

            {/* 60% Map / 40% Selected Area Split */}
            <div className={styles.split6040}>
              <div className={styles.surfaceCard}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>Waterlogging risk map</h3>
                  <span className={styles.mutedText}>Click an area or chip below to inspect</span>
                </div>
                <FloodZoneMap
                  zoneMetadata={zoneMetadata}
                  zoneRisks={isLiveStaleOrError ? [] : liveValidZones}
                  hospitals={hospitals}
                  hospitalImpacts={hospitalImpact?.hospitals || []}
                  selectedZoneName={selectedZoneName}
                  isStale={isLiveStaleOrError}
                  layer={mapLayer}
                  onLayerChange={setMapLayer}
                  onSelectZone={setSelectedZoneName}
                  emptyLabel="Unavailable"
                />
              </div>

              <div className={styles.surfaceCard}>
                <div className={styles.fieldGroup}>
                  <label htmlFor="live-area-select" className={styles.fieldLabelRow}>
                    Selected area
                  </label>
                  <select
                    id="live-area-select"
                    className={styles.selectInput}
                    value={selectedZoneName}
                    onChange={(e) => setSelectedZoneName(e.target.value)}
                  >
                    {localityOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                {liveSelectedZone && !isLiveStaleOrError ? (
                  <>
                    <div className={styles.heroScoreRow}>
                      <span
                        className={`${styles.riskBadgePill} ${riskPillClass(
                          liveSelectedZone.risk_level
                        )}`}
                      >
                        {publicRiskLabel(liveSelectedZone.risk_level)} risk
                      </span>
                      <div className={styles.scoreBox}>
                        <div className={styles.scoreBig}>
                          {formatScore(liveSelectedZone.WRS)}
                        </div>
                        <div className={styles.scoreHint}>Risk score (not probability)</div>
                      </div>
                    </div>

                    <div className={styles.miniMetricGrid}>
                      <div className={styles.miniMetricBox}>
                        <div className={styles.miniMetricLabel}>Rain in last hour</div>
                        <div className={styles.miniMetricVal}>
                          {formatMm(liveSelectedZone.rainfall_1hr_mm)}
                        </div>
                      </div>
                      <div className={styles.miniMetricBox}>
                        <div className={styles.miniMetricLabel}>Rain in last 24 hours</div>
                        <div className={styles.miniMetricVal}>
                          {formatMm(liveSelectedZone.rainfall_24hr_mm)}
                        </div>
                      </div>
                    </div>

                    <div className={styles.chartSection}>
                      <div className={styles.chartHeaderRow}>
                        <span className={styles.chartTitle}>
                          Recent rainfall (last {trendWindowHours} hours)
                        </span>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() =>
                            setTrendWindowHours((prev) => (prev === 6 ? 24 : 6))
                          }
                        >
                          {trendWindowHours === 6 ? 'Show 24h' : 'Show 6h'}
                        </button>
                      </div>
                      <div style={{ width: '100%', height: 175 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={liveTrendSeries}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2ece6" vertical={false} />
                            <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#506962' }} />
                            <YAxis
                              unit=" mm"
                              width={48}
                              tick={{ fontSize: 11, fill: '#506962' }}
                            />
                            <Tooltip
                              formatter={(val) => [`${val} mm`, 'Hourly rain']}
                            />
                            <Bar dataKey="rainMm" fill="#09664f" radius={[5, 5, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className={styles.precautionBox}>
                      <div className={styles.precautionTitle}>
                        <ShieldCheck size={16} /> Recommended precautions
                      </div>
                      <p className={styles.precautionBody}>
                        {extractAdvisory(liveSelectedZone) ||
                          extractExplanation(liveSelectedZone) ||
                          'Avoid known waterlogging spots and follow official civic advisories.'}
                      </p>
                      {extractExplanation(liveSelectedZone) &&
                        extractAdvisory(liveSelectedZone) && (
                          <p
                            className={styles.precautionBody}
                            style={{ marginTop: 6, color: '#506962', fontSize: '0.76rem' }}
                          >
                            {extractExplanation(liveSelectedZone)}
                          </p>
                        )}
                    </div>

                    <button
                      type="button"
                      className={styles.advancedToggleBtn}
                      aria-expanded={showLiveAdvanced}
                      onClick={() => setShowLiveAdvanced((p) => !p)}
                    >
                      {showLiveAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      {showLiveAdvanced ? 'Hide advanced indices' : 'Show advanced indices'}
                    </button>

                    {showLiveAdvanced && (
                      <div className={styles.advancedGrid}>
                        {typeof liveSelectedZone.GSI === 'number' && (
                          <div>
                            <div className={styles.advancedCellLabel}>Geography (GSI)</div>
                            <div className={styles.advancedCellVal}>
                              {liveSelectedZone.GSI.toFixed(3)}
                            </div>
                          </div>
                        )}
                        {typeof liveSelectedZone.DSI === 'number' && (
                          <div>
                            <div className={styles.advancedCellLabel}>Drainage (DSI)</div>
                            <div className={styles.advancedCellVal}>
                              {liveSelectedZone.DSI.toFixed(3)}
                            </div>
                          </div>
                        )}
                        {typeof liveSelectedZone.RSI === 'number' && (
                          <div>
                            <div className={styles.advancedCellLabel}>Rainfall (RSI)</div>
                            <div className={styles.advancedCellVal}>
                              {liveSelectedZone.RSI.toFixed(3)}
                            </div>
                          </div>
                        )}
                        {typeof liveSelectedZone.CSI === 'number' && (
                          <div>
                            <div className={styles.advancedCellLabel}>Combined (CSI)</div>
                            <div className={styles.advancedCellVal}>
                              {liveSelectedZone.CSI.toFixed(3)}
                            </div>
                          </div>
                        )}
                        {typeof liveSelectedZone.WDSF === 'number' && (
                          <div>
                            <div className={styles.advancedCellLabel}>Watershed (WDSF)</div>
                            <div className={styles.advancedCellVal}>
                              {liveSelectedZone.WDSF.toFixed(3)}
                            </div>
                          </div>
                        )}
                        {typeof liveSelectedZone.ml_wrs === 'number' && (
                          <div>
                            <div className={styles.advancedCellLabel}>ML comparison</div>
                            <div className={styles.advancedCellVal}>
                              {(liveSelectedZone.ml_wrs * 100).toFixed(1)}/100
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className={`${styles.alertBanner} ${styles.alertWarning}`}>
                    Area metrics are currently unavailable. Please use Refresh once live data resumes.
                  </div>
                )}
              </div>
            </div>

            {/* Expandable View All Areas Table */}
            <div className={styles.surfaceCard}>
              <button
                type="button"
                className={styles.accordionBtn}
                aria-expanded={showAllAreasTable}
                onClick={() => setShowAllAreasTable((p) => !p)}
              >
                <span>View all areas ({liveValidZones.length || 9} localities)</span>
                {showAllAreasTable ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
              </button>

              {showAllAreasTable && (
                <div className={styles.tableWrap}>
                  <table className={styles.dataTable}>
                    <thead>
                      <tr>
                        <th>
                          <button type="button" className={styles.sortThBtn} onClick={() => toggleSort('zone_name')}>
                            Area <ArrowUpDown size={12} />
                          </button>
                        </th>
                        <th>
                          <button type="button" className={styles.sortThBtn} onClick={() => toggleSort('rainfall_1hr_mm')}>
                            1h Rain <ArrowUpDown size={12} />
                          </button>
                        </th>
                        <th>
                          <button type="button" className={styles.sortThBtn} onClick={() => toggleSort('rainfall_24hr_mm')}>
                            24h Rain <ArrowUpDown size={12} />
                          </button>
                        </th>
                        <th>
                          <button type="button" className={styles.sortThBtn} onClick={() => toggleSort('WRS')}>
                            Risk Score <ArrowUpDown size={12} />
                          </button>
                        </th>
                        <th>
                          <button type="button" className={styles.sortThBtn} onClick={() => toggleSort('risk_level')}>
                            Risk Level <ArrowUpDown size={12} />
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {isLiveStaleOrError ? (
                        <tr>
                          <td colSpan={5} style={{ textAlign: 'center', color: '#506962' }}>
                            Live area rows cleared while feed is stale or unavailable.
                          </td>
                        </tr>
                      ) : (
                        sortedLiveZones.map((z) => (
                          <tr
                            key={z.zone_name}
                            className={`${styles.tableRowClickable} ${
                              z.zone_name === selectedZoneName ? styles.tableRowSelected : ''
                            }`}
                            onClick={() => setSelectedZoneName(z.zone_name)}
                          >
                            <td><strong>{z.zone_name}</strong></td>
                            <td>{formatMm(z.rainfall_1hr_mm)}</td>
                            <td>{formatMm(z.rainfall_24hr_mm)}</td>
                            <td><strong>{formatScore(z.WRS)}</strong></td>
                            <td>
                              <span className={`${styles.riskBadgePill} ${riskPillClass(z.risk_level)}`}>
                                {publicRiskLabel(z.risk_level)}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Hospital Road-Access Snapshot */}
            {hospitalImpact && hospitalImpact.hospitals.length > 0 && (
              <div className={styles.surfaceCard}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>
                    <HospitalIcon size={17} /> Nearby hospital road-access conditions
                  </h3>
                  <span className={styles.mutedText}>
                    Corridor hospitals linked to current area conditions
                  </span>
                </div>
                <div className={styles.tableWrap}>
                  <table className={styles.dataTable}>
                    <thead>
                      <tr>
                        <th>Hospital</th>
                        <th>Nearest Area</th>
                        <th>Available ER / ICU</th>
                        <th>Approach Risk</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hospitalImpact.hospitals.slice(0, 6).map((h) => (
                        <tr
                          key={h.hospital_id}
                          className={styles.tableRowClickable}
                          onClick={() => h.nearest_zone && setSelectedZoneName(h.nearest_zone)}
                        >
                          <td><strong>{h.name}</strong></td>
                          <td>{h.nearest_zone || 'Mumbai'}</td>
                          <td>{h.available_emergency_beds} ER &bull; {h.available_icu_beds} ICU</td>
                          <td>
                            <span
                              className={`${styles.riskBadgePill} ${riskPillClass(
                                h.flood_risk_level,
                                isLiveStaleOrError
                              )}`}
                            >
                              {publicRiskLabel(h.flood_risk_level, isLiveStaleOrError)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className={styles.footerNote}>
              Source: {liveData?.source || 'Live weather feed'} &bull; Observation:{' '}
              {liveData?.timestamp ? formatLiveTimestamp(liveData.timestamp) : 'Unavailable'} &bull;{' '}
              {liveData?.disclaimer ||
                'Experimental risk assessment, not an official warning or validated waterlogging forecast.'}
            </div>
          </>
        )}

        {/* ===================== TAB 2: PAST RAINFALL EVENTS ===================== */}
        {activeTab === 'historical' && (
          <>
            <div className={styles.overviewBar}>
              <div className={styles.overviewLeft}>
                <div className={styles.overviewIconCircle}>
                  <History size={24} />
                </div>
                <div>
                  <h2 className={styles.overviewHeading}>Explore past rainfall events</h2>
                  <div className={styles.overviewSub}>
                    Replay how rainfall and waterlogging risk changed during heavy rain events.
                  </div>
                </div>
              </div>

              <div className={styles.overviewRight}>
                <div style={{ minWidth: 260 }}>
                  <label
                    htmlFor="historical-event-select"
                    style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#506962', marginBottom: 4 }}
                  >
                    Featured event
                  </label>
                  <select
                    id="historical-event-select"
                    className={styles.selectInput}
                    value={selectedEventId}
                    onChange={(e) => handleSelectEvent(e.target.value)}
                  >
                    {eventsList.length > 0 ? (
                      eventsList.map((ev) => (
                        <option key={ev.event_id} value={ev.event_id}>
                          {ev.event_name}
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="august_2020">August 2020 - Extreme Rainfall</option>
                        <option value="august_2025">August 2025 - Heavy Rainfall</option>
                      </>
                    )}
                  </select>
                </div>
                {selectedEventSummary && (
                  <span className={`${styles.riskBadgePill} ${styles.riskGrey}`}>
                    {selectedEventSummary.total_hours}-hour event
                  </span>
                )}
              </div>
            </div>

            {historyError && (
              <div className={`${styles.alertBanner} ${styles.alertError}`} role="alert">
                {historyError}
              </div>
            )}

            {/* 4 Event-Wide Summary Cards */}
            <div className={styles.riskGrid4}>
              <div className={styles.riskStatCard}>
                <div className={styles.riskCardIcon} style={{ background: '#e0f2fe', color: '#0369a1' }}>
                  <Droplets size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Peak hourly rain</span>
                  <span className={styles.riskStatValue}>
                    {selectedEventSummary ? `${selectedEventSummary.peak_hourly_rainfall.toFixed(1)} mm` : '—'}
                  </span>
                  <span className={styles.riskStatSub}>Event maximum (1 hr)</span>
                </div>
              </div>

              <div className={styles.riskStatCard}>
                <div className={styles.riskCardIcon} style={{ background: '#e0f2fe', color: '#0369a1' }}>
                  <CloudRain size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Peak daily rain</span>
                  <span className={styles.riskStatValue}>
                    {selectedEventSummary ? `${selectedEventSummary.peak_24hr_rainfall.toFixed(1)} mm` : '—'}
                  </span>
                  <span className={styles.riskStatSub}>Rolling 24h peak</span>
                </div>
              </div>

              <div className={styles.riskStatCard}>
                <div className={styles.riskCardIcon} style={{ background: '#fee2e2', color: '#991b1b' }}>
                  <AlertTriangle size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Highest risk</span>
                  <span className={styles.riskStatValue}>
                    {selectedEventSummary ? publicRiskLabel(selectedEventSummary.maximum_risk) : '—'}
                  </span>
                  <span className={styles.riskStatSub}>Event peak severity</span>
                </div>
              </div>

              <div className={styles.riskStatCard}>
                <div className={styles.riskCardIcon} style={{ background: '#dfeee1', color: '#123a31' }}>
                  <Flag size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Highest-risk area</span>
                  <span className={styles.riskStatValue}>
                    {selectedEventSummary?.peak_zone || '—'}
                  </span>
                  <span className={styles.riskStatSub}>
                    {selectedEventSummary
                      ? `Score ${(selectedEventSummary.peak_wrs * 100).toFixed(1)}/100`
                      : 'Event peak zone'}
                  </span>
                </div>
              </div>
            </div>

            {/* 60% Historical Map / 40% Selected Area Card */}
            <div className={styles.split6040}>
              <div className={styles.surfaceCard}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>Historical risk map</h3>
                  <span className={styles.mutedText}>
                    {currentSnapshot
                      ? `${formatHistoricalFrameLabel(currentSnapshot.timestamp)} (timezone unconfirmed)`
                      : historyLoading
                        ? 'Loading event frames...'
                        : 'No frame loaded'}
                  </span>
                </div>
                <FloodZoneMap
                  zoneMetadata={zoneMetadata}
                  zoneRisks={currentSnapshot?.zones || []}
                  hospitals={hospitals}
                  hospitalImpacts={hospitalImpact?.hospitals || []}
                  selectedZoneName={selectedZoneName}
                  layer={mapLayer}
                  onLayerChange={setMapLayer}
                  onSelectZone={setSelectedZoneName}
                  emptyLabel="Loading"
                />
              </div>

              <div className={styles.surfaceCard}>
                <div className={styles.fieldGroup}>
                  <label htmlFor="history-area-select" className={styles.fieldLabelRow}>
                    Selected area
                  </label>
                  <select
                    id="history-area-select"
                    className={styles.selectInput}
                    value={selectedZoneName}
                    onChange={(e) => setSelectedZoneName(e.target.value)}
                  >
                    {localityOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                {historySelectedZone && currentSnapshot ? (
                  <>
                    <div className={styles.heroScoreRow}>
                      <span
                        className={`${styles.riskBadgePill} ${riskPillClass(
                          historySelectedZone.risk_level
                        )}`}
                      >
                        {publicRiskLabel(historySelectedZone.risk_level)} risk
                      </span>
                      <div className={styles.scoreBox}>
                        <div className={styles.scoreBig}>
                          {formatScore(historySelectedZone.WRS)}
                        </div>
                        <div className={styles.scoreHint}>Waterlogging risk score</div>
                      </div>
                    </div>

                    <div className={styles.miniMetricBox} style={{ marginBottom: 12 }}>
                      <div className={styles.miniMetricLabel}>Replay timestamp</div>
                      <div className={styles.miniMetricVal} style={{ fontSize: '0.92rem' }}>
                        {formatHistoricalFrameLabel(currentSnapshot.timestamp)}
                      </div>
                      <div className={styles.mutedText} style={{ fontSize: '0.7rem', marginTop: 2 }}>
                        Historical timestamp — timezone unconfirmed
                      </div>
                    </div>

                    <div className={styles.miniMetricGrid}>
                      <div className={styles.miniMetricBox}>
                        <div className={styles.miniMetricLabel}>Rain in hour</div>
                        <div className={styles.miniMetricVal}>
                          {formatMm(historySelectedZone.rainfall_1hr_mm)}
                        </div>
                      </div>
                      <div className={styles.miniMetricBox}>
                        <div className={styles.miniMetricLabel}>Rolling 24h rain</div>
                        <div className={styles.miniMetricVal}>
                          {formatMm(historySelectedZone.rainfall_24hr_mm)}
                        </div>
                      </div>
                    </div>

                    <div className={styles.chartSection}>
                      <div className={styles.chartHeaderRow}>
                        <span className={styles.chartTitle}>
                          Rainfall progression (up to current hour)
                        </span>
                      </div>
                      <div style={{ width: '100%', height: 165 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={historyProgressionSeries}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2ece6" vertical={false} />
                            <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#506962' }} />
                            <YAxis
                              unit=" mm"
                              width={48}
                              tick={{ fontSize: 10, fill: '#506962' }}
                            />
                            <Tooltip formatter={(val) => [`${val} mm`, 'Hourly rain']} />
                            <Bar dataKey="rainMm" fill="#09664f" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className={styles.precautionBox}>
                      <div className={styles.precautionTitle}>What happened?</div>
                      <p className={styles.precautionBody}>
                        {extractExplanation(historySelectedZone) ||
                          extractAdvisory(historySelectedZone) ||
                          'Estimated risk score reflects accumulated hourly and 24-hour rainfall up to this replay frame.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      className={styles.advancedToggleBtn}
                      aria-expanded={showHistoryAdvanced}
                      onClick={() => setShowHistoryAdvanced((p) => !p)}
                    >
                      {showHistoryAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      {showHistoryAdvanced ? 'Hide advanced indices' : 'Show advanced indices'}
                    </button>

                    {showHistoryAdvanced && (
                      <div className={styles.advancedGrid}>
                        <div>
                          <div className={styles.advancedCellLabel}>Geography (GSI)</div>
                          <div className={styles.advancedCellVal}>
                            {historySelectedZone.GSI.toFixed(3)}
                          </div>
                        </div>
                        <div>
                          <div className={styles.advancedCellLabel}>Drainage (DSI)</div>
                          <div className={styles.advancedCellVal}>
                            {historySelectedZone.DSI.toFixed(3)}
                          </div>
                        </div>
                        <div>
                          <div className={styles.advancedCellLabel}>ML comparison</div>
                          <div className={styles.advancedCellVal}>
                            {(historySelectedZone.ml_wrs * 100).toFixed(1)}/100
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className={styles.mutedText}>
                    {historyLoading ? 'Loading frame data...' : 'Select an area to inspect.'}
                  </div>
                )}
              </div>
            </div>

            {/* Timeline & Playback Controls directly below the map */}
            <div className={styles.timelineCard}>
              <div className={styles.cardHeader} style={{ marginBottom: 4 }}>
                <h3 className={styles.cardTitle}>
                  Rainfall timeline
                </h3>
                <span className={styles.mutedText}>
                  {eventDetail?.snapshots?.length
                    ? `Frame ${frameIndex + 1} of ${eventDetail.snapshots.length} • ${formatHistoricalFrameLabel(currentSnapshot?.timestamp)} (timezone unconfirmed)`
                    : 'Waiting for timeline'}
                </span>
              </div>

              <input
                type="range"
                aria-label="Replay frame slider"
                className={styles.rangeInput}
                min={0}
                max={Math.max(0, (eventDetail?.snapshots?.length || 1) - 1)}
                value={frameIndex}
                onChange={(e) => {
                  setIsPlaying(false);
                  setFrameIndex(Number(e.target.value));
                }}
                disabled={!eventDetail?.snapshots?.length}
              />

              <div className={styles.timelineControlsRow}>
                <div className={styles.playbackGroup}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setIsPlaying(false);
                      setFrameIndex(0);
                    }}
                    disabled={!eventDetail?.snapshots?.length}
                  >
                    <RotateCcw size={14} /> Restart
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setIsPlaying(false);
                      setFrameIndex((p) => Math.max(0, p - 1));
                    }}
                    disabled={!eventDetail?.snapshots?.length || frameIndex <= 0}
                  >
                    <ChevronLeft size={15} /> Previous
                  </button>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => {
                      const maxIdx = (eventDetail?.snapshots?.length || 1) - 1;
                      if (!isPlaying && frameIndex >= maxIdx) {
                        setFrameIndex(0);
                      }
                      setIsPlaying((p) => !p);
                    }}
                    disabled={!eventDetail?.snapshots?.length}
                  >
                    {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setIsPlaying(false);
                      const maxIdx = (eventDetail?.snapshots?.length || 1) - 1;
                      setFrameIndex((p) => Math.min(maxIdx, p + 1));
                    }}
                    disabled={
                      !eventDetail?.snapshots?.length ||
                      frameIndex >= eventDetail.snapshots.length - 1
                    }
                  >
                    Next <ChevronRight size={15} />
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setIsPlaying(false);
                      setFrameIndex(peakFrameIdx);
                    }}
                    disabled={!eventDetail?.snapshots?.length}
                  >
                    <Flag size={14} /> Peak risk
                  </button>
                </div>

                <div className={styles.presetRow} aria-label="Playback speed">
                  {[0.5, 1, 2, 4].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      className={`${styles.presetPill} ${
                        playSpeed === spd ? styles.presetPillActive : ''
                      }`}
                      onClick={() => setPlaySpeed(spd)}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Compact Current-Frame Risk Distribution (separate from event summary cards) */}
              <div className={styles.compactFrameStrip}>
                <span className={styles.mutedText} style={{ fontWeight: 700, color: '#18352f' }}>
                  Current-frame risk distribution ({currentFrameCounts.validCount} areas):
                </span>
                <div className={styles.compactCounts}>
                  <span className={`${styles.riskBadgePill} ${styles.riskGreen}`}>
                    Low: {currentFrameCounts.counts.Green}
                  </span>
                  <span className={`${styles.riskBadgePill} ${styles.riskYellow}`}>
                    Moderate: {currentFrameCounts.counts.Yellow}
                  </span>
                  <span className={`${styles.riskBadgePill} ${styles.riskOrange}`}>
                    High: {currentFrameCounts.counts.Orange}
                  </span>
                  <span className={`${styles.riskBadgePill} ${styles.riskRed}`}>
                    Very High: {currentFrameCounts.counts.Red}
                  </span>
                </div>
              </div>
            </div>

            {/* Expandable Current-Frame Table */}
            <div className={styles.surfaceCard}>
              <button
                type="button"
                className={styles.accordionBtn}
                aria-expanded={showHistoryTable}
                onClick={() => setShowHistoryTable((p) => !p)}
              >
                <span>All areas at this replay hour</span>
                {showHistoryTable ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
              </button>
              {showHistoryTable && currentSnapshot && (
                <div className={styles.tableWrap}>
                  <table className={styles.dataTable}>
                    <thead>
                      <tr>
                        <th>Area</th>
                        <th>1h Rain</th>
                        <th>24h Rain</th>
                        <th>Score</th>
                        <th>Risk Level</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currentSnapshot.zones.map((z) => (
                        <tr
                          key={z.zone_name}
                          className={`${styles.tableRowClickable} ${
                            z.zone_name === selectedZoneName ? styles.tableRowSelected : ''
                          }`}
                          onClick={() => setSelectedZoneName(z.zone_name)}
                        >
                          <td><strong>{z.zone_name}</strong></td>
                          <td>{formatMm(z.rainfall_1hr_mm)}</td>
                          <td>{formatMm(z.rainfall_24hr_mm)}</td>
                          <td><strong>{formatScore(z.WRS)}</strong></td>
                          <td>
                            <span className={`${styles.riskBadgePill} ${riskPillClass(z.risk_level)}`}>
                              {publicRiskLabel(z.risk_level)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className={styles.footerNote}>
              Historical risk estimates &bull; Not confirmed waterlogging records &bull; Replay timestamps do not have confirmed timezone metadata.
            </div>
          </>
        )}

        {/* ===================== TAB 3: WHAT IF IT RAINS? ===================== */}
        {activeTab === 'simulate' && (
          <>
            <div className={styles.overviewBar}>
              <div className={styles.overviewLeft}>
                <div className={styles.overviewIconCircle}>
                  <Sliders size={24} />
                </div>
                <div>
                  <h2 className={styles.overviewHeading}>What if it rains heavily?</h2>
                  <div className={styles.overviewSub}>
                    Test hypothetical rainfall scenarios and inspect end-of-duration risk across Mumbai Western Suburbs.
                  </div>
                </div>
              </div>

              <span className={`${styles.riskBadgePill} ${styles.riskYellow}`}>
                Hypothetical scenario, not a weather forecast
              </span>
            </div>

            {/* 4 Risk Cards Above */}
            <div className={styles.riskGrid4}>
              <div className={`${styles.riskStatCard} ${styles.riskCardGreen}`}>
                <div className={styles.riskCardIcon} style={{ background: '#dcfce7', color: '#166534' }}>
                  <ShieldCheck size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Low Risk</span>
                  <span className={styles.riskStatValue}>
                    {simResult ? simSummaryCounts.counts.Green : '—'}
                  </span>
                  <span className={styles.riskStatSub}>Simulated areas</span>
                </div>
              </div>

              <div className={`${styles.riskStatCard} ${styles.riskCardYellow}`}>
                <div className={styles.riskCardIcon} style={{ background: '#fef9c3', color: '#854d0e' }}>
                  <AlertTriangle size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Moderate Risk</span>
                  <span className={styles.riskStatValue}>
                    {simResult ? simSummaryCounts.counts.Yellow : '—'}
                  </span>
                  <span className={styles.riskStatSub}>Simulated areas</span>
                </div>
              </div>

              <div className={`${styles.riskStatCard} ${styles.riskCardOrange}`}>
                <div className={styles.riskCardIcon} style={{ background: '#ffedd5', color: '#9a3412' }}>
                  <Droplets size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>High Risk</span>
                  <span className={styles.riskStatValue}>
                    {simResult ? simSummaryCounts.counts.Orange : '—'}
                  </span>
                  <span className={styles.riskStatSub}>Simulated areas</span>
                </div>
              </div>

              <div className={`${styles.riskStatCard} ${styles.riskCardRed}`}>
                <div className={styles.riskCardIcon} style={{ background: '#fee2e2', color: '#991b1b' }}>
                  <AlertTriangle size={20} />
                </div>
                <div className={styles.riskStatMeta}>
                  <span className={styles.riskStatTitle}>Very High Risk</span>
                  <span className={styles.riskStatValue}>
                    {simResult ? simSummaryCounts.counts.Red : '—'}
                  </span>
                  <span className={styles.riskStatSub}>
                    {simResult && simSummaryCounts.unavailableCount > 0
                      ? `${simSummaryCounts.unavailableCount} grey (not run)`
                      : 'Simulated areas'}
                  </span>
                </div>
              </div>
            </div>

            {simError && (
              <div className={`${styles.alertBanner} ${styles.alertError}`} role="alert">
                {simError}
              </div>
            )}

            {/* 25% Settings | 45% Simulated Risk Map | 30% Selected Area Results */}
            <div className={styles.simGrid3}>
              {/* Column 1: 25% Rainfall Settings */}
              <div className={styles.surfaceCard}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>Rainfall settings</h3>
                </div>

                {simConfig?.scenarios && simConfig.scenarios.length > 0 && (
                  <div className={styles.fieldGroup}>
                    <label htmlFor="sim-preset-select" className={styles.fieldLabelRow}>
                      Scenario quick-fill
                    </label>
                    <select
                      id="sim-preset-select"
                      className={styles.selectInput}
                      value=""
                      onChange={(e) => {
                        const match = simConfig.scenarios?.find(
                          (s) => s.name === e.target.value
                        );
                        if (match) {
                          setDraftInputs((prev) => ({
                            ...prev,
                            intensity: match.intensity,
                            duration: match.duration,
                            previous_rainfall: match.previous_rainfall,
                          }));
                        }
                      }}
                    >
                      <option value="">Choose a preset scenario...</option>
                      {simConfig.scenarios.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.name} ({s.intensity} mm/hr × {s.duration}h)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={styles.fieldGroup}>
                  <label htmlFor="sim-area-select" className={styles.fieldLabelRow}>
                    Choose area
                  </label>
                  <select
                    id="sim-area-select"
                    className={styles.selectInput}
                    value={draftInputs.zone_name}
                    onChange={(e) =>
                      setDraftInputs((prev) => ({ ...prev, zone_name: e.target.value }))
                    }
                  >
                    <option value="All">All 9 areas</option>
                    {localityOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className={styles.fieldGroup}>
                  <div className={styles.fieldLabelRow}>
                    <label htmlFor="sim-intensity-number">Rainfall intensity</label>
                    <span>{draftInputs.intensity} mm/hr</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Rainfall intensity slider"
                    className={styles.rangeInput}
                    min={intensityMin}
                    max={intensityMax}
                    step={1}
                    value={draftInputs.intensity}
                    onChange={(e) =>
                      setDraftInputs((prev) => ({
                        ...prev,
                        intensity: Math.max(intensityMin, Math.min(intensityMax, Number(e.target.value) || 0)),
                      }))
                    }
                  />
                  <input
                    id="sim-intensity-number"
                    type="number"
                    className={styles.numberInput}
                    min={intensityMin}
                    max={intensityMax}
                    value={draftInputs.intensity}
                    onChange={(e) =>
                      setDraftInputs((prev) => ({
                        ...prev,
                        intensity: Number(e.target.value),
                      }))
                    }
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <span className={styles.fieldLabelRow}>Duration</span>
                  <div className={styles.presetRow}>
                    {durationChoices.map((hr) => (
                      <button
                        key={hr}
                        type="button"
                        className={`${styles.presetPill} ${
                          draftInputs.duration === hr ? styles.presetPillActive : ''
                        }`}
                        onClick={() =>
                          setDraftInputs((prev) => ({ ...prev, duration: hr }))
                        }
                      >
                        {hr}h
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.fieldGroup}>
                  <div className={styles.fieldLabelRow}>
                    <label htmlFor="sim-prev-rain">Previous rainfall (prior 24h)</label>
                    <span>{draftInputs.previous_rainfall} mm</span>
                  </div>
                  <div className={styles.presetRow} style={{ marginBottom: 4 }}>
                    {prevRainPresets.map((mm) => (
                      <button
                        key={mm}
                        type="button"
                        className={`${styles.presetPill} ${
                          draftInputs.previous_rainfall === mm ? styles.presetPillActive : ''
                        }`}
                        onClick={() =>
                          setDraftInputs((prev) => ({ ...prev, previous_rainfall: mm }))
                        }
                      >
                        {mm === 0 ? 'Dry (0 mm)' : `${mm} mm`}
                      </button>
                    ))}
                  </div>
                  <input
                    id="sim-prev-rain"
                    type="number"
                    className={styles.numberInput}
                    min={0}
                    max={2400}
                    value={draftInputs.previous_rainfall}
                    onChange={(e) =>
                      setDraftInputs((prev) => ({
                        ...prev,
                        previous_rainfall: Number(e.target.value),
                      }))
                    }
                  />
                </div>

                <div className={styles.totalRainBox}>
                  <div>
                    <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#18352f' }}>
                      Total new rainfall
                    </div>
                    <div style={{ fontSize: '0.68rem', color: '#506962' }}>
                      Intensity &times; duration
                    </div>
                  </div>
                  <strong style={{ fontSize: '1.15rem', color: '#123a31' }}>
                    {Number.isFinite(draftTotalNewRain) ? `${draftTotalNewRain} mm` : 'Invalid'}
                  </strong>
                </div>

                <button
                  type="button"
                  className={styles.primaryBtn}
                  style={{ width: '100%' }}
                  disabled={simLoading}
                  onClick={() => submitSimulation(draftInputs)}
                >
                  <Play size={15} />
                  {simLoading ? 'Checking risk...' : 'Check risk'}
                </button>
              </div>

              {/* Column 2: 45% Simulated Risk Map */}
              <div className={styles.surfaceCard}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>Simulated risk map</h3>
                  <span className={styles.mutedText}>
                    {submittedInputs
                      ? `${submittedInputs.zone_name === 'All' ? 'All 9 areas' : submittedInputs.zone_name} • ${submittedInputs.intensity} mm/hr for ${submittedInputs.duration}h`
                      : 'No scenario submitted yet'}
                  </span>
                </div>
                <FloodZoneMap
                  zoneMetadata={zoneMetadata}
                  zoneRisks={simValidZones}
                  hospitals={hospitals}
                  hospitalImpacts={hospitalImpact?.hospitals || []}
                  selectedZoneName={selectedZoneName}
                  layer={mapLayer}
                  onLayerChange={setMapLayer}
                  onSelectZone={setSelectedZoneName}
                  emptyLabel="Not simulated"
                />
              </div>

              {/* Column 3: 30% Selected Area Results */}
              <div className={styles.surfaceCard}>
                <div className={styles.fieldGroup}>
                  <label htmlFor="sim-result-area-select" className={styles.fieldLabelRow}>
                    Selected area results
                  </label>
                  <select
                    id="sim-result-area-select"
                    className={styles.selectInput}
                    value={selectedZoneName}
                    onChange={(e) => setSelectedZoneName(e.target.value)}
                  >
                    {localityOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                {isDraftDirty && (
                  <div
                    className={`${styles.alertBanner} ${styles.alertWarning}`}
                    style={{ marginBottom: 12, padding: '9px 11px', fontSize: '0.76rem' }}
                  >
                    Settings changed — showing results from your previous submitted scenario until you click Check risk.
                  </div>
                )}

                {simSelectedZone ? (
                  <>
                    <div className={styles.heroScoreRow}>
                      <span
                        className={`${styles.riskBadgePill} ${riskPillClass(
                          simSelectedZone.risk_level
                        )}`}
                      >
                        {publicRiskLabel(simSelectedZone.risk_level)} risk
                      </span>
                      <div className={styles.scoreBox}>
                        <div className={styles.scoreBig}>
                          {formatScore(simSelectedZone.WRS)}
                        </div>
                        <div className={styles.scoreHint}>End-of-duration score</div>
                      </div>
                    </div>

                    <div className={styles.miniMetricGrid}>
                      <div className={styles.miniMetricBox}>
                        <div className={styles.miniMetricLabel}>Submitted new rain</div>
                        <div className={styles.miniMetricVal}>
                          {submittedTotalNewRain !== null ? `${submittedTotalNewRain} mm` : '—'}
                        </div>
                      </div>
                      <div className={styles.miniMetricBox}>
                        <div className={styles.miniMetricLabel}>Rolling 24h total</div>
                        <div className={styles.miniMetricVal}>
                          {formatMm(simSelectedZone.rainfall_24hr_mm)}
                        </div>
                      </div>
                    </div>

                    <div className={styles.miniMetricBox} style={{ marginBottom: 12 }}>
                      <div className={styles.miniMetricLabel}>Highest-risk area (in scenario)</div>
                      <div className={styles.miniMetricVal}>
                        {simHighestRiskZone
                          ? `${simHighestRiskZone.zone_name} (${formatScore(simHighestRiskZone.WRS)})`
                          : '—'}
                      </div>
                    </div>

                    <div className={styles.precautionBox}>
                      <div className={styles.precautionTitle}>
                        <ShieldCheck size={16} /> Precautions
                      </div>
                      <p className={styles.precautionBody}>
                        {extractAdvisory(simSelectedZone) ||
                          extractExplanation(simSelectedZone) ||
                          'Plan travel carefully and avoid known waterlogging-prone roads.'}
                      </p>
                    </div>

                    {hasSimReliabilityWarning && (
                      <div
                        className={`${styles.alertBanner} ${styles.alertWarning}`}
                        style={{ marginTop: 12, padding: '10px 12px', fontSize: '0.77rem' }}
                      >
                        <div>
                          <strong>Reliability note:</strong> Some rainfall inputs fall outside typical historical ranges used during calibration. Treat extreme scores cautiously.
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className={styles.mutedText}>
                    Click &ldquo;Check risk&rdquo; to evaluate this rainfall scenario.
                  </div>
                )}
              </div>
            </div>

            {/* Compare Areas Bar Chart below the 3 columns */}
            <div className={styles.surfaceCard}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Compare areas (sorted risk scores, 0–100 scale)</h3>
                <span className={styles.mutedText}>
                  {simCompareChartData.length === 1
                    ? 'Single-area run selected'
                    : `${simCompareChartData.length} simulated areas ranked highest to lowest`}
                </span>
              </div>

              {simCompareChartData.length > 0 ? (
                <div style={{ width: '100%', height: 245 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={simCompareChartData}
                      margin={{ top: 20, right: 16, left: 4, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2ece6" vertical={false} />
                      <XAxis dataKey="zone_name" tick={{ fontSize: 12, fill: '#18352f', fontWeight: 600 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#506962' }} />
                      <Tooltip
                        formatter={(val) => [`${val}/100`, 'Risk score']}
                      />
                      <Bar dataKey="score" radius={[6, 6, 0, 0]} maxBarSize={54}>
                        {simCompareChartData.map((entry) => (
                          <Cell key={entry.zone_name} fill={entry.color} />
                        ))}
                        <LabelList
                          dataKey="score"
                          position="top"
                          style={{ fontSize: 11, fontWeight: 700, fill: '#18352f' }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className={styles.mutedText}>Run a scenario to compare area risk scores.</div>
              )}
            </div>

            <div className={styles.footerNote}>
              This is a hypothetical rainfall scenario, not a weather forecast or official waterlogging warning.
            </div>
          </>
        )}
      </div>
    </div>
  );
}
