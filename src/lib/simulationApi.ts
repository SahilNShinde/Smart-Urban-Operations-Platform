import { API_BASE_URL, WS_BASE_URL } from './hospitalApi';

export type SimulationRiskLevel =
  | 'Low'
  | 'Moderate'
  | 'High'
  | 'Very high'
  | 'Not simulated'
  | 'No data';

export interface StudyAreaResult {
  id: string;
  name: string;
  corridor_label: string;
  center: [number, number];
  elevation_m: number;
  risk_level: SimulationRiskLevel;
  risk_score: number;
  estimated_waterlogging_cm: number;
  drainage_load_pct: number;
  delay_multiplier: number;
  projected_corridor_eta_minutes: number | null;
  why_estimate: string;
  precautions: string;
}

export interface SimulationGeoJson {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    id: string;
    properties: StudyAreaResult & { selected: boolean };
    geometry: {
      type: 'Polygon';
      coordinates: number[][][];
    };
  }>;
}

export interface SimulationSnapshot {
  scenario: {
    study_area: string;
    rainfall_risk: string;
    rain_intensity_mmh: number;
    duration_hours: number;
    total_mm: number;
    is_custom: boolean;
    previous_24h_mm: number;
  };
  selected_result: StudyAreaResult;
  areas: Record<string, StudyAreaResult>;
  geojson: SimulationGeoJson;
  traffic: {
    source: string;
    mapbox_live: boolean;
    corridor_eta_minutes: number | null;
    corridor_distance_km: number | null;
    checked_at: string;
  };
  simulated_at: string;
}

export interface SimulationRunPayload {
  study_area: string;
  rain_intensity_mmh: number;
  duration_hours: number;
  custom_total_mm: number | null;
  previous_24h_mm: number;
}

export interface LiveWeatherSnapshot {
  available: boolean;
  source: string;
  rain_mmh: number | null;
  past_24h_mm: number | null;
  temperature_c: number | null;
  humidity_pct: number | null;
  observed_at: string;
}

export const SIMULATION_WS_URL = `${WS_BASE_URL}/ws/simulation`;

async function simRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`Simulation request failed (${response.status})`);
  }
  return (await response.json()) as T;
}

export function fetchSimulationState(signal?: AbortSignal): Promise<SimulationSnapshot> {
  return simRequest<SimulationSnapshot>('/api/simulation/state', { signal });
}

export function runSimulationScenario(
  payload: SimulationRunPayload,
  signal?: AbortSignal,
): Promise<SimulationSnapshot> {
  return simRequest<SimulationSnapshot>('/api/simulation/run', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export function resetSimulationScenario(signal?: AbortSignal): Promise<SimulationSnapshot> {
  return simRequest<SimulationSnapshot>('/api/simulation/reset', {
    method: 'POST',
    signal,
  });
}

export function fetchLiveMumbaiWeather(signal?: AbortSignal): Promise<LiveWeatherSnapshot> {
  return simRequest<LiveWeatherSnapshot>('/api/simulation/live-weather', { signal });
}

