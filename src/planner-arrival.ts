import { formatHspTime } from "./time";
import { deriveHspDaysFromDate, type HspClient } from "./hsp";
import { historicalDatesForSlot } from "./hsp-samples";
import type { JourneyCandidate, LdbwsClient, LdbwsService } from "./ldbws";
import { flattenAllCallingPointGroups } from "./ldbws";

export interface ArrivalTimes {
  scheduledArrival?: string;
  estimatedArrival?: string;
}

function formatHspTimeCompact(hhmm: string): string {
  return hhmm.replace(":", "").padStart(4, "0");
}

function timeWindowAround(departure: string, paddingMinutes = 15): { fromTime: string; toTime: string } {
  const dep = departure.replace(":", "").padStart(4, "0");
  const h = parseInt(dep.slice(0, 2), 10);
  const m = parseInt(dep.slice(2, 4), 10);
  const fromMin = Math.max(0, h * 60 + m - paddingMinutes);
  const toMin = Math.min(24 * 60 - 1, h * 60 + m + paddingMinutes);
  const fmt = (mins: number) => {
    const hh = Math.floor(mins / 60)
      .toString()
      .padStart(2, "0");
    const mm = (mins % 60).toString().padStart(2, "0");
    return hh + mm;
  };
  return { fromTime: fmt(fromMin), toTime: fmt(toMin) };
}

function normalizeArrivalEstimate(value?: string): string | undefined {
  if (!value || value === "On time" || value === "Cancelled" || value === "Delayed") return undefined;
  return value;
}

export function readArrivalAtDestination(
  service: LdbwsService,
  destinationCrs: string,
): ArrivalTimes {
  const destCode = destinationCrs.toUpperCase();

  if (service.sta) {
    return {
      scheduledArrival: service.sta,
      estimatedArrival: normalizeArrivalEstimate(service.eta),
    };
  }

  for (const point of flattenAllCallingPointGroups(service.subsequentCallingPoints)) {
    if (point.crs?.toUpperCase() !== destCode) continue;
    return {
      scheduledArrival: point.st,
      estimatedArrival: normalizeArrivalEstimate(point.et ?? point.at),
    };
  }

  return {};
}

function extractBoardServices(
  board: { trainServices?: LdbwsService[] | { service?: LdbwsService[] } },
): LdbwsService[] {
  const trainServices = board.trainServices;
  if (!trainServices) return [];
  if (Array.isArray(trainServices)) return trainServices;
  return trainServices.service ?? [];
}

function arrivalCacheKey(candidate: JourneyCandidate): string {
  return `${candidate.originCrs}|${candidate.destinationCrs}|${candidate.scheduledDeparture}`;
}

function clampLdbwsOffset(minutes: number): number {
  return Math.max(-119, Math.min(119, minutes));
}

export async function enrichCandidateArrivalFromLdbws(
  ldbws: LdbwsClient,
  candidate: JourneyCandidate,
): Promise<JourneyCandidate> {
  if (candidate.scheduledArrival) return candidate;

  const offsets = [0, -30, -60, -90, 30, 60, -120, 120];
  for (const timeOffset of offsets) {
    const board = await ldbws.getDepBoardWithDetails({
      crs: candidate.originCrs,
      filterCrs: candidate.destinationCrs,
      filterType: "to",
      numRows: 20,
      timeOffset: clampLdbwsOffset(timeOffset),
      timeWindow: 120,
    });

    const services = extractBoardServices(board);
    const match =
      services.find((service) => service.serviceID === candidate.serviceId) ??
      services.find((service) => service.std === candidate.scheduledDeparture);
    if (!match) continue;

    const arrival = readArrivalAtDestination(match, candidate.destinationCrs);
    if (arrival.scheduledArrival) {
      return {
        ...candidate,
        scheduledArrival: arrival.scheduledArrival,
        estimatedArrival: arrival.estimatedArrival ?? candidate.estimatedArrival,
      };
    }
  }

  return candidate;
}

async function lookupArrivalFromHspDate(
  client: HspClient,
  candidate: JourneyCandidate,
  travelDate: string,
): Promise<ArrivalTimes | null> {
  const window = timeWindowAround(candidate.scheduledDeparture);
  const metrics = await client.serviceMetrics({
    fromLoc: candidate.originCrs.toUpperCase(),
    toLoc: candidate.destinationCrs.toUpperCase(),
    fromDate: travelDate,
    toDate: travelDate,
    fromTime: window.fromTime,
    toTime: window.toTime,
    days: deriveHspDaysFromDate(travelDate),
  });

  const targetDep = formatHspTimeCompact(candidate.scheduledDeparture);
  const services = metrics.Services ?? [];
  const matched = services.find((service) => formatHspTimeCompact(service.time) === targetDep);
  if (!matched?.rid) return null;

  const details = await client.serviceDetails(matched.rid);
  const destination = details.serviceAttributesDetails?.locations?.find(
    (location) => location.location === candidate.destinationCrs.toUpperCase(),
  );
  if (!destination) return null;

  const scheduledArrival = formatHspTime(destination.gbtt_pta ?? destination.gbtt_ptd);
  if (!scheduledArrival) return null;

  return {
    scheduledArrival,
    estimatedArrival: formatHspTime(destination.actual_ta ?? destination.actual_td),
  };
}

export async function enrichCandidateArrivalFromHsp(
  client: HspClient,
  candidate: JourneyCandidate,
  travelDate: string,
): Promise<JourneyCandidate> {
  if (candidate.scheduledArrival) return candidate;

  const dayType = deriveHspDaysFromDate(travelDate);
  const historicalDates = historicalDatesForSlot({
    dayType,
    weeksBack: 8,
    referenceDate: travelDate,
    lagDays: 2,
  }).slice(0, 4);

  for (const date of historicalDates) {
    try {
      const arrival = await lookupArrivalFromHspDate(client, candidate, date);
      if (arrival?.scheduledArrival) {
        return {
          ...candidate,
          scheduledArrival: arrival.scheduledArrival,
          estimatedArrival: arrival.estimatedArrival ?? candidate.estimatedArrival,
        };
      }
    } catch {
      // try the next historical date
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }

  return candidate;
}

export async function enrichCandidateArrival(
  ldbws: LdbwsClient,
  hsp: HspClient,
  candidate: JourneyCandidate,
  travelDate: string,
  cache = new Map<string, ArrivalTimes>(),
  options?: { skipHspFallback?: boolean },
): Promise<JourneyCandidate> {
  if (candidate.scheduledArrival) return candidate;

  const cacheKey = arrivalCacheKey(candidate);
  const cached = cache.get(cacheKey);
  if (cached?.scheduledArrival) {
    return { ...candidate, ...cached };
  }

  const fromBoard = await enrichCandidateArrivalFromLdbws(ldbws, candidate);
  const enriched =
    fromBoard.scheduledArrival || options?.skipHspFallback
      ? fromBoard
      : await enrichCandidateArrivalFromHsp(hsp, candidate, travelDate);

  if (enriched.scheduledArrival) {
    cache.set(cacheKey, {
      scheduledArrival: enriched.scheduledArrival,
      estimatedArrival: enriched.estimatedArrival,
    });
  }

  return enriched;
}
