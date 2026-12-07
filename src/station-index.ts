import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveStationCrs } from "./stations";
import type { KbStation } from "./kb-stations";
import { STATION_COORDS } from "./station-coords";

const DEFAULT_CACHE_PATH = path.join(os.tmpdir(), "uk-rail-delay", "kb-stations.json");

let memoryCache: Map<string, KbStation> | null = null;
let memoryCacheLoadedAt = 0;
const MEMORY_TTL_MS = 24 * 60 * 60 * 1000;

function staticFallback(crs: string): KbStation | undefined {
  const entry = STATION_COORDS[crs.toUpperCase()];
  if (!entry) return undefined;
  return { crs: crs.toUpperCase(), name: entry.name, lat: entry.lat, lng: entry.lng };
}

function addStaticStations(map: Map<string, KbStation>): Map<string, KbStation> {
  for (const [crs, entry] of Object.entries(STATION_COORDS)) {
    if (!map.has(crs)) {
      map.set(crs, { crs, name: entry.name, lat: entry.lat, lng: entry.lng });
    }
  }
  return map;
}

function loadCacheFile(cachePath: string): Map<string, KbStation> {
  const map = new Map<string, KbStation>();
  if (!existsSync(cachePath)) return map;

  const raw = JSON.parse(readFileSync(cachePath, "utf8")) as KbStation[];
  for (const station of raw) {
    map.set(station.crs.toUpperCase(), station);
  }
  return map;
}

export function getStationCachePath(): string {
  return (
    process.env.UK_RAIL_DELAY_STATION_CACHE ??
    process.env.KB_STATIONS_CACHE_PATH ??
    DEFAULT_CACHE_PATH
  );
}

export function loadStationIndex(cachePath = getStationCachePath()): Map<string, KbStation> {
  if (memoryCache && Date.now() - memoryCacheLoadedAt < MEMORY_TTL_MS) {
    return memoryCache;
  }

  memoryCache = addStaticStations(loadCacheFile(cachePath));
  memoryCacheLoadedAt = Date.now();
  return memoryCache;
}

export function saveStationIndex(stations: KbStation[], cachePath = getStationCachePath()): void {
  mkdirSync(path.dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, JSON.stringify(stations, null, 2));
  memoryCache = addStaticStations(
    new Map(stations.map((station) => [station.crs.toUpperCase(), station])),
  );
  memoryCacheLoadedAt = Date.now();
}

export function getStationRecord(crs: string, cachePath = getStationCachePath()): KbStation | undefined {
  const upper = crs.toUpperCase();
  const cached = loadStationIndex(cachePath).get(upper);
  if (cached) return cached;
  return staticFallback(upper);
}

export function isKnownStationCrs(crs: string, cachePath = getStationCachePath()): boolean {
  const upper = crs.toUpperCase();
  if (loadStationIndex(cachePath).has(upper)) return true;
  return Boolean(STATION_COORDS[upper]);
}

export function searchStations(query: string, limit = 10, cachePath = getStationCachePath()): KbStation[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const aliasCrs = resolveStationCrs(query)?.toUpperCase();
  const index = loadStationIndex(cachePath);
  const results: Array<{ station: KbStation; score: number }> = [];

  for (const station of index.values()) {
    const crs = station.crs.toLowerCase();
    const name = station.name.toLowerCase();
    let score = 0;

    if (aliasCrs && station.crs === aliasCrs) score = Math.max(score, 98);
    if (crs === q) score = 100;
    else if (name === q) score = 95;
    else if (crs.startsWith(q)) score = 80;
    else if (name.startsWith(q)) score = 75;
    else if (name.includes(q)) score = 50;
    else if (crs.includes(q)) score = 40;

    if (score > 0) results.push({ station, score });
  }

  return results
    .sort((a, b) => b.score - a.score || a.station.name.localeCompare(b.station.name))
    .slice(0, limit)
    .map((r) => r.station);
}

export function getStationCoords(
  crs: string,
  cachePath = getStationCachePath(),
): { lat: number; lng: number; name: string } | undefined {
  const station = getStationRecord(crs, cachePath);
  if (!station) return undefined;
  return { lat: station.lat, lng: station.lng, name: station.name };
}
