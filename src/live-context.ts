import type { StationDisruption } from "./disruptions";
import { filterDisruptionsForJourney } from "./disruption-filter";
import type { JourneyCandidate } from "./ldbws";
import type { WeatherSnapshot } from "./weather";

export interface LiveJourneyContext {
  isToday: boolean;
  hoursUntilDeparture: number;
  departureSlipMinutes: number;
  cancelled: boolean;
  activeDisruptions: StationDisruption[];
  operatorAffected: boolean;
  weather: WeatherSnapshot | null;
  liveWeight: number;
}

export interface LiveContextInput {
  candidate: JourneyCandidate;
  travelDate: string;
  disruptions: StationDisruption[];
  weather: WeatherSnapshot | null;
  now?: Date;
}

function parseDepartureMinutes(travelDate: string, departure: string, now: Date): number {
  const [y, m, d] = travelDate.split("-").map(Number);
  const [hh, mm] = departure.split(":").map(Number);
  const dep = new Date(y, m - 1, d, hh, mm ?? 0, 0, 0);
  return (dep.getTime() - now.getTime()) / (60 * 60 * 1000);
}

function departureSlipMinutes(scheduled?: string, estimated?: string): number {
  if (!scheduled || !estimated) return 0;
  const sched = parseInt(scheduled.replace(":", ""), 10);
  const est = parseInt(estimated.replace(":", ""), 10);
  const slip = est - sched;
  return slip > 0 ? slip : 0;
}

function disruptionAffectsOperator(disruptions: StationDisruption[], operatorCode?: string): boolean {
  if (!operatorCode) return false;
  return disruptions.some((d) =>
    d.affectedOperators?.some((op) => op.tocCode?.toUpperCase() === operatorCode.toUpperCase()),
  );
}

export function computeLiveWeight(hoursUntilDeparture: number, isToday: boolean): number {
  if (hoursUntilDeparture < 0) return 0.9;
  if (hoursUntilDeparture <= 2) return 0.85;
  if (hoursUntilDeparture <= 6) return 0.65;
  if (isToday) return 0.5;
  if (hoursUntilDeparture <= 24) return 0.25;
  return 0;
}

export function buildLiveContext(input: LiveContextInput): LiveJourneyContext {
  const now = input.now ?? new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const isToday = input.travelDate === todayIso;
  const hoursUntilDeparture = parseDepartureMinutes(input.travelDate, input.candidate.scheduledDeparture, now);
  const slip = departureSlipMinutes(
    input.candidate.scheduledDeparture,
    input.candidate.estimatedDeparture,
  );

  const operatorCode = input.candidate.operatorCode;
  const relevantDisruptions = filterDisruptionsForJourney(input.disruptions, operatorCode);

  const operatorAffected = disruptionAffectsOperator(relevantDisruptions, operatorCode);

  return {
    isToday,
    hoursUntilDeparture,
    departureSlipMinutes: slip,
    cancelled: input.candidate.cancelled,
    activeDisruptions: relevantDisruptions,
    operatorAffected,
    weather: input.weather,
    liveWeight: computeLiveWeight(hoursUntilDeparture, isToday),
  };
}

export interface LiveDelayAdjustment {
  expectedDelayMinutes: number;
  pClaimable: number;
  pCancelled: number;
  factors: Array<{ name: string; impact: number; detail: string }>;
}

export function liveDelayAdjustment(context: LiveJourneyContext): LiveDelayAdjustment {
  const factors: LiveDelayAdjustment["factors"] = [];
  let expectedDelayMinutes = 0;
  let pClaimable = 0;
  let pCancelled = 0;

  if (context.cancelled) {
    pCancelled = 1;
    pClaimable = 1;
    factors.push({ name: "Live status", impact: 1, detail: "Service cancelled" });
    return { expectedDelayMinutes: 120, pClaimable, pCancelled, factors };
  }

  if (context.departureSlipMinutes >= 15) {
    const slip = context.departureSlipMinutes;
    expectedDelayMinutes = Math.max(expectedDelayMinutes, slip);
    pClaimable = Math.max(pClaimable, 0.85);
    factors.push({
      name: "Live departure slip",
      impact: 0.7,
      detail: `Already running ${slip} min late at origin`,
    });
  } else if (context.departureSlipMinutes >= 5) {
    expectedDelayMinutes = Math.max(expectedDelayMinutes, context.departureSlipMinutes);
    pClaimable = Math.max(pClaimable, 0.35);
    factors.push({
      name: "Live departure slip",
      impact: 0.35,
      detail: `Running ${context.departureSlipMinutes} min late at origin`,
    });
  }

  if (context.operatorAffected && context.activeDisruptions.length > 0) {
    pClaimable = Math.max(pClaimable, 0.55);
    expectedDelayMinutes = Math.max(expectedDelayMinutes, 20);
    factors.push({
      name: "Active disruption",
      impact: 0.5,
      detail: context.activeDisruptions[0]?.summary ?? "Disruption affecting this operator",
    });
  }

  if (context.weather && context.weather.riskScore >= 0.2) {
    const boost = context.weather.riskScore * 0.4;
    pClaimable = Math.min(1, pClaimable + context.weather.riskScore * 0.35);
    expectedDelayMinutes = Math.max(expectedDelayMinutes, 10 + context.weather.riskScore * 30);
    factors.push({
      name: "Weather",
      impact: boost,
      detail: context.weather.summary,
    });
  }

  return { expectedDelayMinutes, pClaimable, pCancelled, factors };
}
