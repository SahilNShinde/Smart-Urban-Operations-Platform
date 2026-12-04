
'use client';

import React, { useEffect, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { Search } from 'lucide-react';
import styles from './MapSection.module.css';

const LOCALITIES = [
  { name: 'Borivali', code: 'Z01', coordinates: [72.8567, 19.2307] as [number, number] },
  { name: 'Kandivali', code: 'Z02', coordinates: [72.8510, 19.2045] as [number, number] },
  { name: 'Malad', code: 'Z03', coordinates: [72.8484, 19.1874] as [number, number] },
  { name: 'Goregaon', code: 'Z04', coordinates: [72.8526, 19.1663] as [number, number] },
  { name: 'Jogeshwari', code: 'Z05', coordinates: [72.8490, 19.1370] as [number, number] },
  { name: 'Andheri', code: 'Z06', coordinates: [72.8464, 19.1197] as [number, number] },
  { name: 'Vile Parle', code: 'Z07', coordinates: [72.8430, 19.1000] as [number, number] },
  { name: 'Santacruz', code: 'Z08', coordinates: [72.8410, 19.0810] as [number, number] },
  { name: 'Bandra', code: 'Z09', coordinates: [72.8406, 19.0544] as [number, number] },
];

export function MapSection() {
  const mapContainer = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);

  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;

    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

    if (!token) {
      console.error('Mapbox token is missing. Check NEXT_PUBLIC_MAPBOX_TOKEN.');
      return;
    }

    mapboxgl.accessToken = token;

    const corridorBounds = new mapboxgl.LngLatBounds(
      [72.80, 19.035],
      [72.90, 19.255]
    );

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: [72.85, 19.14],
      zoom: 11,
      minZoom: 10.5,
      maxZoom: 18,
      maxBounds: corridorBounds,
      attributionControl: true,
    });

    mapRef.current = map;

    map.addControl(
      new mapboxgl.NavigationControl({
        showCompass: false,
      }),
      'top-right'
    );

    map.on('load', () => {
      map.fitBounds(corridorBounds, {
        padding: 35,
        maxZoom: 12,
        duration: 0,
      });

      LOCALITIES.forEach((locality) => {
        const markerElement = document.createElement('div');

        markerElement.style.width = '14px';
        markerElement.style.height = '14px';
        markerElement.style.backgroundColor = '#2563eb';
        markerElement.style.border = '2px solid white';
        markerElement.style.borderRadius = '50%';
        markerElement.style.boxShadow = '0 0 8px rgba(0,0,0,0.4)';
        markerElement.style.cursor = 'pointer';

        new mapboxgl.Marker(markerElement)
          .setLngLat(locality.coordinates)
          .setPopup(
            new mapboxgl.Popup({ offset: 15 }).setHTML(
              `<strong>${locality.code} - ${locality.name}</strong>`
            )
          )
          .addTo(map);
      });
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  return (
    <div className={styles.mapContainer}>
      <div className={styles.searchBar}>
        <Search size={18} className={styles.searchIcon} />

        <input
          type="text"
          placeholder="Search places, roads, hospitals..."
          className={styles.searchInput}
        />
      </div>

      <div
        className={styles.placeholderMap}
        style={{
          position: 'relative',
          overflow: 'hidden',
          minHeight: '450px',
        }}
      >
        <div
          ref={mapContainer}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
          }}
        />

        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            zIndex: 2,
            background: 'rgba(255,255,255,0.95)',
            padding: '10px 14px',
            borderRadius: 8,
            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
            pointerEvents: 'none',
          }}
        >
          <strong>Bandra – Borivali Corridor</strong>
          <div style={{ fontSize: 12, marginTop: 4 }}>
            9 Locality Zones | Z01 – Z09
          </div>
        </div>
      </div>

      <div className={styles.legend}>
        <h4 className={styles.legendTitle}>Traffic</h4>

        <div className={styles.legendItem}>
          <span className={styles.line} style={{ backgroundColor: '#22c55e' }} />
          Free Flow
        </div>

        <div className={styles.legendItem}>
          <span className={styles.line} style={{ backgroundColor: '#f59e0b' }} />
          Moderate
        </div>

        <div className={styles.legendItem}>
          <span className={styles.line} style={{ backgroundColor: '#f97316' }} />
          Heavy
        </div>

        <div className={styles.legendItem}>
          <span className={styles.line} style={{ backgroundColor: '#ef4444' }} />
          Severe
        </div>

        <h4 className={styles.legendTitle} style={{ marginTop: 12 }}>
          Flood Risk Zone
        </h4>

        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#22c55e' }} />
          Low
        </div>

        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#facc15' }} />
          Moderate
        </div>

        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#f97316' }} />
          High
        </div>

        <div className={styles.legendItem}>
          <span className={styles.circle} style={{ backgroundColor: '#ef4444' }} />
          Severe
        </div>
      </div>
    </div>
  );
}
