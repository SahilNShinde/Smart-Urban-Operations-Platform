from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, List, Optional

from geoalchemy2 import Geography
from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import TypeDecorator

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def make_wkt_point(longitude: float, latitude: float) -> str:
    return f"SRID=4326;POINT({longitude:.6f} {latitude:.6f})"


class GeoPoint(TypeDecorator):
    """Stores PostGIS GEOGRAPHY(Point, 4326) on PostgreSQL and WKT text on SQLite fallback."""

    impl = Text
    cache_ok = True

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(Geography(geometry_type="POINT", srid=4326))
        return dialect.type_descriptor(Text())


class Hospital(Base):
    __tablename__ = "hospitals"

    hospital_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    city: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    location: Mapped[str] = mapped_column(GeoPoint(), nullable=False)

    total_beds: Mapped[int] = mapped_column(Integer, nullable=False)
    occupied_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    available_beds: Mapped[int] = mapped_column(Integer, nullable=False)

    total_icu_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    occupied_icu_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    available_icu_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    total_emergency_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    occupied_emergency_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    available_emergency_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=10)

    reserved_emergency_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reserved_icu_beds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    emergency_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="Active", index=True
    )
    readiness_status: Mapped[str] = mapped_column(String(16), nullable=False, default="Ready")
    specializations: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    operator_contact: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    is_simulated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        CheckConstraint("total_beds >= 0", name="ck_hospitals_total_beds"),
        CheckConstraint("occupied_beds >= 0", name="ck_hospitals_occupied_beds"),
        CheckConstraint("available_beds >= 0", name="ck_hospitals_available_beds"),
        CheckConstraint("total_icu_beds >= 0", name="ck_hospitals_total_icu"),
        CheckConstraint("occupied_icu_beds >= 0", name="ck_hospitals_occupied_icu"),
        CheckConstraint("available_icu_beds >= 0", name="ck_hospitals_available_icu"),
        CheckConstraint("total_emergency_beds >= 0", name="ck_hospitals_total_emg"),
        CheckConstraint("occupied_emergency_beds >= 0", name="ck_hospitals_occupied_emg"),
        CheckConstraint("available_emergency_beds >= 0", name="ck_hospitals_available_emg"),
        CheckConstraint("reserved_emergency_beds >= 0", name="ck_hospitals_reserved_emg"),
        CheckConstraint("reserved_icu_beds >= 0", name="ck_hospitals_reserved_icu"),
    )


class EmergencyRequest(Base):
    __tablename__ = "emergency_requests"

    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    ambulance_id: Mapped[str] = mapped_column(String(32), nullable=False)
    patient_latitude: Mapped[float] = mapped_column(Float, nullable=False)
    patient_longitude: Mapped[float] = mapped_column(Float, nullable=False)
    location: Mapped[str] = mapped_column(GeoPoint(), nullable=False)

    severity: Mapped[str] = mapped_column(String(16), nullable=False, default="High")
    required_specialization: Mapped[str] = mapped_column(
        String(80), nullable=False, default="General Emergency"
    )
    requires_icu: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    patient_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="SEARCHING", index=True
    )
    assigned_hospital_id: Mapped[Optional[str]] = mapped_column(
        String(32), ForeignKey("hospitals.hospital_id", ondelete="SET NULL"), nullable=True
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class Reservation(Base):
    __tablename__ = "reservations"

    reservation_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    request_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("emergency_requests.request_id", ondelete="CASCADE"), nullable=False
    )
    hospital_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("hospitals.hospital_id", ondelete="CASCADE"), nullable=False
    )
    ambulance_id: Mapped[str] = mapped_column(String(32), nullable=False)

    requires_icu: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    required_specialization: Mapped[str] = mapped_column(
        String(80), nullable=False, default="General Emergency"
    )
    distance_km: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    eta_minutes: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    suitability_score: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)

    status: Mapped[str] = mapped_column(String(24), nullable=False, default="PENDING")
    bed_code: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    ambulance_notified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    released_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        Index("ix_res_hospital_status", "hospital_id", "status"),
        Index("ix_res_request_status", "request_id", "status"),
        Index("ix_res_expires_at", "expires_at"),
    )


class Ambulance(Base):
    __tablename__ = "ambulances"

    ambulance_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    call_sign: Mapped[str] = mapped_column(String(64), nullable=False)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    location: Mapped[str] = mapped_column(GeoPoint(), nullable=False)

    status: Mapped[str] = mapped_column(String(24), nullable=False, default="AVAILABLE")
    target_hospital_id: Mapped[Optional[str]] = mapped_column(
        String(32), ForeignKey("hospitals.hospital_id", ondelete="SET NULL"), nullable=True
    )
    active_request_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("emergency_requests.request_id", ondelete="SET NULL"), nullable=True
    )
    eta_minutes: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
