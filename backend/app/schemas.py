from __future__ import annotations

from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

EmergencyStatusType = Literal["Active", "Inactive"]
ReadinessStatusType = Literal["Ready", "Limited", "Critical", "Offline"]
SeverityType = Literal["Critical", "High", "Moderate"]
ReservationStatusType = Literal[
    "PENDING", "CONFIRMED", "REJECTED", "CANCELLED", "EXPIRED", "COMPLETED"
]


class HospitalRegisterRequest(BaseModel):
    hospital_id: str = Field(..., min_length=2, max_length=32, pattern=r"^[A-Za-z0-9_-]+$")
    name: str = Field(..., min_length=2, max_length=200)
    city: str = Field(..., min_length=2, max_length=100)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    total_beds: int = Field(..., ge=1, le=10000)
    occupied_beds: int = Field(0, ge=0, le=10000)
    total_icu_beds: int = Field(0, ge=0, le=2000)
    occupied_icu_beds: int = Field(0, ge=0, le=2000)
    total_emergency_beds: int = Field(10, ge=0, le=1000)
    occupied_emergency_beds: int = Field(0, ge=0, le=1000)
    emergency_status: EmergencyStatusType = "Active"
    specializations: List[str] = Field(default_factory=lambda: ["General Emergency"])
    operator_contact: Optional[str] = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def validate_bed_capacities(self) -> "HospitalRegisterRequest":
        if self.occupied_beds > self.total_beds:
            raise ValueError("occupied_beds cannot exceed total_beds")
        if self.total_icu_beds > self.total_beds:
            raise ValueError("total_icu_beds cannot exceed total_beds")
        if self.occupied_icu_beds > self.total_icu_beds:
            raise ValueError("occupied_icu_beds cannot exceed total_icu_beds")
        if self.total_emergency_beds > self.total_beds:
            raise ValueError("total_emergency_beds cannot exceed total_beds")
        if self.occupied_emergency_beds > self.total_emergency_beds:
            raise ValueError("occupied_emergency_beds cannot exceed total_emergency_beds")
        return self


class HospitalBedUpdateRequest(BaseModel):
    occupied_beds: Optional[int] = Field(default=None, ge=0, le=10000)
    total_beds: Optional[int] = Field(default=None, ge=1, le=10000)
    occupied_icu_beds: Optional[int] = Field(default=None, ge=0, le=2000)
    total_icu_beds: Optional[int] = Field(default=None, ge=0, le=2000)
    occupied_emergency_beds: Optional[int] = Field(default=None, ge=0, le=1000)
    total_emergency_beds: Optional[int] = Field(default=None, ge=0, le=1000)
    emergency_status: Optional[EmergencyStatusType] = None


class HospitalOut(BaseModel):
    hospital_id: str
    name: str
    city: str
    latitude: float
    longitude: float
    total_beds: int
    occupied_beds: int
    available_beds: int
    total_icu_beds: int
    occupied_icu_beds: int
    available_icu_beds: int
    total_emergency_beds: int
    occupied_emergency_beds: int
    available_emergency_beds: int
    reserved_emergency_beds: int
    reserved_icu_beds: int
    emergency_status: str
    readiness_status: str
    specializations: List[str]
    operator_contact: Optional[str] = None
    is_simulated: bool = False
    occupancy_rate: float
    updated_at: datetime


class HospitalOverviewStats(BaseModel):
    total_hospitals: int
    active_hospitals: int
    total_beds: int
    occupied_beds: int
    available_beds: int
    available_icu_beds: int
    available_emergency_beds: int
    emergency_requests: int
    incoming_ambulances: int
    pending_reservations: int
    confirmed_reservations: int
    demo_mode: bool
    demo_reason: Optional[str] = None
    storage_backend: str


