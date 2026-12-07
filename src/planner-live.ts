import { parseTimeToMinutes } from "./time";
import { fetchLiveJourneyStatus, type LiveJourneyStatus } from "./live-journey";
import type { JourneyCandidate, LdbwsClient } from "./ldbws";

function minutesApart(a: string, b: string): number {
  const diff = Math.abs(parseTimeToMinutes(a) - parseTimeToMinutes(b));
  return diff > 12 * 60 ? 24 * 60 - diff : diff;
}

function pickEstimatedArrival(candidate: JourneyCandidate, live: LiveJourneyStatus): string | undefined {
  const scheduled = candidate.scheduledArrival;
  const liveEta = live.estimatedArrival;
  if (!liveEta) return scheduled;
  if (!scheduled) return liveEta;
  if (minutesApart(scheduled, liveEta) > 20) return scheduled;
  return liveEta;
}

export interface PlannerLiveSummary {
  state: LiveJourneyStatus["state"];
  headline: string;
  delayMinutes: number;
  originDelayMinutes: number;
  nextStop?: string;
  nextStopEta?: string;
  nextStopDelayMinutes?: number;
  estimatedArrival?: string;
  betweenStations?: { from: string; to: string };
}

export function hasDepartedToday(
  travelDate: string,
  scheduledDeparture: string,
  now = new Date(),
): boolean {
  if (travelDate !== now.toISOString().slice(0, 10)) return false;
  const [y, m, d] = travelDate.split("-").map(Number);
  const [hh, mm] = scheduledDeparture.split(":").map(Number);
  const dep = new Date(y, m - 1, d, hh, mm ?? 0, 0, 0);
  return now.getTime() > dep.getTime() + 60_000;
}

function formatLiveHeadline(live: LiveJourneyStatus): string {
  if (live.state === "cancelled") return "Cancelled";
  if (live.state === "arrived") {
    return live.delayMinutes > 0 ? `Arrived ${live.delayMinutes} min late` : "Arrived on time";
  }
  if (live.nextStopEta && (live.state === "in_progress" || live.state === "not_started")) {
    return live.nextStopEta;
  }
  if (live.state === "in_progress") {
    return live.delayMinutes > 0 ? `${live.delayMinutes} min late` : "On time";
  }
  if (live.state === "not_started") {
    return live.originDelayMinutes > 0 ? `${live.originDelayMinutes} min late` : "On time";
  }
  return live.headline.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function fetchPlannerLiveSummary(
  ldbws: LdbwsClient,
  candidate: JourneyCandidate,
  travelDate: string,
): Promise<PlannerLiveSummary | null> {
  if (!hasDepartedToday(travelDate, candidate.scheduledDeparture) && !candidate.cancelled) {
    return null;
  }

  const live = await fetchLiveJourneyStatus(ldbws, {
    originCrs: candidate.originCrs,
    destinationCrs: candidate.destinationCrs,
    travelDate,
    scheduledDeparture: candidate.scheduledDeparture,
    scheduledArrival: candidate.scheduledArrival,
    originName: candidate.originName,
    destinationName: candidate.destinationName,
  });

  if (live.state === "not_today" || live.state === "not_found") {
    return null;
  }

  return {
    state: live.state,
    headline: formatLiveHeadline(live),
    delayMinutes: live.delayMinutes,
    originDelayMinutes: live.originDelayMinutes,
    nextStop: live.nextStop,
    nextStopEta: live.nextStopEta,
    nextStopDelayMinutes: live.nextStopDelayMinutes,
    estimatedArrival: pickEstimatedArrival(candidate, live),
    betweenStations: live.betweenStations,
  };
}
