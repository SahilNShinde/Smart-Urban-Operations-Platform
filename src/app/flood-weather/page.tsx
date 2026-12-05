
'use client';

import React, { useState, useEffect } from 'react';
import { Card } from '@/components/ui/Card';
import { CloudRain, MapPin, AlertTriangle } from 'lucide-react';
import styles from '../page.module.css';

type RiskLevel = 'Green' | 'Yellow' | 'Orange' | 'Red';

type ZoneRisk = {
  zone_id: number;
  zone_name: string;
  image_id: string;
  risk_level: RiskLevel;
  rainfall_1hr_mm: number;
  rainfall_24hr_mm: number;
  risk_explanation: string;
};

type SVGZone = {
  image_id: string;
  zone_name: string;
  path: string;
};

const riskColors: Record<RiskLevel, string> = {
  Green: '#22A65B',
  Yellow: '#EAB308',
  Orange: '#F97316',
  Red: '#DC2626',
};

// Temporary sample values.
// Replace with your friend's model API response later.
const demoPredictions: ZoneRisk[] = [
  { zone_id: 8, zone_name: 'Borivali', image_id: 'Z01', risk_level: 'Green', rainfall_1hr_mm: 5, rainfall_24hr_mm: 18, risk_explanation: 'Low rainfall and low flood risk.' },
  { zone_id: 7, zone_name: 'Kandivali', image_id: 'Z02', risk_level: 'Red', rainfall_1hr_mm: 48, rainfall_24hr_mm: 112, risk_explanation: 'Heavy rainfall. High flood risk predicted.' },
  { zone_id: 6, zone_name: 'Malad', image_id: 'Z03', risk_level: 'Orange', rainfall_1hr_mm: 31, rainfall_24hr_mm: 85, risk_explanation: 'Heavy rainfall may cause local waterlogging.' },
  { zone_id: 5, zone_name: 'Goregaon', image_id: 'Z04', risk_level: 'Yellow', rainfall_1hr_mm: 19, rainfall_24hr_mm: 42, risk_explanation: 'Moderate rainfall. Monitor conditions.' },
  { zone_id: 4, zone_name: 'Jogeshwari', image_id: 'Z05', risk_level: 'Green', rainfall_1hr_mm: 7, rainfall_24hr_mm: 21, risk_explanation: 'Low flood risk predicted.' },
  { zone_id: 3, zone_name: 'Andheri', image_id: 'Z06', risk_level: 'Orange', rainfall_1hr_mm: 35, rainfall_24hr_mm: 91, risk_explanation: 'High rainfall may increase flood risk.' },
  { zone_id: 2, zone_name: 'Vile Parle', image_id: 'Z07', risk_level: 'Yellow', rainfall_1hr_mm: 16, rainfall_24hr_mm: 39, risk_explanation: 'Moderate rainfall. Conditions should be monitored.' },
  { zone_id: 1, zone_name: 'Santacruz', image_id: 'Z08', risk_level: 'Red', rainfall_1hr_mm: 44, rainfall_24hr_mm: 105, risk_explanation: 'Very heavy rainfall. High flood risk predicted.' },
  { zone_id: 0, zone_name: 'Bandra', image_id: 'Z09', risk_level: 'Green', rainfall_1hr_mm: 4, rainfall_24hr_mm: 15, risk_explanation: 'Low rainfall and low flood risk.' },
];

