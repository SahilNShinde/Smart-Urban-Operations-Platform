'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type LType from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Maximize2, Minimize2 } from 'lucide-react';
import {
  extractAdvisory,
  type HospitalFloodImpactItem,
  type ZoneMetadata,
  type ZoneRiskRecord,
} from '@/lib/floodApi';
import type { Hospital } from '@/lib/hospitalApi';
import styles from './FloodZoneMap.module.css';

export type MapLayer = 'risk' | 'rainfall' | 'geography' | 'drainage';

interface FloodZoneMapProps {
  zoneMetadata: ZoneMetadata[];
  zoneRisks: ZoneRiskRecord[];
  hospitals: Hospital[];
  hospitalImpacts?: HospitalFloodImpactItem[];
  selectedZoneName?: string | null;
  isStale?: boolean;
  layer?: MapLayer;
  onLayerChange?: (layer: MapLayer) => void;
  onSelectZone?: (zoneName: string) => void;
  showLayerControl?: boolean;
  emptyLabel?: string;
}

const KNOWN_LOCALITIES = [
  'Borivali',
  'Kandivali',
  'Malad',
  'Goregaon',
  'Jogeshwari',
  'Andheri',
  'Vile Parle',
  'Santacruz',
  'Bandra',
];

const FALLBACK_COORDS: Record<string, [number, number]> = {
  Borivali: [19.2288, 72.8544],
  Kandivali: [19.2045, 72.851],
  Malad: [19.1874, 72.8484],
  Goregaon: [19.1663, 72.8526],
  Jogeshwari: [19.137, 72.849],
  Andheri: [19.1197, 72.8464],
  'Vile Parle': [19.1, 72.843],
  Santacruz: [19.081, 72.841],
  Bandra: [19.0544, 72.8406],
};

export const RISK_HEX: Record<string, string> = {
  Green: '#22A65B',
  Yellow: '#EAB308',
  Orange: '#F97316',
  Red: '#DC2626',
};

export const PUBLIC_RISK_LABEL: Record<string, string> = {
  Green: 'Low',
  Yellow: 'Moderate',
  Orange: 'High',
  Red: 'Very High',
};

function getRainfallColor(mmHr: number | undefined | null): string {
  if (typeof mmHr !== 'number' || !Number.isFinite(mmHr)) return '#94A3B8';
  if (mmHr >= 35) return '#1D4ED8';
  if (mmHr >= 15) return '#3B82F6';
  if (mmHr >= 5) return '#93C5FD';
  return '#DBEAFE';
}

function getSusceptibilityColor(val: number | undefined | null): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '#94A3B8';
  if (val >= 0.7) return '#7E22CE';
  if (val >= 0.5) return '#A855F7';
  if (val >= 0.3) return '#D8B4FE';
  return '#F3E8FF';
}

