import {
  evaluateEligibility,
  type ClaimCandidateResult,
  type JourneyLegInput,
} from "./eligibility";
import {
  extractArrivalFromServiceDetails,
  type ServiceDetailsResponse,
} from "./hsp";
import { getToc, type TocDefinition } from "./toc-registry";
import { computeDelayMinutes, formatHspTime, normalizeHspTime } from "./time";

/** A recorded journey, as stored in a fixture file. */
export interface FixtureJourney {
  originCrs: string;
  destinationCrs: string;
  travelDate: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  farePaidPence?: number;
  tocCode?: string;
}

/**
 * A fixture is an HSP `serviceDetails` response plus the journey it belongs
 * to. The response shape matches the live API so the same parsing code runs
 * in tests and in production.
 */
export interface RecordedServiceFixture {
  journey: FixtureJourney;
  service: ServiceDetailsResponse;
  notes?: string;
}

export interface FixtureCheckOptions {
  originCrs?: string;
  destinationCrs?: string;
  travelDate?: string;
  scheduledDeparture?: string;
  scheduledArrival?: string;
  farePaidPence?: number;
}

export interface CheckReport {
  source: "fixture" | "live";
  from: string;
  to: string;
  travelDate: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  actualArrival?: string;
  delayMinutes: number;
  cancelled: boolean;
  rid?: string;
  operatorCode?: string;
  toc?: TocDefinition;
  farePaidPence?: number;
  eligibility?: ClaimCandidateResult;
  warnings: string[];
}

const CRS_RE = /^[A-Z]{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{1,2}:\d{2}$/;

function normalizeCrs(value: string, field: string): string {
  const crs = value.trim().toUpperCase();
  if (!CRS_RE.test(crs)) {
    throw new Error(`${field} must be a three-letter CRS code, got "${value}"`);
  }
  return crs;
}

function normalizeDate(value: string): string {
  if (!DATE_RE.test(value)) {
    throw new Error(`travel date must be YYYY-MM-DD, got "${value}"`);
  }
  return value;
}

function normalizeTime(value: string, field: string): string {
  const time = value.trim();
  if (!TIME_RE.test(time)) {
    throw new Error(`${field} must be HH:MM, got "${value}"`);
  }
  return time;
}

/**
 * Build a delay and eligibility report from a recorded fixture.
 *
 * Query values override the fixture journey, but they must agree with it. This
 * prevents a fixture for one journey being presented as a check for another.
 */
export function buildCheckFromFixture(
  fixture: RecordedServiceFixture,
  options: FixtureCheckOptions = {},
): CheckReport {
  if (!fixture?.journey || !fixture?.service) {
    throw new Error("fixture must contain a journey and an HSP service response");
  }

  const fixtureJourney = fixture.journey;
  const fixtureOrigin = normalizeCrs(fixtureJourney.originCrs, "fixture journey origin");
  const fixtureDestination = normalizeCrs(
    fixtureJourney.destinationCrs,
    "fixture journey destination",
  );
  const fixtureDate = normalizeDate(fixtureJourney.travelDate);

  const from = normalizeCrs(options.originCrs ?? fixtureOrigin, "--from");
  const to = normalizeCrs(options.destinationCrs ?? fixtureDestination, "--to");
  const travelDate = normalizeDate(options.travelDate ?? fixtureDate);

  if (from !== fixtureOrigin || to !== fixtureDestination || travelDate !== fixtureDate) {
    throw new Error(
      `fixture is for ${fixtureOrigin} to ${fixtureDestination} on ${fixtureDate}, ` +
        `not ${from} to ${to} on ${travelDate}`,
    );
  }

  const scheduledDeparture = normalizeTime(
    options.scheduledDeparture ?? fixtureJourney.scheduledDeparture,
    "scheduled departure",
  );
  const scheduledArrival = normalizeTime(
    options.scheduledArrival ?? fixtureJourney.scheduledArrival,
    "scheduled arrival",
  );

  const arrival = extractArrivalFromServiceDetails(fixture.service, to);
  const resolvedScheduledArrival = formatHspTime(arrival.scheduledArrival) ?? scheduledArrival;
  const actualArrival = arrival.cancelled ? undefined : formatHspTime(arrival.actualArrival);
  const delayMinutes = arrival.cancelled
    ? 999
    : actualArrival
      ? computeDelayMinutes(normalizeHspTime(resolvedScheduledArrival)!, normalizeHspTime(actualArrival)!)
      : 0;

  const operatorCode =
    fixture.service.serviceAttributesDetails?.toc_code?.toUpperCase() ??
    fixtureJourney.tocCode?.toUpperCase();

  const farePaidPence = options.farePaidPence ?? fixtureJourney.farePaidPence;
  const warnings: string[] = [];

  if (!actualArrival && !arrival.cancelled) {
    warnings.push("No recorded arrival at the destination; delay is reported as 0.");
  }
  if (!operatorCode) {
    warnings.push("No operator code in the fixture; Delay Repay eligibility was not calculated.");
  }
  if (farePaidPence == null) {
    warnings.push("No fare supplied; Delay Repay compensation was not calculated.");
  }

  const toc = operatorCode ? getToc(operatorCode) : undefined;
  if (operatorCode && !toc) {
    warnings.push(`Unknown operator code "${operatorCode}"; eligibility was not calculated.`);
  }

  let eligibility: ClaimCandidateResult | undefined;
  if (toc && farePaidPence != null) {
    const leg: JourneyLegInput = {
      travelDate,
      scheduledDeparture,
      scheduledArrival: resolvedScheduledArrival,
      originCrs: from,
      destinationCrs: to,
      tocCode: toc.code,
      farePaidPence,
    };
    eligibility = evaluateEligibility(leg, delayMinutes, arrival.cancelled);
  }

  return {
    source: "fixture",
    from,
    to,
    travelDate,
    scheduledDeparture,
    scheduledArrival: resolvedScheduledArrival,
    actualArrival,
    delayMinutes,
    cancelled: arrival.cancelled,
    rid: fixture.service.serviceAttributesDetails?.rid,
    operatorCode,
    toc,
    farePaidPence,
    eligibility,
    warnings,
  };
}
