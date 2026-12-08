export type EmergencyStatus = 'Active' | 'Inactive';
export type ReadinessStatus = 'Ready' | 'Limited' | 'Critical' | 'Offline';
export type SeverityLevel = 'Critical' | 'High' | 'Moderate';
export type ReservationStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'COMPLETED';

export interface Hospital {
  hospital_id: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
  total_beds: number;
  occupied_beds: number;
  available_beds: number;
  total_icu_beds: number;
  occupied_icu_beds: number;
  available_icu_beds: number;
  total_emergency_beds: number;
  occupied_emergency_beds: number;
  available_emergency_beds: number;
  reserved_emergency_beds: number;
  reserved_icu_beds: number;
  emergency_status: EmergencyStatus;
  readiness_status: ReadinessStatus;
  specializations: string[];
  operator_contact?: string | null;
  is_simulated: boolean;
  occupancy_rate: number;
  nearest_zone?: string | null;
  flood_risk_level?: string | null;
  flood_wrs?: number | null;
  updated_at: string;
}

export interface HospitalOverviewStats {
  total_hospitals: number;
  active_hospitals: number;
  total_beds: number;
  occupied_beds: number;
  available_beds: number;
  available_icu_beds: number;
  available_emergency_beds: number;
  emergency_requests: number;
  incoming_ambulances: number;
  pending_reservations: number;
  confirmed_reservations: number;
  demo_mode: boolean;
  demo_reason?: string | null;
  storage_backend: string;
}

export interface ScoreBreakdown {
  capacity_score: number;
  distance_score: number;
  emergency_bed_score: number;
  icu_score: number;
  specialization_score: number;
  readiness_score: number;
  eta_score: number;
}

export interface RankedHospital {
  eta_source: string;
  occupancy_rate: number;
  availability_updated_at: string;
  reason: string;
  rank: number;
  hospital_id: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
  distance_km: number;
  eta_minutes: number;
  suitability_score: number;
  score_breakdown: ScoreBreakdown;
  available_beds: number;
  available_emergency_beds: number;
  available_icu_beds: number;
  total_beds: number;
  total_icu_beds: number;
  readiness_status: ReadinessStatus;
  emergency_status: EmergencyStatus;
  specializations: string[];
  available_facilities: string[];
  spatial_engine: string;
}

export interface HospitalRankingResponse {
  selected_hospital_id: string | null;
  stale_count: number;
  requires_dispatcher_confirmation: boolean;
  patient_latitude: number;
  patient_longitude: number;
  required_specialization: string;
  requires_icu: boolean;
  spatial_engine: string;
  excluded_count: number;
  ranked_hospitals: RankedHospital[];
}

export interface EmergencyRequest {
  request_id: string;
  ambulance_id: string;
  patient_latitude: number;
  patient_longitude: number;
  severity: SeverityLevel;
  required_specialization: string;
  requires_icu: boolean;
  patient_notes?: string | null;
  status: 'SEARCHING' | 'PENDING_HOSPITAL' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
  assigned_hospital_id?: string | null;
  assigned_hospital_name?: string | null;
  confirmed_bed_code?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Reservation {
  reservation_id: string;
  request_id: string;
  hospital_id: string;
  hospital_name: string;
  ambulance_id: string;
  requires_icu: boolean;
  required_specialization: string;
  distance_km: number;
  eta_minutes: number;
  suitability_score: number;
  status: ReservationStatus;
  bed_code?: string | null;
  rejection_reason?: string | null;
  ambulance_notified: boolean;
  bed_confirmed_for_dispatch: boolean;
  expires_at: string;
  confirmed_at?: string | null;
  released_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AmbulanceUnit {
  ambulance_id: string;
  call_sign: string;
  latitude: number;
  longitude: number;
  status: 'AVAILABLE' | 'DISPATCHED' | 'EN_ROUTE' | 'AT_HOSPITAL';
  target_hospital_id?: string | null;
  target_hospital_name?: string | null;
  active_request_id?: string | null;
  eta_minutes?: number | null;
  reservation_confirmed: boolean;
  confirmed_bed_code?: string | null;
  updated_at: string;
}

export interface DashboardSnapshot {
  overview: HospitalOverviewStats;
  hospitals: Hospital[];
  emergencies: EmergencyRequest[];
  reservations: Reservation[];
  ambulances: AmbulanceUnit[];
  metadata: Record<string, unknown>;
}

export interface HospitalRegisterPayload {
  hospital_id: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
  total_beds: number;
  occupied_beds: number;
  total_icu_beds: number;
  occupied_icu_beds: number;
  total_emergency_beds: number;
  occupied_emergency_beds: number;
  emergency_status: EmergencyStatus;
  specializations: string[];
  operator_contact?: string;
}

export interface HospitalBedUpdatePayload {
  occupied_beds?: number;
  total_beds?: number;
  occupied_icu_beds?: number;
  total_icu_beds?: number;
  occupied_emergency_beds?: number;
  total_emergency_beds?: number;
  emergency_status?: EmergencyStatus;
}

const holdExpiryFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
});

