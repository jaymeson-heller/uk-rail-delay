import { getToc, resolveTocCode } from "./toc-registry";
import type { HistoricalDelayProfile } from "./historical-profile";
import { buildHistoricalDelayProfile } from "./historical-profile";
import type { HspClient } from "./hsp";
import type { JourneyCandidate } from "./ldbws";
import { buildLiveContext, liveDelayAdjustment, type LiveJourneyContext } from "./live-context";
import type { StationDisruption } from "./disruptions";
import { fetchJourneyWeather, type WeatherSnapshot } from "./weather";

export type ClaimOutlookLabel = "LOW" | "MEDIUM" | "HIGH";
export type ClaimOutlookMode = "historical" | "blended" | "live_heavy";

export interface ClaimOutlookFactor {
  name: string;
  impact: number;
  detail: string;
}

export interface ClaimOutlook {
  score: number;
  label: ClaimOutlookLabel;
  mode: ClaimOutlookMode;
  pClaimable: number;
  pDelay15: number;
  pDelay30: number;
  pDelay60: number;
  pCancelled: number;
  expectedDelayMinutes: number;
  medianDelayMinutes: number;
  typicalRefundPercent: number;
  expectedCompensationPercent: number;
  expectedCompensationPence?: number;
  historical: HistoricalDelayProfile;
  live: LiveJourneyContext | null;
  weather: WeatherSnapshot | null;
  factors: ClaimOutlookFactor[];
  context: string;
}

export interface BuildClaimOutlookInput {
  candidate: JourneyCandidate;
  travelDate: string;
  farePaidPence?: number;
  disruptions?: StationDisruption[];
  weather?: WeatherSnapshot | null;
  now?: Date;
  maxLiveFetchDates?: number;
}

function labelForScore(score: number): ClaimOutlookLabel {
  if (score >= 7) return "HIGH";
  if (score >= 4) return "MEDIUM";
  return "LOW";
}

function modeForLiveWeight(liveWeight: number): ClaimOutlookMode {
  if (liveWeight >= 0.7) return "live_heavy";
  if (liveWeight >= 0.25) return "blended";
  return "historical";
}

function blend(a: number, b: number, weightB: number): number {
  return a * (1 - weightB) + b * weightB;
}

function peakHourFactor(departure: string, dayOfWeek: string): ClaimOutlookFactor | null {
  const hour = parseInt(departure.split(":")[0] ?? "0", 10);
  const isFriday = dayOfWeek === "Friday";
  if ((hour >= 16 && hour <= 19) && (dayOfWeek === "Monday" || dayOfWeek === "Friday")) {
    return {
      name: "Peak travel",
      impact: 0.15,
      detail: isFriday ? "Friday evening peak" : "Weekday evening peak",
    };
  }
  if (dayOfWeek === "Sunday" && hour >= 17) {
    return { name: "Sunday evening", impact: 0.1, detail: "Sunday evening return traffic" };
  }
  return null;
}

function typicalRefundWithLive(
  historicalTier: number,
  live: LiveJourneyContext | null,
  liveAdj: ReturnType<typeof liveDelayAdjustment>,
): number {
  if (live?.cancelled || liveAdj.pCancelled >= 1) return 100;
  let tier = historicalTier;
  const slip = live?.departureSlipMinutes ?? 0;
  if (slip >= 60 || liveAdj.expectedDelayMinutes >= 60) tier = Math.max(tier, 100);
  else if (slip >= 30 || liveAdj.expectedDelayMinutes >= 30) tier = Math.max(tier, 50);
  else if (slip >= 15 || liveAdj.expectedDelayMinutes >= 15) tier = Math.max(tier, 25);
  return tier;
}

