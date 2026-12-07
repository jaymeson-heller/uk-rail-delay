import { normalizeHspTime, parseTimeToMinutes } from "./time";
import type { HspDays } from "./hsp";

/** HSP sometimes uses different CRS codes than ticketing (e.g. Llanbedr). */
export const HSP_STATION_ALIASES: Record<string, string[]> = {
  LLB: ["LLB", "LBR"],
  LBR: ["LLB", "LBR"],
};

/**
 * Stations on the Cambrian coast line (MCN-PWL corridor) that won't be found
 * by a direct SHR→destination HSP serviceMetrics call. The coast branch search
 * queries MCN→PWL instead, then looks for the destination in the service details
 * (using interpolation if needed).
 */
const COAST_BRANCH_CRS = new Set([
  "LLB", "LBR", // Llanbedr
  "LDN",        // Llandanwg
]);

export interface HspServiceLocation {
  location: string;
  gbtt_pta?: string;
  gbtt_ptd?: string;
  actual_ta?: string;
  actual_td?: string;
  late_canc_reason?: string;
}

export interface HspMetricsParams {
  fromLoc: string;
  toLoc: string;
  fromDate: string;
  toDate?: string;
  fromTime: string;
  toTime: string;
  days?: HspDays | "ALL";
}

export function resolveHspStationCodes(crs: string): string[] {
  return HSP_STATION_ALIASES[crs] ?? [crs];
}

export function isCoastBranchDestination(crs: string): boolean {
  return resolveHspStationCodes(crs).some((code) => COAST_BRANCH_CRS.has(code));
}

function formatMinutes(totalMinutes: number): string {
  const mins = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = Math.floor(mins / 60).toString().padStart(2, "0");
  const mm = (mins % 60).toString().padStart(2, "0");
  return hh + mm;
}

export function findDestinationLocation(
  locations: HspServiceLocation[],
  destinationCrs: string,
): HspServiceLocation | undefined {
  const codes = new Set(resolveHspStationCodes(destinationCrs));
  return locations.find((location) => codes.has(location.location));
}

export interface InferredArrivalResult {
  actualArrival?: string;
  scheduledArrival?: string;
  cancelled: boolean;
  arrivalInferred: boolean;
  inferenceBasedOn?: string[];
}

export function resolveArrivalAtDestination(
  locations: HspServiceLocation[],
  destinationCrs: string,
): InferredArrivalResult {
  const dest = findDestinationLocation(locations, destinationCrs);
  if (!dest) return { cancelled: false, arrivalInferred: false };

  const scheduledArrival = normalizeHspTime(dest.gbtt_pta || dest.gbtt_ptd);
  const recordedArrival = normalizeHspTime(dest.actual_ta || dest.actual_td);
  const cancelled = Boolean(dest.late_canc_reason) && !recordedArrival;

  if (recordedArrival) {
    return {
      actualArrival: recordedArrival,
      scheduledArrival,
      cancelled,
      arrivalInferred: false,
    };
  }

  const inferred = inferArrivalFromCallingPoints(locations, dest);
  if (!inferred.actualArrival) {
    return { scheduledArrival, cancelled, arrivalInferred: false };
  }

  return {
    actualArrival: inferred.actualArrival,
    scheduledArrival,
    cancelled,
    arrivalInferred: true,
    inferenceBasedOn: inferred.basedOn,
  };
}

export function inferArrivalFromCallingPoints(
  locations: HspServiceLocation[],
  dest: HspServiceLocation,
): { actualArrival?: string; basedOn?: string[] } {
  const scheduledArrival = normalizeHspTime(dest.gbtt_pta || dest.gbtt_ptd);
  if (!scheduledArrival) return {};

  const destIndex = locations.findIndex((location) => location.location === dest.location);
  if (destIndex < 0) return {};

  const destSchedMin = parseTimeToMinutes(scheduledArrival);

  let prev: { location: string; actualMin: number; schedMin: number } | undefined;
  let next: { location: string; actualMin: number; schedMin: number } | undefined;

  for (let index = destIndex - 1; index >= 0; index -= 1) {
    const location = locations[index]!;
    const actual = normalizeHspTime(location.actual_ta || location.actual_td);
    const sched = normalizeHspTime(location.gbtt_pta || location.gbtt_ptd);
    if (!actual || !sched) continue;
    prev = {
      location: location.location,
      actualMin: parseTimeToMinutes(actual),
      schedMin: parseTimeToMinutes(sched),
    };
    break;
  }

  for (let index = destIndex + 1; index < locations.length; index += 1) {
    const location = locations[index]!;
    const actual = normalizeHspTime(location.actual_ta || location.actual_td);
    const sched = normalizeHspTime(location.gbtt_pta || location.gbtt_ptd);
    if (!actual || !sched) continue;
    next = {
      location: location.location,
      actualMin: parseTimeToMinutes(actual),
      schedMin: parseTimeToMinutes(sched),
    };
    break;
  }

  if (prev && next && next.schedMin > prev.schedMin) {
    const schedSpan = next.schedMin - prev.schedMin;
    const actualSpan = next.actualMin - prev.actualMin;
    const fraction = schedSpan > 0 ? (destSchedMin - prev.schedMin) / schedSpan : 0.5;
    return {
      actualArrival: formatMinutes(Math.round(prev.actualMin + actualSpan * fraction)),
      basedOn: [prev.location, next.location],
    };
  }

  if (prev) {
    const delay = prev.actualMin - prev.schedMin;
    return { actualArrival: formatMinutes(destSchedMin + delay), basedOn: [prev.location] };
  }

  if (next) {
    const delay = next.actualMin - next.schedMin;
    return { actualArrival: formatMinutes(destSchedMin + delay), basedOn: [next.location] };
  }

  return {};
}

export function getCoastBranchMetricsSearches(
  travelDate: string,
  scheduledArrival: string,
  days: HspDays,
): HspMetricsParams[] {
  const targetArr = normalizeHspTime(scheduledArrival);
  if (!targetArr) return [];

  const arrMin = parseTimeToMinutes(targetArr);
  const fromMin = Math.max(0, arrMin - 150);
  const toMin = Math.min(24 * 60 - 1, arrMin + 90);

  return [
    {
      fromLoc: "MCN",
      toLoc: "PWL",
      fromDate: travelDate,
      toDate: travelDate,
      fromTime: formatMinutes(fromMin),
      toTime: formatMinutes(toMin),
      days,
    },
  ];
}
