'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, CloudRain, MapPin, User, ChevronDown } from 'lucide-react';
import { fetchLiveMumbaiWeather, type LiveWeatherSnapshot } from '@/lib/simulationApi';
import styles from './Header.module.css';

function formatIstDateTime(now: Date) {
  const date = now.toLocaleDateString('en-IN', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  const time = now.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
  return { date, time: `${time} IST` };
}

export function Header() {
  const [clock, setClock] = useState<{ date: string; time: string } | null>(null);
  const [weather, setWeather] = useState<LiveWeatherSnapshot | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    const tick = () => setClock(formatIstDateTime(new Date()));
    const initTimer = setTimeout(tick, 0);
    const clockInterval = setInterval(tick, 30_000);

    const loadWeather = () => {
      if (document.hidden) return;
      void fetchLiveMumbaiWeather(controller.signal)
        .then((w) => {
          if (!controller.signal.aborted) setWeather(w);
        })
        .catch(() => {});
    };

    loadWeather();
    const weatherInterval = setInterval(loadWeather, 120_000);

    return () => {
      controller.abort();
      clearTimeout(initTimer);
      clearInterval(clockInterval);
      clearInterval(weatherInterval);
    };
  }, []);

  const tempLabel =
    weather?.available && weather.temperature_c !== null
      ? `${Math.round(weather.temperature_c)}°C`
      : '—';
  const rainLabel =
    weather?.available && weather.rain_mmh !== null
      ? weather.rain_mmh >= 15
        ? `Heavy Rain (${weather.rain_mmh} mm/h)`
        : weather.rain_mmh > 0
          ? `Rain (${weather.rain_mmh} mm/h)`
          : 'Dry / Clear'
      : 'Live Feed';

  return (
    <header
      className={styles.header}
      style={{ backgroundColor: '#123a31', color: '#ffffff' }}
    >
      <div className={styles.left}>
        <div className={styles.logoIcon}>
          <div className={styles.buildings}>
            <div className={styles.building} style={{ height: '24px', backgroundColor: '#7ee2b8' }}></div>
            <div className={styles.building} style={{ height: '32px', backgroundColor: '#7ee2b8' }}></div>
            <div className={styles.building} style={{ height: '28px', backgroundColor: '#7ee2b8' }}></div>
          </div>
        </div>
        <div className={styles.titleContainer}>
          <h1 className={styles.title} style={{ color: '#ffffff' }}>
            Smart Urban Operations Platform
          </h1>
          <p className={styles.subtitle} style={{ color: '#c5e4d2' }}>
            Bandra - Borivali | Mumbai
          </p>
        </div>
      </div>

      <div className={styles.right}>
        <div className={styles.infoItem}>
          <Calendar size={18} className={styles.icon} />
          <div className={styles.infoText}>
            <span>{clock ? clock.date : 'Mumbai Live'}</span>
            <span className={styles.time}>{clock ? clock.time : 'IST'}</span>
          </div>
        </div>

        <div className={styles.divider}></div>

        <div className={styles.infoItem}>
          <CloudRain size={24} className={styles.iconBlue} />
          <div className={styles.infoText}>
            <span className={styles.temp}>{tempLabel}</span>
            <span>{rainLabel}</span>
          </div>
        </div>

        <div className={styles.divider}></div>

        <div className={styles.infoItem}>
          <MapPin size={18} className={styles.iconBlue} />
          <span>Mumbai</span>
        </div>

        <div className={styles.divider}></div>

        <div className={styles.profile}>
          <div className={styles.avatar}>
            <User size={16} />
          </div>
          <span>Operations Desk</span>
          <ChevronDown size={14} className={styles.chevron} />
        </div>
      </div>
    </header>
  );
}
