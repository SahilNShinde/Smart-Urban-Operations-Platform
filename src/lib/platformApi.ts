import { API_BASE_URL } from './hospitalApi';

export interface PlatformStatusResponse {
  status: string;
  checked_at: string;
  apis: {
    hospitals: {
      status: string;
      storage_backend: string;
      postgis_enabled: boolean;
      demo_mode: boolean;
      total_hospitals: number;
      ready_hospitals: number;
      available_emergency_beds: number;
      available_icu_beds: number;
      active_emergencies: number;
      active_reservations: number;
    };
    flood_weather: {
      status: string;
      weather_mode: string;
      stale: boolean;
      timestamp: string | null;
      warning: string | null;
      zone_count: number;
      risk_counts: Record<string, number>;
      open_meteo_live: {
        available: boolean;
        rain_mmh: number | null;
        past_24h_mm: number | null;
        temperature_c: number | null;
        humidity_pct: number | null;
      };
    };
    traffic: {
      status: string;
      zones_count: number;
      corridor_pairs: number;
      mapbox_live: boolean;
      sample_borivali_bandra_eta_min: number | null;
    };
    simulation: {
      status: string;
      study_area: string;
      rain_intensity_mmh: number;
      risk_level: string;
      projected_corridor_eta_minutes: number | null;
      corridor_eta_baseline_minutes: number | null;
    };
    eta_models: {
      historical_borivali_bandra: boolean;
      synthetic_ambulance_rain_model: boolean;
    };
    assistant?: {
      status: string;
      gemini_configured: boolean;
      model: string | null;
    };
  };
}

export interface AssistantMetric {
  label: string;
  value: string;
  tone: 'green' | 'yellow' | 'red' | 'blue';
}

export interface AssistantLink {
  label: string;
  href: string;
}

export interface AssistantHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantQueryResponse {
  query: string;
  answer: string;
  engine?: 'gemini' | 'live-telemetry';
  model?: string | null;
  apis_queried: string[];
  metrics: AssistantMetric[];
  links: AssistantLink[];
  generated_at: string;
}

export async function fetchPlatformStatus(
  signal?: AbortSignal
): Promise<PlatformStatusResponse> {
  const res = await fetch(`${API_BASE_URL}/api/platform/status`, {
    signal,
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Platform status failed (${res.status})`);
  }
  return (await res.json()) as PlatformStatusResponse;
}

export async function queryAssistant(
  query: string,
  options?: {
    coords?: { latitude: number; longitude: number };
    history?: AssistantHistoryTurn[];
  }
): Promise<AssistantQueryResponse> {
  const res = await fetch(`${API_BASE_URL}/api/assistant/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      ...(options?.coords
        ? { latitude: options.coords.latitude, longitude: options.coords.longitude }
        : {}),
      ...(options?.history ? { history: options.history.slice(-6) } : {}),
    }),
    cache: 'no-store',
  });
  if (!res.ok) {
    let detail = `Assistant request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      // keep fallback detail
    }
    throw new Error(detail);
  }
  return (await res.json()) as AssistantQueryResponse;
}
