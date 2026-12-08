'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type LType from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import {
  extractAdvisory,
  type HospitalFloodImpactItem,
  type ZoneMetadata,
  type ZoneRiskRecord,
} from '@/lib/floodApi';
import type { Hospital } from '@/lib/hospitalApi';
import {
  isWithinMumbaiBounds,
  MUMBAI_CORRIDOR_BOUNDS,
  MUMBAI_CORRIDOR_ZONES,
  MUMBAI_MAX_BOUNDS,
} from '@/lib/mumbaiZones';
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

export const RISK_HEX: Record<string, string> = {
  Green: '#22A65B',
  Yellow: '#EAB308',
  Orange: '#F97316',
  Red: '#DC2626',
};

const BORDER_HEX: Record<string, string> = {
  Green: '#15803D',
  Yellow: '#A16207',
  Orange: '#C2410C',
  Red: '#B91C1C',
};

const PILL_HEX: Record<string, string> = {
  Green: '#166534',
  Yellow: '#854D0E',
  Orange: '#9A3412',
  Red: '#991B1B',
};

export const PUBLIC_RISK_LABEL: Record<string, string> = {
  Green: 'Low',
  Yellow: 'Moderate',
  Orange: 'High',
  Red: 'Very High',
};

function resolveRiskLevel(zr: ZoneRiskRecord): 'Green' | 'Yellow' | 'Orange' | 'Red' {
  if (zr.risk_level in RISK_HEX) {
    return zr.risk_level;
  }
  if (zr.WRS >= 0.75) return 'Red';
  if (zr.WRS >= 0.45) return 'Orange';
  if (zr.WRS >= 0.25) return 'Yellow';
  return 'Green';
}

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
      mapRef.current?.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [14, 14] });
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
        center: [19.145, 72.846],
        zoom: 12,
        minZoom: 11,
        maxZoom: 17,
        maxBounds: MUMBAI_MAX_BOUNDS,
        maxBoundsViscosity: 1.0,
        zoomControl: false,
      });

      map.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [14, 14] });
      L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        minZoom: 11,
        maxZoom: 17,
      }).addTo(map);

      const group = L.layerGroup().addTo(map);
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

    const impactByHospId = new Map(hospitalImpacts.map((i) => [i.hospital_id, i]));

    MUMBAI_CORRIDOR_ZONES.forEach((zoneDef) => {
      const zr = riskByName.get(zoneDef.zone_name);
      const hasValidRisk = Boolean(
        zr && !isStale && typeof zr.WRS === 'number' && Number.isFinite(zr.WRS)
      );

      let fillColor = '#94A3B8';
      let strokeColor = '#64748B';
      let pillColor = '#475569';
      let badgeMetric = emptyLabel;

      if (activeLayer === 'risk') {
        if (hasValidRisk && zr) {
          const level = resolveRiskLevel(zr);
          fillColor = RISK_HEX[level] || '#94A3B8';
          strokeColor = BORDER_HEX[level] || '#475569';
          pillColor = PILL_HEX[level] || '#334155';
          badgeMetric = `${PUBLIC_RISK_LABEL[level] || zr.risk_label} · ${(zr.WRS * 100).toFixed(1)}/100`;
        } else {
          fillColor = '#94A3B8';
          strokeColor = '#64748B';
          pillColor = '#475569';
          badgeMetric = isStale ? 'Unavailable' : emptyLabel;
        }
      } else if (activeLayer === 'rainfall') {
        if (hasValidRisk && zr && Number.isFinite(zr.rainfall_1hr_mm)) {
          fillColor = getRainfallColor(zr.rainfall_1hr_mm);
          strokeColor = '#1E40AF';
          pillColor = '#1E3A8A';
          badgeMetric = `${zr.rainfall_1hr_mm.toFixed(1)} mm/hr`;
        } else {
          fillColor = '#94A3B8';
          strokeColor = '#64748B';
          pillColor = '#475569';
          badgeMetric = 'Unavailable';
        }
      } else if (activeLayer === 'geography') {
        const gsi = zr?.GSI;
        fillColor =
          typeof gsi === 'number' && Number.isFinite(gsi)
            ? getSusceptibilityColor(gsi)
            : '#94A3B8';
        strokeColor = '#6B21A8';
        pillColor = typeof gsi === 'number' && Number.isFinite(gsi) ? '#581C87' : '#475569';
        badgeMetric =
          typeof gsi === 'number' && Number.isFinite(gsi)
            ? `GSI ${gsi.toFixed(2)}`
            : 'Unavailable';
      } else if (activeLayer === 'drainage') {
        const dsi = zr?.DSI;
        fillColor =
          typeof dsi === 'number' && Number.isFinite(dsi)
            ? getSusceptibilityColor(dsi)
            : '#94A3B8';
        strokeColor = '#6B21A8';
        pillColor = typeof dsi === 'number' && Number.isFinite(dsi) ? '#581C87' : '#475569';
        badgeMetric =
          typeof dsi === 'number' && Number.isFinite(dsi)
            ? `DSI ${dsi.toFixed(2)}`
            : 'Unavailable';
      }

      const isSelected = zoneDef.zone_name === selectedZoneName;
      const polygon = L.polygon(zoneDef.polygon, {
        color: isSelected ? '#0F172A' : strokeColor,
        weight: isSelected ? 4 : 2.1,
        fillColor,
        fillOpacity:
          hasValidRisk || activeLayer === 'geography' || activeLayer === 'drainage'
            ? isSelected
              ? 0.72
              : 0.58
            : 0.36,
      });

      const advisory = zr ? extractAdvisory(zr) : '';
      const scoreText =
        hasValidRisk && zr
          ? `${(zr.WRS * 100).toFixed(1)}/100 (${PUBLIC_RISK_LABEL[zr.risk_level] || zr.risk_label})`
          : badgeMetric;
      const r1Text =
        zr && Number.isFinite(zr.rainfall_1hr_mm)
          ? `${zr.rainfall_1hr_mm.toFixed(1)} mm`
          : 'Unavailable';
      const r24Text =
        zr && Number.isFinite(zr.rainfall_24hr_mm)
          ? `${zr.rainfall_24hr_mm.toFixed(1)} mm`
          : 'Unavailable';

      polygon.bindTooltip(`${zoneDef.zone_name} (${zoneDef.code}): ${badgeMetric}`, {
        direction: 'top',
        sticky: true,
      });

      polygon.bindPopup(
        `<div style="min-width:210px;font-family:Inter,sans-serif;font-size:12px;line-height:1.5;color:#0f172a;">
          <div style="font-weight:700;font-size:13.5px;margin-bottom:4px;">${zoneDef.zone_name} (${zoneDef.code})</div>
          <div>Waterlogging risk: <strong>${scoreText}</strong></div>
          <div>Rain (last 1 hr): <strong>${r1Text}</strong></div>
          <div>Rain (last 24 hrs): <strong>${r24Text}</strong></div>
          ${advisory ? `<div style="margin-top:6px;color:#09664f;font-weight:600;">${advisory}</div>` : ''}
        </div>`
      );

      polygon.on('click', () => {
        onSelectZoneRef.current?.(zoneDef.zone_name);
      });
      polygon.addTo(group);

      // Centered Name + risk-colored Z01-Z09 pill matching the Mumbai corridor design
      const pillRing = isSelected ? '2px solid #0F172A' : '1px solid rgba(255,255,255,0.9)';
      const pillScore =
        activeLayer === 'risk' && hasValidRisk && zr
          ? `${zoneDef.code} · ${Math.round(zr.WRS * 100)}`
          : zoneDef.code;
      const labelHtml = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;pointer-events:auto;cursor:pointer;user-select:none;">
          <span style="font-family:Inter,sans-serif;font-size:11.5px;font-weight:800;color:#0f172a;text-shadow:0 1px 2px rgba(255,255,255,0.95),0 -1px 2px rgba(255,255,255,0.95);white-space:nowrap;">${zoneDef.zone_name}</span>
          <span style="margin-top:1px;background:${pillColor};color:#ffffff;font-family:Inter,sans-serif;font-size:9px;font-weight:700;padding:1px 6px;border-radius:4px;border:${pillRing};box-shadow:0 1px 3px rgba(0,0,0,0.28);white-space:nowrap;">${pillScore}</span>
        </div>
      `;

      const labelMarker = L.marker(zoneDef.center, {
        icon: L.divIcon({
          className: '',
          html: labelHtml,
          iconSize: [90, 32],
          iconAnchor: [45, 16],
        }),
      });
      labelMarker.on('click', () => {
        onSelectZoneRef.current?.(zoneDef.zone_name);
      });
      labelMarker.addTo(group);
    });

    // Restrict hospital markers strictly inside Mumbai bounds
    hospitals
      .filter((h) => isWithinMumbaiBounds(h.latitude, h.longitude))
      .forEach((h) => {
        const impact = impactByHospId.get(h.hospital_id);
        const hospIcon = L.divIcon({
          className: '',
          html: `<div style="background:#123a31;color:#ffffff;font-weight:700;font-size:9.5px;width:19px;height:19px;border-radius:5px;border:2px solid #ffffff;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.35);">H</div>`,
          iconSize: [19, 19],
          iconAnchor: [9, 9],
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

        <div className={styles.compassBadge} aria-hidden="true" title="North">
          <span>N</span>
          <span style={{ fontSize: '0.78rem', lineHeight: 0.95 }}>&#9650;</span>
        </div>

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

          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => mapRef.current?.fitBounds(MUMBAI_CORRIDOR_BOUNDS, { padding: [14, 14] })}
            title="Reset to Mumbai corridor"
            aria-label="Reset map to Mumbai corridor"
          >
            <RotateCcw size={14} />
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
              &minus;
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
        {MUMBAI_CORRIDOR_ZONES.map((zoneDef) => {
          const isSelected = zoneDef.zone_name === selectedZoneName;
          const zr = riskByName.get(zoneDef.zone_name);
          const dotColor =
            !isStale && zr
              ? activeLayer === 'risk'
                ? RISK_HEX[resolveRiskLevel(zr)] || '#94A3B8'
                : activeLayer === 'rainfall'
                  ? getRainfallColor(zr.rainfall_1hr_mm)
                  : activeLayer === 'geography'
                    ? getSusceptibilityColor(zr.GSI)
                    : getSusceptibilityColor(zr.DSI)
              : '#94A3B8';

          return (
            <button
              key={zoneDef.zone_name}
              type="button"
              className={`${styles.zoneChipBtn} ${isSelected ? styles.zoneChipBtnActive : ''}`}
              aria-pressed={isSelected}
              onClick={() => onSelectZone?.(zoneDef.zone_name)}
            >
              <span className={styles.dot} style={{ background: dotColor }} />
              {zoneDef.zone_name} ({zoneDef.code})
            </button>
          );
        })}
      </div>
    </div>
  );
}
