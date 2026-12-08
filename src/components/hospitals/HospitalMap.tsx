'use client';

import React, { useEffect, useRef, useState } from 'react';
import type LType from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  isWithinMumbaiBounds,
  MUMBAI_CORRIDOR_BOUNDS,
  MUMBAI_MAX_BOUNDS,
} from '@/lib/mumbaiZones';
import type {
  AmbulanceUnit,
  EmergencyRequest,
  Hospital,
  RankedHospital,
} from '@/lib/hospitalApi';
import styles from './HospitalMap.module.css';

interface HospitalMapProps {
  hospitals: Hospital[];
  emergencies: EmergencyRequest[];
  ambulances: AmbulanceUnit[];
  rankedHospitals?: RankedHospital[];
  selectedHospitalId?: string | null;
  activeEmergency?: EmergencyRequest | null;
  pickTarget?: 'incident' | 'register' | null;
  incidentDraftCoords?: { lat: number; lng: number } | null;
  onSelectHospital?: (hospital: Hospital) => void;
  onPickCoords?: (lat: number, lng: number) => void;
}

const READINESS_COLORS: Record<string, string> = {
  Ready: '#16a34a',
  Limited: '#f59e0b',
  Critical: '#ef4444',
  Offline: '#64748b',
};

function createPinSvg(fillColor: string, isSelected: boolean): string {
  const stroke = isSelected ? '#1d4ed8' : '#ffffff';
  const strokeWidth = isSelected ? '2.5' : '1.8';
  const scale = isSelected ? 1.18 : 1;
  const width = Math.round(30 * scale);
  const height = Math.round(40 * scale);
  return `
    <svg width="${width}" height="${height}" viewBox="0 0 30 40" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0 3px 5px rgba(0,0,0,0.4)); display:block;">
      <path d="M15 1C7.82 1 2 6.82 2 14c0 9.75 13 24.5 13 24.5S28 23.75 28 14C28 6.82 22.18 1 15 1z" fill="${fillColor}" stroke="${stroke}" stroke-width="${strokeWidth}"/>
      <circle cx="15" cy="14" r="5.2" fill="#ffffff"/>
    </svg>
  `;
}

