import { getStationCoords as lookupStationCoords } from "./station-index";
import { midpointCoords } from "./station-coords";

export interface WeatherSnapshot {
  windSpeedKmh: number;
  precipitationMm: number;
  snowfallCm: number;
  temperatureCelsius: number;
  weatherCode: number;
  riskScore: number;
  summary: string;
}

export interface WeatherForecastInput {
  originCrs: string;
  destinationCrs: string;
  travelDate: string;
  scheduledDeparture: string;
}

const SEVERE_WEATHER_CODES = new Set([71, 73, 75, 77, 82, 85, 86, 95, 96, 99]);

function departureHourIso(travelDate: string, scheduledDeparture: string): string {
  const [h, m] = scheduledDeparture.split(":");
  return `${travelDate}T${h!.padStart(2, "0")}:${m ?? "00"}:00`;
}

function indexForHour(times: string[], targetIso: string): number {
  const target = new Date(targetIso).getTime();
  let best = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < times.length; i++) {
    const diff = Math.abs(new Date(times[i]!).getTime() - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best;
}

function computeWeatherRisk(
  windKmh: number,
  precipMm: number,
  snowCm: number,
  code: number,
  temperatureC?: number,
): number {
  let risk = 0;
  if (windKmh >= 80) risk += 0.35;
  else if (windKmh >= 60) risk += 0.2;
  else if (windKmh >= 45) risk += 0.1;

  if (precipMm >= 8) risk += 0.25;
  else if (precipMm >= 3) risk += 0.12;

  if (snowCm >= 2) risk += 0.3;
  else if (snowCm >= 0.5) risk += 0.15;

  if (SEVERE_WEATHER_CODES.has(code)) risk += 0.2;

  if (temperatureC != null) {
    if (temperatureC <= -2) risk += 0.15;
    else if (temperatureC <= 2 && (precipMm >= 1 || snowCm >= 0.2)) risk += 0.1;
    else if (temperatureC >= 32) risk += 0.08;
  }

  return Math.min(1, risk);
}

function summarizeWeather(
  windKmh: number,
  precipMm: number,
  snowCm: number,
  code: number,
  temperatureC?: number,
): string {
  const parts: string[] = [];
  if (temperatureC != null) parts.push(`${Math.round(temperatureC)}°C`);
  if (snowCm >= 0.5) parts.push(`snow (${snowCm.toFixed(1)}cm)`);
  if (precipMm >= 3) parts.push(`rain (${precipMm.toFixed(1)}mm/h)`);
  if (windKmh >= 45) parts.push(`wind (${Math.round(windKmh)} km/h)`);
  if (parts.length === 0 && SEVERE_WEATHER_CODES.has(code)) parts.push("adverse conditions");
  if (parts.length === 0) return "Clear conditions forecast";
  return parts.join(", ");
}

export async function fetchJourneyWeather(input: WeatherForecastInput): Promise<WeatherSnapshot | null> {
  const origin = lookupStationCoords(input.originCrs);
  const dest = lookupStationCoords(input.destinationCrs);
  if (!origin || !dest) return null;

  const mid = midpointCoords(origin, dest);
  const targetIso = departureHourIso(input.travelDate, input.scheduledDeparture);

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${mid.lat}&longitude=${mid.lng}` +
    `&hourly=wind_speed_10m,precipitation,snowfall,weather_code,temperature_2m` +
    `&start_date=${input.travelDate}&end_date=${input.travelDate}&timezone=Europe%2FLondon`;

  const res = await fetch(url);
  if (!res.ok) return null;

  const data = (await res.json()) as {
    hourly?: {
      time?: string[];
      wind_speed_10m?: number[];
      precipitation?: number[];
      snowfall?: number[];
      weather_code?: number[];
      temperature_2m?: number[];
    };
  };

  const times = data.hourly?.time ?? [];
  if (times.length === 0) return null;

  const idx = indexForHour(times, targetIso);
  const wind = data.hourly?.wind_speed_10m?.[idx] ?? 0;
  const precip = data.hourly?.precipitation?.[idx] ?? 0;
  const snow = data.hourly?.snowfall?.[idx] ?? 0;
  const code = data.hourly?.weather_code?.[idx] ?? 0;
  const temp = data.hourly?.temperature_2m?.[idx] ?? 12;

  return {
    windSpeedKmh: wind,
    precipitationMm: precip,
    snowfallCm: snow,
    temperatureCelsius: temp,
    weatherCode: code,
    riskScore: computeWeatherRisk(wind, precip, snow, code, temp),
    summary: summarizeWeather(wind, precip, snow, code, temp),
  };
}

export { computeWeatherRisk };
