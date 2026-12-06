'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import {
  ArrowUpRight,
  Loader2,
  MapPin,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  fetchPlatformStatus,
  queryAssistant,
  type AssistantHistoryTurn,
  type AssistantQueryResponse,
  type PlatformStatusResponse,
} from '@/lib/platformApi';
import styles from './ai-assistant.module.css';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  response?: AssistantQueryResponse;
}

const SAMPLE_PROMPTS = [
  'Show full live city status across hospitals, floods, and traffic',
  'Which route should an ambulance take from Bandra to the nearest hospital?',
  'What happens if rainfall increases by 50% in Andheri?',
  'Show nearest ICU hospital with free beds right now',
];

const SOURCE_LABELS: Record<string, string> = {
  'Google Gemini AI': 'Smart Assistant',
  'Hospitals API': 'Hospitals',
  'Emergency Dispatch & Ranking API': 'Ambulance Dispatch',
  'Traffic Analytics API': 'Traffic',
  'Ambulance ETA Model': 'Travel Time',
  'RainSafe Flood API': 'Flood Watch',
  'Open-Meteo Live Weather': 'Live Weather',
  'What-If Rainfall Simulator API': 'Rain Simulator',
};

function friendlySource(name: string): string {
  return SOURCE_LABELS[name] || name;
}

function toneVariant(tone: 'green' | 'yellow' | 'red' | 'blue') {
  if (tone === 'green') return 'green';
  if (tone === 'yellow') return 'yellow';
  if (tone === 'red') return 'red';
  return 'blue';
}

function renderBoldSegments(line: string, keyPrefix: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={`${keyPrefix}-${idx}`}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
  });
}

function FormattedReply({ text }: { text: string }) {
  const rawLines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const blocks: Array<{ kind: 'list'; items: string[] } | { kind: 'p'; text: string }> = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    const bulletMatch = trimmed.match(/^(?:[-*]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.kind === 'list') {
        last.items.push(bulletMatch[1]);
      } else {
        blocks.push({ kind: 'list', items: [bulletMatch[1]] });
      }
    } else {
      blocks.push({ kind: 'p', text: trimmed });
    }
  }

  return (
    <div className={styles.formattedBody}>
      {blocks.map((block, i) =>
        block.kind === 'list' ? (
          <ul key={`blk-${i}`} className={styles.formattedList}>
            {block.items.map((item, j) => (
              <li key={`li-${i}-${j}`}>{renderBoldSegments(item, `li-${i}-${j}`)}</li>
            ))}
          </ul>
        ) : (
          <p key={`blk-${i}`}>{renderBoldSegments(block.text, `p-${i}`)}</p>
        )
      )}
    </div>
  );
}