export default function FloodWeatherPage() {
  const [selectedZone, setSelectedZone] = useState('Kandivali');
  const [zonePaths, setZonePaths] = useState<SVGZone[]>([]);
  const [mapError, setMapError] = useState('');

  // Load SVG paths after mounting to avoid hydration mismatch.
  useEffect(() => {
    let cancelled = false;

    async function loadSVG() {
      try {
        const response = await fetch('/maps/mumbai_flood_zones_draft.svg');

        if (!response.ok) {
          throw new Error('Could not load SVG map. Check public/maps/');
        }

        const svgText = await response.text();
        const parser = new DOMParser();
        const svgDocument = parser.parseFromString(svgText, 'image/svg+xml');

        if (svgDocument.querySelector('parsererror')) {
          throw new Error('The SVG file could not be parsed.');
        }

        const paths = Array.from(
          svgDocument.querySelectorAll('path[data-zone-id][data-locality]')
        );

        const extractedZones: SVGZone[] = paths.map(path => ({
          image_id: path.getAttribute('data-zone-id') || '',
          zone_name: path.getAttribute('data-locality') || '',
          path: path.getAttribute('d') || '',
        }));

        if (!cancelled) {
          setZonePaths(extractedZones);
        }
      } catch (error) {
        if (!cancelled) {
          setMapError(
            error instanceof Error ? error.message : 'Failed to load map.'
          );
        }
      }
    }

    loadSVG();

    return () => {
      cancelled = true;
    };
  }, []);

  const selected = demoPredictions.find(
    zone => zone.zone_name === selectedZone
  );

  return (
    <div className={styles.floodWeatherPageScroll}>
      <div className={styles.dashboard}>
        <Card
          title="Flood & Weather Analytics"
          action={<CloudRain size={20} />}
        >
          <div style={{ padding: 20 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 20,
              }}
            >
              <div>
                <h2 style={{ margin: 0 }}>Mumbai Flood Risk Map</h2>
                <p style={{ color: 'var(--text-secondary)', marginTop: 6 }}>
                  Bandra – Borivali Corridor | 9 Locality Zones
                </p>
              </div>

              <div
                style={{
                  background: '#FEF3C7',
                  color: '#92400E',
                  padding: '8px 12px',
                  borderRadius: 8,
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                DEMO DATA — ML NOT CONNECTED
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 2fr) minmax(220px, 1fr)',
                gap: 20,
                alignItems: 'start',
              }}
            >
              {/* Independently scrollable map */}
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  height: 650,
                  overflowY: 'auto',
                  overflowX: 'hidden',
                  borderRadius: 12,
                  border: '1px solid var(--border-color, #334155)',
                  background: '#DCECF4',
                }}
              >
                {mapError && (
                  <div style={{ padding: 16, color: '#DC2626' }}>
                    {mapError}
                  </div>
                )}

                {!mapError && zonePaths.length === 0 && (
                  <div style={{ padding: 16, textAlign: 'center' }}>
                    Loading flood map...
                  </div>
                )}

                <svg
                  viewBox="0 0 1024 1536"
                  style={{
                    width: '100%',
                    height: 'auto',
                    display: 'block',
                  }}
                  preserveAspectRatio="xMidYMid meet"
                  aria-label="Interactive Mumbai flood risk map"
                >
                  <image
                    href="/maps/mumbai_zone_map.png"
                    width="1024"
                    height="1536"
                  />

                  {zonePaths.map(pathData => {
                    const zone = demoPredictions.find(
                      z => z.image_id === pathData.image_id
                    );

                    const active = selectedZone === pathData.zone_name;

                    return (
                      <path
                        key={pathData.image_id}
                        id={pathData.image_id}
                        d={pathData.path}
                        fill={zone ? riskColors[zone.risk_level] : '#94A3B8'}
                        fillOpacity={active ? 0.65 : 0.45}
                        stroke={active ? '#111827' : '#FFFFFF'}
                        strokeWidth={active ? 5 : 2.5}
                        vectorEffect="non-scaling-stroke"
                        style={{
                          cursor: 'pointer',
                          transition: 'fill-opacity 0.2s',
                        }}
                        onClick={() => setSelectedZone(pathData.zone_name)}
                        role="button"
                        tabIndex={0}
                        aria-label={`Select ${pathData.zone_name}`}
                        aria-pressed={active}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedZone(pathData.zone_name);
                          }
                        }}
                      >
                        <title>
                          {pathData.zone_name} - {zone?.risk_level ?? 'No Data'}
                        </title>
                      </path>
                    );
                  })}
                </svg>
              </div>

              {/* Selected locality details */}
              <div
                style={{
                  border: '1px solid var(--border-color, #334155)',
                  borderRadius: 12,
                  padding: 18,
                  background: 'var(--card-background, transparent)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    color: 'var(--text-secondary)',
                    fontSize: 13,
                  }}
                >
                  <MapPin size={16} />
                  Selected Locality
                </div>

                <h2 style={{ margin: '10px 0 16px' }}>
                  {selected?.zone_name ?? 'Select a zone'}
                </h2>

                {selected && (
                  <>
                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                        Zone ID
                      </div>
                      <strong>
                        {selected.image_id} / Backend ID {selected.zone_id}
                      </strong>
                    </div>

                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                        Flood Risk
                      </div>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '7px 14px',
                          borderRadius: 8,
                          background: riskColors[selected.risk_level],
                          color: '#FFFFFF',
                          fontWeight: 700,
                        }}
                      >
                        {selected.risk_level}
                      </span>
                    </div>

                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                        Rainfall — Last 1 Hour
                      </div>
                      <strong>{selected.rainfall_1hr_mm} mm</strong>
                    </div>

                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                        Rainfall — Last 24 Hours
                      </div>
                      <strong>{selected.rainfall_24hr_mm} mm</strong>
                    </div>

                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: 'var(--background-secondary, #1E293B)',
                        fontSize: 13,
                        lineHeight: 1.5,
                      }}
                    >
                      <AlertTriangle
                        size={16}
                        style={{ verticalAlign: 'middle', marginRight: 6 }}
                      />
                      {selected.risk_explanation}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Risk legend */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 16,
                marginTop: 20,
              }}
            >
              {Object.entries(riskColors).map(([risk, color]) => (
                <div
                  key={risk}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                  }}
                >
                  <div
                    style={{
                      width: 16,
                      height: 16,
                      background: color,
                      borderRadius: 4,
                    }}
                  />
                  {risk} Risk
                </div>
              ))}
            </div>

            <p
              style={{
                marginTop: 16,
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              Click any coloured zone to view its risk and rainfall details.
              Colours shown are illustrative demo predictions, not live warnings.
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
