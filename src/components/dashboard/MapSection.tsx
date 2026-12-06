'use client';

import React, { useEffect, useRef, useState } from 'react';
import type LType from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Search } from 'lucide-react';
import { fetchHospitalSnapshot, type Hospital } from '@/lib/hospitalApi';
import { fetchLiveFlood, type ZoneRiskRecord } from '@/lib/floodApi';
import styles from './MapSection.module.css';

const RISK_HEX: Record<string, string> = {
  Green: '#22c55e',
  Yellow: '#eab308',
  Orange: '#f97316',
  Red: '#ef4444',
};

export function MapSection() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);

  const [mapReady, setMapReady] = useState(false);
  const [query, setQuery] = useState('');
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [zones, setZones] = useState<ZoneRiskRecord[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const load = () => {
      if (document.hidden) return;
      void fetchHospitalSnapshot(controller.signal)
        .then((snap) => {
          if (!controller.signal.aborted) setHospitals(snap.hospitals);
        })
        .catch(() => {});
      void fetchLiveFlood()
        .then((res) => {
          if (!controller.signal.aborted) setZones(res.zones);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);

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
        center: [19.135, 72.845],
        zoom: 11,
        zoomControl: false,
      });

      L.control.zoom({ position: 'topright' }).addTo(map);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);

      const group = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerGroupRef.current = group;

      resizeObserver = new ResizeObserver(() => map.invalidateSize());
      resizeObserver.observe(el);
      setMapReady(true);
    }

    void initMap();
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!L || !map || !group || !mapReady) return;

    group.clearLayers();
    const term = query.trim().toLowerCase();

    zones
      .filter((z) => z.latitude !== undefined && z.longitude !== undefined)
      .filter((z) => !term || z.zone_name.toLowerCase().includes(term))
      .forEach((z) => {
        const color = RISK_HEX[z.risk_level] || '#3b82f6';
        L.circle([z.latitude!, z.longitude!], {
          radius: 950,
          color,
          fillColor: color,
          fillOpacity: 0.22,
          weight: 1.5,
        })
          .bindTooltip(`${z.zone_name}: ${z.risk_label || z.risk_level}`)
          .addTo(group);
      });

    const filteredHospitals = hospitals.filter(
      (h) =>
        !term ||
        h.name.toLowerCase().includes(term) ||
        h.hospital_id.toLowerCase().includes(term)
    );

    filteredHospitals.forEach((h) => {
      const color =
        h.readiness_status === 'Ready'
          ? '#10b981'
          : h.readiness_status === 'Limited'
            ? '#f59e0b'
            : '#ef4444';
      L.circleMarker([h.latitude, h.longitude], {
        radius: 8,
        color: '#ffffff',
        fillColor: color,
        fillOpacity: 1,
        weight: 2,
      })
        .bindTooltip(
          `${h.name} · ${h.available_emergency_beds} ER / ${h.available_icu_beds} ICU (${h.readiness_status})`
        )
        .addTo(group);
    });
  }, [mapReady, hospitals, zones, query]);

  return (
    <div className={styles.mapContainer}>
      <div className={styles.searchBar} style={{ zIndex: 1000 }}>
        <Search size={18} className={styles.searchIcon} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Mumbai flood zones or hospitals..."
          className={styles.searchInput}
        />
      </div>

      <div
        ref={containerRef}
        style={{ width: '100%', height: '100%', minHeight: 500 }}
        aria-label="Interactive Mumbai urban operations map"
      />

      <div className={styles.legend} style={{ zIndex: 1000 }}>
        <h4 className={styles.legendTitle}>Hospitals</h4>
        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#10b981' }}></span> Ready
        </div>
        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#f59e0b' }}></span> Limited
        </div>
        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#ef4444' }}></span> Critical / Offline
        </div>

        <h4 className={styles.legendTitle} style={{ marginTop: '12px' }}>
          Flood Risk Zone
        </h4>
        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#22c55e' }}></span> Low
        </div>
        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#eab308' }}></span> Caution
        </div>
        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#f97316' }}></span> High
        </div>
      </div>
    </div>
  );
}