export default function AIAssistantPage() {
  const [status, setStatus] = useState<PlatformStatusResponse | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | undefined>(
    undefined
  );
  const [gpsNotice, setGpsNotice] = useState('');

  const turnSeqRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const refreshStatus = (signal?: AbortSignal) => {
    void fetchPlatformStatus(signal)
      .then((res) => {
        if (!signal?.aborted) setStatus(res);
      })
      .catch(() => {});
  };

  useEffect(() => {
    const controller = new AbortController();
    refreshStatus(controller.signal);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  function enableBrowserGps() {
    if (coords) {
      setCoords(undefined);
      setGpsNotice('Using Mumbai default corridor center');
      return;
    }
    if (!navigator.geolocation) {
      setGpsNotice('Browser GPS unavailable; using Andheri–Mumbai center');
      return;
    }
    setGpsNotice('Reading location…');
    navigator.geolocation.getCurrentPosition(
      ({ coords: pos }) => {
        setCoords({ latitude: pos.latitude, longitude: pos.longitude });
        setGpsNotice(`GPS active (${pos.latitude.toFixed(3)}, ${pos.longitude.toFixed(3)})`);
      },
      () => {
        setGpsNotice('Location permission declined; using Mumbai center');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    const priorHistory: AssistantHistoryTurn[] = messages.slice(-6).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setError('');
    setInput('');
    const userTurn: ChatTurn = {
      id: `u-${++turnSeqRef.current}`,
      role: 'user',
      text: trimmed,
    };
    setMessages((prev) => [...prev, userTurn]);
    setBusy(true);

    try {
      const reply = await queryAssistant(trimmed, {
        coords,
        history: priorHistory,
      });
      const botTurn: ChatTurn = {
        id: `a-${++turnSeqRef.current}`,
        role: 'assistant',
        text: reply.answer,
        response: reply,
      };
      setMessages((prev) => [...prev, botTurn]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach the assistant right now.');
    } finally {
      setBusy(false);
    }
  }

  const geminiReady = status?.apis.assistant?.gemini_configured === true;

  return (
    <div className={styles.layout}>
      <Card
        title="AI Operations Assistant"
        action={
          <div className={styles.badgeGroup}>
            <Badge variant={geminiReady ? 'green' : 'blue'}>
              {geminiReady ? 'Assistant Ready' : 'Live Assistant'}
            </Badge>
          </div>
        }
      >
        <div className={styles.chatShell}>
          <div className={styles.toolbar}>
            <div className={styles.badgeGroup}>
              <ShieldCheck size={15} color="#09664f" />
              <span style={{ fontSize: '0.78rem', color: '#18352f', fontWeight: 600 }}>
                Private &amp; protected · Connected to live city updates
              </span>
            </div>
            <div className={styles.toolActions}>
              <button
                type="button"
                className={`${styles.actionBtn} ${coords ? styles.actionBtnActive : ''}`}
                onClick={enableBrowserGps}
                title="Attach your current location to find the nearest hospital"
              >
                <MapPin size={14} />
                {coords ? 'Location Attached' : 'Use My Location'}
              </button>
              <button
                type="button"
                className={styles.actionBtn}
                onClick={() => refreshStatus()}
                title="Refresh live city status"
              >
                <RefreshCw size={14} />
                Sync
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  className={styles.actionBtn}
                  onClick={() => {
                    setMessages([]);
                    setError('');
                  }}
                >
                  <Trash2 size={14} />
                  Clear
                </button>
              )}
            </div>
          </div>

          {gpsNotice && (
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              {gpsNotice}
            </div>
          )}

          <div className={styles.messagesArea}>
            <div className={styles.welcomeBanner}>
              <Sparkles size={18} color="#09664f" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Ask anything across live Mumbai urban operations.</strong>
                <small>
                  Get instant answers using real-time Hospitals, Ambulance Dispatch, Flood &amp; Weather, Traffic, and Rainfall Scenarios.
                </small>
              </div>
            </div>

            {messages.length === 0 && (
              <div className={styles.promptGrid}>
                {SAMPLE_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={busy}
                    className={styles.promptCard}
                    onClick={() => void submitQuestion(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`${styles.bubbleRow} ${
                  msg.role === 'user' ? styles.userRow : styles.assistantRow
                }`}
              >
                <div
                  className={`${styles.bubble} ${
                    msg.role === 'user' ? styles.userBubble : styles.assistantBubble
                  }`}
                >
                  <div className={styles.metaHeader}>
                    <span>
                      {msg.role === 'user' ? 'Operations Desk' : 'City Assistant'}
                    </span>
                  </div>

                  {msg.role === 'assistant' ? (
                    <FormattedReply text={msg.text} />
                  ) : (
                    <div>{msg.text}</div>
                  )}

                  {msg.response && (
                    <div className={styles.replyFooter}>
                      {msg.response.metrics.length > 0 && (
                        <div className={styles.badgeGroup}>
                          {msg.response.metrics.map((m) => (
                            <Badge key={`${msg.id}-${m.label}`} variant={toneVariant(m.tone)}>
                              {m.label}: {m.value}
                            </Badge>
                          ))}
                        </div>
                      )}
                      <div className={styles.sourcesLine}>
                        Checked: {Array.from(new Set(msg.response.apis_queried.map(friendlySource))).join(' · ')}
                      </div>
                      {msg.response.links.length > 0 && (
                        <div className={styles.linkRow}>
                          {msg.response.links.map((lnk) => (
                            <Link
                              key={`${msg.id}-${lnk.href}`}
                              href={lnk.href}
                              className={styles.actionLink}
                            >
                              {lnk.label} <ArrowUpRight size={13} />
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {busy && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  color: 'var(--text-secondary)',
                  fontSize: '0.85rem',
                }}
              >
                <Loader2 size={16} /> Checking live city updates…
              </div>
            )}

            {error && (
              <div style={{ color: 'var(--status-red)', fontSize: '0.85rem' }} role="alert">
                {error}
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <form
            className={styles.composer}
            onSubmit={(e) => {
              e.preventDefault();
              void submitQuestion(input);
            }}
          >
            <input
              type="text"
              value={input}
              maxLength={500}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about hospitals, ambulance ETA, flood risk, traffic, or rain scenarios..."
              className={styles.input}
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className={styles.sendButton}
            >
              <Send size={15} />
              Ask
            </button>
          </form>
        </div>
      </Card>

      <div className={styles.sidePanel}>
        <Card title="Live City Overview">
          <div className={styles.telemetryList}>
            <div className={styles.telemetryItem}>
              <small>Hospitals &amp; Beds</small>
              <strong>
                {status
                  ? `${status.apis.hospitals.ready_hospitals}/${status.apis.hospitals.total_hospitals} active · ${status.apis.hospitals.available_emergency_beds} ER, ${status.apis.hospitals.available_icu_beds} ICU`
                  : 'Loading…'}
              </strong>
            </div>
            <div className={styles.telemetryItem}>
              <small>Flood &amp; Weather</small>
              <strong>
                {status
                  ? `${status.apis.flood_weather.zone_count} zones · ${status.apis.flood_weather.stale ? 'Saved weather' : 'Live weather'}${
                      status.apis.flood_weather.open_meteo_live.available
                        ? ` · ${status.apis.flood_weather.open_meteo_live.rain_mmh} mm/h`
                        : ''
                    }`
                  : 'Loading…'}
              </strong>
            </div>
            <div className={styles.telemetryItem}>
              <small>Traffic Corridor</small>
              <strong>
                {status
                  ? `${status.apis.traffic.sample_borivali_bandra_eta_min ?? '—'} min Borivali–Bandra`
                  : 'Loading…'}
              </strong>
            </div>
            <div className={styles.telemetryItem}>
              <small>Active Rain Simulation</small>
              <strong>
                {status
                  ? `${status.apis.simulation.study_area} · ${status.apis.simulation.risk_level} (${status.apis.simulation.rain_intensity_mmh} mm/h)`
                  : 'Loading…'}
              </strong>
            </div>
          </div>
        </Card>

        {messages.length > 0 && (
          <Card title="Quick Follow-ups">
            <div className={styles.quickPromptList}>
              {SAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={`side-${prompt}`}
                  type="button"
                  disabled={busy}
                  className={styles.promptCard}
                  onClick={() => void submitQuestion(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
