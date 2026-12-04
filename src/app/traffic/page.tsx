
'use client';

import React, { useState, useEffect, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';

import { Card } from '@/components/ui/Card';
import {
  Car,
  RefreshCw,
  AlertCircle,
  MapPin,
  Search,
  Navigation,
} from 'lucide-react';

import styles from '../page.module.css';

interface Location {
  id: string;
  name: string;
  area: string;
  lon: number;
  lat: number;
  mlZoneId: string;
}

interface MapboxFeature {
  id: string;
  place_name: string;
  text: string;
  center: [number, number];
}

interface ETAData {
  distance_km: number;
  mapbox_live_eta_min: number;
  mapbox_typical_eta_min: number;
  traffic_delay_percent: number;
  traffic_level: string;
  historical_ml_eta_min: number;
  traffic_adjustment_factor: number;
  traffic_adjusted_eta_min: number;
  estimation_method: string;
  note: string;
}

interface RouteData {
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
}

interface SelectedPlace {
  name: string;
  lon: number;
  lat: number;
  mlZoneId: string;
}

// Map restriction: Bandra–Borivali corridor only.
const CORRIDOR_BOUNDS: [[number, number], [number, number]] = [
  [72.80, 19.035],
  [72.90, 19.255],
];

// Historical ML zones used to map searched locations
// to the nearest supported model zone.
const mlZones: Location[] = [
  {
    id: '27',
    name: 'Gorai 2, Borivali West',
    area: 'borivali',
    lon: 72.8175,
    lat: 19.2040,
    mlZoneId: '27',
  },
  {
    id: '104',
    name: 'Yogi Nagar, Borivali West',
    area: 'borivali',
    lon: 72.8520,
    lat: 19.2250,
    mlZoneId: '104',
  },
  {
    id: '183',
    name: 'Shimpoli Road, Borivali West',
    area: 'borivali',
    lon: 72.8400,
    lat: 19.2180,
    mlZoneId: '183',
  },
  {
    id: '198',
    name: 'Borivali East, Mulund-Goregaon Link Road',
    area: 'borivali',
    lon: 72.8620,
    lat: 19.2250,
    mlZoneId: '198',
  },
  {
    id: '246',
    name: 'Devidas Road, Borivali West',
    area: 'borivali',
    lon: 72.8460,
    lat: 19.2260,
    mlZoneId: '246',
  },
  {
    id: '338',
    name: 'Shiv Shakti Complex, Borivali East',
    area: 'borivali',
    lon: 72.8660,
    lat: 19.2280,
    mlZoneId: '338',
  },
  {
    id: '432',
    name: 'I C Colony, Borivali West',
    area: 'borivali',
    lon: 72.8320,
    lat: 19.2390,
    mlZoneId: '432',
  },
  {
    id: '581',
    name: 'I C Colony Road, Borivali West',
    area: 'borivali',
    lon: 72.8350,
    lat: 19.2360,
    mlZoneId: '581',
  },
  {
    id: '614',
    name: 'Kulupwadi, Borivali East',
    area: 'borivali',
    lon: 72.8700,
    lat: 19.2240,
    mlZoneId: '614',
  },
  {
    id: '471',
    name: 'Carter Road, Bandra West',
    area: 'bandra',
    lon: 72.8200,
    lat: 19.0670,
    mlZoneId: '471',
  },
  {
    id: '578',
    name: 'Kherwadi Road, Bandra East',
    area: 'bandra',
    lon: 72.8500,
    lat: 19.0550,
    mlZoneId: '578',
  },
  {
    id: '584',
    name: 'Station Road, Bandra East',
    area: 'bandra',
    lon: 72.8410,
    lat: 19.0610,
    mlZoneId: '584',
  },
  {
    id: '634',
    name: 'BKC Road, Bandra East',
    area: 'bandra',
    lon: 72.8650,
    lat: 19.0660,
    mlZoneId: '634',
  },
];

function nearestMLZone(lon: number, lat: number): string {
  let nearest = mlZones[0];
  let shortestDistance = Infinity;

  for (const zone of mlZones) {
    const distance =
      Math.pow(zone.lon - lon, 2) +
      Math.pow(zone.lat - lat, 2);

    if (distance < shortestDistance) {
      shortestDistance = distance;
      nearest = zone;
    }
  }

  return nearest.mlZoneId;
}

function LocationSearch({
  label,
  value,
  selected,
  onSelect,
  token,
}: {
  label: string;
  value: string;
  selected: SelectedPlace | null;
  onSelect: (place: SelectedPlace) => void;
  token: string;
}) {
  const [query, setQuery] = useState(value);
  const [suggestions, setSuggestions] = useState<MapboxFeature[]>([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    if (!open || query.trim().length < 3 || selected?.name === query) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();

    const timer = setTimeout(async () => {
      try {
        setSearching(true);
        setSearchError('');

        const url =
          `https://api.mapbox.com/geocoding/v5/mapbox.places/` +
          `${encodeURIComponent(query)}.json` +
          `?access_token=${token}` +
          `&autocomplete=true` +
          `&limit=5` +
          `&country=IN` +
          `&bbox=72.80,19.035,72.90,19.255`;

        const response = await fetch(url, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Location search failed (${response.status})`);
        }

        const result = await response.json();
        setSuggestions(result.features || []);
      } catch (err) {
        if (!controller.signal.aborted) {
          setSuggestions([]);
          setSearchError(
            err instanceof Error ? err.message : 'Search failed'
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, token, selected]);

  function choosePlace(feature: MapboxFeature) {
    const place: SelectedPlace = {
      name: feature.place_name,
      lon: feature.center[0],
      lat: feature.center[1],
      mlZoneId: nearestMLZone(
        feature.center[0],
        feature.center[1]
      ),
    };

    setQuery(feature.place_name);
    setSuggestions([]);
    setOpen(false);
    onSelect(place);
  }

  return (
    <div style={{ position: 'relative' }}>
      <label style={{ display: 'block', fontWeight: 600 }}>
        <MapPin size={16} style={{ verticalAlign: 'middle' }} />{' '}
        {label}
      </label>

      <div style={{ position: 'relative' }}>
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);

            onSelect({
              name: '',
              lon: 0,
              lat: 0,
              mlZoneId: '',
            });
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setTimeout(() => setOpen(false), 200);
          }}
          placeholder="Search a place, address or landmark..."
          style={{
            width: '100%',
            padding: '12px 40px 12px 12px',
            marginTop: '8px',
            borderRadius: '8px',
            border: '1px solid #ccc',
            boxSizing: 'border-box',
          }}
        />

        <Search
          size={18}
          style={{
            position: 'absolute',
            right: 12,
            top: 20,
            color: '#777',
          }}
        />

        {open && query.trim().length >= 3 && (
          <div
            style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 0,
              zIndex: 100,
              background: '#fff',
              color: '#222',
              border: '1px solid #ddd',
              borderRadius: '8px',
              marginTop: '4px',
              boxShadow: '0 5px 18px rgba(0,0,0,0.15)',
              overflow: 'hidden',
            }}
          >
            {searching && (
              <div style={{ padding: 12 }}>
                Searching locations...
              </div>
            )}

            {!searching &&
              suggestions.map((feature) => (
                <button
                  type="button"
                  key={feature.id}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choosePlace(feature)}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '12px',
                    border: 'none',
                    borderBottom: '1px solid #eee',
                    textAlign: 'left',
                    background: '#fff',
                    color: '#222',
                    cursor: 'pointer',
                  }}
                >
                  <MapPin size={15} style={{ marginRight: 8 }} />
                  {feature.place_name}
                </button>
              ))}

            {!searching &&
              query.trim().length >= 3 &&
              suggestions.length === 0 &&
              !searchError && (
                <div style={{ padding: 12 }}>
                  No matching places found. Try another search.
                </div>
              )}

            {searchError && (
              <div style={{ padding: 12, color: 'red' }}>
                {searchError}
              </div>
            )}
          </div>
        )}
      </div>

      {selected && (
        <p style={{ fontSize: 12, color: '#16803c', marginTop: 6 }}>
          <MapPin size={12} /> Location selected
        </p>
      )}
    </div>
  );
}

export default function TrafficPage() {
  const [origin, setOrigin] = useState<SelectedPlace | null>({
    name: 'Yogi Nagar, Borivali West',
    lon: 72.8520,
    lat: 19.2250,
    mlZoneId: '104',
  });

  const [destination, setDestination] = useState<SelectedPlace | null>({
    name: 'Carter Road, Bandra West',
    lon: 72.8200,
    lat: 19.0670,
    mlZoneId: '471',
  });

  const [day, setDay] = useState('weekdays');
  const [hour, setHour] = useState('18');

  const [data, setData] = useState<ETAData | null>(null);
  const [routeData, setRouteData] = useState<RouteData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const mapContainer = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<mapboxgl.Map | null>(null);

  // GPS tracking refs and state
  const gpsMarker = useRef<mapboxgl.Marker | null>(null);
  const gpsWatchId = useRef<number | null>(null);

  const [gpsTracking, setGpsTracking] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [gpsPosition, setGpsPosition] = useState<[number, number] | null>(null);

  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || '';

  // Initialize Mapbox map, restricted to Bandra–Borivali.
  useEffect(() => {
    if (!mapContainer.current || mapInstance.current) return;

    if (!token) {
      setError('Mapbox token missing. Check your .env.local file.');
      return;
    }

    mapboxgl.accessToken = token;

    const corridorBounds = new mapboxgl.LngLatBounds(
      CORRIDOR_BOUNDS[0],
      CORRIDOR_BOUNDS[1]
    );

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: [72.85, 19.145],
      zoom: 11,
      minZoom: 10.5,
      maxZoom: 17,
      maxBounds: corridorBounds,
    });

    mapInstance.current = map;

    map.addControl(new mapboxgl.NavigationControl(), 'top-right');
    map.addControl(new mapboxgl.ScaleControl(), 'bottom-left');

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(mapContainer.current);

    map.on('load', () => {
      map.resize();

      // Keep the initial view inside the corridor.
      map.fitBounds(corridorBounds, {
        padding: 50,
        maxZoom: 11.5,
        duration: 0,
      });

      console.log('Mapbox corridor map loaded successfully');
    });

    map.on('error', (event) => {
      console.error('Mapbox error:', event.error);
    });

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapInstance.current = null;
    };
  }, [token]);

  // Draw calculated route without allowing the map to
  // zoom out or pan outside the corridor.
  useEffect(() => {
    const map = mapInstance.current;
    if (!map || !routeData) return;

    const route = routeData.fastest_route;

    const drawRoute = () => {
      if (!map.isStyleLoaded()) return;

      const source = map.getSource('fastest-route') as
        mapboxgl.GeoJSONSource | undefined;

      if (source) {
        source.setData(route.geometry);
      } else {
        map.addSource('fastest-route', {
          type: 'geojson',
          data: route.geometry,
        });

        map.addLayer({
          id: 'fastest-route-line',
          type: 'line',
          source: 'fastest-route',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#2563eb',
            'line-width': 6,
            'line-opacity': 0.9,
          },
        });
      }

      const bounds = new mapboxgl.LngLatBounds();

      route.geometry.coordinates.forEach((coord) => {
        bounds.extend([coord[0], coord[1]]);
      });

      // Route fitting cannot exceed corridor bounds.
      map.fitBounds(bounds, {
        padding: 70,
        maxZoom: 15,
        duration: 1000,
      });
    };

    if (map.isStyleLoaded()) {
      drawRoute();
    } else {
      map.once('load', drawRoute);
    }
  }, [routeData]);

  // Start GPS tracking
  function startGPSTracking() {
    if (!navigator.geolocation) {
      setGpsError('GPS location is not supported by this browser.');
      return;
    }

    if (!mapInstance.current) {
      setGpsError('Map is not ready yet. Please try again.');
      return;
    }

    if (gpsWatchId.current !== null) {
      navigator.geolocation.clearWatch(gpsWatchId.current);
      gpsWatchId.current = null;
    }

    setGpsError('');
    setGpsTracking(true);

    gpsWatchId.current = navigator.geolocation.watchPosition(
      (position) => {
        const lon = position.coords.longitude;
        const lat = position.coords.latitude;

        setGpsPosition([lon, lat]);

        const map = mapInstance.current;
        if (!map) return;

        if (!gpsMarker.current) {
          const markerElement = document.createElement('div');

          markerElement.style.width = '20px';
          markerElement.style.height = '20px';
          markerElement.style.background = '#2563eb';
          markerElement.style.border = '3px solid white';
          markerElement.style.borderRadius = '50%';
          markerElement.style.boxShadow =
            '0 0 10px rgba(0,0,0,0.5)';

          gpsMarker.current = new mapboxgl.Marker({
            element: markerElement,
          })
            .setLngLat([lon, lat])
            .addTo(map);
        } else {
          gpsMarker.current.setLngLat([lon, lat]);
        }

        // Follow GPS only while the location is within
        // the allowed corridor map bounds.
        const withinCorridor =
          lon >= CORRIDOR_BOUNDS[0][0] &&
          lon <= CORRIDOR_BOUNDS[1][0] &&
          lat >= CORRIDOR_BOUNDS[0][1] &&
          lat <= CORRIDOR_BOUNDS[1][1];

        if (withinCorridor) {
          map.easeTo({
            center: [lon, lat],
            zoom: 15,
            duration: 1000,
          });
        } else {
          setGpsError(
            'Your GPS location is outside the Bandra–Borivali map region.'
          );
        }
      },
      (error) => {
        switch (error.code) {
          case error.PERMISSION_DENIED:
            setGpsError(
              'Location permission denied. Please allow GPS access.'
            );
            break;

          case error.POSITION_UNAVAILABLE:
            setGpsError('Your current location is unavailable.');
            break;

          case error.TIMEOUT:
            setGpsError('GPS request timed out. Please try again.');
            break;

          default:
            setGpsError('Unable to get your GPS location.');
        }

        stopGPSTracking();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 15000,
      }
    );
  }

  // Stop GPS tracking
  function stopGPSTracking() {
    if (gpsWatchId.current !== null) {
      navigator.geolocation.clearWatch(gpsWatchId.current);
      gpsWatchId.current = null;
    }

    setGpsTracking(false);
  }

  // Clean up GPS watcher and marker when leaving the page.
  useEffect(() => {
    return () => {
      if (gpsWatchId.current !== null) {
        navigator.geolocation.clearWatch(gpsWatchId.current);
      }

      gpsMarker.current?.remove();
      gpsMarker.current = null;
    };
  }, []);

  async function fetchETA() {
    try {
      setLoading(true);
      setError('');
      setData(null);
      setRouteData(null);

      if (!origin || !origin.name || !origin.mlZoneId) {
        throw new Error(
          'Please search for and select a starting location.'
        );
      }

      if (!destination || !destination.name || !destination.mlZoneId) {
        throw new Error(
          'Please search for and select a destination.'
        );
      }

      if (
        origin.lon === destination.lon &&
        origin.lat === destination.lat
      ) {
        throw new Error(
          'Starting point and destination must be different.'
        );
      }

      const params = new URLSearchParams({
        origin_lon: String(origin.lon),
        origin_lat: String(origin.lat),
        destination_lon: String(destination.lon),
        destination_lat: String(destination.lat),
        origin_zone: origin.mlZoneId,
        destination_zone: destination.mlZoneId,
        day,
        hour,
      });

      const etaUrl =
        `http://127.0.0.1:8001/api/eta?${params.toString()}`;

      const routeUrl =
        'http://127.0.0.1:8001/api/routes?' +
        `origin_lon=${origin.lon}&` +
        `origin_lat=${origin.lat}&` +
        `destination_lon=${destination.lon}&` +
        `destination_lat=${destination.lat}`;

      const [etaResponse, routeResponse] = await Promise.all([
        fetch(etaUrl, { cache: 'no-store' }),
        fetch(routeUrl, { cache: 'no-store' }),
      ]);

      if (!etaResponse.ok) {
        throw new Error(`ETA API error: ${etaResponse.status}`);
      }

      if (!routeResponse.ok) {
        throw new Error(`Route API error: ${routeResponse.status}`);
      }

      const etaResult: ETAData = await etaResponse.json();
      const routeResult: RouteData = await routeResponse.json();

      if (!routeResult.fastest_route?.geometry?.coordinates?.length) {
        throw new Error('No route geometry received from Mapbox.');
      }

      setData(etaResult);
      setRouteData(routeResult);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to fetch route and ETA'
      );
    } finally {
      setLoading(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '12px',
    borderRadius: '8px',
    border: '1px solid #ccc',
    marginTop: '8px',
  };

  return (
    <div className={styles.trafficPageScroll}>
      <div className={styles.dashboard}>
        <Card
          title="Live Traffic & ETA Analytics"
          action={<Car size={20} />}
        >
          <div style={{ padding: '24px' }}>
            <h3>Plan Your Journey</h3>

            <p>
              Search for any address, road, landmark or place in Mumbai.
            </p>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns:
                  'repeat(auto-fit, minmax(240px, 1fr))',
                gap: '24px',
                marginTop: '24px',
              }}
            >
              <LocationSearch
                label="Starting Point"
                value={origin?.name || ''}
                selected={origin}
                onSelect={setOrigin}
                token={token}
              />

              <LocationSearch
                label="Destination"
                value={destination?.name || ''}
                selected={destination}
                onSelect={setDestination}
                token={token}
              />

              <label>
                Travel Day
                <select
                  style={inputStyle}
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                >
                  <option value="weekdays">Weekday</option>
                  <option value="weekends">Weekend</option>
                </select>
              </label>

              <label>
                Departure Time
                <select
                  style={inputStyle}
                  value={hour}
                  onChange={(e) => setHour(e.target.value)}
                >
                  {Array.from({ length: 24 }, (_, i) => (
                    <option key={i} value={i}>
                      {`${String(i).padStart(2, '0')}:00`}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* GPS Tracking Controls */}
            <div
              style={{
                display: 'flex',
                gap: '12px',
                flexWrap: 'wrap',
                marginTop: '24px',
              }}
            >
              <button
                type="button"
                onClick={
                  gpsTracking ? stopGPSTracking : startGPSTracking
                }
                style={{
                  padding: '12px 20px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  background: gpsTracking ? '#dc2626' : '#2563eb',
                  color: '#fff',
                  border: 'none',
                }}
              >
                <Navigation size={16} />
                {gpsTracking
                  ? 'Stop GPS Tracking'
                  : 'Start GPS Tracking'}
              </button>
            </div>

            {gpsTracking && (
              <p
                style={{
                  color: '#16803c',
                  marginTop: '12px',
                }}
              >
                <Navigation
                  size={16}
                  style={{ verticalAlign: 'middle' }}
                />{' '}
                GPS tracking active. The map follows your live
                location when inside the corridor.
              </p>
            )}

            {gpsPosition && (
              <p style={{ fontSize: '13px', color: '#777' }}>
                Current GPS:{' '}
                {gpsPosition[1].toFixed(6)},{' '}
                {gpsPosition[0].toFixed(6)}
              </p>
            )}

            {gpsError && (
              <p
                style={{
                  color: 'red',
                  marginTop: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <AlertCircle size={16} /> {gpsError}
              </p>
            )}

            {/* Existing Route Calculation */}
            <button
              onClick={fetchETA}
              disabled={loading}
              style={{
                padding: '12px 20px',
                marginTop: '24px',
                borderRadius: '8px',
                cursor: loading ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <RefreshCw size={16} />
              {loading
                ? 'Calculating Route...'
                : 'Calculate Route & Traffic'}
            </button>

            {loading && (
              <p>
                Getting traffic, route geometry, and travel time...
              </p>
            )}

            {error && (
              <p
                style={{
                  color: 'red',
                  marginTop: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <AlertCircle size={18} /> {error}
              </p>
            )}

            {data && !loading && (
              <>
                <h3 style={{ marginTop: '32px' }}>
                  Journey Analysis
                </h3>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: '20px',
                    marginTop: '20px',
                  }}
                >
                  <div>
                    <p>Distance</p>
                    <h2>{data.distance_km} km</h2>
                  </div>

                  <div>
                    <p>Live Travel Time</p>
                    <h2>{data.mapbox_live_eta_min} min</h2>
                  </div>

                  <div>
                    <p>Typical Travel Time</p>
                    <h2>{data.mapbox_typical_eta_min} min</h2>
                  </div>

                  <div>
                    <p>Traffic Delay</p>
                    <h2>{data.traffic_delay_percent}%</h2>
                  </div>

                  <div>
                    <p>Traffic Condition</p>
                    <h2>{data.traffic_level}</h2>
                  </div>

                  <div>
                    <p>Historical ML ETA</p>
                    <h2>{data.historical_ml_eta_min} min</h2>
                  </div>

                  <div>
                    <p>Traffic-Adjusted ETA</p>
                    <h2>{data.traffic_adjusted_eta_min} min</h2>
                  </div>
                </div>

                <p style={{ marginTop: '24px' }}>
                  <strong>Method:</strong> {data.estimation_method}
                </p>

                <p>
                  <strong>Model Note:</strong> {data.note}
                </p>

                <p style={{ fontSize: '13px', color: '#777' }}>
                  Historical ML estimates use the nearest existing
                  supported zone. They are not independently trained
                  predictions for every searched address.
                </p>
              </>
            )}

            <h3 style={{ marginTop: '32px' }}>
              Traffic Route Map
            </h3>

            <p style={{ marginBottom: '16px' }}>
              The calculated road route is displayed here after
              selecting your journey.
            </p>

            <div
              ref={mapContainer}
              className={styles.trafficMap}
            />

            <div
              style={{
                display: 'flex',
                gap: 20,
                flexWrap: 'wrap',
                marginTop: 16,
                fontSize: 14,
              }}
            >
              <span>🔷 Calculated Road Route</span>
              <span>🗺️ Mapbox Street Map</span>
              {gpsPosition && (
                <span>🔵 Live GPS Location</span>
              )}
            </div>

            {routeData && (
              <p style={{ marginTop: 12 }}>
                <strong>Mapped Route:</strong>{' '}
                {routeData.fastest_route.distance_km} km |{' '}
                {routeData.fastest_route.live_eta_min} minutes
              </p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
