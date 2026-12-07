import type { DisruptionsClient, StationDisruption } from "./disruptions";
import { buildClaimOutlook } from "./claim-outlook";
import { combineClaimOutlooks } from "./claim-outlook-combine";
import type { HspClient } from "./hsp";
import type { JourneyCandidate, LdbwsClient } from "./ldbws";
import {
  interchangeDepartureStations,
  minConnectionMinutes,
  minutesBetween,
  parseHmMinutes,
} from "./interchange";
import { enrichCandidateArrival, type ArrivalTimes } from "./planner-arrival";
import { fetchPlannerLiveSummary } from "./planner-live";
import type {
  PlannerConnectionChange,
  PlannerJourneyResult,
  PlannerLegResult,
  SearchJourneysInput,
} from "./planner-types";
import { fetchJourneyWeather } from "./weather";
import { pickPlannerHubs } from "./planner-hubs";

const MAX_HUBS = 5;
const MAX_RESULTS = 12;

export interface LdbwsConnectionRouterDeps {
  ldbws: LdbwsClient;
  hsp: HspClient;
  disruptions: DisruptionsClient | null;
}

function pickHubCandidates(originCrs: string, destinationCrs: string): string[] {
  return pickPlannerHubs(originCrs, destinationCrs, MAX_HUBS);
}

function journeyDurationMinutes(departure: string, arrival?: string): number | null {
  if (!arrival) return null;
  return minutesBetween(departure, arrival);
}

function buildJourneyKey(legs: Array<{ serviceId: string; scheduledDeparture: string }>): string {
  return legs.map((leg) => `${leg.serviceId}:${leg.scheduledDeparture}`).join("|");
}

function isInvalidCrsError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("Invalid crs code") || message.includes("Invalid CRS");
}

async function findDirectServicesSafe(
  ldbws: LdbwsClient,
  query: Parameters<LdbwsClient["findDirectServices"]>[0],
): Promise<JourneyCandidate[]> {
  try {
    return await ldbws.findDirectServices(query);
  } catch (error) {
    if (isInvalidCrsError(error)) return [];
    throw error;
  }
}

async function scoreLeg(
  deps: LdbwsConnectionRouterDeps,
  candidate: JourneyCandidate,
  input: SearchJourneysInput,
  arrivalCache: Map<string, ArrivalTimes>,
  activeDisruptions: StationDisruption[],
): Promise<PlannerLegResult> {
  const withArrival = await enrichCandidateArrival(
    deps.ldbws,
    deps.hsp,
    candidate,
    input.travelDate,
    arrivalCache,
    { skipHspFallback: input.skipHspArrivalLookup },
  );

  const weather = await fetchJourneyWeather({
    originCrs: withArrival.originCrs,
    destinationCrs: withArrival.destinationCrs,
    travelDate: input.travelDate,
    scheduledDeparture: withArrival.scheduledDeparture,
  }).catch(() => null);

  const claimOutlook = await buildClaimOutlook(deps.hsp, {
    candidate: withArrival,
    travelDate: input.travelDate,
    farePaidPence: input.farePaidPence,
    disruptions: activeDisruptions,
    weather,
    maxLiveFetchDates: input.maxLiveFetchDates,
  });

  const liveStatus = await fetchPlannerLiveSummary(
    deps.ldbws,
    withArrival,
    input.travelDate,
  ).catch(() => null);

  return {
    index: 0,
    serviceId: withArrival.serviceId,
    originCrs: withArrival.originCrs,
    originName: withArrival.originName,
    destinationCrs: withArrival.destinationCrs,
    destinationName: withArrival.destinationName,
    scheduledDeparture: withArrival.scheduledDeparture,
    estimatedDeparture: withArrival.estimatedDeparture,
    scheduledArrival: withArrival.scheduledArrival,
    estimatedArrival: withArrival.estimatedArrival,
    platform: withArrival.platform,
    operator: withArrival.operator,
    operatorCode: withArrival.operatorCode,
    cancelled: withArrival.cancelled,
    claimOutlook,
    liveStatus,
  };
}

function toDirectJourney(leg: PlannerLegResult): PlannerJourneyResult {
  const duration = journeyDurationMinutes(leg.scheduledDeparture, leg.scheduledArrival);
  return {
    journeyKey: buildJourneyKey([leg]),
    legs: [{ ...leg, index: 0 }],
    changes: [],
    totalDurationMinutes: duration ?? 0,
    combinedClaimOutlook: leg.claimOutlook,
    isDirect: true,
    scheduledDeparture: leg.scheduledDeparture,
    scheduledArrival: leg.scheduledArrival,
    estimatedDeparture: leg.estimatedDeparture,
    estimatedArrival: leg.estimatedArrival,
    cancelled: leg.cancelled,
    operator: leg.operator,
    operatorCode: leg.operatorCode,
    platform: leg.platform,
    liveStatus: leg.liveStatus,
  };
}

