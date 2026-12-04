-- Seed 3 hospitals strictly inside the Bandra - Borivali corridor
-- Zones covered: Bandra, Andheri, Borivali

INSERT INTO hospitals (
  hospital_id, name, city, latitude, longitude, location,
  total_beds, occupied_beds, available_beds,
  total_icu_beds, occupied_icu_beds, available_icu_beds,
  total_emergency_beds, occupied_emergency_beds, available_emergency_beds,
  reserved_emergency_beds, reserved_icu_beds,
  emergency_status, readiness_status, specializations, operator_contact, is_simulated
) VALUES
(
  'HOSP-001',
  'Lilavati Hospital & Research Centre (Bandra)',
  'Mumbai',
  19.0509,
  72.8286,
  ST_SetSRID(ST_MakePoint(72.8286, 19.0509), 4326)::geography,
  320, 218, 102,
  48, 34, 14,
  26, 14, 12,
  0, 0,
  'Active',
  'Ready',
  '["Trauma", "Cardiac", "Neurology", "General Emergency", "ICU"]'::jsonb,
  '+91-22-2656-8000',
  FALSE
),
(
  'HOSP-002',
  'Kokilaben Dhirubhai Ambani Hospital (Andheri)',
  'Mumbai',
  19.1312,
  72.8251,
  ST_SetSRID(ST_MakePoint(72.8251, 19.1312), 4326)::geography,
  400, 260, 140,
  68, 42, 26,
  30, 16, 14,
  0, 0,
  'Active',
  'Ready',
  '["Cardiac", "Neurology", "Trauma", "Pediatrics", "General Emergency", "ICU"]'::jsonb,
  '+91-22-4269-6969',
  FALSE
),
(
  'HOSP-003',
  'Apex Multispeciality Hospital (Borivali)',
  'Mumbai',
  19.2288,
  72.8567,
  ST_SetSRID(ST_MakePoint(72.8567, 19.2288), 4326)::geography,
  160, 126, 34,
  22, 18, 4,
  16, 12, 4,
  0, 0,
  'Active',
  'Limited',
  '["Trauma", "General Emergency", "Cardiac", "ICU"]'::jsonb,
  '+91-22-2890-4455',
  FALSE
)
ON CONFLICT (hospital_id) DO NOTHING;
