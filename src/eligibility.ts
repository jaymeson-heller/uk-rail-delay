import { getToc, type TocDefinition } from "./toc-registry";
import { computeDelayMinutes, formatHspTime, normalizeHspTime, parseTimeToMinutes } from "./time";

export { computeDelayMinutes, formatHspTime, normalizeHspTime, parseTimeToMinutes };

export interface JourneyLegInput {
  travelDate: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  originCrs: string;
  destinationCrs: string;
  tocCode: string;
  farePaidPence: number;
  ticketType?: string;
}

export interface ClaimCandidateResult {
  eligible: boolean;
  delayMinutes: number;
  compensationPence: number;
  claimByDate: string;
  tocCode: string;
  reason?: string;
}

export const CLAIM_WINDOW_DAYS = 28;

export function getClaimTravelCutoffDate(now = new Date()): Date {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - CLAIM_WINDOW_DAYS);
  cutoff.setHours(0, 0, 0, 0);
  return cutoff;
}

export function isClaimableTravelDate(travelDate: string, now = new Date()): boolean {
  const cutoffIso = getClaimTravelCutoffDate(now).toISOString().slice(0, 10);
  return travelDate >= cutoffIso;
}

export function isParsedJourneyClaimable(
  parsed: Pick<ParsedJourney, "legs">,
  now = new Date(),
): boolean {
  return parsed.legs.some(
    (leg) =>
      isClaimableTravelDate(leg.travelDate, now) &&
      leg.originCrs !== "XXX" &&
      leg.destinationCrs !== "XXX" &&
      (leg.scheduledDeparture !== "00:00" || leg.scheduledArrival !== "00:00"),
  );
}

/**
 * Claim the 60+ minute tier for every recorded delay over ten minutes.
 *
 * Delay data from upstream providers is not reliable enough to safely map to
 * finer-grained compensation tiers. Keeping a single claim tier avoids
 * selecting a lower (and potentially incorrect) amount from that data.
 */
