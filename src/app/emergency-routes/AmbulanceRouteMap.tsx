'use client';

import { useEffect, useRef, useState } from 'react';
import type { LayerGroup, Map as LeafletMap } from 'leaflet';
import type { LineString } from 'geojson';
import 'leaflet/dist/leaflet.css';
import { API_BASE_URL } from '@/lib/hospitalApi';
import styles from './routes.module.css';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface RoadRoute {
  geometry: LineString;
  eta_minutes: number;
  distance: number;
}

const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN?.trim();

interface Props {
  facilities?: (Coordinates & { hospital_id: string; name: string })[];
  origin?: Coordinates;
  originLabel?: string;
  destination?: Coordinates & { hospital_id: string };
  hospitalName?: string;
  onRoute: (route: RoadRoute | null) => void;
}

export function AmbulanceRouteMap({ facilities, origin, originLabel, destination, hospitalName, onRoute }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layers = useRef<LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [tileFailed, setTileFailed] = useState(false);
  const latitude = origin?.latitude;
  const longitude = origin?.longitude;
  const hospitalId = destination?.hospital_id;
  const targetLatitude = destination?.latitude;
  const targetLongitude = destination?.longitude;

  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | undefined;
    import('leaflet').then(L => {
      if (cancelled || !element.current) return;
      const instance = L.map(element.current, { center: [19.12, 72.842], zoom: 11 });
      map.current = instance;
      layers.current = L.layerGroup().addTo(instance);
      const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      });
      if (token) {
        const tiles = L.tileLayer(
          `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(token)}`,
          { tileSize: 512, zoomOffset: -1, attribution: '&copy; Mapbox &copy; OpenStreetMap' }
        );
        let loaded = false;
        tiles.on('tileload', () => { loaded = true; });
        tiles.once('load', () => {
          if (loaded) return;
          setTileFailed(true);
          tiles.remove();
          osm.addTo(instance);
        });
        tiles.addTo(instance);
      } else {
        osm.addTo(instance);
      }
      observer = new ResizeObserver(() => instance.invalidateSize());
      observer.observe(element.current);
      setReady(true);
    }).catch(() => { if (!cancelled) setMessage('Map could not load.'); });
    return () => {
      cancelled = true;
      observer?.disconnect();
      map.current?.remove();
      map.current = null;
      layers.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !facilities) return;
    let disposed = false;
    let markers: LayerGroup | undefined;
    void import('leaflet').then(L => {
      if (disposed || !map.current) return;
      markers = L.layerGroup().addTo(map.current);
      for (const h of facilities) {
        const label = document.createElement('span');
        label.textContent = h.name;
        L.circleMarker([h.latitude,h.longitude], {radius:6,color:'#00765c',fillOpacity:0.85}).bindTooltip(label).addTo(markers);
      }
    });
    return () => { disposed = true; markers?.remove(); };
  }, [facilities, ready]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    let refresh: ReturnType<typeof setInterval> | undefined;
    const group = layers.current!;
    group.clearLayers();
    void import('leaflet').then(L => {
      if (controller.signal.aborted || !map.current) return;
      onRoute(null);
      setMessage('');
      const instance = map.current;
      if (latitude === undefined || longitude === undefined) {
        instance.setView([19.12, 72.842], 11);
        setMessage('Create or select an incident to preview a route.');
        return;
      }
      const start: [number, number] = [latitude, longitude];
      const pickupLabel = document.createElement('span');
      pickupLabel.textContent = originLabel || 'Patient pickup';
      L.circleMarker(start, { radius: 7, color: '#fff', fillColor: '#166a50', fillOpacity: 1 })
        .bindTooltip(pickupLabel).addTo(group);
      if (!hospitalId || targetLatitude === undefined || targetLongitude === undefined) {
        instance.setView(start, 13);
        setMessage('Select a hospital to see the route.');
        return;
      }
      const end: [number, number] = [targetLatitude, targetLongitude];
      const hospitalLabel = document.createElement('span');
      hospitalLabel.textContent = hospitalName || 'Selected hospital';
      L.circleMarker(end, { radius: 7, color: '#fff', fillColor: '#1e61a2', fillOpacity: 1 })
        .bindTooltip(hospitalLabel).addTo(group);
      instance.fitBounds(L.latLngBounds(start, end), { padding: [32, 32], maxZoom: 15 });
      const query = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude) });
      const routeUrl = `${API_BASE_URL}/api/ambulance/route/${encodeURIComponent(hospitalId)}?${query}`;
      let line: ReturnType<typeof L.geoJSON> | ReturnType<typeof L.polyline> | undefined;
      let loading = false;
      async function updateRoute() {
        if (loading) return;
        loading = true;
        try {
          const response = await fetch(routeUrl, { signal: controller.signal, cache: "no-store" });
          if (!response.ok) throw new Error('Directions unavailable');
          const route = await response.json() as RoadRoute;
          if (controller.signal.aborted) return;
          if (!route || route.geometry?.type !== 'LineString' || !Number.isFinite(route.eta_minutes)) {
            throw new Error('Directions unavailable');
          }
          if (line) group.removeLayer(line);
          line = L.geoJSON(route.geometry, { style: { color: '#08765a', weight: 6, opacity: .9 } }).addTo(group);
          if (line.getBounds().isValid()) instance.fitBounds(line.getBounds().extend(start).extend(end), { padding: [32, 32], maxZoom: 15 });
          onRoute(route);
          setMessage('');
        } catch {
          if (!controller.signal.aborted) {
            if (line) group.removeLayer(line);
            line = L.polyline([start, end], {
              color: '#08765a',
              weight: 3,
              opacity: 0.75,
              dashArray: '8 8',
            }).addTo(group);
            onRoute(null);
            setMessage('Showing direct corridor path and estimated arrival time.');
          }
        } finally {
          loading = false;
        }
      }
      setMessage('Loading traffic-aware route…');
      void updateRoute();
      refresh = setInterval(() => { if (!document.hidden) void updateRoute(); }, 60_000);
    });
    return () => { controller.abort(); clearInterval(refresh); };
  }, [latitude, longitude, originLabel, targetLatitude, targetLongitude, hospitalId, hospitalName, ready, onRoute]);

  return <>
    <div ref={element} className={styles.map} aria-label="Patient pickup and hospital road route" />
    {message && <p className={styles.mapStatus} role="status">{message}</p>}
    {tileFailed && <p className={styles.mapStatus}>Using standard street map view.</p>}
  </>;
}
