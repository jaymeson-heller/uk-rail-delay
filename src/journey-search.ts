import type { DisruptionsClient } from "./disruptions";
import { buildClaimOutlook, type ClaimOutlook } from "./claim-outlook";
import type { HspClient } from "./hsp";
import type { JourneyCandidate, LdbwsClient } from "./ldbws";
import { enrichCandidateArrival, type ArrivalTimes } from "./planner-arrival";
import { fetchPlannerLiveSummary, type PlannerLiveSummary } from "./planner-live";
import { fetchJourneyWeather } from "./weather";

export type { SearchJourneysInput } from "./planner-types";

export interface ScoredJourney extends JourneyCandidate {
  claimOutlook: ClaimOutlook;
  liveStatus?: PlannerLiveSummary | null;
}

export interface SearchJourneysInputLegacy {
  originCrs: string;
  destinationCrs: string;
  numRows?: number;
  timeOffset?: number;
  timeWindow?: number;
  travelDate: string;
  farePaidPence?: number;
}

export async function searchDirectJourneys(
  ldbws: LdbwsClient,
  hsp: HspClient,
  disruptions: DisruptionsClient | null,
  input: SearchJourneysInputLegacy,
): Promise<ScoredJourney[]> {
  const candidates = await ldbws.findDirectServices({
    crs: input.originCrs,
    filterCrs: input.destinationCrs,
    filterType: "to",
    numRows: input.numRows ?? 10,
    timeOffset: input.timeOffset,
    timeWindow: input.timeWindow ?? 120,
  });

  const activeDisruptions = disruptions
    ? await disruptions.getActiveIncidents([input.originCrs, input.destinationCrs])
    : [];

  const scored: ScoredJourney[] = [];
  const arrivalCache = new Map<string, ArrivalTimes>();
  for (const candidate of candidates) {
    const withArrival = await enrichCandidateArrival(
      ldbws,
      hsp,
      candidate,
      input.travelDate,
      arrivalCache,
    );

    const weather = await fetchJourneyWeather({
      originCrs: withArrival.originCrs,
      destinationCrs: withArrival.destinationCrs,
      travelDate: input.travelDate,
      scheduledDeparture: withArrival.scheduledDeparture,
    }).catch(() => null);

    const claimOutlook = await buildClaimOutlook(hsp, {
      candidate: withArrival,
      travelDate: input.travelDate,
      farePaidPence: input.farePaidPence,
      disruptions: activeDisruptions,
      weather,
    });

    const liveStatus = await fetchPlannerLiveSummary(ldbws, withArrival, input.travelDate).catch(
      () => null,
    );

    scored.push({ ...withArrival, claimOutlook, liveStatus });
  }

  return scored.sort((a, b) => a.scheduledDeparture.localeCompare(b.scheduledDeparture));
}
