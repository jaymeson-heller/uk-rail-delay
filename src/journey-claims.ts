import { evaluateEligibility, type ClaimCandidateResult, type JourneyLegInput } from "./eligibility";

export interface JourneyLegLike {
  id: string;
  legIndex: number;
  travelDate: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  originCrs: string;
  destinationCrs: string;
  originName?: string | null;
  destinationName?: string | null;
  tocCode: string;
  tocName?: string | null;
  farePaidPence?: number | null;
  ticketNumber?: string | null;
}

export interface DelayCheckLike {
  journeyLegId: string;
  delayMinutes?: number | null;
  actualArrival?: string | null;
  scheduledArrival?: string | null;
  cancelled?: boolean | null;
}

export interface JourneyDisplayGroup {
  legs: JourneyLegLike[];
  primaryLegId: string;
}

export interface JourneyClaimContext {
  travelDate: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  originCrs: string;
  destinationCrs: string;
  originName?: string;
  destinationName?: string;
  farePaidPence: number;
  delayMinutes: number;
  cancelled: boolean;
  ticketNumbers: string[];
  tocCodes: string[];
}

function getRouteSegmentKey(
  leg: Pick<JourneyLegLike, "travelDate" | "originCrs" | "destinationCrs" | "scheduledDeparture">,
): string {
  return `${leg.travelDate}|${leg.originCrs}|${leg.destinationCrs}|${leg.scheduledDeparture}`;
}

export function getUniqueRouteSegments(legs: JourneyLegLike[]): JourneyLegLike[] {
  const seen = new Set<string>();
  const segments: JourneyLegLike[] = [];
  for (const leg of [...legs].sort((a, b) => a.legIndex - b.legIndex)) {
    const key = getRouteSegmentKey(leg);
    if (seen.has(key)) continue;
    seen.add(key);
    segments.push(leg);
  }
  return segments;
}

function shouldSplitJourneyDisplay(
  prev: JourneyLegLike,
  leg: JourneyLegLike,
  firstLeg: JourneyLegLike,
): boolean {
  if (getRouteSegmentKey(prev) === getRouteSegmentKey(leg)) return false;
  if (leg.travelDate !== prev.travelDate) return true;
  if (leg.originCrs === firstLeg.destinationCrs && leg.destinationCrs === firstLeg.originCrs) {
    return true;
  }
  return prev.destinationCrs !== leg.originCrs;
}

export function groupJourneyLegsForDisplay(legs: JourneyLegLike[]): JourneyDisplayGroup[] {
  if (legs.length === 0) return [];

  const sorted = [...legs].sort((a, b) => a.legIndex - b.legIndex);
  const groups: JourneyLegLike[][] = [];
  let group: JourneyLegLike[] = [];

  for (const leg of sorted) {
    if (group.length === 0) {
      group.push(leg);
      continue;
    }

    const prev = group[group.length - 1]!;
    if (shouldSplitJourneyDisplay(prev, leg, sorted[0]!)) {
      groups.push(group);
      group = [leg];
    } else {
      group.push(leg);
    }
  }

  if (group.length > 0) groups.push(group);

  return groups.map((legsInGroup) => ({
    legs: legsInGroup,
    primaryLegId: legsInGroup[0]!.id,
  }));
}

export function findDisplayGroupForLeg(legs: JourneyLegLike[], legId: string): JourneyDisplayGroup {
  const groups = groupJourneyLegsForDisplay(legs);
  return (
    groups.find((group) => group.legs.some((leg) => leg.id === legId)) ?? {
      legs: legs.filter((leg) => leg.id === legId),
      primaryLegId: legId,
    }
  );
}

export function computeJourneyDelayFromChecks(
  legs: JourneyLegLike[],
  checksByLegId: Map<string, DelayCheckLike>,
): { delayMinutes: number; cancelled: boolean; hasEndToEndCheck: boolean } {
  const segments = getUniqueRouteSegments(legs);
  if (!segments.length) return { delayMinutes: 0, cancelled: false, hasEndToEndCheck: false };

  let cancelled = false;
  let maxDelay = 0;

  for (const segment of segments) {
    const matchingLegs = legs.filter((leg) => getRouteSegmentKey(leg) === getRouteSegmentKey(segment));
    for (const leg of matchingLegs) {
      const check = checksByLegId.get(leg.id);
      if (!check) continue;
      if (check.cancelled) cancelled = true;
      maxDelay = Math.max(maxDelay, check.delayMinutes ?? 0);
    }
  }

  const lastSegment = segments[segments.length - 1]!;
  const lastChecks = legs
    .filter((leg) => getRouteSegmentKey(leg) === getRouteSegmentKey(lastSegment))
    .map((leg) => checksByLegId.get(leg.id))
    .filter((check): check is DelayCheckLike => Boolean(check));

  if (lastChecks.length > 0) {
    const lastDelay = Math.max(...lastChecks.map((check) => check.delayMinutes ?? 0));
    return {
      delayMinutes: lastDelay,
      cancelled: cancelled || lastChecks.some((check) => check.cancelled),
      hasEndToEndCheck: true,
    };
  }

  return { delayMinutes: maxDelay, cancelled, hasEndToEndCheck: false };
}

export function buildJourneyClaimContext(
  group: JourneyDisplayGroup,
  totalFarePence: number | null | undefined,
  delayMinutes: number,
  cancelled: boolean,
): JourneyClaimContext {
  const segments = getUniqueRouteSegments(group.legs);
  const first = segments[0]!;
  const last = segments[segments.length - 1]!;
  const fareFromLegs = group.legs.reduce((sum, leg) => sum + (leg.farePaidPence ?? 0), 0);
  // Prefer per-leg fares when all legs in the group have them set (e.g. per-passenger
  // fares computed during parsing). Fall back to the journey total only when legs lack
  // individual fare data, so we don't accidentally use the full booking cost (which
  // may cover multiple directions or passengers) for a single group.
  const allLegsHaveFare = group.legs.length > 0 && group.legs.every((leg) => (leg.farePaidPence ?? 0) > 0);
  const ticketNumbers = [
    ...new Set(group.legs.map((leg) => leg.ticketNumber).filter((value): value is string => Boolean(value))),
  ];

  return {
    travelDate: first.travelDate,
    scheduledDeparture: first.scheduledDeparture,
    scheduledArrival: last.scheduledArrival,
    originCrs: first.originCrs,
    destinationCrs: last.destinationCrs,
    originName: first.originName ?? undefined,
    destinationName: last.destinationName ?? undefined,
    farePaidPence: allLegsHaveFare ? fareFromLegs : (totalFarePence ?? fareFromLegs),
    delayMinutes,
    cancelled,
    ticketNumbers,
    tocCodes: [...new Set(segments.map((segment) => segment.tocCode))],
  };
}

/** One claim candidate per TOC on the journey, each using the full origin→destination route. */
export function evaluateJourneyClaimsForGroup(
  claim: JourneyClaimContext,
): ClaimCandidateResult[] {
  const journeyInput: Omit<JourneyLegInput, "tocCode"> = {
    travelDate: claim.travelDate,
    scheduledDeparture: claim.scheduledDeparture,
    scheduledArrival: claim.scheduledArrival,
    originCrs: claim.originCrs,
    destinationCrs: claim.destinationCrs,
    farePaidPence: claim.farePaidPence,
  };

  return claim.tocCodes.map((tocCode) =>
    evaluateEligibility({ ...journeyInput, tocCode }, claim.delayMinutes, claim.cancelled),
  );
}