export function composeClaimOutlook(
  historical: HistoricalDelayProfile,
  live: LiveJourneyContext | null,
  liveAdj: ReturnType<typeof liveDelayAdjustment>,
  farePaidPence?: number,
): ClaimOutlook {
  const liveWeight = live?.liveWeight ?? 0;
  const mode = modeForLiveWeight(liveWeight);

  const pClaimable = liveWeight > 0
    ? Math.min(1, blend(historical.pClaimable, Math.max(historical.pClaimable, liveAdj.pClaimable), liveWeight))
    : historical.pClaimable;

  const pCancelled = liveWeight > 0
    ? Math.min(1, blend(historical.pCancelled, liveAdj.pCancelled, liveWeight))
    : historical.pCancelled;

  const pDelay15 = Math.min(1, blend(historical.pDelay15, pClaimable * 0.9, liveWeight * 0.6));
  const pDelay30 = Math.min(1, blend(historical.pDelay30, pClaimable * 0.55, liveWeight * 0.6));
  const pDelay60 = Math.min(1, blend(historical.pDelay60, pClaimable * 0.2, liveWeight * 0.5));

  const expectedDelayMinutes = liveWeight > 0
    ? blend(historical.expectedDelayMinutes, Math.max(historical.expectedDelayMinutes, liveAdj.expectedDelayMinutes), liveWeight)
    : historical.expectedDelayMinutes;

  let expectedCompensationPercent = liveWeight > 0
    ? blend(historical.expectedCompensationPercent, historical.expectedCompensationPercent + liveAdj.pClaimable * 25, liveWeight)
    : historical.expectedCompensationPercent;

  const typicalRefundPercent = liveWeight > 0
    ? typicalRefundWithLive(historical.typicalRefundPercent, live, liveAdj)
    : historical.typicalRefundPercent;

  const historicalFactorName = "Historical";
  const historicalFactorDetail = `${Math.round(historical.pClaimable * 100)}% claim rate on ${historical.dayOfWeek}s (${historical.sampleSize} samples)`;

  const factors: ClaimOutlookFactor[] = [
    {
      name: historicalFactorName,
      impact: historical.pClaimable,
      detail: historicalFactorDetail,
    },
    ...liveAdj.factors,
  ];

  if (live?.weather) {
    factors.push({
      name: "Weather forecast",
      impact: live.weather.riskScore,
      detail: live.weather.summary,
    });
    expectedCompensationPercent += live.weather.riskScore * 5 * liveWeight;
  }

  const score = Math.min(10, Math.round(pClaimable * 10 * 10) / 10);
  const claimPct = Math.round(pClaimable * 100);
  const delayEst = Math.round(expectedDelayMinutes);

  const context =
    mode === "live_heavy"
      ? `Live conditions suggest ~${claimPct}% claim chance (est. ${delayEst} min delay)`
      : mode === "blended"
        ? `Blended: ${claimPct}% claim chance today (hist. ${Math.round(historical.pClaimable * 100)}% on ${historical.dayOfWeek}s)`
        : `${claimPct}% historical claim rate on ${historical.dayOfWeek}s; est. ${delayEst} min delay if affected`;

  return {
    score,
    label: labelForScore(score),
    mode,
    pClaimable,
    pDelay15,
    pDelay30,
    pDelay60,
    pCancelled,
    expectedDelayMinutes,
    medianDelayMinutes: historical.medianDelayMinutes,
    typicalRefundPercent,
    expectedCompensationPercent,
    expectedCompensationPence: farePaidPence
      ? Math.round((farePaidPence * expectedCompensationPercent) / 100)
      : undefined,
    historical,
    live,
    weather: live?.weather ?? null,
    factors,
    context,
  };
}

export async function buildClaimOutlook(
  hsp: HspClient,
  input: BuildClaimOutlookInput,
): Promise<ClaimOutlook> {
  const historical = await buildHistoricalDelayProfile(hsp, {
    originCrs: input.candidate.originCrs,
    destinationCrs: input.candidate.destinationCrs,
    travelDate: input.travelDate,
    scheduledDeparture: input.candidate.scheduledDeparture,
    operatorCode: input.candidate.operatorCode,
    maxLiveFetchDates: input.maxLiveFetchDates,
  });

  const weather =
    input.weather !== undefined
      ? input.weather
      : await fetchJourneyWeather({
          originCrs: input.candidate.originCrs,
          destinationCrs: input.candidate.destinationCrs,
          travelDate: input.travelDate,
          scheduledDeparture: input.candidate.scheduledDeparture,
        }).catch(() => null);

  const live = buildLiveContext({
    candidate: input.candidate,
    travelDate: input.travelDate,
    disruptions: input.disruptions ?? [],
    weather,
    now: input.now,
  });

  const liveAdj = liveDelayAdjustment(live);

  const outlook = composeClaimOutlook(historical, live, liveAdj, input.farePaidPence);

  const peak = peakHourFactor(input.candidate.scheduledDeparture, historical.dayOfWeek);
  if (peak) {
    outlook.factors.push(peak);
  }

  const tocCode = input.candidate.operatorCode
    ? resolveTocCode(input.candidate.operatorCode)
    : historical.tocCode;
  const toc = tocCode ? getToc(tocCode) : undefined;
  if (toc) {
    outlook.factors.unshift({
      name: "Delay Repay scheme",
      impact: 0,
      detail: `${toc.name} ${toc.scheme} (claims from ${toc.minDelayMinutes} min)`,
    });
  }

  return outlook;
}