export function FloodZoneMap({
  zoneMetadata,
  zoneRisks,
  hospitals,
  hospitalImpacts = [],
  selectedZoneName,
  isStale = false,
  layer: controlledLayer,
  onLayerChange,
  onSelectZone,
  showLayerControl = true,
  emptyLabel = 'Not simulated',
}: FloodZoneMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const onSelectZoneRef = useRef(onSelectZone);

  const [internalLayer, setInternalLayer] = useState<MapLayer>('risk');
  const activeLayer = controlledLayer ?? internalLayer;
  const [mapReady, setMapReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const handleLayerSelect = (nextLayer: MapLayer) => {
    setInternalLayer(nextLayer);
    onLayerChange?.(nextLayer);
  };

  useEffect(() => {
    onSelectZoneRef.current = onSelectZone;
  }, [onSelectZone]);

  useEffect(() => {
    const timer = setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 120);
    return () => clearTimeout(timer);
  }, [isFullscreen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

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
        center: [19.142, 72.847],
        zoom: 11,
        zoomControl: false,
      });

      L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

      const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN?.trim();
      if (mapboxToken) {
        L.tileLayer(
          `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(mapboxToken)}`,
          {
            attribution: '&copy; Mapbox &copy; OpenStreetMap',
            tileSize: 512,
            zoomOffset: -1,
            maxZoom: 19,
          }
        ).addTo(map);
      } else {
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19,
        }).addTo(map);
      }

      const group = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerGroupRef.current = group;
      setMapReady(true);

      setTimeout(() => {
        if (!cancelled) map.invalidateSize();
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

  const localityOrder = useMemo(() => {
    if (zoneMetadata.length === 0) return KNOWN_LOCALITIES;
    const byName = new Map(zoneMetadata.map((m) => [m.zone_name, m]));
    return [
      ...KNOWN_LOCALITIES.filter((n) => byName.has(n)),
      ...zoneMetadata.map((m) => m.zone_name).filter((n) => !KNOWN_LOCALITIES.includes(n)),
    ];
  }, [zoneMetadata]);

  const riskByName = useMemo(
    () => new Map(zoneRisks.map((z) => [z.zone_name, z])),
    [zoneRisks]
  );

  useEffect(() => {
    if (!mapReady) return;
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!L || !map || !group) return;

    group.clearLayers();

    const metaByName = new Map(zoneMetadata.map((m) => [m.zone_name, m]));
    const impactByHospId = new Map(hospitalImpacts.map((i) => [i.hospital_id, i]));

    localityOrder.forEach((zoneName) => {
      const meta = metaByName.get(zoneName);
      const zr = riskByName.get(zoneName);
      const coords = FALLBACK_COORDS[zoneName];
      const lat = zr?.latitude ?? meta?.latitude ?? coords?.[0];
      const lng = zr?.longitude ?? meta?.longitude ?? coords?.[1];
      if (lat === undefined || lng === undefined) return;

      const hasValidRisk = Boolean(zr && !isStale && typeof zr.WRS === 'number' && Number.isFinite(zr.WRS));

      let color = '#94A3B8';
      let badgeMetric = emptyLabel;
      if (activeLayer === 'risk') {
        if (hasValidRisk && zr) {
          color = RISK_HEX[zr.risk_level] || '#94A3B8';
          const score = (zr.WRS * 100).toFixed(1);
          badgeMetric = `${PUBLIC_RISK_LABEL[zr.risk_level] || zr.risk_label} · ${score}`;
        } else {
          color = '#94A3B8';
          badgeMetric = isStale ? 'Unavailable' : emptyLabel;
        }
      } else if (activeLayer === 'rainfall') {
        if (hasValidRisk && zr && Number.isFinite(zr.rainfall_1hr_mm)) {
          color = getRainfallColor(zr.rainfall_1hr_mm);
          badgeMetric = `${zr.rainfall_1hr_mm.toFixed(1)} mm/hr`;
        } else {
          color = '#94A3B8';
          badgeMetric = 'Unavailable';
        }
      } else if (activeLayer === 'geography') {
        const gsi = zr?.GSI;
        color = typeof gsi === 'number' && Number.isFinite(gsi) ? getSusceptibilityColor(gsi) : '#94A3B8';
        badgeMetric = typeof gsi === 'number' && Number.isFinite(gsi) ? `GSI ${gsi.toFixed(2)}` : 'Unavailable';
      } else if (activeLayer === 'drainage') {
        const dsi = zr?.DSI;
        color = typeof dsi === 'number' && Number.isFinite(dsi) ? getSusceptibilityColor(dsi) : '#94A3B8';
        badgeMetric = typeof dsi === 'number' && Number.isFinite(dsi) ? `DSI ${dsi.toFixed(2)}` : 'Unavailable';
      }

      const isSelected = zoneName === selectedZoneName;
      const radiusMeters =
        hasValidRisk && zr ? 1100 + Math.round(Math.min(1, Math.max(0, zr.WRS)) * 450) : 1120;

      const zoneCircle = L.circle([lat, lng], {
        radius: radiusMeters,
        color: isSelected ? '#0F172A' : color,
        weight: isSelected ? 3.5 : 2,
        fillColor: color,
        fillOpacity: hasValidRisk || activeLayer === 'geography' || activeLayer === 'drainage' ? 0.42 : 0.25,
      });

      const advisory = zr ? extractAdvisory(zr) : '';
      const scoreText =
        hasValidRisk && zr ? `${(zr.WRS * 100).toFixed(1)}/100 (${PUBLIC_RISK_LABEL[zr.risk_level] || zr.risk_label})` : badgeMetric;
      const r1Text = zr && Number.isFinite(zr.rainfall_1hr_mm) ? `${zr.rainfall_1hr_mm.toFixed(1)} mm` : 'Unavailable';
      const r24Text = zr && Number.isFinite(zr.rainfall_24hr_mm) ? `${zr.rainfall_24hr_mm.toFixed(1)} mm` : 'Unavailable';

      zoneCircle.bindTooltip(`${zoneName}: ${badgeMetric}`, {
        direction: 'top',
        sticky: true,
      });

      zoneCircle.bindPopup(
        `<div style="min-width:210px;font-family:Inter,sans-serif;font-size:12px;line-height:1.5;color:#0f172a;">
          <div style="font-weight:700;font-size:13.5px;margin-bottom:4px;">${zoneName}</div>
          <div>Waterlogging risk: <strong>${scoreText}</strong></div>
          <div>Rain (last 1 hr): <strong>${r1Text}</strong></div>
          <div>Rain (last 24 hrs): <strong>${r24Text}</strong></div>
          ${advisory ? `<div style="margin-top:6px;color:#09664f;font-weight:600;">${advisory}</div>` : ''}
        </div>`
      );

      zoneCircle.on('click', () => {
        onSelectZoneRef.current?.(zoneName);
      });
      zoneCircle.addTo(group);

      const pillBorder = isSelected ? '#0F172A' : color;
      const pillBg = isSelected ? '#123a31' : 'rgba(255,255,255,0.95)';
      const pillFg = isSelected ? '#ffffff' : '#18352f';

      const labelIcon = L.divIcon({
        className: '',
        html: `<div style="background:${pillBg};color:${pillFg};font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;border:2px solid ${pillBorder};white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.18);cursor:pointer;">${zoneName} · ${badgeMetric}</div>`,
        iconSize: [145, 22],
        iconAnchor: [72, 11],
      });
      const labelMarker = L.marker([lat, lng], { icon: labelIcon });
      labelMarker.on('click', () => {
        onSelectZoneRef.current?.(zoneName);
      });
      labelMarker.addTo(group);
    });

    hospitals.forEach((h) => {
      const impact = impactByHospId.get(h.hospital_id);
      const hospIcon = L.divIcon({
        className: '',
        html: `<div style="background:#123a31;color:#ffffff;font-weight:700;font-size:10px;width:20px;height:20px;border-radius:6px;border:2px solid #ffffff;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.35);">H</div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      const hm = L.marker([h.latitude, h.longitude], { icon: hospIcon });
      const level = impact?.flood_risk_level || h.flood_risk_level || '';
      const hospRisk = isStale
        ? 'Unavailable'
        : PUBLIC_RISK_LABEL[level] || 'Low';
      hm.bindPopup(
        `<div style="font-family:Inter,sans-serif;font-size:12px;color:#0f172a;">
          <strong>${h.name}</strong><br/>
          Area: ${impact?.nearest_zone || h.nearest_zone || 'Mumbai'}<br/>
          Approach Risk: <strong>${hospRisk}</strong><br/>
          Available ER Beds: ${h.available_emergency_beds} &bull; ICU: ${h.available_icu_beds}
        </div>`
      );
      hm.addTo(group);
    });
  }, [
    mapReady,
    localityOrder,
    zoneMetadata,
    riskByName,
    hospitals,
    hospitalImpacts,
    selectedZoneName,
    isStale,
    activeLayer,
    emptyLabel,
  ]);

  return (
    <div>
      {isFullscreen && (
        <div
          className={styles.fullscreenBackdrop}
          onClick={() => setIsFullscreen(false)}
          aria-hidden="true"
        />
      )}
      <div
        className={`${styles.mapWrapper} ${isFullscreen ? styles.mapWrapperFullscreen : ''}`}
      >
        <div ref={containerRef} className={styles.mapCanvas} />

        {showLayerControl && (
          <div className={styles.topLeftBar}>
            <select
              aria-label="Map layer"
              className={styles.layerSelect}
              value={activeLayer}
              onChange={(e) => handleLayerSelect(e.target.value as MapLayer)}
            >
              <option value="risk">Waterlogging risk</option>
              <option value="rainfall">Rainfall (mm/hr)</option>
              <option value="geography">Geography (GSI)</option>
              <option value="drainage">Drainage (DSI)</option>
            </select>
          </div>
        )}

        <div className={styles.topRightControls}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => setIsFullscreen((prev) => !prev)}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen map'}
            aria-label={isFullscreen ? 'Exit fullscreen map' : 'Open fullscreen map'}
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>

          <div className={styles.zoomStack}>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => mapRef.current?.zoomIn()}
              title="Zoom in"
              aria-label="Zoom in map"
            >
              +
            </button>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => mapRef.current?.zoomOut()}
              title="Zoom out"
              aria-label="Zoom out map"
            >
              −
            </button>
          </div>
        </div>

        <div className={styles.legend}>
          {activeLayer === 'risk' && (
            <>
              <div className={styles.legendTitle}>Waterlogging risk</div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#22A65B' }} /> Low (0–24)
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#EAB308' }} /> Moderate (25–44)
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#F97316' }} /> High (45–74)
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#DC2626' }} /> Very High (75–100)
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#94A3B8' }} /> Unavailable / not run
              </div>
            </>
          )}

          {activeLayer === 'rainfall' && (
            <>
              <div className={styles.legendTitle}>Hourly rainfall</div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#DBEAFE', border: '1px solid #93C5FD' }} /> 0–5 mm/hr
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#93C5FD' }} /> 5–15 mm/hr
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#3B82F6' }} /> 15–35 mm/hr
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#1D4ED8' }} /> 35–50+ mm/hr
              </div>
            </>
          )}

          {(activeLayer === 'geography' || activeLayer === 'drainage') && (
            <>
              <div className={styles.legendTitle}>
                {activeLayer === 'geography' ? 'Geography index (GSI)' : 'Drainage index (DSI)'}
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#F3E8FF', border: '1px solid #D8B4FE' }} /> Lower (0.00–0.29)
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#D8B4FE' }} /> Moderate (0.30–0.49)
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#A855F7' }} /> Elevated (0.50–0.69)
              </div>
              <div className={styles.legendRow}>
                <span className={styles.dot} style={{ background: '#7E22CE' }} /> High (0.70–1.00)
              </div>
            </>
          )}

          <div className={styles.legendRow} style={{ marginTop: 2 }}>
            <span className={styles.dot} style={{ background: '#123a31', borderRadius: 3 }} /> Hospital
          </div>
        </div>
      </div>

      {/* Keyboard-accessible locality quick selector synced with map, dropdown & table */}
      <div className={styles.keyboardStrip} role="group" aria-label="Select locality on map">
        {localityOrder.map((name) => {
          const isSelected = name === selectedZoneName;
          const zr = riskByName.get(name);
          const dotColor =
            !isStale && zr
              ? activeLayer === 'risk'
                ? RISK_HEX[zr.risk_level] || '#94A3B8'
                : activeLayer === 'rainfall'
                  ? getRainfallColor(zr.rainfall_1hr_mm)
                  : activeLayer === 'geography'
                    ? getSusceptibilityColor(zr.GSI)
                    : getSusceptibilityColor(zr.DSI)
              : '#94A3B8';

          return (
            <button
              key={name}
              type="button"
              className={`${styles.zoneChipBtn} ${isSelected ? styles.zoneChipBtnActive : ''}`}
              aria-pressed={isSelected}
              onClick={() => onSelectZone?.(name)}
            >
              <span className={styles.dot} style={{ background: dotColor }} />
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
