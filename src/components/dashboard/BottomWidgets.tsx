'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { API_BASE_URL, fetchHospitalSnapshot, type Hospital } from '@/lib/hospitalApi';
import { fetchLiveFlood, type LiveFloodResponse } from '@/lib/floodApi';
import { fetchLiveMumbaiWeather, fetchSimulationState, type LiveWeatherSnapshot, type SimulationSnapshot } from '@/lib/simulationApi';
import { Droplet, Thermometer, CloudRain } from 'lucide-react';
import styles from './BottomWidgets.module.css';

function getTrafficBadgeColor(status: string) {
  if (status === 'Low') return 'green';
  if (status === 'Moderate') return 'yellow';
  if (status === 'Heavy') return 'orange';
  return 'red';
}

function getHospitalBadgeColor(status: string) {
  if (status === 'Ready') return 'green';
  if (status === 'Limited') return 'yellow';
  return 'red';
}

interface CorridorRow {
  id: string;
  route: string;
  eta: number | null;
  status: 'Low' | 'Moderate' | 'Heavy';
}

const ZONE_DISPLAY: Record<string, string> = {
  '584': 'Borivali → Bandra E (Station Rd)',
  '578': 'Borivali → Bandra E (Kher Wadi)',
  '471': 'Borivali → Bandra W (Carter Rd)',
  '634': 'Borivali → BKC (Bandra E)',
};