export function roundDelayForCompensation(
  delayMinutes: number,
  _scheme: TocDefinition["scheme"] = "DR15",
): number {
  return delayMinutes > 10 ? 60 : delayMinutes;
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function compensationPercent(
  scheme: TocDefinition["scheme"],
  delayMinutes: number,
  cancelled: boolean,
): number {
  if (cancelled) return 100;
  if (scheme === "DR60") {
    if (delayMinutes >= 60) return 100;
    if (delayMinutes >= 15) return 25;
    return 0;
  }
  if (scheme === "TFL30" || scheme === "DR30") {
    if (delayMinutes >= 120) return 100;
    if (delayMinutes >= 60) return 100;
    if (delayMinutes >= 30) return 50;
    if (delayMinutes >= 15) return 25;
    return 0;
  }
  // DR15
  if (delayMinutes >= 120) return 100;
  if (delayMinutes >= 60) return 100;
  if (delayMinutes >= 30) return 50;
  if (delayMinutes >= 15) return 25;
  return 0;
}

export function evaluateEligibility(
  leg: JourneyLegInput,
  delayMinutes: number,
  cancelled = false,
): ClaimCandidateResult {
  const toc = getToc(leg.tocCode);
  const claimDelayMinutes = roundDelayForCompensation(delayMinutes, toc?.scheme);
  if (!toc) {
    return {
      eligible: false,
      delayMinutes: claimDelayMinutes,
      compensationPence: 0,
      claimByDate: addDays(leg.travelDate, CLAIM_WINDOW_DAYS),
      tocCode: leg.tocCode,
      reason: "Unknown TOC",
    };
  }

  const percent = compensationPercent(toc.scheme, claimDelayMinutes, cancelled);
  const eligible = percent > 0;
  const compensationPence = eligible ? Math.round((leg.farePaidPence * percent) / 100) : 0;

  return {
    eligible,
    // Keep the API-reported delay for display and audit purposes. The claim
    // tier is used only to calculate the requested compensation.
    delayMinutes,
    compensationPence,
    claimByDate: addDays(leg.travelDate, CLAIM_WINDOW_DAYS),
    tocCode: toc.code,
    reason: eligible
      ? claimDelayMinutes !== delayMinutes
        ? `Recorded ${delayMinutes}m delay; claiming as ${claimDelayMinutes}m`
        : undefined
      : `Delay ${delayMinutes}m below ${toc.minDelayMinutes}m threshold for ${toc.scheme}`,
  };
}

export function compensationPercentForDelay(
  scheme: TocDefinition["scheme"],
  delayMinutes: number,
  cancelled = false,
): number {
  return compensationPercent(scheme, roundDelayForCompensation(delayMinutes, scheme), cancelled);
}

export interface DelaySampleStats {
  sampleSize: number;
  cancelledCount: number;
  onTimeCount: number;
  delays: number[];
  pClaimable: number;
  pDelay15: number;
  pDelay30: number;
  pDelay60: number;
  pCancelled: number;
  medianDelayMinutes: number;
  expectedDelayMinutes: number;
  /** Typical Delay Repay tier (25, 50, or 100) from median delay among claimable journeys. */
  typicalRefundPercent: number;
  expectedCompensationPercent: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

export function statsFromDelaySamples(
  scheme: TocDefinition["scheme"],
  minDelayMinutes: number,
  samples: Array<{ delayMinutes: number; cancelled: boolean }>,
): DelaySampleStats {
  const n = samples.length;
  if (n === 0) {
    return {
      sampleSize: 0,
      cancelledCount: 0,
      onTimeCount: 0,
      delays: [],
      pClaimable: 0,
      pDelay15: 0,
      pDelay30: 0,
      pDelay60: 0,
      pCancelled: 0,
      medianDelayMinutes: 0,
      expectedDelayMinutes: 0,
      typicalRefundPercent: 0,
      expectedCompensationPercent: 0,
    };
  }

  const delays = samples.map((s) => (s.cancelled ? 120 : s.delayMinutes));
  const cancelledCount = samples.filter((s) => s.cancelled).length;
  const onTimeCount = samples.filter(
    (s) => !s.cancelled && s.delayMinutes < minDelayMinutes,
  ).length;

  const claimable = samples.filter(
    (s) => s.cancelled || roundDelayForCompensation(s.delayMinutes, scheme) >= minDelayMinutes,
  ).length;

  const qualifyingDelays = samples
    .filter(
      (s) =>
        !s.cancelled && roundDelayForCompensation(s.delayMinutes, scheme) >= minDelayMinutes,
    )
    .map((s) => s.delayMinutes);

  const sorted = [...delays].sort((a, b) => a - b);
  const medianDelayMinutes = sorted[Math.floor(n / 2)] ?? 0;
  const expectedDelayMinutes = delays.reduce((sum, d) => sum + d, 0) / n;
  const typicalRefundPercent =
    qualifyingDelays.length > 0
      ? compensationPercentForDelay(scheme, median(qualifyingDelays), false)
      : 0;
  const expectedCompensationPercent =
    samples.reduce(
      (sum, s) =>
        sum + compensationPercentForDelay(scheme, s.cancelled ? 120 : s.delayMinutes, s.cancelled),
      0,
    ) / n;

  return {
    sampleSize: n,
    cancelledCount,
    onTimeCount,
    delays,
    pClaimable: claimable / n,
    pDelay15: delays.filter((d) => d >= 15).length / n,
    pDelay30: delays.filter((d) => d >= 30).length / n,
    pDelay60: delays.filter((d) => d >= 60).length / n,
    pCancelled: cancelledCount / n,
    medianDelayMinutes,
    expectedDelayMinutes,
    typicalRefundPercent,
    expectedCompensationPercent,
  };
}

export interface ParsedJourneyLeg {
  legIndex: number;
  travelDate: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  originCrs: string;
  destinationCrs: string;
  originName?: string;
  destinationName?: string;
  tocCode: string;
  tocName?: string;
  ticketType?: string;
  farePaidPence?: number;
  ticketNumber?: string;
}

export interface ParsedJourney {
  bookingReference?: string;
  retailer?: string;
  totalFarePence?: number;
  parseConfidence?: number;
  legs: ParsedJourneyLeg[];
}
