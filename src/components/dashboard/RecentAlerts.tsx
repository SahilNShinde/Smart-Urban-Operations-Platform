'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { fetchHospitalSnapshot } from '@/lib/hospitalApi';
import { fetchLiveFlood } from '@/lib/floodApi';
import { TriangleAlert, CloudRain, PlusSquare, AlertCircle } from 'lucide-react';
import styles from './RecentAlerts.module.css';

interface LiveAlert {
  id: string;
  time: string;
  message: string;
  type: 'traffic' | 'weather' | 'hospital' | 'incident';
}

const iconMap: Record<string, React.ReactNode> = {
  traffic: <TriangleAlert size={16} color="var(--status-red)" />,
  weather: <CloudRain size={16} color="var(--accent-blue)" />,
  hospital: <PlusSquare size={16} color="var(--status-red)" />,
  incident: <AlertCircle size={16} color="var(--status-yellow)" />,
};

function fmtIst(iso?: string): string {
  if (!iso) return 'Live';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Live';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
}

export function RecentAlerts() {
  const [liveAlerts, setLiveAlerts] = useState<LiveAlert[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    const load = () => {
      if (document.hidden) return;
      void Promise.all([
        fetchHospitalSnapshot(controller.signal).catch(() => null),
        fetchLiveFlood().catch(() => null),
      ]).then(([snap, flood]) => {
        if (controller.signal.aborted) return;
        const items: LiveAlert[] = [];

        if (flood) {
          const riskyZones = flood.zones.filter((z) => z.risk_level !== 'Green').slice(0, 2);
          for (const z of riskyZones) {
            items.push({
              id: `flood-${z.zone_id}`,
              time: fmtIst(z.timestamp || flood.timestamp),
              message: `${z.zone_name}: ${z.risk_label || z.risk_level} (${Math.round(z.WRS * 100)}% flood index)`,
              type: 'weather',
            });
          }
          if (riskyZones.length === 0) {
            items.push({
              id: 'flood-clear',
              time: fmtIst(flood.timestamp),
              message: `All ${flood.zones.length} monitored Mumbai flood zones are clear`,
              type: 'weather',
            });
          }
        }

        if (snap) {
          for (const emg of snap.emergencies.slice(0, 2)) {
            items.push({
              id: `emg-${emg.request_id}`,
              time: fmtIst(emg.created_at),
              message: `${emg.ambulance_id} (${emg.severity}): ${emg.required_specialization} dispatch (${emg.status})`,
              type: 'incident',
            });
          }
          for (const hosp of snap.hospitals.filter((h) => h.readiness_status !== 'Ready').slice(0, 2)) {
            items.push({
              id: `hosp-${hosp.hospital_id}`,
              time: fmtIst(hosp.updated_at),
              message: `${hosp.name}: ${hosp.readiness_status} · ${hosp.available_emergency_beds} ER beds free`,
              type: 'hospital',
            });
          }
          if (items.length < 3 && snap.hospitals.length > 0) {
            const top = snap.hospitals[0];
            items.push({
              id: `hosp-ready-${top.hospital_id}`,
              time: fmtIst(top.updated_at),
              message: `${top.name}: ${top.available_emergency_beds} ER beds & ${top.available_icu_beds} ICU ready`,
              type: 'hospital',
            });
          }
        }

        setLiveAlerts(items.slice(0, 4));
        setLoaded(true);
      });
    };

    load();
    const timer = setInterval(load, 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);

  return (
    <Card
      title="Recent Alerts"
      action={
        <Link href="/emergency-routes" className={styles.viewAll}>
          View All →
        </Link>
      }
    >
      <div className={styles.alertList}>
        {!loaded ? (
          <div className={styles.alertItem}>
            <div className={styles.iconWrapper}>{iconMap.incident}</div>
            <span className={styles.time}>--:--</span>
            <span className={styles.message}>Checking latest city updates…</span>
          </div>
        ) : liveAlerts.length === 0 ? (
          <div className={styles.alertItem}>
            <div className={styles.iconWrapper}>{iconMap.weather}</div>
            <span className={styles.time}>Live</span>
            <span className={styles.message}>No active incidents or flood warnings right now.</span>
          </div>
        ) : (
          liveAlerts.map((alert) => (
            <div key={alert.id} className={styles.alertItem}>
              <div className={styles.iconWrapper}>{iconMap[alert.type]}</div>
              <span className={styles.time}>{alert.time}</span>
              <span className={styles.message}>{alert.message}</span>
            </div>
          ))
        )}
      </div>
    </Card>
  );
}
