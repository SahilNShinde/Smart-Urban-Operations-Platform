'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { API_BASE_URL, fetchHospitalSnapshot, formatHoldExpiry, type DashboardSnapshot } from '@/lib/hospitalApi';
import { fetchSimulationState, type SimulationSnapshot } from '@/lib/simulationApi';
import styles from '../page.module.css';

export default function AIAssistantPage() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot>();
  const [weather, setWeather] = useState<SimulationSnapshot>();
  const [error, setError] = useState(false);
  const [summary, setSummary] = useState('');
  const [working, setWorking] = useState(false);
  async function generateBriefing() {
    setWorking(true);
    setSummary('');
    try {
      const response = await fetch(API_BASE_URL + '/api/assistant/briefing', {method: 'POST', cache: 'no-store'});
      if (!response.ok) {
        setSummary(response.status === 429 ? 'Please wait before requesting another briefing.' : 'Gemini briefing unavailable.');
        return;
      }
      setSummary((await response.json()).summary);
    } catch { setSummary('Unable to reach the briefing service.'); }
    finally { setWorking(false); }
  }
  useEffect(() => {
    let active = true;
    async function update() {
      try {
        const [s,w] = await Promise.all([fetchHospitalSnapshot(),fetchSimulationState()]);
        if (active) {setSnapshot(s);setWeather(w);setError(false);}
      } catch { if (active) setError(true); }
    }
    void update();
    const timer = setInterval(update,15000);
    return () => {active=false;clearInterval(timer);};
  }, []);
  const incident = snapshot?.emergencies.find(e=>e.ambulance_id==='AMB-KW-DEMO');
  const hold = snapshot?.reservations.find(r=>r.request_id===incident?.request_id);
  return <div data-overview className={styles.board}><header className={styles.bar}>Smart Urban Operation</header><h1>AI Assist</h1><section className={styles.panel}>
    <small>KANDIVALI WEST · DISPATCH BRIEFING</small><h2>{incident?.status.replaceAll('_',' ') ?? (snapshot ? 'Awaiting dispatch' : 'Connecting…')}</h2>
    {error && <p role="alert">Unable to refresh backend briefing.</p>}
    {hold && <p>{hold.hospital_name} · {hold.status.toLowerCase()} · {hold.eta_minutes} min ETA</p>}
    {hold?.status==='CONFIRMED' && <p>Bed held until {formatHoldExpiry(hold.expires_at)}</p>}
    {weather?.scenario.study_area==='kandivali' && <p>Kandivali rainfall simulation · {weather.scenario.rain_intensity_mmh} mm/h · {weather.scenario.rainfall_risk}</p>}
    <section className={styles.decision}><h2>Gemini operations briefing</h2>
      <p>Generate a summary from hospital and fleet counts.</p>
      <button disabled={working} onClick={generateBriefing}>{working ? 'Generating…' : 'Generate briefing'}</button>
      <p aria-live="polite">{summary}</p>
    </section>
    <Link href="/">← Return to overview</Link></section></div>;
}