export function formatHoldExpiry(expiresAt: string): string {
  return holdExpiryFormatter.format(new Date(expiresAt)) + ' IST';
}

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_HOSPITAL_API_URL ||
  (typeof window !== 'undefined' && window.location.protocol === 'https:' ? window.location.origin : 'http://127.0.0.1:8000');

export const WS_BASE_URL =
  process.env.NEXT_PUBLIC_HOSPITAL_WS_URL ||
  API_BASE_URL.replace(/^http(s?):\/\//, 'ws$1://');

async function apiRequest<T>(path: string, options?: RequestInit): Promise<T> {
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
      const errBody = await response.json();
      if (typeof errBody?.detail === 'string') {
        detail = errBody.detail;
      } else if (Array.isArray(errBody?.detail)) {
        detail = errBody.detail.map((d: { msg?: string }) => d.msg).join(', ');
      }
    } catch {
      // keep fallback detail
    }
    throw new Error(detail);
  }

  return (await response.json()) as T;
}

export function fetchHospitalSnapshot(signal?: AbortSignal): Promise<DashboardSnapshot> {
  return apiRequest<DashboardSnapshot>('/api/hospitals/snapshot', { signal });
}

export function registerHospital(payload: HospitalRegisterPayload): Promise<Hospital> {
  return apiRequest<Hospital>('/api/hospitals/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateHospitalBeds(
  hospitalId: string,
  payload: HospitalBedUpdatePayload
): Promise<Hospital> {
  return apiRequest<Hospital>(`/api/hospitals/${encodeURIComponent(hospitalId)}/beds`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function rankHospitals(params: {
  latitude: number;
  longitude: number;
  required_specialization: string;
  requires_icu: boolean;
  max_distance_km?: number;
  traffic_speed_kmh?: number;
  limit?: number;
}, signal?: AbortSignal): Promise<HospitalRankingResponse> {
  return apiRequest<HospitalRankingResponse>('/api/hospitals/rank', {
    method: 'POST',
    body: JSON.stringify(params),
    signal,
  });
}

export function createEmergency(payload: {
  ambulance_id: string;
  patient_latitude: number;
  patient_longitude: number;
  severity: SeverityLevel;
  required_specialization: string;
  requires_icu: boolean;
  patient_notes?: string;
}): Promise<EmergencyRequest> {
  return apiRequest<EmergencyRequest>('/api/emergencies', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchNearestHospitals(requestId: string): Promise<HospitalRankingResponse> {
  return apiRequest<HospitalRankingResponse>(
    `/api/emergencies/${encodeURIComponent(requestId)}/nearest`
  );
}

export function createReservation(payload: {
  request_id: string;
  hospital_id: string;
  ttl_seconds?: number;
  expected_route_eta_minutes?: number;
}): Promise<Reservation> {
  return apiRequest<Reservation>('/api/reservations', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function acceptReservation(reservationId: string): Promise<Reservation> {
  return apiRequest<Reservation>(
    `/api/reservations/${encodeURIComponent(reservationId)}/accept`,
    { method: 'POST' }
  );
}

export function rejectReservation(
  reservationId: string,
  reason?: string
): Promise<Reservation> {
  return apiRequest<Reservation>(
    `/api/reservations/${encodeURIComponent(reservationId)}/reject`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }
  );
}

export function cancelReservation(
  reservationId: string,
  reason?: string
): Promise<Reservation> {
  return apiRequest<Reservation>(
    `/api/reservations/${encodeURIComponent(reservationId)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }
  );
}

export function checkinReservation(reservationId: string): Promise<Reservation> {
  return apiRequest<Reservation>(
    `/api/reservations/${encodeURIComponent(reservationId)}/checkin`,
    { method: 'POST' }
  );
}

export function triggerDemoTick(): Promise<{ status: string; demo_mode: boolean }> {
  return apiRequest<{ status: string; demo_mode: boolean }>(
    '/api/hospitals/simulate-tick',
    { method: 'POST' }
  );
}

export function updateAmbulanceLocation(
  ambulanceId: string,
  payload: { request_id: string; latitude: number; longitude: number },
  signal?: AbortSignal,
): Promise<{ eta_minutes: number | null; eta_source: string | null }> {
  return apiRequest(`/api/ambulances/${encodeURIComponent(ambulanceId)}/location`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
    signal,
  });
}
