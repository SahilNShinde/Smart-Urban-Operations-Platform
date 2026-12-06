'use client';
import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { CloudRain } from 'lucide-react';
import styles from '../page.module.css';

type Zone = { zone_id: number; zone_name: string; risk_level?: string; WRS?: number; ml_wrs?: number; rainfall_1hr_mm?: number; rainfall_24hr_mm?: number; GSI?: number; DSI?: number; risk_explanation?: string; advisory?: string; out_of_training_range?: boolean };
type Snapshot = { timestamp: string; zones: Zone[]; maximum_wrs?: number };
type Payload = { zones?: Zone[]; snapshots?: Snapshot[]; timestamp?: string; stale?: boolean; warning?: string; exceeded_features?: string[]; timezone?: string; timeline?: { peak_frame?: number } };
type Mode = 'live' | 'history' | 'simulate';
const base = (process.env.NEXT_PUBLIC_MAIN_API_URL || 'http://127.0.0.1:8001').replace(/\/$/, '') + '/api/rainsafe';
const colors: Record<string,string> = {Green:'#22A65B',Yellow:'#EAB308',Orange:'#F97316',Red:'#DC2626','No Data':'#94A3B8'};
const names = ['Borivali','Kandivali','Malad','Goregaon','Jogeshwari','Andheri','Vile Parle','Santacruz','Bandra'];
async function api(path: string, signal: AbortSignal, body?: object) {
  const r = await fetch(base + path, {signal, cache:'no-store', ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
  if (!r.ok) throw new Error(`RainSafe request failed (${r.status})`);
  return r.json();
}
function fmt(n?: number, digits=2) { return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(digits) : '—'; }
function risk(z?: Zone) { return z && typeof z.WRS === 'number' && Number.isFinite(z.WRS) && z.WRS >= 0 && z.WRS <= 1 && z.risk_level && ['Green','Yellow','Orange','Red'].includes(z.risk_level) ? z.risk_level : 'No Data'; }
export default function FloodWeatherPage() {
  const [mode,setMode] = useState<Mode>('live');
  const [selected,setSelected] = useState('Kandivali');
  const [live,setLive] = useState<Payload>();
  const [history,setHistory] = useState<Payload>();
  const [sim,setSim] = useState<Payload>();
  const [event,setEvent] = useState('august_2020');
  const [frame,setFrame] = useState(0);
  const [playing,setPlaying] = useState(false);
  const [speed,setSpeed] = useState(1);
  const [intensity,setIntensity] = useState(15);
  const [duration,setDuration] = useState(6);
  const [previous,setPrevious] = useState(0);
  const [target,setTarget] = useState('All');
  const [run,setRun] = useState<{zone_name:string;intensity:number;duration:number;previous_rainfall:number; nonce:number}>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [layer,setLayer] = useState('risk');
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      setBusy(true); setError('');
      try {
        if (mode === 'live') { const p = await api('/live',controller.signal); if (!controller.signal.aborted) setLive(p); }
        if (mode === 'history') { const p = await api('/historical/'+encodeURIComponent(event),controller.signal); if (!controller.signal.aborted) {setHistory(p);setFrame(0);} }
        if (mode === 'simulate' && run) { const {nonce,...body}=run; const p=await api('/simulate',controller.signal,body); if (!controller.signal.aborted) setSim(p); }
      } catch(e) { if (!controller.signal.aborted) {setError(e instanceof Error?e.message:'Request failed'); if(mode==='live') setLive(undefined);} }
      finally { if (!controller.signal.aborted) {setBusy(false); if(mode==='live') timer=setTimeout(load,300000);} }
    }
    if(mode==='history') setHistory(undefined);
    if(mode==='simulate') setSim(undefined);
    void load();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[mode,event,run]);
  const snapshots=history?.snapshots ?? [];
  useEffect(()=>{ if(mode!=='history'||!playing||frame>=snapshots.length-1) return; const t=setTimeout(()=>setFrame(f=>f+1),1000/speed);return ()=>clearTimeout(t); },[mode,playing,frame,snapshots.length,speed]);
  const payload=mode==='live'?live:mode==='history'?history:sim;
  const rows=error || (mode==='live' && live?.stale) ? [] : mode==='history' ? snapshots[frame]?.zones ?? [] : payload?.zones ?? [];
  const zone=rows.find(z=>z.zone_name===selected);
  const counts=names.reduce<Record<string,number>>((a,n)=>{const r=risk(rows.find(z=>z.zone_name===n));a[r]=(a[r]||0)+1;return a;},{});
  return <div className={styles.floodWeatherPageScroll}><div className={styles.dashboard}><Card title="Mumbai RainSafe — Rainfall & Waterlogging" action={<CloudRain size={20}/>}><div style={{padding:20,display:'grid',gap:16}}>
    <nav style={{display:'flex',gap:12,flexWrap:'wrap'}}>{(['live','history','simulate'] as Mode[]).map((m,i)=><button key={m} aria-pressed={mode===m} onClick={()=>{setPlaying(false);setError('');setMode(m);}}>{['Live Feed','Historical Replay','What-if Simulator'][i]}</button>)}</nav>
    {mode==='history' && <div style={{display:'flex',gap:10,flexWrap:'wrap',alignItems:'center'}}><select value={event} onChange={e=>{setPlaying(false);setHistory(undefined);setFrame(0);setEvent(e.target.value);}}><option value="august_2020">August 2020</option><option value="august_2025">August 2025</option></select><button disabled={!snapshots.length} onClick={()=>{if(frame>=snapshots.length-1)setFrame(0);setPlaying(!playing || frame>=snapshots.length-1);}}>{playing && frame<snapshots.length-1?'Pause':'Play'}</button><input aria-label="Replay frame" type="range" min={0} max={Math.max(0,snapshots.length-1)} value={frame} onChange={e=>{setPlaying(false);setFrame(+e.target.value);}}/><select aria-label="Playback speed" value={speed} onChange={e=>setSpeed(+e.target.value)}>{[.5,1,2,4].map(s=><option key={s} value={s}>{s}x</option>)}</select><button disabled={!snapshots.length} onClick={()=>{setPlaying(false);setFrame(snapshots.reduce((best,s,i)=> (s.maximum_wrs??-1)>(snapshots[best].maximum_wrs??-1)?i:best,0));}}>Jump to peak</button><span>{snapshots[frame]?.timestamp ?? '—'} (historical timezone unconfirmed)</span></div>}
    {mode==='simulate' && <form style={{display:'flex',gap:12,flexWrap:'wrap'}} onSubmit={e=>{e.preventDefault();setSim(undefined);setRun({zone_name:target,intensity,duration,previous_rainfall:previous,nonce:Date.now()});}}><label>Zone <select value={target} onChange={e=>setTarget(e.target.value)}>{['All',...names].map(n=><option key={n}>{n}</option>)}</select></label><label>Rain mm/hr <input required type="number" min={0} max={100} step="any" value={intensity} onChange={e=>setIntensity(+e.target.value)}/></label><label>Duration (h) <select value={duration} onChange={e=>setDuration(+e.target.value)}>{[1,3,6,12,24].map(n=><option key={n}>{n}</option>)}</select></label><label>Previous 24h rain (mm) <input required type="number" min={0} max={2400} step="any" value={previous} onChange={e=>setPrevious(+e.target.value)}/></label><button disabled={busy}>Run simulation</button></form>}
    <div role="status">{busy?'Loading / refreshing…':mode==='live'?`Live data timestamp: ${live?.timestamp??'Unavailable'}`:mode==='simulate'?'Hypothetical scenario — not a forecast':'Historical replay — not current conditions'}</div>
    {error && <div role="alert">{error}</div>}{mode==='live'&&live?.stale&&<div role="alert">{live.warning??'Stale weather data'} — current risk unavailable.</div>}
    {mode==='simulate'&&sim?.exceeded_features?.length ? <div role="alert">Outside training range: {sim.exceeded_features.join(', ')}</div>:null}
    <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>{Object.entries(colors).map(([r,c])=><div key={r} style={{borderTop:`4px solid ${c}`,padding:10,flex:1}}>{r}: <strong>{counts[r]??0}</strong></div>)}</div>
    <label>Map layer <select value={layer} onChange={e=>setLayer(e.target.value)}><option value="risk">Waterlogging risk</option><option value="rain">Hourly rainfall</option><option value="geo">Geographical susceptibility</option><option value="drain">Drainage susceptibility</option></select></label>
    <div style={{display:'flex',flexWrap:'wrap',gap:20}}><div style={{flex:'2 1 320px',maxHeight:650,overflowY:'auto'}}><ZoneMap rows={rows} selected={selected} onSelect={setSelected} layer={layer}/></div><div style={{flex:'1 1 220px'}}><h2>{selected}</h2><p>Risk: {risk(zone)}</p><p>WRS: {fmt(zone?.WRS,3)} / 1</p><p>Hourly rainfall: {fmt(zone?.rainfall_1hr_mm)} mm</p><p>24h rainfall: {fmt(zone?.rainfall_24hr_mm)} mm</p><p>{zone?.risk_explanation??'No current explanation available.'}</p><p>{zone?.advisory}</p><details><summary>Advanced analytics</summary><p>ML estimate: {fmt(zone?.ml_wrs,3)}</p><p>GSI: {fmt(zone?.GSI,3)}</p><p>DSI: {fmt(zone?.DSI,3)}</p>{zone?.out_of_training_range&&<p>Outside model training range.</p>}</details></div></div>
    <p>{layer==='risk'?'Green <0.25 · Yellow 0.25–<0.45 · Orange 0.45–<0.75 · Red ≥0.75':layer==='rain'?'Blue: 0–50+ mm/hr':'Purple: 0–1'} · Grey: unavailable</p>
    <p>Experimental waterlogging risk index, not an official warning or probability. Illustrative study boundaries. Follow official advisories.</p>
  </div></Card></div></div>;
}
function ZoneMap({rows,selected,onSelect,layer}:{rows:Zone[];selected:string;onSelect:(n:string)=>void;layer:string}) {
  const [paths,setPaths]=useState<{id:string;name:string;d:string}[]>([]);
  const [error,setError]=useState('');
  useEffect(()=>{const c=new AbortController();fetch('/maps/mumbai_flood_zones_draft.svg',{signal:c.signal}).then(r=>{if(!r.ok)throw Error('SVG missing');return r.text();}).then(t=>{const doc=new DOMParser().parseFromString(t,'image/svg+xml');const p=Array.from(doc.querySelectorAll('path[data-zone-id][data-locality]')).map(x=>({id:x.getAttribute('data-zone-id')||'',name:x.getAttribute('data-locality')||'',d:x.getAttribute('d')||''}));if(doc.querySelector('parsererror')||p.length!==9||new Set(p.map(x=>x.id)).size!==9||!names.every(n=>p.some(x=>x.name===n&&x.d)))throw Error('Invalid SVG zone mapping');if(!c.signal.aborted)setPaths(p);}).catch(e=>{if(!c.signal.aborted)setError(String(e));});return()=>c.abort();},[]);
  function fill(z?:Zone){if(layer==='risk')return colors[risk(z)];const v=layer==='rain'?z?.rainfall_1hr_mm:layer==='geo'?z?.GSI:z?.DSI; if(typeof v!=='number'||!Number.isFinite(v)||v<0||(layer!=='rain'&&v>1))return colors['No Data'];return `hsl(${layer==='rain'?210:270},65%,${90-55*Math.min(1,v/(layer==='rain'?50:1))}%)`;}
  return <>{error?<p role="alert">{error}</p>:!paths.length?<p>Loading map…</p>:null}<svg viewBox="0 0 1024 1536" style={{width:'100%',height:'auto',display:'block'}} aria-label="Mumbai waterlogging risk map"><image href="/maps/mumbai_zone_map.png" width="1024" height="1536"/>{paths.map(p=>{const z=rows.find(r=>r.zone_name===p.name);const active=selected===p.name;return <path key={p.id} d={p.d} fill={fill(z)} fillOpacity={active ? .65 : .45} stroke={active?'#111827':'#FFFFFF'} strokeWidth={active?5:2.5} vectorEffect="non-scaling-stroke" style={{cursor:'pointer'}} role="button" tabIndex={0} aria-label={`Select ${p.name}`} aria-pressed={active} onClick={()=>onSelect(p.name)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(p.name);}}}><title>{p.name} — {risk(z)}</title></path>;})}</svg></>;
}