export function BottomWidgets() {
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [flood, setFlood] = useState<LiveFloodResponse | null>(null);
  const [weather, setWeather] = useState<LiveWeatherSnapshot | null>(null);
  const [sim, setSim] = useState<SimulationSnapshot | null>(null);
  const [corridors, setCorridors] = useState<CorridorRow[]>([]);

  useEffect(() => {
    const controller = new AbortController();

    const load = () => {
      if (document.hidden) return;
      void fetchHospitalSnapshot(controller.signal)
        .then((snap) => {
          if (!controller.signal.aborted) setHospitals(snap.hospitals);
        })
        .catch(() => {});

      void fetchLiveFlood()
        .then((res) => {
          if (!controller.signal.aborted) setFlood(res);
        })
        .catch(() => {});

      void fetchLiveMumbaiWeather(controller.signal)
        .then((w) => {
          if (!controller.signal.aborted) setWeather(w);
        })
        .catch(() => {});

      void fetchSimulationState(controller.signal)
        .then((s) => {
          if (!controller.signal.aborted) setSim(s);
        })
        .catch(() => {});

      const istNow = new Date(
        new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })
      );
      const dayType = istNow.getDay() === 0 || istNow.getDay() === 6 ? 'weekends' : 'weekdays';
      const hour = istNow.getHours();
      void fetch(
        `${API_BASE_URL}/api/traffic/analytics?origin=104&destination=584&day=${dayType}&hour=${hour}`,
        { signal: controller.signal, cache: 'no-store' }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { comparisons?: Array<{ id: string; eta_minutes: number | null }> } | null) => {
          if (controller.signal.aborted || !data?.comparisons) return;
          const mapped: CorridorRow[] = data.comparisons.map((c) => {
            const eta = c.eta_minutes;
            const status: 'Low' | 'Moderate' | 'Heavy' =
              eta === null ? 'Moderate' : eta >= 52 ? 'Heavy' : eta >= 38 ? 'Moderate' : 'Low';
            return {
              id: c.id,
              route: ZONE_DISPLAY[c.id] || `Borivali → Zone ${c.id}`,
              eta,
              status,
            };
          });
          setCorridors(mapped);
        })
        .catch(() => {});
    };

    load();
    const timer = setInterval(load, 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);

  const avgEta =
    corridors.length > 0
      ? Math.round(
          corridors.reduce((acc, row) => acc + (row.eta ?? 42), 0) / corridors.length
        )
      : null;

  const rainNow = weather?.available && weather.rain_mmh !== null ? `${weather.rain_mmh} mm/hr` : '— mm/hr';
  const past24h = weather?.available && weather.past_24h_mm !== null ? `${weather.past_24h_mm} mm` : '— mm';
  const tempDisplay =
    weather?.available && weather.temperature_c !== null ? `${Math.round(weather.temperature_c)}°C` : '—°C';
  const humidityDisplay =
    weather?.available && weather.humidity_pct !== null ? `${Math.round(weather.humidity_pct)}%` : '—%';

  const highCount = (flood?.risk_counts?.Red ?? 0) + (flood?.risk_counts?.Orange ?? 0);
  const mediumCount = flood?.risk_counts?.Yellow ?? 0;
  const lowCount = flood?.risk_counts?.Green ?? 0;

  const primaryHospital = hospitals[0];

  return (
    <div className={styles.widgetsGrid}>
      {/* Traffic Overview */}
      <Card
        title="Traffic Overview"
        action={
          <Link href="/traffic" className={styles.link}>
            View Details →
          </Link>
        }
      >
        <div className={styles.list}>
          {corridors.length === 0 ? (
            <div className={styles.listItem}>
              <span className={styles.routeName}>Loading Borivali–Bandra corridor ETAs…</span>
            </div>
          ) : (
            corridors.slice(0, 5).map((route) => (
              <div key={route.id} className={styles.listItem}>
                <div className={styles.routeItem}>
                  <span
                    className={styles.dot}
                    style={{ backgroundColor: `var(--status-${getTrafficBadgeColor(route.status)})` }}
                  ></span>
                  <span className={styles.routeName}>
                    {route.route} {route.eta !== null ? `(${route.eta.toFixed(0)}m)` : ''}
                  </span>
                </div>
                <Badge variant={getTrafficBadgeColor(route.status)}>{route.status}</Badge>
              </div>
            ))
          )}
        </div>
        <div className={styles.summaryBox}>
          <div>
            <div className={styles.summaryLabel}>Avg. Corridor ETA</div>
            <div className={styles.summaryValue}>{avgEta !== null ? `${avgEta} min` : '—'}</div>
            <div className={styles.trendDown}>Borivali → Bandra</div>
          </div>
          <div className={styles.mockChartLine}>
            <svg viewBox="0 0 100 30" className={styles.svgLine}>
              <path
                d="M0,25 Q10,20 20,25 T40,15 T60,20 T80,10 T100,5"
                fill="none"
                stroke="var(--accent-blue)"
                strokeWidth="2"
              />
            </svg>
          </div>
        </div>
      </Card>

      {/* Flood & Weather */}
      <Card
        title="Flood & Weather"
        action={
          <Link href="/flood-weather" className={styles.link}>
            View Details →
          </Link>
        }
      >
        <div className={styles.weatherTop}>
          <div className={styles.weatherIconBox}>
            <CloudRain size={32} className={styles.iconBlue} />
          </div>
          <div>
            <div className={styles.weatherLabel}>Current Rainfall</div>
            <div className={styles.weatherValue}>{rainNow}</div>
            <div className={styles.weatherSub}>(Past 24 hrs: {past24h})</div>
          </div>
        </div>

        <div className={styles.floodZones}>
          <div className={styles.zoneTitle}>
            Flood Risk Zone <br />
            <span className={styles.sub}>(Bandra - Borivali)</span>
          </div>
          <div className={styles.zoneList}>
            <div className={styles.zoneItem}>
              <span>
                <span className={styles.dot} style={{ backgroundColor: 'var(--status-red)' }}></span> High
              </span>
              <span>{highCount}</span>
            </div>
            <div className={styles.zoneItem}>
              <span>
                <span className={styles.dot} style={{ backgroundColor: 'var(--status-yellow)' }}></span> Medium
              </span>
              <span>{mediumCount}</span>
            </div>
            <div className={styles.zoneItem}>
              <span>
                <span className={styles.dot} style={{ backgroundColor: 'var(--status-green)' }}></span> Low
              </span>
              <span>{lowCount}</span>
            </div>
          </div>
        </div>

        <div className={styles.weatherBottom}>
          <div className={styles.weatherStat}>
            <Thermometer size={16} />
            <div>
              <div className={styles.statLabel}>Temperature</div>
              <div className={styles.statValue}>{tempDisplay}</div>
            </div>
          </div>
          <div className={styles.weatherStat}>
            <Droplet size={16} className={styles.iconBlue} />
            <div>
              <div className={styles.statLabel}>Humidity</div>
              <div className={styles.statValue}>{humidityDisplay}</div>
            </div>
          </div>
        </div>
      </Card>

      {/* Hospital Status */}
      <Card
        title="Hospital Status"
        action={
          <Link href="/hospitals" className={styles.link}>
            View Details →
          </Link>
        }
      >
        <div className={styles.list}>
          {hospitals.length === 0 ? (
            <div className={styles.listItem}>
              <span className={styles.routeName}>Loading hospital capacity…</span>
            </div>
          ) : (
            hospitals.slice(0, 5).map((hospital) => (
              <div key={hospital.hospital_id} className={styles.hospitalItem}>
                <div className={styles.hospitalIcon}>+</div>
                <div className={styles.hospitalInfo}>
                  <div className={styles.hospitalName} title={hospital.name}>
                    {hospital.name}
                  </div>
                  <div className={styles.hospitalCap}>
                    {Math.round(hospital.occupancy_rate)}% capacity · {hospital.available_emergency_beds} ER free
                  </div>
                </div>
                <Badge variant={getHospitalBadgeColor(hospital.readiness_status)}>
                  {hospital.readiness_status}
                </Badge>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Emergency Route */}
      <Card
        title="Emergency Route"
        action={
          <Link href="/simulation" className={styles.link}>
            Run Scenario →
          </Link>
        }
      >
        <div className={styles.routeHeader}>
          <div className={styles.routeCol}>
            <small>Corridor</small>
            <div>{sim ? sim.selected_result.name : 'Andheri'}</div>
            <small>Receiving Hospital</small>
            <div>{primaryHospital ? primaryHospital.name : 'Hospital Dispatch'}</div>
          </div>
          <div className={styles.routeCol}>
            <small>Simulated Rain</small>
            <div>
              {sim
                ? `${sim.scenario.rain_intensity_mmh} mm/h (${sim.selected_result.risk_level})`
                : '30 mm/h'}
            </div>
          </div>
        </div>

        <div className={styles.routeMetrics}>
          <div className={styles.routeCol}>
            <small>Distance</small>
            <div>
              {sim?.traffic.corridor_distance_km ? `${sim.traffic.corridor_distance_km} km` : '21.4 km'}
            </div>
          </div>
          <div className={styles.routeCol}>
            <small>Proj. ETA</small>
            <div>
              {sim?.selected_result.projected_corridor_eta_minutes
                ? `${sim.selected_result.projected_corridor_eta_minutes} min`
                : '— min'}
            </div>
          </div>
          <Link href="/simulation" className={styles.runSimBtn}>
            Run Simulation
          </Link>
        </div>

        <Link href="/emergency-routes" className={styles.viewRouteBtn}>
          Open Ambulance Dispatch →
        </Link>

        <div className={styles.altRoutes}>
          <div className={styles.altTitle}>
            Corridor Advisory
            <Link href="/flood-weather" className={styles.viewAltBtn}>
              View
            </Link>
          </div>
          <ul className={styles.altList}>
            <li>
              {highCount > 0
                ? `${highCount} neighborhoods showing elevated flood risk`
                : 'No severe flood corridors reported'}
            </li>
            <li>
              {sim
                ? `Estimated traffic slowdown: x${sim.selected_result.delay_multiplier.toFixed(2)}`
                : 'Live corridor impact synced'}
            </li>
            <li>
              {primaryHospital
                ? `${primaryHospital.available_emergency_beds} ER beds open at ${primaryHospital.name}`
                : 'Check /hospitals for live bed holds'}
            </li>
          </ul>
        </div>
      </Card>
    </div>
  );
}
