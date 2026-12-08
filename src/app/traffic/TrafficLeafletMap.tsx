'use client';

import React, { useEffect, useRef, useState } from 'react';
import type LType from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  isWithinMumbaiBounds,
  MUMBAI_CORRIDOR_BOUNDS,
  MUMBAI_MAX_BOUNDS,
  type MumbaiCoordinate,
} from '@/lib/mumbaiZones';
import styles from './traffic.module.css';

export interface TrafficZonePoint {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

type LonLatPoint = [number, number];
type Ring = LonLatPoint[];
type CityShape = ['Polygon', Ring[]] | ['MultiPolygon', Ring[][]];

interface TrafficLeafletMapProps {
  origin?: TrafficZonePoint;
  choices: TrafficZonePoint[];
  destination?: string;
  route?: LonLatPoint[];
  onSelectDestination?: (zoneId: string) => void;
}

const shortLabel = (zone: TrafficZonePoint) => zone.name.split(',')[0];

export function TrafficLeafletMap({
  origin,
  choices,
  destination,
  route,
  onSelectDestination,
}: TrafficLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const zonesLayerRef = useRef<LType.LayerGroup | null>(null);
  const tripsLayerRef = useRef<LType.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const onSelectRef = useRef(onSelectDestination);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    onSelectRef.current = onSelectDestination;
  }, [onSelectDestination]);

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

      const zonesGroup = L.layerGroup().addTo(map);
      const tripsGroup = L.layerGroup().addTo(map);
      mapRef.current = map;
      zonesLayerRef.current = zonesGroup;
      tripsLayerRef.current = tripsGroup;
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
        zonesLayerRef.current = null;
        tripsLayerRef.current = null;
      }
    };
  }, []);

  // Load Mumbai Movement zones onto Leaflet once map is ready
  useEffect(() => {
    if (!mapReady) return;
    const L = leafletRef.current;
    const zonesGroup = zonesLayerRef.current;
    if (!L || !zonesGroup) return;

    const controller = new AbortController();
    fetch('/traffic-analytics/mumbai-zones.json', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error('Zones unavailable');
        return res.json() as Promise<CityShape[]>;
      })
      .then((shapes) => {
        if (controller.signal.aborted) return;
        zonesGroup.clearLayers();
        shapes.forEach(([type, coordinates]) => {
          const polygons = type === 'Polygon' ? [coordinates] : coordinates;
          polygons.forEach((rings) => {
            const latLngRings: MumbaiCoordinate[][] = rings.map((ring) =>
              ring.map(([lon, lat]) => [lat, lon] as MumbaiCoordinate)
            );
            L.polygon(latLngRings, {
              color: '#9db4a8',
              weight: 0.9,
              fillColor: '#dfe9e2',
              fillOpacity: 0.25,
              interactive: false,
            }).addTo(zonesGroup);
          });
        });
      })
      .catch(() => {
        // Basemap remains usable without zone outlines
      });

    return () => controller.abort();
  }, [mapReady]);

  // Draw origin, destinations, dashed connections, and active road route (Mumbai bounds enforced)
  useEffect(() => {
    if (!mapReady) return;
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = tripsLayerRef.current;
    if (!L || !map || !group) return;

    group.clearLayers();

    const validOrigin =
      origin && isWithinMumbaiBounds(origin.latitude, origin.longitude) ? origin : undefined;
    const validChoices = choices.filter((z) => isWithinMumbaiBounds(z.latitude, z.longitude));
    const activeDest = validChoices.find((z) => z.id === destination);
    const orderedChoices = [
      ...validChoices.filter((z) => z !== activeDest),
      ...(activeDest ? [activeDest] : []),
    ];

    // Connection lines from origin to candidate destinations
    if (validOrigin) {
      orderedChoices.forEach((z) => {
        const isSelected = z === activeDest;
        if (isSelected && route && route.length > 0) return;
        L.polyline(
          [
            [validOrigin.latitude, validOrigin.longitude],
            [z.latitude, z.longitude],
          ],
          {
            color: isSelected ? '#09664f' : '#7896a4',
            weight: isSelected ? 4 : 2,
            dashArray: isSelected ? undefined : '6 5',
            opacity: isSelected ? 0.95 : 0.7,
          }
        ).addTo(group);
      });
    }

    // Live Mapbox route polyline when present (clamped to Mumbai bounds)
    if (route && route.length > 0) {
      const routeLatLngs = route
        .map(([lon, lat]) => [lat, lon] as MumbaiCoordinate)
        .filter(([lat, lon]) => isWithinMumbaiBounds(lat, lon));
      if (routeLatLngs.length >= 2) {
        L.polyline(routeLatLngs, {
          color: '#09664f',
          weight: 5,
          opacity: 0.95,
        }).addTo(group);
      }
    }

    // Destination markers (clickable to change destination)
    orderedChoices.forEach((z) => {
      const isSelected = z === activeDest;
      const pin = L.circleMarker([z.latitude, z.longitude], {
        radius: isSelected ? 8 : 6,
        color: '#ffffff',
        weight: 2,
        fillColor: isSelected ? '#09664f' : '#173246',
        fillOpacity: 1,
      });
      pin.bindTooltip(z.name, { direction: 'top' });
      pin.on('click', () => onSelectRef.current?.(z.id));
      pin.addTo(group);

      if (isSelected) {
        const pill = L.divIcon({
          className: '',
          html: `<div style="background:#09664f;color:#ffffff;font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:6px;border:1.5px solid #ffffff;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.22);">${shortLabel(z)}</div>`,
          iconSize: [120, 22],
          iconAnchor: [-10, 11],
        });
        L.marker([z.latitude, z.longitude], { icon: pill, interactive: false }).addTo(group);
      }
    });

    // Origin marker
    if (validOrigin) {
      const startPin = L.circleMarker([validOrigin.latitude, validOrigin.longitude], {
        radius: 8,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#123a31',
        fillOpacity: 1,
      });
      startPin.bindTooltip(`Origin: ${validOrigin.name}`, { direction: 'top' });
      startPin.addTo(group);

      const startPill = L.divIcon({
        className: '',
        html: `<div style="background:#123a31;color:#ffffff;font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:6px;border:1.5px solid #ffffff;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.22);">${shortLabel(validOrigin)}</div>`,
        iconSize: [120, 22],
        iconAnchor: [128, 11],
      });
      L.marker([validOrigin.latitude, validOrigin.longitude], {
        icon: startPill,
        interactive: false,
      }).addTo(group);
    }
  }, [mapReady, origin, choices, destination, route]);

  return (
    <div className={styles.leafletWrap}>
      <div ref={containerRef} className={styles.leafletCanvas} />
      <div className={styles.compassBadge} aria-hidden="true" title="North">
        <span>N</span>
        <span style={{ fontSize: '0.76rem', lineHeight: 0.95 }}>&#9650;</span>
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
