import { API_BASE_URL } from './hospitalApi';

export type RiskLevel = 'Green' | 'Yellow' | 'Orange' | 'Red';

export interface ZoneMetadata {
  zone_id: number;
  zone_name: string;
  latitude: number;
  longitude: number;
  elevation_m: number;
  distance_to_coast_m: number;
  distance_to_nearest_waterway_m: number;
  drainage_density_km_per_km2: number;
  distance_to_nearest_drain_m: number;
  watershed_drainage_density: number;
}

export interface RiskExplanationObject {
  reasons?: string[];
  advisory?: string;
}

export interface ZoneRiskRecord {
  zone_id: number;
  zone_name: string;
  timestamp?: string;
  latitude?: number;
  longitude?: number;
  rainfall_1hr_mm: number;
  rainfall_3hr_mm: number;
  rainfall_6hr_mm: number;
  rainfall_24hr_mm: number;
  rainfall_48hr_mm: number;
  temperature_2m?: number;
  relative_humidity_2m?: number;
  wind_speed_10m?: number;
  RSI: number;
  GSI: number;
  DSI: number;
  WDSF: number;
  CSI: number;
  WRS: number;
  ml_wrs: number;
  ml_wrs_raw?: number;
  risk_level: RiskLevel;
  ml_risk_level?: RiskLevel;
  risk_label: string;
  risk_color: string;
  advisory?: string;
  risk_explanation?: string | RiskExplanationObject;
  out_of_training_range?: boolean;
  absolute_error?: number;
}

export interface RiskCounts {
  Green: number;
  Yellow: number;
  Orange: number;
  Red: number;
}

export interface LiveFloodResponse {
  mode: string;
  source?: string;
  timestamp: string;
  timezone?: string;
  stale?: boolean;
  cached?: boolean;
  warning?: string;
  primary_score?: string;
  risk_counts: RiskCounts;
  zones: ZoneRiskRecord[];
  trends?: ZoneRiskRecord[];
  disclaimer?: string;
}

export interface PredictFloodResponse {
  mode: string;
  primary_score: string;
  result: ZoneRiskRecord;
  disclaimer?: string;
}

export interface SimulateFloodResponse {
  mode: string;
  inputs: {
    zone_name: string;
    intensity: number;
    duration: number;
    previous_rainfall: number;
  };
  primary_score: string;
  exceeded_features: string[];
  risk_counts: RiskCounts;
  zones: ZoneRiskRecord[];
  disclaimer?: string;
}

export interface SimulatorConfigScenario {
  name: string;
  intensity: number;
  duration: 1 | 3 | 6 | 12 | 24;
  previous_rainfall: number;
}

export interface SimulatorConfigResponse {
  project?: string;
  mode?: string;
  primary_score?: string;
  intensity_range?: { min: number; max: number };
  duration_options?: number[];
  previous_rainfall_presets?: number[];
  training_ranges?: Record<string, { min: number; max: number }>;
  thresholds?: Record<string, number>;
  risk_colors?: Record<string, string>;
  risk_labels?: Record<string, string>;
  advisories?: Record<string, string>;
  assumptions?: string[];
  disclaimer?: string;
  scenarios?: SimulatorConfigScenario[];
}

export interface HistoricalEventSummary {
  event_id: string;
  event_name: string;
  start_date: string;
  end_date: string;
  dataset_partition: string;
  total_records: number;
  total_hours: number;
  peak_hourly_rainfall: number;
  peak_24hr_rainfall: number;
  peak_wrs: number;
  peak_zone: string;
  peak_timestamp: string;
  maximum_risk: RiskLevel;
}

export interface HistoricalSnapshotFrame {
  frame_index: number;
  timestamp: string;
  zones: ZoneRiskRecord[];
  risk_counts?: RiskCounts;
  average_wrs?: number;
  maximum_wrs?: number;
  average_hourly_rainfall?: number;
  high_risk_zones?: number;
}

