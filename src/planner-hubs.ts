import { resolveStationCrs } from "./stations";
import { STATION_CLUSTERS } from "./interchange";
import { getStationCoords, isKnownStationCrs } from "./station-index";
import { haversineKm, midpointCoords } from "./station-coords";

/**
 * Major interchange stations used for one-change journey search.
 * One entry per city cluster (e.g. LIV not LVC/LPY); validated against kb-stations.
 */
export const MAJOR_PLANNER_HUBS = [
  "LIV",
  "MAN",
  "CRE",
  "CTR",
  "PRE",
  "EUS",
  "KGX",
  "STP",
  "PAD",
  "WAT",
  "VIC",
  "LBG",
  "BHM",
  "LDS",
  "YRK",
  "NCL",
  "EDB",
  "GLC",
  "RDG",
  "BRI",
  "CDF",
  "SHF",
  "NOT",
] as const;

export type MajorPlannerHub = (typeof MAJOR_PLANNER_HUBS)[number];

const KNOWN_MAJOR_HUBS = MAJOR_PLANNER_HUBS.filter((hub) => isKnownStationCrs(hub));

export function pickPlannerHubs(
  originCrs: string,
  destinationCrs: string,
  maxHubs = 5,
): string[] {
  const origin = originCrs.toUpperCase();
  const destination = destinationCrs.toUpperCase();
  const candidates = KNOWN_MAJOR_HUBS.filter((hub) => hub !== origin && hub !== destination);

  const originCoords = getStationCoords(origin);
  const destCoords = getStationCoords(destination);
  if (!originCoords || !destCoords) {
    return candidates.slice(0, maxHubs);
  }

  const mid = midpointCoords(originCoords, destCoords);
  const directKm = haversineKm(originCoords, destCoords);

  return candidates
    .map((hub) => {
      const hubCoords = getStationCoords(hub);
      if (!hubCoords) return { hub, score: Number.POSITIVE_INFINITY };
      const detourKm =
        haversineKm(originCoords, hubCoords) + haversineKm(hubCoords, destCoords) - directKm;
      const score = haversineKm(hubCoords, mid) + 0.5 * Math.max(0, detourKm);
      return { hub, score };
    })
    .sort((a, b) => a.score - b.score || a.hub.localeCompare(b.hub))
    .slice(0, maxHubs)
    .map((entry) => entry.hub);
}

/** CRS codes referenced by planner routing (hubs + walk clusters). */
export function allPlannerStationCodes(): string[] {
  const clusterCodes = Object.values(STATION_CLUSTERS).flat();
  return [...new Set([...MAJOR_PLANNER_HUBS, ...clusterCodes])];
}

export function resolvePlannerStationCrs(input: string): string | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;

  const fromAlias = resolveStationCrs(trimmed);
  if (fromAlias && isKnownStationCrs(fromAlias)) return fromAlias.toUpperCase();

  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{3}$/.test(upper) && isKnownStationCrs(upper)) return upper;

  return undefined;
}
