-- Smart Urban Operations Platform - Hospital Management Module
-- PostgreSQL + PostGIS Initialization Script

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS hospitals (
    hospital_id VARCHAR(32) PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    city VARCHAR(100) NOT NULL,
    latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    location GEOGRAPHY(Point, 4326) NOT NULL,
    total_beds INTEGER NOT NULL CHECK (total_beds >= 0),
    occupied_beds INTEGER NOT NULL CHECK (occupied_beds >= 0 AND occupied_beds <= total_beds),
    available_beds INTEGER NOT NULL CHECK (available_beds >= 0),
    total_icu_beds INTEGER NOT NULL CHECK (total_icu_beds >= 0),
    occupied_icu_beds INTEGER NOT NULL DEFAULT 0 CHECK (occupied_icu_beds >= 0 AND occupied_icu_beds <= total_icu_beds),
    available_icu_beds INTEGER NOT NULL CHECK (available_icu_beds >= 0),
    total_emergency_beds INTEGER NOT NULL DEFAULT 10 CHECK (total_emergency_beds >= 0),
    occupied_emergency_beds INTEGER NOT NULL DEFAULT 0 CHECK (occupied_emergency_beds >= 0 AND occupied_emergency_beds <= total_emergency_beds),
    available_emergency_beds INTEGER NOT NULL DEFAULT 10 CHECK (available_emergency_beds >= 0),
    reserved_emergency_beds INTEGER NOT NULL DEFAULT 0 CHECK (reserved_emergency_beds >= 0),
    reserved_icu_beds INTEGER NOT NULL DEFAULT 0 CHECK (reserved_icu_beds >= 0),
    emergency_status VARCHAR(16) NOT NULL DEFAULT 'Active' CHECK (emergency_status IN ('Active', 'Inactive')),
    readiness_status VARCHAR(16) NOT NULL DEFAULT 'Ready' CHECK (readiness_status IN ('Ready', 'Limited', 'Critical', 'Offline')),
    specializations JSONB NOT NULL DEFAULT '[]'::jsonb,
    operator_contact VARCHAR(100),
    is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hospitals_location ON hospitals USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_hospitals_city ON hospitals (city);
CREATE INDEX IF NOT EXISTS idx_hospitals_emergency_status ON hospitals (emergency_status);

CREATE TABLE IF NOT EXISTS emergency_requests (
    request_id VARCHAR(36) PRIMARY KEY,
    ambulance_id VARCHAR(32) NOT NULL,
    patient_latitude DOUBLE PRECISION NOT NULL CHECK (patient_latitude BETWEEN -90 AND 90),
    patient_longitude DOUBLE PRECISION NOT NULL CHECK (patient_longitude BETWEEN -180 AND 180),
    location GEOGRAPHY(Point, 4326) NOT NULL,
    severity VARCHAR(16) NOT NULL CHECK (severity IN ('Critical', 'High', 'Moderate')),
    required_specialization VARCHAR(80) NOT NULL DEFAULT 'General Emergency',
    requires_icu BOOLEAN NOT NULL DEFAULT FALSE,
    patient_notes TEXT,
    status VARCHAR(24) NOT NULL DEFAULT 'SEARCHING' CHECK (
        status IN ('SEARCHING', 'PENDING_HOSPITAL', 'CONFIRMED', 'COMPLETED', 'CANCELLED')
    ),
    assigned_hospital_id VARCHAR(32) REFERENCES hospitals(hospital_id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emergency_requests_location ON emergency_requests USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_emergency_requests_status ON emergency_requests (status);

CREATE TABLE IF NOT EXISTS reservations (
    reservation_id VARCHAR(36) PRIMARY KEY,
    request_id VARCHAR(36) NOT NULL REFERENCES emergency_requests(request_id) ON DELETE CASCADE,
    hospital_id VARCHAR(32) NOT NULL REFERENCES hospitals(hospital_id) ON DELETE CASCADE,
    ambulance_id VARCHAR(32) NOT NULL,
    requires_icu BOOLEAN NOT NULL DEFAULT FALSE,
    required_specialization VARCHAR(80) NOT NULL DEFAULT 'General Emergency',
    distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
    eta_minutes DOUBLE PRECISION NOT NULL DEFAULT 0,
    suitability_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'COMPLETED')
    ),
    bed_code VARCHAR(32),
    rejection_reason TEXT,
    ambulance_notified BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL,
    confirmed_at TIMESTAMPTZ,
    released_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reservations_hospital_status ON reservations (hospital_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_request_status ON reservations (request_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_expires_at ON reservations (expires_at);

-- Prevent more than one CONFIRMED reservation for the same emergency request
CREATE UNIQUE INDEX IF NOT EXISTS uq_reservations_single_confirmed_per_request
    ON reservations (request_id)
    WHERE status = 'CONFIRMED';

CREATE TABLE IF NOT EXISTS ambulances (
    ambulance_id VARCHAR(32) PRIMARY KEY,
    call_sign VARCHAR(64) NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    location GEOGRAPHY(Point, 4326) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'AVAILABLE' CHECK (
        status IN ('AVAILABLE', 'DISPATCHED', 'EN_ROUTE', 'AT_HOSPITAL')
    ),
    target_hospital_id VARCHAR(32) REFERENCES hospitals(hospital_id) ON DELETE SET NULL,
    active_request_id VARCHAR(36) REFERENCES emergency_requests(request_id) ON DELETE SET NULL,
    eta_minutes DOUBLE PRECISION,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ambulances_location ON ambulances USING GIST (location);
