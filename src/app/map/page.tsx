
'use client';

import { useEffect, useRef, useState } from 'react';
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

type RouteResponse = {
  fastest_route: {
    distance_km: number;
    live_eta_min: number;
    geometry: GeoJSON.LineString;
  };
  alternatives: {
    distance_km: number;
    duration_min: number;
    geometry: GeoJSON.LineString;
  }[];
};

export default function MapPage() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<mapboxgl.Map | null>(null);

  const [distance, setDistance] = useState<number | null>(null);
  const [eta, setEta] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!mapContainer.current || mapInstance.current) return;

    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

    if (!token) {
      setError('Mapbox token missing in .env.local');
      setLoading(false);
      return;
    }

    mapboxgl.accessToken = token;

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: [72.85, 19.145],
      zoom: 11.4,
      minZoom: 10,
      maxZoom: 17,
      maxBounds: [
        [72.80, 19.035],
        [72.90, 19.255]
      ]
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

    map.on('load', async () => {
      // Add all 9 locality markers
      localities.forEach((locality, index) => {
        new mapboxgl.Marker({
          color:
            index === 0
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

      // Fetch the actual Mapbox traffic route from FastAPI
      try {
        const response = await fetch(
          'http://127.0.0.1:8001/api/routes?' +
          'origin_lon=72.8406&origin_lat=19.0544&' +
          'destination_lon=72.8567&destination_lat=19.2307'
        );

        if (!response.ok) {
          throw new Error(`Backend returned HTTP ${response.status}`);
        }

        const data: RouteResponse = await response.json();

        const route = data.fastest_route;

        if (!route || !route.geometry?.coordinates?.length) {
          throw new Error('No route geometry received from backend');
        }

        // Draw the fastest route on the map
        map.addSource('fastest-route', {
          type: 'geojson',
          data: route.geometry
        });

        map.addLayer({
          id: 'fastest-route-line',
          type: 'line',
          source: 'fastest-route',
          layout: {
            'line-cap': 'round',
            'line-join': 'round'
          },
          paint: {
            'line-color': '#2563eb',
            'line-width': 5,
            'line-opacity': 0.9
          }
        });

        // Zoom to fit the full route
        const bounds = new mapboxgl.LngLatBounds();

        route.geometry.coordinates.forEach((coord) => {
          bounds.extend([coord[0], coord[1]]);
        });

        map.fitBounds(bounds, {
          padding: 70,
          duration: 1000
        });

        // Update route information
        setDistance(route.distance_km);
        setEta(route.live_eta_min);
        setError('');

      } catch (err) {
        console.error('Route loading error:', err);

        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load route'
        );
      } finally {
        setLoading(false);
      }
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

      {/* Route information */}
      <div
        style={{
          display: 'flex',
          gap: 24,
          flexWrap: 'wrap',
          marginBottom: 20,
          padding: 16,
          borderRadius: 12,
          background: '#f1f5f9',
          color: '#111827'
        }}
      >
        <div>
          <strong>Route</strong>
          <p>Bandra → Borivali</p>
        </div>

        <div>
          <strong>Distance</strong>
          <p>
            {distance !== null
              ? `${distance} km`
              : loading
              ? 'Calculating...'
              : '--'}
          </p>
        </div>

        <div>
          <strong>Live ETA</strong>
          <p>
            {eta !== null
              ? `${eta} minutes`
              : loading
              ? 'Calculating...'
              : '--'}
          </p>
        </div>

        <div>
          <strong>Route Status</strong>
          <p>
            {loading
              ? 'Loading route...'
              : error
              ? 'Unavailable'
              : 'Route loaded'}
          </p>
        </div>
      </div>

      {error && (
        <p style={{ color: 'red', marginBottom: 16 }}>
          Route error: {error}
          <br />
          Ensure your FastAPI backend is running on port 8001.
        </p>
      )}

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

      <div
        style={{
          display: 'flex',
          gap: 20,
          flexWrap: 'wrap',
          marginTop: 16,
          fontSize: 14
        }}
      >
        <span>🔵 Bandra</span>
        <span>🟢 Corridor Localities</span>
        <span>🔴 Borivali</span>
        <span>🔷 Fastest Route</span>
      </div>
    </main>
  );
}
