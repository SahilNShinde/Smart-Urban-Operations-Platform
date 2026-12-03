
'use client';

import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Car, RefreshCw, AlertCircle } from 'lucide-react';
import styles from '../page.module.css';

interface ETAData {
  route: string;
  distance_km: number;
  live_mapbox_eta_min: number;
  typical_eta_min: number;
  traffic_delay_percent: number;
  traffic_level: string;
  traffic_label: number;
  historical_ml_eta_min: number;
  historical_model_type: string;
  note: string;
}

export default function TrafficPage() {
  const [data, setData] = useState<ETAData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function fetchETA() {
    try {
      setLoading(true);
      setError('');

      const response = await fetch(
        'http://127.0.0.1:8001/api/eta',
        { cache: 'no-store' }
      );

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`);
      }

      const result: ETAData = await response.json();
      setData(result);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to fetch ETA data'
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchETA();
  }, []);

  return (
    <div className={styles.dashboard}>
      <Card
        title="Live Traffic & ETA Analytics"
        action={<Car size={20} />}
      >
        <div style={{ padding: '24px' }}>
          <button
            onClick={fetchETA}
            disabled={loading}
            style={{
              padding: '10px 16px',
              marginBottom: '20px',
              cursor: loading ? 'wait' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            <RefreshCw size={16} />
            {loading ? 'Fetching Data...' : 'Refresh ETA'}
          </button>

          {loading && <p>Loading traffic and ETA information...</p>}

          {error && (
            <p style={{ color: 'red', display: 'flex', gap: '8px' }}>
              <AlertCircle size={18} />
              {error}
            </p>
          )}

          {data && !loading && (
            <>
              <h3>{data.route}</h3>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: '16px',
                  marginTop: '20px'
                }}
              >
                <div>
                  <p>Route Distance</p>
                  <h2>{data.distance_km} km</h2>
                </div>

                <div>
                  <p>Live Mapbox ETA</p>
                  <h2>{data.live_mapbox_eta_min} min</h2>
                </div>

                <div>
                  <p>Historical ML ETA</p>
                  <h2>{data.historical_ml_eta_min} min</h2>
                </div>

                <div>
                  <p>Traffic Level</p>
                  <h2>{data.traffic_level}</h2>
                </div>

                <div>
                  <p>Traffic Delay</p>
                  <h2>{data.traffic_delay_percent}%</h2>
                </div>

                <div>
                  <p>Typical ETA</p>
                  <h2>{data.typical_eta_min} min</h2>
                </div>
              </div>

              <p style={{ marginTop: '24px' }}>
                <strong>Model information:</strong>{' '}
                {data.note}
              </p>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
