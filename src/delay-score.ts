import { deriveHspDaysFromDate, type HspClient, type ServiceMetricsParams } from "./hsp";

export type DelayRiskLabel = "LOW" | "MEDIUM" | "HIGH";

export interface DelayScore {
  score: number;
  label: DelayRiskLabel;
  historicalDelayRate: number;
  sampleSize: number;
  lateCount: number;
  cancelledCount: number;
  liveModifier: number;
  context: string;
}

export interface ScoreServiceDelayInput {
  originCrs: string;
  destinationCrs: string;
  travelDate: string;
  scheduledDeparture: string;
  weeksBack?: number;
  toleranceMinutes?: number;
  liveModifier?: number;
}

function formatHspTime(hhmm: string): string {
  const compact = hhmm.replace(":", "").padStart(4, "0");
  return compact;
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

function addDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}

function labelForScore(score: number): DelayRiskLabel {
  if (score >= 7) return "HIGH";
  if (score >= 4) return "MEDIUM";
  return "LOW";
}

export async function scoreServiceDelay(
  client: HspClient,
  input: ScoreServiceDelayInput,
): Promise<DelayScore> {
  const weeksBack = input.weeksBack ?? 8;
  const fromDate = addDays(input.travelDate, -(weeksBack * 7));
  const window = timeWindowAround(input.scheduledDeparture);

  const metricsRequest: ServiceMetricsParams = {
    fromLoc: input.originCrs.toUpperCase(),
    toLoc: input.destinationCrs.toUpperCase(),
    fromDate,
    toDate: input.travelDate,
    fromTime: window.fromTime,
    toTime: window.toTime,
    days: deriveHspDaysFromDate(input.travelDate),
  };

  const metrics = await client.serviceMetrics(metricsRequest);
  const services = metrics.Services ?? [];
  const targetDep = formatHspTime(input.scheduledDeparture);
  const matched = services.filter((s) => formatHspTime(s.time) === targetDep);
  const servicesToScore = (matched.length > 0 ? matched : services).slice(0, 5);
  const sampleSize = servicesToScore.length;

  if (sampleSize === 0) {
    return {
      score: 0,
      label: "LOW",
      historicalDelayRate: 0,
      sampleSize: 0,
      lateCount: 0,
      cancelledCount: 0,
      liveModifier: input.liveModifier ?? 0,
      context: "No historical services matched for this departure window",
    };
  }

  let lateCount = 0;
  let cancelledCount = 0;

  for (const service of servicesToScore) {
    const details = await client.serviceDetails(service.rid);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const locations = details.serviceAttributesDetails?.locations ?? [];
    const dest = locations.find((loc) => loc.location === input.destinationCrs.toUpperCase());
    if (!dest) continue;

    if (dest.late_canc_reason) {
      cancelledCount += 1;
      continue;
    }

    const scheduled = dest.gbtt_pta ?? dest.gbtt_ptd;
    const actual = dest.actual_ta ?? dest.actual_td;
    if (!scheduled || !actual) continue;

    const schedMin = parseInt(scheduled.replace(":", ""), 10);
    const actualMin = parseInt(actual.replace(":", ""), 10);
    const delay = actualMin - schedMin;
    const tolerance = input.toleranceMinutes ?? 15;
    if (delay >= tolerance) lateCount += 1;
  }

  const affected = lateCount + cancelledCount;
  const historicalDelayRate = sampleSize > 0 ? affected / sampleSize : 0;
  const historicalScore = Math.min(10, historicalDelayRate * 10);
  const liveModifier = input.liveModifier ?? 0;
  const score = Math.min(10, Math.round((historicalScore + liveModifier) * 10) / 10);
  const pct = Math.round(historicalDelayRate * 100);

  return {
    score,
    label: labelForScore(score),
    historicalDelayRate,
    sampleSize,
    lateCount,
    cancelledCount,
    liveModifier,
    context: `Affected ${pct}% of same journeys over the last ${weeksBack} weeks`,
  };
}

export function liveModifierForService(options: {
  cancelled?: boolean;
  estimatedDeparture?: string;
  scheduledDeparture?: string;
  activeDisruptionCount?: number;
}): number {
  if (options.cancelled) return 10;

  let modifier = 0;
  if (options.activeDisruptionCount && options.activeDisruptionCount > 0) {
    modifier += Math.min(2, options.activeDisruptionCount * 0.5);
  }

  if (options.estimatedDeparture && options.scheduledDeparture) {
    const sched = parseInt(options.scheduledDeparture.replace(":", ""), 10);
    const est = parseInt(options.estimatedDeparture.replace(":", ""), 10);
    const slip = est - sched;
    if (slip >= 15) modifier += 2;
    else if (slip >= 5) modifier += 1;
  }

  return modifier;
}
