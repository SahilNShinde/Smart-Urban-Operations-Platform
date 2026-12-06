'use client';

import React, { useState } from 'react';
import { X, MapPin } from 'lucide-react';
import type {
  EmergencyStatus,
  Hospital,
  HospitalBedUpdatePayload,
  HospitalRegisterPayload,
} from '@/lib/hospitalApi';
import styles from './HospitalModals.module.css';

const SPECIALIZATION_OPTIONS = [
  'General Emergency',
  'Trauma',
  'Cardiac',
  'Neurology',
  'Burns',
  'Pediatrics',
  'Maternity',
  'Orthopedics',
  'ICU',
];

interface RegisterModalProps {
  open: boolean;
  pickedCoords?: { lat: number; lng: number } | null;
  onRequestMapPick: () => void;
  onClose: () => void;
  onSubmit: (payload: HospitalRegisterPayload) => Promise<void>;
}

export function RegisterHospitalModal({
  open,
  pickedCoords,
  onRequestMapPick,
  onClose,
  onSubmit,
}: RegisterModalProps) {
  const [hospitalId, setHospitalId] = useState('HOSP-011');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Mumbai');
  const [manualCoords, setManualCoords] = useState<{ lat: number; lng: number } | null>(null);
  const latitude = manualCoords?.lat ?? pickedCoords?.lat ?? 19.0896;
  const longitude = manualCoords?.lng ?? pickedCoords?.lng ?? 72.8389;
  const [totalBeds, setTotalBeds] = useState(180);
  const [occupiedBeds, setOccupiedBeds] = useState(95);
  const [totalIcuBeds, setTotalIcuBeds] = useState(24);
  const [occupiedIcuBeds, setOccupiedIcuBeds] = useState(10);
  const [totalEmergencyBeds, setTotalEmergencyBeds] = useState(18);
  const [occupiedEmergencyBeds, setOccupiedEmergencyBeds] = useState(6);
  const [emergencyStatus, setEmergencyStatus] = useState<EmergencyStatus>('Active');
  const [specializations, setSpecializations] = useState<string[]>([
    'General Emergency',
    'Trauma',
    'ICU',
  ]);
  const [operatorContact, setOperatorContact] = useState('+91-22-');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const autoAvailableBeds = Math.max(0, totalBeds - occupiedBeds);
  const autoAvailableIcu = Math.max(0, totalIcuBeds - occupiedIcuBeds);
  const autoAvailableEmergency = Math.max(0, totalEmergencyBeds - occupiedEmergencyBeds);

  const toggleSpec = (spec: string) => {
    setSpecializations((prev) =>
      prev.includes(spec) ? prev.filter((s) => s !== spec) : [...prev, spec]
    );
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        hospital_id: hospitalId.trim(),
        name: name.trim(),
        city: city.trim(),
        latitude,
        longitude,
        total_beds: totalBeds,
        occupied_beds: occupiedBeds,
        total_icu_beds: totalIcuBeds,
        occupied_icu_beds: occupiedIcuBeds,
        total_emergency_beds: totalEmergencyBeds,
        occupied_emergency_beds: occupiedEmergencyBeds,
        emergency_status: emergencyStatus,
        specializations: specializations.length ? specializations : ['General Emergency'],
        operator_contact: operatorContact.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register hospital');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.backdrop}>
      <div className={styles.modal}>
        <div className={styles.modalHeader}>
          <h3>Register New Hospital</h3>
          <button type="button" className={styles.closeBtn} onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className={styles.form}>
          {error && <div className={styles.errorBox}>{error}</div>}
          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Hospital ID</label>
              <input
                value={hospitalId}
                onChange={(e) => setHospitalId(e.target.value)}
                placeholder="HOSP-011"
                required
              />
            </div>
            <div className={styles.field}>
              <label>City</label>
              <input value={city} onChange={(e) => setCity(e.target.value)} required />
            </div>
          </div>

          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Hospital Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Hinduja Healthcare Surgical (Khar)"
                required
              />
            </div>
            <div className={styles.field}>
              <label>Emergency Intake Status</label>
              <select
                value={emergencyStatus}
                onChange={(e) => setEmergencyStatus(e.target.value as EmergencyStatus)}
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className={styles.coordRow}>
            <div className={styles.field} style={{ flex: 1 }}>
              <label>Latitude</label>
              <input
                type="number"
                step="0.00001"
                value={latitude}
                onChange={(e) => setManualCoords({ lat: Number(e.target.value), lng: longitude })}
                required
              />
            </div>
            <div className={styles.field} style={{ flex: 1 }}>
              <label>Longitude</label>
              <input
                type="number"
                step="0.00001"
                value={longitude}
                onChange={(e) => setManualCoords({ lat: latitude, lng: Number(e.target.value) })}
                required
              />
            </div>
            <button
              type="button"
              className={styles.pickBtn}
              onClick={() => {
                setManualCoords(null);
                onRequestMapPick();
              }}
            >
              <MapPin size={14} style={{ display: 'inline', marginRight: 4 }} />
              Pick on Map
            </button>
          </div>

          <div className={styles.grid3}>
            <div className={styles.field}>
              <label>Total Beds</label>
              <input
                type="number"
                min={1}
                value={totalBeds}
                onChange={(e) => setTotalBeds(Number(e.target.value))}
                required
              />
            </div>
            <div className={styles.field}>
              <label>Occupied Beds</label>
              <input
                type="number"
                min={0}
                max={totalBeds}
                value={occupiedBeds}
                onChange={(e) => setOccupiedBeds(Number(e.target.value))}
                required
              />
            </div>
            <div className={styles.field}>
              <label>Operator Contact</label>
              <input
                value={operatorContact}
                onChange={(e) => setOperatorContact(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Total ICU Beds</label>
              <input
                type="number"
                min={0}
                max={totalBeds}
                value={totalIcuBeds}
                onChange={(e) => setTotalIcuBeds(Number(e.target.value))}
              />
            </div>
            <div className={styles.field}>
              <label>Occupied ICU Beds</label>
              <input
                type="number"
                min={0}
                max={totalIcuBeds}
                value={occupiedIcuBeds}
                onChange={(e) => setOccupiedIcuBeds(Number(e.target.value))}
              />
            </div>
          </div>

          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Total Emergency Beds</label>
              <input
                type="number"
                min={0}
                max={totalBeds}
                value={totalEmergencyBeds}
                onChange={(e) => setTotalEmergencyBeds(Number(e.target.value))}
              />
            </div>
            <div className={styles.field}>
              <label>Occupied Emergency Beds</label>
              <input
                type="number"
                min={0}
                max={totalEmergencyBeds}
                value={occupiedEmergencyBeds}
                onChange={(e) => setOccupiedEmergencyBeds(Number(e.target.value))}
              />
            </div>
          </div>

          <div className={styles.calcBanner}>
            <div className={styles.calcItem}>
              <span>Auto-Calculated Available Beds</span>
              <strong>{autoAvailableBeds}</strong>
            </div>
            <div className={styles.calcItem}>
              <span>Auto-Calculated Available ICU</span>
              <strong>{autoAvailableIcu}</strong>
            </div>
            <div className={styles.calcItem}>
              <span>Auto-Calculated Emergency Beds</span>
              <strong>{autoAvailableEmergency}</strong>
            </div>
          </div>

          <div className={styles.field}>
            <label>Available Specializations</label>
            <div className={styles.specsGrid}>
              {SPECIALIZATION_OPTIONS.map((spec) => {
                const active = specializations.includes(spec);
                return (
                  <button
                    type="button"
                    key={spec}
                    onClick={() => toggleSpec(spec)}
                    className={`${styles.specChip} ${active ? styles.specChipActive : ''}`}
                  >
                    {spec}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.actions}>
            <button type="button" className={styles.cancelBtn} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className={styles.submitBtn} disabled={submitting}>
              {submitting ? 'Registering...' : 'Register Hospital'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface EditBedsModalProps {
  hospital: Hospital | null;
  onClose: () => void;
  onSubmit: (hospitalId: string, payload: HospitalBedUpdatePayload) => Promise<void>;
}

export function EditBedsModal({ hospital, onClose, onSubmit }: EditBedsModalProps) {
  if (!hospital) return null;
  return <EditBedsModalForm hospital={hospital} onClose={onClose} onSubmit={onSubmit} />;
}

function EditBedsModalForm({
  hospital,
  onClose,
  onSubmit,
}: {
  hospital: Hospital;
  onClose: () => void;
  onSubmit: (hospitalId: string, payload: HospitalBedUpdatePayload) => Promise<void>;
}) {
  const [totalBeds, setTotalBeds] = useState(hospital.total_beds);
  const [occupiedBeds, setOccupiedBeds] = useState(hospital.occupied_beds);
  const [totalIcu, setTotalIcu] = useState(hospital.total_icu_beds);
  const [occupiedIcu, setOccupiedIcu] = useState(hospital.occupied_icu_beds);
  const [totalEmergency, setTotalEmergency] = useState(hospital.total_emergency_beds);
  const [occupiedEmergency, setOccupiedEmergency] = useState(hospital.occupied_emergency_beds);
  const [emergencyStatus, setEmergencyStatus] = useState<EmergencyStatus>(hospital.emergency_status);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const autoAvail = Math.max(
    0,
    totalBeds - occupiedBeds - hospital.reserved_emergency_beds
  );
  const autoAvailIcu = Math.max(
    0,
    totalIcu - occupiedIcu - hospital.reserved_icu_beds
  );
  const autoAvailEmg = Math.max(
    0,
    totalEmergency - occupiedEmergency - hospital.reserved_emergency_beds
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!hospital) return;
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit(hospital.hospital_id, {
        total_beds: totalBeds,
        occupied_beds: occupiedBeds,
        total_icu_beds: totalIcu,
        occupied_icu_beds: occupiedIcu,
        total_emergency_beds: totalEmergency,
        occupied_emergency_beds: occupiedEmergency,
        emergency_status: emergencyStatus,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update beds');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.backdrop}>
      <div className={styles.modal}>
        <div className={styles.modalHeader}>
          <h3>Update Bed Availability — {hospital.name}</h3>
          <button type="button" className={styles.closeBtn} onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className={styles.form}>
          {error && <div className={styles.errorBox}>{error}</div>}

          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Total Beds</label>
              <input
                type="number"
                min={1}
                value={totalBeds}
                onChange={(e) => setTotalBeds(Number(e.target.value))}
              />
            </div>
            <div className={styles.field}>
              <label>Occupied Beds</label>
              <input
                type="number"
                min={0}
                max={totalBeds}
                value={occupiedBeds}
                onChange={(e) => setOccupiedBeds(Number(e.target.value))}
              />
            </div>
          </div>

          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Total ICU Beds</label>
              <input
                type="number"
                min={0}
                value={totalIcu}
                onChange={(e) => setTotalIcu(Number(e.target.value))}
              />
            </div>
            <div className={styles.field}>
              <label>Occupied ICU Beds (Reserved: {hospital.reserved_icu_beds})</label>
              <input
                type="number"
                min={0}
                max={totalIcu}
                value={occupiedIcu}
                onChange={(e) => setOccupiedIcu(Number(e.target.value))}
              />
            </div>
          </div>

          <div className={styles.grid2}>
            <div className={styles.field}>
              <label>Total Emergency Beds</label>
              <input
                type="number"
                min={0}
                value={totalEmergency}
                onChange={(e) => setTotalEmergency(Number(e.target.value))}
              />
            </div>
            <div className={styles.field}>
              <label>
                Occupied Emergency Beds (Reserved: {hospital.reserved_emergency_beds})
              </label>
              <input
                type="number"
                min={0}
                max={totalEmergency}
                value={occupiedEmergency}
                onChange={(e) => setOccupiedEmergency(Number(e.target.value))}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label>Emergency Department Status</label>
            <select
              value={emergencyStatus}
              onChange={(e) => setEmergencyStatus(e.target.value as EmergencyStatus)}
            >
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>

          <div className={styles.calcBanner}>
            <div className={styles.calcItem}>
              <span>Recalculated Available Beds</span>
              <strong>{autoAvail}</strong>
            </div>
            <div className={styles.calcItem}>
              <span>Recalculated Available ICU</span>
              <strong>{autoAvailIcu}</strong>
            </div>
            <div className={styles.calcItem}>
              <span>Recalculated Emergency</span>
              <strong>{autoAvailEmg}</strong>
            </div>
          </div>

          <div className={styles.actions}>
            <button type="button" className={styles.cancelBtn} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className={styles.submitBtn} disabled={submitting}>
              {submitting ? 'Updating & Broadcasting...' : 'Save & Broadcast Update'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