class HospitalRankRequest(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    required_specialization: str = Field(default="General Emergency", max_length=80)
    requires_icu: bool = False
    max_distance_km: float = Field(default=50.0, ge=1.0, le=500.0)
    traffic_speed_kmh: float = Field(default=24.0, ge=5.0, le=120.0)
    limit: int = Field(default=10, ge=1, le=50)


class ScoreBreakdown(BaseModel):
    capacity_score: float
    distance_score: float
    emergency_bed_score: float
    icu_score: float
    specialization_score: float
    readiness_score: float
    eta_score: float


class RankedHospitalOut(BaseModel):
    eta_source: str
    occupancy_rate: float
    availability_updated_at: datetime
    reason: str
    rank: int
    hospital_id: str
    name: str
    city: str
    latitude: float
    longitude: float
    distance_km: float
    eta_minutes: float
    suitability_score: float
    score_breakdown: ScoreBreakdown
    available_beds: int
    available_emergency_beds: int
    available_icu_beds: int
    total_beds: int
    total_icu_beds: int
    readiness_status: str
    emergency_status: str
    specializations: List[str]
    available_facilities: List[str]
    spatial_engine: str


class HospitalRankingResponse(BaseModel):
    stale_count: int
    selected_hospital_id: Optional[str]
    requires_dispatcher_confirmation: bool = True
    patient_latitude: float
    patient_longitude: float
    required_specialization: str
    requires_icu: bool
    spatial_engine: str
    excluded_count: int
    ranked_hospitals: List[RankedHospitalOut]


class AmbulanceLocationUpdate(BaseModel):
    request_id: str = Field(..., min_length=2, max_length=36)
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    eta_minutes: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)


class EmergencyCreateRequest(BaseModel):
    ambulance_id: str = Field(..., min_length=2, max_length=32)
    patient_latitude: float = Field(..., ge=-90.0, le=90.0)
    patient_longitude: float = Field(..., ge=-180.0, le=180.0)
    severity: SeverityType = "High"
    required_specialization: str = Field(default="General Emergency", max_length=80)
    requires_icu: bool = False
    patient_notes: Optional[str] = Field(default=None, max_length=500)


class EmergencyRequestOut(BaseModel):
    request_id: str
    ambulance_id: str
    patient_latitude: float
    patient_longitude: float
    severity: str
    required_specialization: str
    requires_icu: bool
    patient_notes: Optional[str] = None
    status: str
    assigned_hospital_id: Optional[str] = None
    assigned_hospital_name: Optional[str] = None
    confirmed_bed_code: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class ReservationCreateRequest(BaseModel):
    expected_route_eta_minutes: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    request_id: str = Field(..., min_length=2, max_length=36)
    hospital_id: str = Field(..., min_length=2, max_length=32)
    ttl_seconds: Optional[int] = Field(default=None, ge=15, le=3600)


class ReservationDecisionRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=300)


class ReservationOut(BaseModel):
    reservation_id: str
    request_id: str
    hospital_id: str
    hospital_name: str
    ambulance_id: str
    requires_icu: bool
    required_specialization: str
    distance_km: float
    eta_minutes: float
    suitability_score: float
    status: ReservationStatusType
    bed_code: Optional[str] = None
    rejection_reason: Optional[str] = None
    ambulance_notified: bool
    bed_confirmed_for_dispatch: bool
    expires_at: datetime
    confirmed_at: Optional[datetime] = None
    released_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class AmbulanceOut(BaseModel):
    ambulance_id: str
    call_sign: str
    latitude: float
    longitude: float
    status: str
    target_hospital_id: Optional[str] = None
    target_hospital_name: Optional[str] = None
    active_request_id: Optional[str] = None
    eta_minutes: Optional[float] = None
    reservation_confirmed: bool = False
    confirmed_bed_code: Optional[str] = None
    updated_at: datetime


class DashboardSnapshot(BaseModel):
    overview: HospitalOverviewStats
    hospitals: List[HospitalOut]
    emergencies: List[EmergencyRequestOut]
    reservations: List[ReservationOut]
    ambulances: List[AmbulanceOut]
    metadata: Dict[str, object] = Field(default_factory=dict)