export interface HistoricalEventDetail {
  mode: string;
  event_id: string;
  timezone?: string;
  primary_score?: string;
  timeline: {
    total_frames: number;
    start_frame: number;
    end_frame: number;
    default_frame: number;
    peak_frame: number;
    time_step_hours: number;
    playback_interval_ms: number;
    playback_speeds: number[];
    timestamps: string[];
    highlights?: {
      first_high_risk?: { frame_index: number; timestamp: string };
      peak_risk?: { frame_index: number; timestamp: string };
      maximum_coverage?: { frame_index: number; timestamp: string };
    };
  };
  snapshots: HistoricalSnapshotFrame[];
  zone_trends?: Record<string, ZoneRiskRecord[]>;
}

export interface HospitalFloodImpactItem {
  hospital_id: string;
  name: string;
  readiness_status: string;
  available_emergency_beds: number;
  available_icu_beds: number;
  nearest_zone: string | null;
  flood_risk_level: RiskLevel | null;
  flood_risk_label: string | null;
  flood_wrs: number | null;
  rainfall_1hr_mm: number | null;
  advisory: string | null;
}

export interface HospitalFloodImpactResponse {
  rainsafe_connected: boolean;
  weather_mode: string;
  stale: boolean;
  timestamp: string | null;
  warning: string | null;
  zones: ZoneRiskRecord[];
  hospitals: HospitalFloodImpactItem[];
}

export function extractExplanation(zone: ZoneRiskRecord): string {
  if (!zone.risk_explanation) return '';
  if (typeof zone.risk_explanation === 'string') return zone.risk_explanation;
  return (zone.risk_explanation.reasons || []).join(' ');
}

export function extractAdvisory(zone: ZoneRiskRecord): string {
  if (zone.advisory) return zone.advisory;
  if (zone.risk_explanation && typeof zone.risk_explanation === 'object') {
    return zone.risk_explanation.advisory || '';
  }
  return '';
}

async function floodFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    cache: 'no-store',
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const err = await response.json();
      if (typeof err?.detail === 'string') detail = err.detail;
    } catch {
      // keep default message
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export function fetchFloodZones(signal?: AbortSignal): Promise<{ zones: ZoneMetadata[] }> {
  return floodFetch<{ zones: ZoneMetadata[] }>('/api/flood/zones', { signal });
}

export function fetchLiveFlood(signal?: AbortSignal): Promise<LiveFloodResponse> {
  return floodFetch<LiveFloodResponse>('/api/flood/live', { signal });
}

export function fetchSimulatorConfig(signal?: AbortSignal): Promise<SimulatorConfigResponse> {
  return floodFetch<SimulatorConfigResponse>('/api/flood/simulator/config', { signal });
}

export function predictZoneFlood(payload: {
  zone_name: string;
  rainfall_1hr_mm: number;
  rainfall_3hr_mm: number;
  rainfall_6hr_mm: number;
  rainfall_24hr_mm: number;
  rainfall_48hr_mm: number;
}, signal?: AbortSignal): Promise<PredictFloodResponse> {
  return floodFetch<PredictFloodResponse>('/api/flood/predict', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export function simulateFlood(payload: {
  zone_name: string;
  intensity: number;
  duration: 1 | 3 | 6 | 12 | 24;
  previous_rainfall: number;
}, signal?: AbortSignal): Promise<SimulateFloodResponse> {
  return floodFetch<SimulateFloodResponse>('/api/flood/simulate', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export function fetchHistoricalEvents(signal?: AbortSignal): Promise<{ events: HistoricalEventSummary[] }> {
  return floodFetch<{ events: HistoricalEventSummary[] }>('/api/flood/historical/events', { signal });
}

export function fetchHistoricalEvent(eventId: string, signal?: AbortSignal): Promise<HistoricalEventDetail> {
  return floodFetch<HistoricalEventDetail>(
    `/api/flood/historical/${encodeURIComponent(eventId)}`,
    { signal }
  );
}

export function fetchHospitalFloodImpact(params?: {
  rain_intensity_mm_hr?: number;
  rain_duration_hr?: number;
}, signal?: AbortSignal): Promise<HospitalFloodImpactResponse> {
  const qs = new URLSearchParams();
  if (params?.rain_intensity_mm_hr !== undefined) {
    qs.set('rain_intensity_mm_hr', String(params.rain_intensity_mm_hr));
  }
  if (params?.rain_duration_hr !== undefined) {
    qs.set('rain_duration_hr', String(params.rain_duration_hr));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return floodFetch<HospitalFloodImpactResponse>(`/api/hospitals/flood-impact${suffix}`, { signal });
}
