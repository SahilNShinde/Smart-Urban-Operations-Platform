
'use client';

import { useEffect, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';

const localities = [
  { name: 'Bandra', lon: 72.8406, lat: 19.0544 },
  { name: 'Santacruz', lon: 72.8410, lat: 19.0810 },
  { name: 'Vile Parle', lon: 72.8430, lat: 19.1000 },
  { name: 'Andheri', lon: 72.8464, lat: 19.1197 },
  { name: 'Jogeshwari', lon: 72.8490, lat: 19.1370 },
  { name: 'Goregaon', lon: 72.8526, lat: 19.1663 },
  { name: 'Malad', lon: 72.8484, lat: 19.1874 },
  { name: 'Kandivali', lon: 72.8510, lat: 19.2045 },
  { name: 'Borivali', lon: 72.8567, lat: 19.2307 },
];

export default function MapPage() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<mapboxgl.Map | null>(null);

  useEffect(() => {
    if (!mapContainer.current || mapInstance.current) return;

    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

    if (!token) {
      console.error('Mapbox token missing in .env.local');
      return;
    }

    mapboxgl.accessToken = token;

    const bounds: mapboxgl.LngLatBoundsLike = [
      [72.80, 19.035],
      [72.90, 19.255]
    ];

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: [72.85, 19.145],
      zoom: 11.4,
      minZoom: 11,
      maxZoom: 17,
      maxBounds: bounds
    });

    mapInstance.current = map;

    map.addControl(
      new mapboxgl.NavigationControl(),
      'top-right'
    );

    map.addControl(
      new mapboxgl.ScaleControl(),
      'bottom-left'
    );

    map.on('load', () => {
      localities.forEach((locality, index) => {
        const marker = new mapboxgl.Marker({
          color: index === 0
            ? '#2563eb'
            : index === localities.length - 1
            ? '#dc2626'
            : '#16a34a'
        })
          .setLngLat([locality.lon, locality.lat])
          .setPopup(
            new mapboxgl.Popup({ offset: 25 }).setText(
              `${locality.name} - Bandra to Borivali Corridor`
            )
          )
          .addTo(map);
      });
    });

    return () => {
      map.remove();
      mapInstance.current = null;
    };
  }, []);

  return (
    <main style={{ padding: 24 }}>
      <h1 style={{ marginBottom: 8 }}>
        Bandra–Borivali Regional Map
      </h1>

      <p style={{ marginBottom: 20, color: '#888' }}>
        Smart Urban Operations Platform | Mumbai
      </p>

      <div
        ref={mapContainer}
        style={{
          width: '100%',
          height: '75vh',
          minHeight: 500,
          borderRadius: 12,
          overflow: 'hidden'
        }}
      />

      <div style={{
        display: 'flex',
        gap: 20,
        flexWrap: 'wrap',
        marginTop: 16,
        fontSize: 14
      }}>
        <span>🔵 Bandra</span>
        <span>🟢 Corridor Localities</span>
        <span>🔴 Borivali</span>
      </div>
    </main>
  );
}
