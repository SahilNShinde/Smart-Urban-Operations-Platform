'use client';

import { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import type { SimulationGeoJson, StudyAreaResult } from '@/lib/simulationApi';
import styles from './simulation.module.css';

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN?.trim() || '';

const FALLBACK_STYLE: mapboxgl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap contributors',
    },
  },
  layers: [
    {
      id: 'osm-tiles',
      type: 'raster',
      source: 'osm',
    },
  ],
};

interface Props {
  geojson?: SimulationGeoJson;
  selectedArea?: StudyAreaResult;
  showTrafficLayer: boolean;
  onSelectArea: (areaId: string) => void;
}

export function SimulatedRiskMap({
  geojson,
  selectedArea,
  showTrafficLayer,
  onSelectArea,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markerRef = useRef<mapboxgl.Marker | null>(null);
  const onSelectRef = useRef(onSelectArea);

  useEffect(() => {
    onSelectRef.current = onSelectArea;
  }, [onSelectArea]);

  const [mapReady, setMapReady] = useState(false);
  const [mapSourceLabel, setMapSourceLabel] = useState(
    MAPBOX_TOKEN ? 'Live street map' : 'Standard map'
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    if (MAPBOX_TOKEN) {
      mapboxgl.accessToken = MAPBOX_TOKEN;
    }

    const map = new mapboxgl.Map({
      container,
      style: MAPBOX_TOKEN ? 'mapbox://styles/mapbox/light-v11' : FALLBACK_STYLE,
      center: [72.842, 19.138],
      zoom: 10.9,
      pitch: 18,
      attributionControl: true,
    });

    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');

    const attachLayers = () => {
      if (!map.getSource('study-areas')) {
        map.addSource('study-areas', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });

        map.addLayer({
          id: 'study-areas-fill',
          type: 'fill',
          source: 'study-areas',
          paint: {
            'fill-color': [
              'match',
              ['get', 'risk_level'],
              'Low',
              '#22a65b',
              'Moderate',
              '#eab308',
              'High',
              '#f97316',
              'Very high',
              '#dc2626',
              'Not simulated',
              '#bfcad2',
              '#697786',
            ],
            'fill-opacity': [
              'case',
              ['boolean', ['get', 'selected'], false],
              0.68,
              0.46,
            ],
          },
        });

        map.addLayer({
          id: 'study-areas-outline',
          type: 'line',
          source: 'study-areas',
          paint: {
            'line-color': [
              'case',
              ['boolean', ['get', 'selected'], false],
              '#91400f',
              '#ffffff',
            ],
            'line-width': [
              'case',
              ['boolean', ['get', 'selected'], false],
              2.6,
              1.2,
            ],
          },
        });

        map.on('click', 'study-areas-fill', (event) => {
          const feature = event.features?.[0];
          const id = feature?.properties?.id;
          if (typeof id === 'string') {
            onSelectRef.current(id);
          }
        });

        map.on('mouseenter', 'study-areas-fill', () => {
          map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', 'study-areas-fill', () => {
          map.getCanvas().style.cursor = '';
        });
      }

      if (MAPBOX_TOKEN && !map.getSource('mapbox-traffic')) {
        try {
          map.addSource('mapbox-traffic', {
            type: 'vector',
            url: 'mapbox://mapbox.mapbox-traffic-v1',
          });
          map.addLayer(
            {
              id: 'live-traffic-flow',
              type: 'line',
              source: 'mapbox-traffic',
              'source-layer': 'traffic',
              layout: {
                visibility: showTrafficLayer ? 'visible' : 'none',
                'line-cap': 'round',
                'line-join': 'round',
              },
              paint: {
                'line-width': 2.2,
                'line-opacity': 0.78,
                'line-color': [
                  'match',
                  ['get', 'congestion'],
                  'low',
                  '#22a65b',
                  'moderate',
                  '#eab308',
                  'heavy',
                  '#f97316',
                  'severe',
                  '#dc2626',
                  '#64748b',
                ],
              },
            },
            'study-areas-fill'
          );
        } catch {
          // Ignore if Mapbox traffic tileset is unavailable
        }
      }

      setMapReady(true);
    };

    map.on('load', attachLayers);

    let switchedToFallback = false;
    map.on('error', (evt) => {
      if (MAPBOX_TOKEN && !switchedToFallback && evt?.error) {
        const msg = String(evt.error.message || '');
        if (msg.includes('access token') || msg.includes('401') || msg.includes('Failed to fetch')) {
          switchedToFallback = true;
          setMapSourceLabel('Standard map');
          map.setStyle(FALLBACK_STYLE);
          map.once('styledata', attachLayers);
        }
      }
    });

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(container);

    mapRef.current = map;
    return () => {
      resizeObserver.disconnect();
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real-time GeoJSON & marker updates without recreating the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !geojson) return;

    const source = map.getSource('study-areas') as mapboxgl.GeoJSONSource | undefined;
    if (source) {
      source.setData(geojson as GeoJSON.FeatureCollection);
    }

    if (selectedArea) {
      if (!markerRef.current) {
        const pill = document.createElement('div');
        pill.className = styles.mapAreaTag;
        markerRef.current = new mapboxgl.Marker({
          element: pill,
          anchor: 'right',
          offset: [-10, 0],
        })
          .setLngLat(selectedArea.center)
          .addTo(map);
      }
      const el = markerRef.current.getElement();
      el.textContent = selectedArea.name;
      markerRef.current.setLngLat(selectedArea.center);
    }
  }, [geojson, selectedArea, mapReady]);

  // Toggle live Mapbox traffic layer visibility in real time
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer('live-traffic-flow')) {
      map.setLayoutProperty(
        'live-traffic-flow',
        'visibility',
        showTrafficLayer ? 'visible' : 'none'
      );
    }
  }, [showTrafficLayer, mapReady]);

  return (
    <div className={styles.mapFrame}>
      <div
        ref={containerRef}
        className={styles.mapCanvas}
        aria-label="Interactive waterlogging risk map for Western Mumbai"
      />
      <span className={styles.mapSourceBadge}>{mapSourceLabel}</span>
    </div>
  );
}

