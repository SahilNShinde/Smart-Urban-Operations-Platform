'use client';

import React, { useEffect, useRef, useState } from 'react';
import type LType from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { DashboardSnapshot } from '@/lib/hospitalApi';
import { kandivaliScenario, replayDestination, replayHospitals, type ReplayTrip } from '@/lib/kandivaliScenario';
import {
  isWithinMumbaiBounds,
  MUMBAI_CORRIDOR_BOUNDS,
  MUMBAI_MAX_BOUNDS,
  type MumbaiCoordinate,
} from '@/lib/mumbaiZones';
import styles from './page.module.css';

const HOSPITAL_COORDS: Record<string, MumbaiCoordinate> = {
  'HOSP-003': [19.2288, 72.8567], // Apex · Borivali
  'HOSP-002': [19.1312, 72.8251], // Kokilaben · Andheri
  'HOSP-001': [19.0509, 72.8286], // Lilavati · Bandra
};

const KANDIVALI_ROUTE_WAYPOINTS: MumbaiCoordinate[] = [
  [kandivaliScenario.latitude, kandivaliScenario.longitude], // Kandivali West pickup
  [19.2095, 72.8415],
  [19.2165, 72.8480],
  [19.2230, 72.8528],
  [19.2288, 72.8567], // Apex · Borivali
];

function interpolateLatLng(waypoints: MumbaiCoordinate[], progress: number): MumbaiCoordinate {
  const clamped = Math.max(0, Math.min(1, progress));
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < waypoints.length; i += 1) {
    const dLat = waypoints[i][0] - waypoints[i - 1][0];
    const dLng = waypoints[i][1] - waypoints[i - 1][1];
    const len = Math.hypot(dLat, dLng);
    segLengths.push(len);
    total += len;
  }
  let target = clamped * total;
  for (let i = 0; i < segLengths.length; i += 1) {
    if (target <= segLengths[i] || i === segLengths.length - 1) {
      const frac = segLengths[i] > 0 ? target / segLengths[i] : 0;
      const a = waypoints[i];
      const b = waypoints[i + 1];
      return [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
    }
    target -= segLengths[i];
  }
  return waypoints[waypoints.length - 1];
}

