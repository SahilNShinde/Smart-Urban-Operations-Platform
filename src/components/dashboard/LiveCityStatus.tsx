'use client';

import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Car, CloudRain, Waves, PlusSquare } from 'lucide-react';
import { LineChart, Line, ResponsiveContainer, YAxis } from 'recharts';
import { API_BASE_URL, fetchHospitalSnapshot, type HospitalOverviewStats } from '@/lib/hospitalApi';
import { fetchLiveFlood, type LiveFloodResponse } from '@/lib/floodApi';
import { fetchLiveMumbaiWeather, type LiveWeatherSnapshot } from '@/lib/simulationApi';
import styles from './LiveCityStatus.module.css';

const BASELINE_TRAFFIC = [28, 30, 34, 36, 33, 35, 38, 36, 34, 32].map((value) => ({ value }));
const BASELINE_RAIN = [0, 1, 2, 1, 3, 2, 1, 0, 1, 0].map((value) => ({ value }));
const BASELINE_FLOOD = [12, 14, 15, 13, 16, 18, 17, 15, 14, 16].map((value) => ({ value }));
const BASELINE_HOSPITAL = [62, 64, 63, 66, 65, 67, 68, 66, 65, 64].map((value) => ({ value }));

export function LiveCityStatus() {
  const [overview, setOverview] = useState<HospitalOverviewStats | null>(null);
  const [flood, setFlood] = useState<LiveFloodResponse | null>(null);
  const [weather, setWeather] = useState<LiveWeatherSnapshot | null>(null);
  const [corridorEta, setCorridorEta] = useState<number | null>(null);
  const [hourlyEtas, setHourlyEtas] = useState<number[]>([]);

  useEffect(() => {
    const controller = new AbortController();

    const loadAll = () => {
      if (document.hidden) return;
      void fetchHospitalSnapshot(controller.signal)
        .then((snap) => {
          if (!controller.signal.aborted) setOverview(snap.overview);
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
        .then((data: { hourly?: (number | null)[] } | null) => {
          if (controller.signal.aborted || !data?.hourly) return;
          const valid = data.hourly.filter((v): v is number => typeof v === 'number');
          if (valid.length > 0) setHourlyEtas(valid.slice(-10));
          const current = data.hourly[hour];
          if (typeof current === 'number') setCorridorEta(current);
        })
        .catch(() => {});
    };

    loadAll();
    const timer = setInterval(loadAll, 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);

  const trafficSeries =
    hourlyEtas.length > 0 ? hourlyEtas.map((value) => ({ value })) : BASELINE_TRAFFIC;
  const rainSeries =
    flood?.zones && flood.zones.length > 0
      ? flood.zones.slice(0, 10).map((z) => ({ value: Number(z.rainfall_1hr_mm ?? 0) }))
      : BASELINE_RAIN;
  const floodSeries =
    flood?.zones && flood.zones.length > 0
      ? flood.zones.slice(0, 10).map((z) => ({ value: Math.round(Number(z.WRS ?? 0) * 100) }))
      : BASELINE_FLOOD;

  const occupancyRate =
    overview && overview.total_beds > 0
      ? Math.round((overview.occupied_beds / overview.total_beds) * 100)
      : null;
  const hospitalSeries =
    occupancyRate !== null
      ? BASELINE_HOSPITAL.slice(0, 9).concat({ value: occupancyRate })
      : BASELINE_HOSPITAL;

  const trafficStatus =
    corridorEta === null
      ? 'Monitoring'
      : corridorEta >= 55
        ? 'Heavy'
        : corridorEta >= 40
          ? 'Moderate'
          : 'Smooth';

  const rainMm = weather?.available ? weather.rain_mmh : null;
  const past24Mm = weather?.available ? weather.past_24h_mm : null;

  const redCount = flood?.risk_counts?.Red ?? 0;
  const orangeCount = flood?.risk_counts?.Orange ?? 0;
  const yellowCount = flood?.risk_counts?.Yellow ?? 0;
  const floodLabel =
    redCount > 0
      ? 'Severe'
      : orangeCount > 0
        ? 'Elevated'
        : yellowCount > 0
          ? 'Low - Moderate'
          : flood
            ? 'All Clear'
            : 'Monitoring';

  const hospitalStatusLabel =
    occupancyRate === null
      ? 'Monitoring'
      : occupancyRate >= 85
        ? 'High Load'
        : occupancyRate >= 70
          ? 'Busy'
          : 'Normal';

  return (
    <Card
      title="Live City Status"
      action={
        <span className={styles.liveIndicator}>
          ● {overview || flood || weather?.available ? 'Live Sync' : 'Connecting'}
        </span>
      }
    >
      <div className={styles.grid}>
        <div className={styles.statusItem}>
          <div className={styles.itemHeader}>
            <Car size={20} className={styles.iconGreen} />
            <div className={styles.itemInfo}>
              <h4>Traffic</h4>
              <p>{trafficStatus}</p>
              <small>
                {corridorEta !== null
                  ? `Borivali–Bandra ~${corridorEta.toFixed(0)} min`
                  : 'Corridor baseline'}
              </small>
            </div>
          </div>
          <div className={styles.sparkline}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trafficSeries}>
                <YAxis domain={['auto', 'auto']} hide />
                <Line type="monotone" dataKey="value" stroke="#f59e0b" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className={styles.statusItem}>
          <div className={styles.itemHeader}>
            <CloudRain size={20} className={styles.iconBlue} />
            <div className={styles.itemInfo}>
              <h4>Rainfall</h4>
              <p>{rainMm !== null ? `${rainMm} mm/hr` : '— mm/hr'}</p>
              <small>
                {past24Mm !== null ? `(Past 24h: ${past24Mm} mm)` : '(Mumbai Weather)'}
              </small>
            </div>
          </div>
          <div className={styles.sparkline}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rainSeries}>
                <YAxis domain={['auto', 'auto']} hide />
                <Line type="monotone" dataKey="value" stroke="#3b82f6" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className={styles.statusItem}>
          <div className={styles.itemHeader}>
            <Waves size={20} className={styles.iconPurple} />
            <div className={styles.itemInfo}>
              <h4>Flood Risk</h4>
              <p>{floodLabel}</p>
              <small>
                {flood
                  ? `${redCount + orangeCount} alert zones / ${flood.zones.length} total`
                  : '(Mumbai zones)'}
              </small>
            </div>
          </div>
          <div className={styles.sparkline}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={floodSeries}>
                <YAxis domain={['auto', 'auto']} hide />
                <Line type="monotone" dataKey="value" stroke="#8b5cf6" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className={styles.statusItem}>
          <div className={styles.itemHeader}>
            <PlusSquare size={20} className={styles.iconRed} />
            <div className={styles.itemInfo}>
              <h4>Hospitals</h4>
              <p>{hospitalStatusLabel}</p>
              <small>
                {overview
                  ? `${overview.available_emergency_beds} ER beds free (${occupancyRate ?? 0}% load)`
                  : 'Hospital operations feed'}
              </small>
            </div>
          </div>
          <div className={styles.sparkline}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={hospitalSeries}>
                <YAxis domain={['auto', 'auto']} hide />
                <Line type="monotone" dataKey="value" stroke="#10b981" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </Card>
  );
}