export function HospitalMap({
  hospitals,
  emergencies,
  ambulances,
  rankedHospitals = [],
  selectedHospitalId,
  activeEmergency,
  pickTarget,
  incidentDraftCoords,
  onSelectHospital,
  onPickCoords,
}: HospitalMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const pickTargetRef = useRef(pickTarget);
  const onPickRef = useRef(onPickCoords);
  const onSelectHospitalRef = useRef(onSelectHospital);
  const [mapReady, setMapReady] = useState(false);
  const [basemap, setBasemap] = useState<"loading" | "ready" | "unavailable">("loading");

  useEffect(() => {
    pickTargetRef.current = pickTarget;
    onPickRef.current = onPickCoords;
    onSelectHospitalRef.current = onSelectHospital;
  }, [pickTarget, onPickCoords, onSelectHospital]);

  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;

    async function initMap() {
      const container = containerRef.current;
      if (!container || mapRef.current) return;

      const L = (await import('leaflet')).default;
      if (cancelled || !containerRef.current || mapRef.current) return;

      const el = containerRef.current as HTMLDivElement & { _leaflet_id?: number };
      if (el._leaflet_id) {
        delete el._leaflet_id;
      }

      leafletRef.current = L;
      const map = L.map(el, {
        center: [19.145, 72.846],
        zoom: 12,
        minZoom: 11,
        maxZoom: 17,
        maxBounds: MUMBAI_MAX_BOUNDS,
        maxBoundsViscosity: 1.0,
        zoomControl: false,
      });

      map.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [14, 14] });

      // Zoom controls at top-right + metric scale bar at bottom-left
      L.control.zoom({ position: 'topright' }).addTo(map);
      L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

      const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        minZoom: 11,
        maxZoom: 17,
      });
      osm.on('tileload', () => setBasemap('ready'));
      let osmLoaded = false;
      osm.on('tileload', () => { osmLoaded = true; });
      osm.on('load', () => {
        if (!osmLoaded) setBasemap('unavailable');
      });
      osm.addTo(map);

      const group = L.layerGroup().addTo(map);
      map.on('click', (e: LType.LeafletMouseEvent) => {
        if (pickTargetRef.current && onPickRef.current) {
          const lat = Number(e.latlng.lat.toFixed(5));
          const lng = Number(e.latlng.lng.toFixed(5));
          if (isWithinMumbaiBounds(lat, lng)) {
            onPickRef.current(lat, lng);
          }
        }
      });

      mapRef.current = map;
      layerGroupRef.current = group;
      setMapReady(true);

      setTimeout(() => {
        if (!cancelled) {
          map.invalidateSize();
          map.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [14, 14] });
        }
      }, 150);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          map.invalidateSize();
        });
        resizeObserver.observe(el);
      }
    }

    initMap();
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      setMapReady(false);
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerGroupRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!mapReady) return;
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!L || !map || !group) return;

    group.clearLayers();

    const rankById = new Map(rankedHospitals.map((r) => [r.hospital_id, r]));

    // Draw route lines if an active emergency is present (within Mumbai)
    if (
      activeEmergency &&
      isWithinMumbaiBounds(activeEmergency.patient_latitude, activeEmergency.patient_longitude)
    ) {
      const targetHospital = activeEmergency.assigned_hospital_id
        ? hospitals.find((h) => h.hospital_id === activeEmergency.assigned_hospital_id)
        : rankedHospitals[0]
          ? hospitals.find((h) => h.hospital_id === rankedHospitals[0].hospital_id)
          : undefined;

      if (targetHospital && isWithinMumbaiBounds(targetHospital.latitude, targetHospital.longitude)) {
        const isConfirmed = activeEmergency.status === 'CONFIRMED';
        L.polyline(
          [
            [activeEmergency.patient_latitude, activeEmergency.patient_longitude],
            [targetHospital.latitude, targetHospital.longitude],
          ],
          {
            color: isConfirmed ? '#16a34a' : '#2563eb',
            weight: isConfirmed ? 4 : 2.5,
            dashArray: isConfirmed ? undefined : '6 6',
            opacity: 0.9,
          }
        ).addTo(group);
      }
    }

    // Draw Hospitals using teardrop map pins (Mumbai bounds only)
    hospitals
      .filter((h) => isWithinMumbaiBounds(h.latitude, h.longitude))
      .forEach((h) => {
      const baseColor = READINESS_COLORS[h.readiness_status] || '#64748b';
      const isSelected = h.hospital_id === selectedHospitalId;
      const pinColor = isSelected ? '#2563eb' : baseColor;
      const ranked = rankById.get(h.hospital_id);
      const scale = isSelected ? 1.18 : 1;
      const width = Math.round(30 * scale);
      const height = Math.round(40 * scale);

      const pinIcon = L.divIcon({
        className: '',
        html: createPinSvg(pinColor, isSelected),
        iconSize: [width, height],
        iconAnchor: [Math.round(width / 2), height],
        popupAnchor: [0, -height + 4],
      });

      const marker = L.marker([h.latitude, h.longitude], { icon: pinIcon });

      const rankBadge = ranked
        ? `<div style="margin-top:4px;color:#2563eb;font-weight:600;">Rank #${ranked.rank} &bull; Score ${ranked.suitability_score} &bull; ${ranked.distance_km} km (${ranked.eta_minutes}m)</div>`
        : '';

      marker.bindPopup(
        `<div style="min-width:210px;font-family:Inter,sans-serif;font-size:12px;line-height:1.45;color:#0f172a;">
          <div style="font-weight:700;font-size:13px;margin-bottom:2px;">${h.name}</div>
          <div style="color:#475569;margin-bottom:6px;">${h.hospital_id} &bull; ${h.city} &bull; <strong>${h.readiness_status}</strong></div>
          <div>General Beds: <strong>${h.available_beds}/${h.total_beds}</strong></div>
          <div>Emergency Beds: <strong>${h.available_emergency_beds}/${h.total_emergency_beds}</strong> (Reserved: ${h.reserved_emergency_beds})</div>
          <div>ICU Beds: <strong>${h.available_icu_beds}/${h.total_icu_beds}</strong> (Reserved: ${h.reserved_icu_beds})</div>
          <div style="margin-top:4px;color:#475569;">Specs: ${h.specializations.join(', ')}</div>
          ${rankBadge}
        </div>`
      );

      marker.on('click', () => {
        onSelectHospitalRef.current?.(h);
      });

      marker.addTo(group);
    });

    // Draw Active Emergency Incidents (Mumbai bounds only)
    emergencies
      .filter(
        (e) =>
          e.status !== 'COMPLETED' &&
          e.status !== 'CANCELLED' &&
          isWithinMumbaiBounds(e.patient_latitude, e.patient_longitude)
      )
      .forEach((emg) => {
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:14px;height:14px;background:#ef4444;border:2px solid #ffffff;transform:rotate(45deg);box-shadow:0 2px 8px rgba(239,68,68,0.85);"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        const m = L.marker([emg.patient_latitude, emg.patient_longitude], { icon });
        m.bindPopup(
          `<div style="font-family:Inter,sans-serif;font-size:12px;color:#0f172a;">
            <strong>Emergency ${emg.request_id}</strong> (${emg.severity})<br/>
            Ambulance: ${emg.ambulance_id}<br/>
            Needs: ${emg.required_specialization}${emg.requires_icu ? ' + ICU' : ''}<br/>
            Status: <strong>${emg.status}</strong>
          </div>`
        );
        m.addTo(group);
      });

    // Draw Draft Incident Coordinates if picking
    if (incidentDraftCoords) {
      const draftIcon = L.divIcon({
        className: '',
        html: `<div style="width:14px;height:14px;background:#2563eb;border:2px solid #fff;border-radius:50%;box-shadow:0 0 10px rgba(37,99,235,0.9);"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });
      L.marker([incidentDraftCoords.lat, incidentDraftCoords.lng], {
        icon: draftIcon,
        interactive: false,
      }).addTo(group);
    }

    // Draw Ambulances (Mumbai bounds only)
    ambulances
      .filter((amb) => isWithinMumbaiBounds(amb.latitude, amb.longitude))
      .forEach((amb) => {
      const color =
        amb.status === 'EN_ROUTE'
          ? '#0284c7'
          : amb.status === 'DISPATCHED'
            ? '#7c3aed'
            : '#475569';
      const icon = L.divIcon({
        className: '',
        html: `<div style="background:${color};color:#ffffff;font-weight:700;font-size:10px;padding:2px 6px;border-radius:4px;border:1.5px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.35);white-space:nowrap;">🚑 ${amb.ambulance_id}</div>`,
        iconSize: [74, 20],
        iconAnchor: [37, 10],
      });
      const m = L.marker([amb.latitude, amb.longitude], { icon });
      m.bindPopup(
        `<div style="font-family:Inter,sans-serif;font-size:12px;color:#0f172a;">
          <strong>${amb.call_sign}</strong><br/>
          Status: <strong>${amb.status}</strong><br/>
          ${amb.target_hospital_name ? `Target: ${amb.target_hospital_name}<br/>` : ''}
          ${amb.eta_minutes ? `ETA: ${amb.eta_minutes} min<br/>` : ''}
          Bed Confirmed: <strong>${amb.reservation_confirmed ? `YES (${amb.confirmed_bed_code})` : 'No'}</strong>
        </div>`
      );
      m.addTo(group);
    });
  }, [
    mapReady,
    hospitals,
    emergencies,
    ambulances,
    rankedHospitals,
    selectedHospitalId,
    activeEmergency,
    incidentDraftCoords,
  ]);

  return (
    <div className={styles.mapWrapper}>
      {pickTarget && basemap === "ready" && (
        <div className={styles.pickBanner}>
          Click anywhere on the map to set{' '}
          {pickTarget === 'incident' ? 'Emergency Incident' : 'New Hospital'} coordinates
        </div>
      )}
      <div
        ref={containerRef}
        className={styles.mapCanvas}
        style={{ cursor: pickTarget ? 'crosshair' : 'grab' }}
      />
      <div className={styles.compassBadge} aria-hidden="true" title="North">
        <span>N</span>
        <span style={{ fontSize: '0.78rem', lineHeight: 0.95 }}>&#9650;</span>
      </div>
      <button
        type="button"
        className={styles.resetBtn}
        onClick={() => mapRef.current?.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [14, 14] })}
        title="Reset to Mumbai corridor"
        aria-label="Reset map to Mumbai corridor"
      >
        &#8634;
      </button>
      {basemap !== "ready" && (
        <div className={styles.preview} role="status">
          <span>{basemap === "loading" ? "Loading Mumbai map…" : "Live map unavailable · Mumbai preview"}</span>
        </div>
      )}
      <div className={styles.legend} hidden={basemap !== "ready"}>
        <div className={styles.legendTitle}>Hospital Readiness</div>
        <div className={styles.legendRow}>
          <span className={styles.dot} style={{ background: '#16a34a' }} /> Ready
        </div>
        <div className={styles.legendRow}>
          <span className={styles.dot} style={{ background: '#f59e0b' }} /> Limited
        </div>
        <div className={styles.legendRow}>
          <span className={styles.dot} style={{ background: '#ef4444' }} /> Critical
        </div>
        <div className={styles.legendRow}>
          <span className={styles.dot} style={{ background: '#2563eb' }} /> Selected
        </div>
        <div className={styles.legendRow}>
          <span className={styles.dot} style={{ background: '#64748b' }} /> Offline / Inactive
        </div>
      </div>
    </div>
  );
}
