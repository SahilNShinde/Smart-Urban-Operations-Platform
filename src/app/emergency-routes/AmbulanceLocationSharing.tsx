'use client';

import { useEffect, useState } from 'react';
import { updateAmbulanceLocation } from '@/lib/hospitalApi';
import styles from './routes.module.css';

export function AmbulanceLocationSharing({ ambulanceId, requestId }: {
  ambulanceId: string;
  requestId: string;
}) {
  const [sharing, setSharing] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!sharing) return;
    if (!navigator.geolocation) {
      setStatus('This browser requires HTTPS or localhost to share location.');
      setSharing(false);
      return;
    }

    const controller = new AbortController();
    let sending = false;
    let lastSent = -Infinity;
    const watch = navigator.geolocation.watchPosition(async ({ coords }) => {
      const now = performance.now();
      if (controller.signal.aborted || sending || now - lastSent < 15_000) return;
      sending = true;
      lastSent = now;
      try {
        const update = await updateAmbulanceLocation(ambulanceId, {
          request_id: requestId, latitude: coords.latitude, longitude: coords.longitude,
        }, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(update.eta_source === 'Mapbox Directions'
          ? 'GPS shared · Mapbox remaining ETA updated'
          : 'GPS shared · No new route ETA available');
      } catch (error) {
        if (!controller.signal.aborted) {
          setStatus(error instanceof Error ? error.message : 'GPS update failed.');
          setSharing(false);
        }
      } finally {
        sending = false;
      }
    }, error => {
      setStatus(error.code === 1 ? 'Location permission denied. Allow it in the browser to share GPS.' : error.message);
      setSharing(false);
    }, { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 });

    return () => {
      controller.abort();
      navigator.geolocation.clearWatch(watch);
    };
  }, [ambulanceId, requestId, sharing]);

  return <div className={styles.gps}>
    <button type="button" aria-pressed={sharing} onClick={() => {
      setStatus(sharing ? 'GPS sharing stopped.' : 'Waiting for browser location…');
      setSharing(!sharing);
    }}>{sharing ? 'Stop sharing GPS' : 'Share live GPS'}</button>
    {status && <p role="status">{status}</p>}
  </div>;
}