export function OverviewLeafletMap({
  trip,
  snapshot,
}: {
  trip: ReplayTrip | null;
  snapshot: DashboardSnapshot | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;

    async function initMap() {
      const container = containerRef.current;
      if (!container || mapRef.current) return;
      const L = (await import('leaflet')).default;
      if (cancelled || !containerRef.current || mapRef.current) return;

      const el = containerRef.current as HTMLDivElement & { _leaflet_id?: number };
      if (el._leaflet_id) delete el._leaflet_id;

      leafletRef.current = L;
      const map = L.map(el, {
        center: [19.145, 72.846],
        zoom: 11,
        minZoom: 10,
        maxZoom: 17,
        maxBounds: MUMBAI_MAX_BOUNDS,
        maxBoundsViscosity: 1.0,
        zoomControl: false,
      });

      map.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [18, 18] });
      L.control.zoom({ position: 'topright' }).addTo(map);
      L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        minZoom: 10,
        maxZoom: 17,
      }).addTo(map);

      const group = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerGroupRef.current = group;
      setMapReady(true);

      setTimeout(() => {
        if (!cancelled) {
          map.invalidateSize();
          map.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [16, 16] });
        }
      }, 150);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => map.invalidateSize());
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

    // Draw corridor line (or active Kandivali -> Apex dispatch route)
    if (trip) {
      L.polyline(KANDIVALI_ROUTE_WAYPOINTS, {
        color: '#00765c',
        weight: 4,
        dashArray: '6 6',
        opacity: 0.6,
      }).addTo(group);

      const ambPos = interpolateLatLng(KANDIVALI_ROUTE_WAYPOINTS, trip.progress);
      L.polyline([KANDIVALI_ROUTE_WAYPOINTS[0], ambPos], {
        color: '#00765c',
        weight: 5,
        opacity: 0.95,
      }).addTo(group);
    }

    // Draw Mumbai corridor hospitals (Mumbai bounds enforced)
    replayHospitals.forEach((rh) => {
      const liveHosp = snapshot?.hospitals.find((h) => h.hospital_id === rh.id);
      const lat = liveHosp?.latitude ?? HOSPITAL_COORDS[rh.id]?.[0];
      const lng = liveHosp?.longitude ?? HOSPITAL_COORDS[rh.id]?.[1];
      if (lat === undefined || lng === undefined || !isWithinMumbaiBounds(lat, lng)) return;

      const isTarget = Boolean(trip && rh.id === replayDestination.id);
      const marker = L.circleMarker([lat, lng], {
        radius: isTarget ? 9 : 7,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#00765c',
        fillOpacity: 1,
      });

      const erBeds = liveHosp ? liveHosp.available_emergency_beds : rh.beds;
      marker.bindTooltip(`${rh.label} (${erBeds} ER beds)`, {
        direction: 'right',
        offset: [8, 0],
      });
      marker.bindPopup(
        `<div style="font-family:Inter,sans-serif;font-size:12px;color:#0f172a;">
          <strong>${liveHosp?.name || rh.label}</strong><br/>
          ER Beds Available: <strong>${erBeds}</strong>
        </div>`
      );
      marker.addTo(group);

      // Permanent pill label cleanly positioned next to hospital pin
      const hospPill = L.divIcon({
        className: '',
        html: `<div style="background:rgba(255,255,255,0.95);color:#163738;font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:6px;border:1.5px solid #00765c;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.16);">${rh.label}</div>`,
        iconSize: [128, 22],
        iconAnchor: [-10, 11],
      });
      L.marker([lat, lng], { icon: hospPill, interactive: false }).addTo(group);
    });

    // Kandivali West pickup marker
    const pickupPos: MumbaiCoordinate = [kandivaliScenario.latitude, kandivaliScenario.longitude];
    const pickupPin = L.circleMarker(pickupPos, {
      radius: 7,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#e11d48',
      fillOpacity: 1,
    });
    pickupPin.bindTooltip('Kandivali West Pickup', { direction: 'left' });
    pickupPin.addTo(group);

    const pickupTag = L.divIcon({
      className: '',
      html: `<div style="background:#fff1f2;color:#9f1239;font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:6px;border:1.5px solid #e11d48;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.15);">Kandivali West</div>`,
      iconSize: [106, 22],
      iconAnchor: [112, 11],
    });
    L.marker(pickupPos, { icon: pickupTag, interactive: false }).addTo(group);

    // Ambulance marker (live interpolated position on route, or stationed near Kandivali West)
    const ambPos: MumbaiCoordinate = trip
      ? interpolateLatLng(KANDIVALI_ROUTE_WAYPOINTS, trip.progress)
      : [19.2015, 72.8385];
    if (isWithinMumbaiBounds(ambPos[0], ambPos[1])) {
      const ambIcon = L.divIcon({
        className: '',
        html: `<div style="background:#d97706;color:#ffffff;font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px;border:2px solid #ffffff;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.28);">AMB-KW${trip?.arrived ? ' · Arrived' : ''}</div>`,
        iconSize: [96, 22],
        iconAnchor: [48, 11],
      });
      L.marker(ambPos, { icon: ambIcon }).addTo(group);
    }
  }, [mapReady, trip, snapshot]);

  return (
    <div className={styles.leafletWrap}>
      <div ref={containerRef} className={styles.leafletCanvas} />
      <div className={styles.compassBadge} aria-hidden="true" title="North">
        <span>N</span>
        <span style={{ fontSize: '0.78rem', lineHeight: 0.95 }}>&#9650;</span>
      </div>
      <button
        type="button"
        className={styles.resetMapBtn}
        onClick={() => mapRef.current?.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [16, 16] })}
        title="Reset to Mumbai corridor"
        aria-label="Reset map to Mumbai corridor"
      >
        &#8634;
      </button>
    </div>
  );
}
