import React, { useEffect, useState } from 'react';
import { CloudRain, Flame, Sun, Snowflake, Sparkles } from 'lucide-react';
import { apiFetch } from '../api';

interface WeatherSuggestionPayload {
  enabled: boolean;
  weather_available: boolean;
  source: 'open-meteo' | 'met-no' | 'time-of-day-fallback';
  meal_period: {
    period: string;
    displayName: string;
    mealPhrase: string;
  };
  city: string;
  weather: {
    temperature_c: number;
    condition: 'hot' | 'cold' | 'rainy' | 'normal';
    reason: string;
  } | null;
  suggestions: Array<{
    id: string;
    name: string;
    cuisine: string;
    eta_minutes: number;
  }>;
}

export function WeatherSuggestionCard({
  city,
  onPickPrompt
}: {
  city: string;
  onPickPrompt: (prompt: string) => void;
}) {
  const [data, setData] = useState<WeatherSuggestionPayload | null>(null);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    setData(null);

    const loadWeather = (allowRetry: boolean) => {
      apiFetch<WeatherSuggestionPayload>('/api/suggestions/weather?limit=3')
        .then((res) => {
          if (!active) return;
          if (res.enabled && res.weather_available && res.weather) {
            setData(res);
          } else if (res.enabled && allowRetry) {
            retryTimer = setTimeout(() => loadWeather(false), 4000);
          }
        })
        .catch(() => {
          if (!active) return;
          if (allowRetry) {
            retryTimer = setTimeout(() => loadWeather(false), 4000);
          }
        });
    };

    loadWeather(true);

    return () => {
      active = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, [city]);

  if (!data || !data.weather) return null;

  const { condition, reason, temperature_c } = data.weather;
  const icon =
    condition === 'rainy' ? (
      <CloudRain size={15} />
    ) : condition === 'hot' ? (
      <Sun size={15} />
    ) : condition === 'cold' ? (
      <Snowflake size={15} />
    ) : (
      <Sparkles size={15} />
    );

  const moodPrompt =
    condition === 'rainy'
      ? `Warm comforting ${data.meal_period.mealPhrase} for rainy weather`
      : condition === 'hot'
        ? `Light refreshing ${data.meal_period.mealPhrase} for hot weather`
        : condition === 'cold'
          ? `Warm spicy ${data.meal_period.mealPhrase} for cool weather`
          : `Best safe ${data.meal_period.mealPhrase} near me`;

  return (
    <div className={`tg-weather-bar ${condition}`} aria-label="Weather-aware meal suggestion">
      <div className="tg-weather-head">
        <span className="tg-weather-icon">{icon}</span>
        <div className="tg-weather-copy">
          <strong>
            {city} · {temperature_c}°C · {data.meal_period.displayName}
          </strong>
          <span>{reason}</span>
        </div>
      </div>
      <div className="tg-weather-actions">
        <button type="button" className="tg-quick-chip" onClick={() => onPickPrompt(moodPrompt)}>
          <Flame size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
          {condition === 'rainy'
            ? 'Warm rainy-day picks'
            : condition === 'hot'
              ? 'Light & cooling picks'
              : condition === 'cold'
                ? 'Warm comfort picks'
                : `Top ${data.meal_period.displayName.toLowerCase()} picks`}
        </button>
      </div>
    </div>
  );
}