function toConnectedJourney(
  leg1: PlannerLegResult,
  leg2: PlannerLegResult,
  change: PlannerConnectionChange,
): PlannerJourneyResult {
  const legs: PlannerLegResult[] = [
    { ...leg1, index: 0 },
    { ...leg2, index: 1 },
  ];
  const duration =
    (journeyDurationMinutes(leg1.scheduledDeparture, leg1.scheduledArrival) ?? 0) +
    change.waitMinutes +
    (journeyDurationMinutes(leg2.scheduledDeparture, leg2.scheduledArrival) ?? 0);

  return {
    journeyKey: buildJourneyKey(legs),
    legs,
    changes: [change],
    totalDurationMinutes: duration,
    combinedClaimOutlook: combineClaimOutlooks(legs.map((l) => l.claimOutlook)),
    isDirect: false,
    scheduledDeparture: leg1.scheduledDeparture,
    scheduledArrival: leg2.scheduledArrival,
    estimatedDeparture: leg1.estimatedDeparture,
    estimatedArrival: leg2.estimatedArrival,
    cancelled: leg1.cancelled || leg2.cancelled,
    operator: leg1.operator,
    operatorCode: leg1.operatorCode,
    platform: leg1.platform,
    liveStatus: leg1.liveStatus,
  };
}

export async function searchDirectPlannerLegs(
  deps: LdbwsConnectionRouterDeps,
  input: SearchJourneysInput,
): Promise<PlannerLegResult[]> {
  const candidates = await findDirectServicesSafe(deps.ldbws, {
    crs: input.originCrs,
    filterCrs: input.destinationCrs,
    filterType: "to",
    numRows: input.numRows ?? 10,
    timeOffset: input.timeOffset,
    timeWindow: input.timeWindow ?? 120,
  });

  const activeDisruptions = deps.disruptions
    ? await deps.disruptions.getActiveIncidents([input.originCrs, input.destinationCrs])
    : [];

  const arrivalCache = new Map<string, ArrivalTimes>();
  const legs: PlannerLegResult[] = [];
  for (const candidate of candidates) {
    legs.push(await scoreLeg(deps, candidate, input, arrivalCache, activeDisruptions));
  }
  return legs.sort((a, b) => a.scheduledDeparture.localeCompare(b.scheduledDeparture));
}

export async function searchLdbwsJourneys(
  deps: LdbwsConnectionRouterDeps,
  input: SearchJourneysInput,
): Promise<PlannerJourneyResult[]> {
  const directLegs = await searchDirectPlannerLegs(deps, input);
  const directJourneys = directLegs.map(toDirectJourney);
  const seen = new Set(directJourneys.map((j) => j.journeyKey));
  const connected: PlannerJourneyResult[] = [];

  const hubs = pickHubCandidates(input.originCrs, input.destinationCrs);
  const activeDisruptions = deps.disruptions
    ? await deps.disruptions.getActiveIncidents([
        input.originCrs,
        input.destinationCrs,
        ...hubs,
      ])
    : [];
  const arrivalCache = new Map<string, ArrivalTimes>();
  const scoredLeg1Cache = new Map<string, PlannerLegResult>();

  const boardQuery = {
    numRows: input.numRows ?? 8,
    timeOffset: input.timeOffset,
    timeWindow: input.timeWindow ?? 120,
  };

  for (const hub of hubs) {
    const leg1Candidates = await findDirectServicesSafe(deps.ldbws, {
      crs: input.originCrs,
      filterCrs: hub,
      filterType: "to",
      ...boardQuery,
    });

    for (const leg1Candidate of leg1Candidates) {
      const leg1Key = `${leg1Candidate.serviceId}:${leg1Candidate.scheduledDeparture}`;
      let leg1 = scoredLeg1Cache.get(leg1Key);
      if (!leg1) {
        leg1 = await scoreLeg(deps, leg1Candidate, input, arrivalCache, activeDisruptions);
        scoredLeg1Cache.set(leg1Key, leg1);
      }
      if (!leg1.scheduledArrival || leg1.cancelled) continue;

      const departStations = interchangeDepartureStations(leg1.destinationCrs);
      for (const departCrs of departStations) {
        const leg2Candidates = await findDirectServicesSafe(deps.ldbws, {
          crs: departCrs,
          filterCrs: input.destinationCrs,
          filterType: "to",
          ...boardQuery,
        });

        for (const leg2Candidate of leg2Candidates) {
          const minConn = minConnectionMinutes(leg1.destinationCrs, leg2Candidate.originCrs);
          const waitMinutes = minutesBetween(leg1.scheduledArrival, leg2Candidate.scheduledDeparture);
          if (waitMinutes < minConn) continue;
          if (parseHmMinutes(leg2Candidate.scheduledDeparture) < parseHmMinutes(leg1.scheduledDeparture)) {
            continue;
          }

          const leg2 = await scoreLeg(deps, leg2Candidate, input, arrivalCache, activeDisruptions);
          const change: PlannerConnectionChange = {
            stationCrs: leg1.destinationCrs,
            stationName: leg1.destinationName,
            waitMinutes,
          };
          const journey = toConnectedJourney(leg1, leg2, change);
          if (seen.has(journey.journeyKey)) continue;
          seen.add(journey.journeyKey);
          connected.push(journey);
        }
      }
    }
  }

  return [...directJourneys, ...connected]
    .sort(
      (a, b) =>
        a.totalDurationMinutes - b.totalDurationMinutes ||
        a.scheduledDeparture.localeCompare(b.scheduledDeparture),
    )
    .slice(0, MAX_RESULTS);
}
