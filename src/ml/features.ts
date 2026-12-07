/** Feature spec. Must match ml/features.py */

import { createHash } from "node:crypto";
import { haversineKm, STATION_COORDS } from "../station-coords";

export const FEATURE_NAMES = [
  "origin_hash",
  "destination_hash",
  "route_pair_hash",
  "departure_hour",
  "departure_minute",
  "day_of_week",
  "month",
  "day_type_weekday",
  "day_type_saturday",
  "day_type_sunday",
  "toc_hash",
  "route_distance_km",
  "weather_risk_score",
  "wind_kmh",
  "precip_mm",
  "snow_cm",
  "temperature_c",
  "disruption_count",
  "operator_affected",
  "slot_median_delay",
  "slot_p_claimable",
  "slot_sample_size",
] as const;

export const MODEL_VERSION = "v2";

export interface MlFeatureInput {
  originCrs: string;
  destinationCrs: string;
  scheduledDeparture: string;
  travelDate: string;
  dayType: string;
  tocCode?: string;
  routeDistanceKm?: number;
  weatherRiskScore?: number;
  windKmh?: number;
  precipMm?: number;
  snowCm?: number;
  temperatureCelsius?: number;
  disruptionCount?: number;
  operatorAffected?: boolean;
  slotMedianDelay?: number;
  slotPClaimable?: number;
  slotSampleSize?: number;
}

export function hashCode(value: string, modulo = 10_000): number {
  const digest = createHash("md5").update(value.toUpperCase()).digest("hex");
  return parseInt(digest.slice(0, 8), 16) % modulo;
}

export function routePairHash(originCrs: string, destinationCrs: string, modulo = 10_000): number {
  return hashCode(`${originCrs.toUpperCase()}|${destinationCrs.toUpperCase()}`, modulo);
}

function dayTypeFlags(dayType: string): [number, number, number] {
  const dt = dayType.toUpperCase();
  if (dt === "SATURDAY") return [0, 1, 0];
  if (dt === "SUNDAY") return [0, 0, 1];
  return [1, 0, 0];
}

function parseTravelDate(travelDate: string): { dayOfWeek: number; month: number } {
  const [y, m, d] = travelDate.split("-").map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  const jsDow = dow === 0 ? 6 : dow - 1;
  return { dayOfWeek: jsDow, month: m! };
}

export function routeDistanceKm(originCrs: string, destinationCrs: string): number {
  const o = STATION_COORDS[originCrs.toUpperCase()];
  const d = STATION_COORDS[destinationCrs.toUpperCase()];
  if (!o || !d) return 0;
  return Math.round(haversineKm(o, d) * 10) / 10;
}

export function buildFeatureVector(input: MlFeatureInput): Float32Array {
  const [hh, mm] = input.scheduledDeparture.split(":");
  const hour = parseInt(hh ?? "12", 10);
  const minute = parseInt(mm ?? "0", 10);
  const { dayOfWeek, month } = parseTravelDate(input.travelDate);
  const [dtW, dtS, dtU] = dayTypeFlags(input.dayType);

  const values = [
    hashCode(input.originCrs),
    hashCode(input.destinationCrs),
    routePairHash(input.originCrs, input.destinationCrs),
    hour,
    minute,
    dayOfWeek,
    month,
    dtW,
    dtS,
    dtU,
    input.tocCode ? hashCode(input.tocCode) : 0,
    input.routeDistanceKm ?? routeDistanceKm(input.originCrs, input.destinationCrs),
    input.weatherRiskScore ?? 0,
    input.windKmh ?? 0,
    input.precipMm ?? 0,
    input.snowCm ?? 0,
    input.temperatureCelsius ?? 12,
    input.disruptionCount ?? 0,
    input.operatorAffected ? 1 : 0,
    input.slotMedianDelay ?? 0,
    input.slotPClaimable ?? 0,
    input.slotSampleSize ?? 0,
  ];

  return new Float32Array(values);
}
