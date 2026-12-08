'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type LType from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MUMBAI_CORRIDOR_BOUNDS,
  MUMBAI_CORRIDOR_ZONES,
  MUMBAI_MAX_BOUNDS,
  type MumbaiCoordinate,
} from '@/lib/mumbaiZones';
import type { SimulationGeoJson, StudyAreaResult } from '@/lib/simulationApi';
import styles from './simulation.module.css';

interface Props {
  geojson?: SimulationGeoJson;
  selectedArea?: StudyAreaResult;
  showTrafficLayer: boolean;
  onSelectArea: (areaId: string) => void;
}

const RISK_COLORS: Record<string, { fill: string; border: string; pill: string }> = {
  Low: { fill: '#22a65b', border: '#15803d', pill: '#166534' },
  Moderate: { fill: '#eab308', border: '#a16207', pill: '#854d0e' },
  High: { fill: '#f97316', border: '#c2410c', pill: '#9a3412' },
  'Very high': { fill: '#dc2626', border: '#b91c1c', pill: '#991b1b' },
  'Not simulated': { fill: '#94a3b8', border: '#64748b', pill: '#475569' },
  'No data': { fill: '#697786', border: '#475569', pill: '#334155' },
};

export function SimulatedRiskMap({
  geojson,
  selectedArea,
  showTrafficLayer,
  onSelectArea,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const onSelectRef = useRef(onSelectArea);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    onSelectRef.current = onSelectArea;
  }, [onSelectArea]);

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

      map.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [20, 20] });
      L.control.zoom({ position: 'topright' }).addTo(map);
      L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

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
          map.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [20, 20] });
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

  const areaPropsById = useMemo(() => {
    const map = new Map<string, Partial<StudyAreaResult & { selected: boolean }>>();
    (geojson?.features || []).forEach((f) => {
      const id = String(f.properties?.id || f.id || '');
      if (id && f.properties) {
        map.set(id, f.properties);
      }
    });
    return map;
  }, [geojson]);

  useEffect(() => {
    if (!mapReady) return;
    const L = leafletRef.current;
    const group = layerGroupRef.current;
    if (!L || !group) return;

    group.clearLayers();

    // Draw the 9 contiguous Mumbai corridor polygons colored dynamically by simulated risk
    MUMBAI_CORRIDOR_ZONES.forEach((zoneDef) => {
      const props = areaPropsById.get(zoneDef.id);
      const riskLevel = props?.risk_level || 'Not simulated';
      const palette = RISK_COLORS[riskLevel] || RISK_COLORS['Not simulated'];
      const isSelected = Boolean(props?.selected ?? (selectedArea?.id === zoneDef.id));

      const poly = L.polygon(zoneDef.polygon, {
        color: isSelected ? '#0f172a' : palette.border,
        weight: isSelected ? 3.5 : 1.8,
        fillColor: palette.fill,
        fillOpacity: isSelected ? 0.68 : 0.52,
      });

      const scoreText =
        typeof props?.risk_score === 'number' ? `${props.risk_score}/100` : '—';
      const depthText =
        typeof props?.estimated_waterlogging_cm === 'number'
          ? `${props.estimated_waterlogging_cm} cm`
          : '—';

      poly.bindTooltip(`${zoneDef.zone_name} (${zoneDef.code}): ${riskLevel} · ${scoreText}`, {
        direction: 'top',
        sticky: true,
      });

      poly.bindPopup(
        `<div style="min-width:190px;font-family:Inter,sans-serif;font-size:12px;line-height:1.5;color:#0f172a;">
          <div style="font-weight:700;font-size:13px;margin-bottom:4px;">${zoneDef.zone_name} (${zoneDef.code})</div>
          <div>Simulated risk: <strong>${riskLevel}</strong> (${scoreText})</div>
          <div>Estimated pooling: <strong>${depthText}</strong></div>
        </div>`
      );

      poly.on('click', () => onSelectRef.current(zoneDef.id));
      poly.addTo(group);

      const pillRing = isSelected ? '2px solid #0f172a' : '1px solid rgba(255,255,255,0.9)';
      const badgeText =
        typeof props?.risk_score === 'number'
          ? `${zoneDef.code} · ${Math.round(props.risk_score)}`
          : zoneDef.code;

      const labelHtml = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;pointer-events:auto;cursor:pointer;user-select:none;">
          <span style="font-family:Inter,sans-serif;font-size:11px;font-weight:800;color:#0f172a;text-shadow:0 1px 2px rgba(255,255,255,0.95),0 -1px 2px rgba(255,255,255,0.95);white-space:nowrap;">${zoneDef.zone_name}</span>
          <span style="margin-top:1px;background:${palette.pill};color:#ffffff;font-family:Inter,sans-serif;font-size:8.5px;font-weight:700;padding:1px 6px;border-radius:4px;border:${pillRing};box-shadow:0 1px 3px rgba(0,0,0,0.25);white-space:nowrap;">${badgeText}</span>
        </div>
      `;

      const labelMarker = L.marker(zoneDef.center, {
        icon: L.divIcon({
          className: '',
          html: labelHtml,
          iconSize: [90, 30],
          iconAnchor: [45, 15],
        }),
      });
      labelMarker.on('click', () => onSelectRef.current(zoneDef.id));
      labelMarker.addTo(group);
    });

    // Corridor road traffic delay overlay when toggled ON
    if (showTrafficLayer) {
      for (let i = 0; i < MUMBAI_CORRIDOR_ZONES.length - 1; i += 1) {
        const a = MUMBAI_CORRIDOR_ZONES[i];
        const b = MUMBAI_CORRIDOR_ZONES[i + 1];
        const props = areaPropsById.get(a.id);
        const palette = RISK_COLORS[props?.risk_level || 'Low'] || RISK_COLORS.Low;
        const pts: MumbaiCoordinate[] = [
          [a.center[0], a.center[1] + 0.009],
          [b.center[0], b.center[1] + 0.009],
        ];
        L.polyline(pts, {
          color: palette.pill,
          weight: 4,
          dashArray: '6 5',
          opacity: 0.9,
          interactive: false,
        }).addTo(group);
      }
    }
  }, [mapReady, areaPropsById, selectedArea, showTrafficLayer]);

  return (
    <div className={styles.mapFrame}>
      <div
        ref={containerRef}
        className={styles.mapCanvas}
        aria-label="Interactive Mumbai corridor waterlogging simulation map"
      />
      <div className={styles.compassBadge} aria-hidden="true" title="North">
        <span>N</span>
        <span style={{ fontSize: '0.76rem', lineHeight: 0.95 }}>&#9650;</span>
      </div>
      <button
        type="button"
        className={styles.resetMapBtn}
        onClick={() => mapRef.current?.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [20, 20] })}
        title="Reset to Mumbai corridor"
        aria-label="Reset map to Mumbai corridor"
      >
        &#8634;
      </button>
      <span className={styles.mapSourceBadge}>Mumbai corridor map</span>
    </div>
  );
}
