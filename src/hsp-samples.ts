import { computeDelayMinutes } from "./time";
import { deriveHspDaysFromDate, type HspClient, type HspDays, type ServiceMetricsParams } from "./hsp";

export interface HspDelaySample {
  travelDate: string;
  rid: string;
  delayMinutes: number;
  cancelled: boolean;
  fetchedAt: string;
}

export interface FetchSlotSamplesInput {
  originCrs: string;
  destinationCrs: string;
  scheduledDeparture: string;
  dayType: HspDays;
  /** ISO dates to fetch (typically past same day-type dates). */
  travelDates: string[];
  delayBetweenCallsMs?: number;
}

function formatHspTime(hhmm: string): string {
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

async function withRateLimitRetry<T>(fn: () => Promise<T>, maxAttempts = 6): Promise<T> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if ((!msg.includes("429") && !msg.includes("503")) || attempt === maxAttempts - 1) throw error;
      const waitMs = 3000 * 2 ** attempt;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  throw new Error("withRateLimitRetry: exhausted attempts");
}

async function sampleFromService(
  client: HspClient,
  rid: string,
  destinationCrs: string,
  travelDate: string,
): Promise<HspDelaySample | null> {
  const details = await withRateLimitRetry(() => client.serviceDetails(rid));
  const locations = details.serviceAttributesDetails?.locations ?? [];
  const dest = locations.find((loc) => loc.location === destinationCrs.toUpperCase());
  if (!dest) return null;

  if (dest.late_canc_reason) {
    return {
      travelDate,
      rid,
      delayMinutes: 120,
      cancelled: true,
      fetchedAt: new Date().toISOString(),
    };
  }

  const scheduled = dest.gbtt_pta ?? dest.gbtt_ptd;
  const actual = dest.actual_ta ?? dest.actual_td;
  if (!scheduled || !actual) {
    return {
      travelDate,
      rid,
      delayMinutes: 0,
      cancelled: false,
      fetchedAt: new Date().toISOString(),
    };
  }

  return {
    travelDate,
    rid,
    delayMinutes: computeDelayMinutes(scheduled, actual),
    cancelled: false,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchHspDelaySamplesForDates(
  client: HspClient,
  input: FetchSlotSamplesInput,
): Promise<HspDelaySample[]> {
  const window = timeWindowAround(input.scheduledDeparture);
  const targetDep = formatHspTime(input.scheduledDeparture);
  const delayMs = input.delayBetweenCallsMs ?? 500;
  const samples: HspDelaySample[] = [];

  for (const travelDate of input.travelDates) {
    const metricsRequest: ServiceMetricsParams = {
      fromLoc: input.originCrs.toUpperCase(),
      toLoc: input.destinationCrs.toUpperCase(),
      fromDate: travelDate,
      toDate: travelDate,
      fromTime: window.fromTime,
      toTime: window.toTime,
      days: input.dayType,
    };

    const metrics = await withRateLimitRetry(() => client.serviceMetrics(metricsRequest));
    await new Promise((resolve) => setTimeout(resolve, delayMs));

    const services = metrics.Services ?? [];
    const match =
      services.find((s) => formatHspTime(s.time) === targetDep) ?? services[0];
    if (!match?.rid) continue;

    const sample = await sampleFromService(
      client,
      match.rid,
      input.destinationCrs,
      travelDate,
    );
    if (sample) samples.push(sample);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  return samples;
}

/** UTC day of week: 0=Sunday .. 6=Saturday. */
export function utcDayOfWeek(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const WEEKDAY_UTCS = [1, 2, 3, 4, 5] as const;

function isoFromUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function recentDateForUtcDayOfWeek(targetDow: number, referenceDate: string, lagDays: number): string {
  const [y, m, d] = referenceDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - lagDays);
  while (date.getUTCDay() !== targetDow) {
    date.setUTCDate(date.getUTCDate() - 1);
  }
  return isoFromUtcDate(date);
}

/** One recent sample date per calendar weekday (Mon-Fri for WEEKDAY). */
export function sampleDatesForDayType(
  dayType: HspDays,
  options?: { referenceDate?: string; lagDays?: number },
): string[] {
  const lagDays = options?.lagDays ?? 2;
  const ref = options?.referenceDate ?? new Date().toISOString().slice(0, 10);

  if (dayType === "WEEKDAY") {
    return WEEKDAY_UTCS.map((dow) => recentDateForUtcDayOfWeek(dow, ref, lagDays));
  }
  if (dayType === "SATURDAY") {
    return [recentDateForUtcDayOfWeek(6, ref, lagDays)];
  }
  return [recentDateForUtcDayOfWeek(0, ref, lagDays)];
}

/** Past ISO dates for full slot coverage (all Mon-Fri for WEEKDAY; all weeks for Sat/Sun). */
export function historicalDatesForFullCoverage(options: {
  dayType: HspDays;
  weeksBack?: number;
  referenceDate?: string;
  lagDays?: number;
}): string[] {
  const weeksBack = options.weeksBack ?? 12;
  const lagDays = options.lagDays ?? 2;
  const ref = options.referenceDate ?? new Date().toISOString().slice(0, 10);

  if (options.dayType === "WEEKDAY") {
    const dates = new Set<string>();
    for (const dow of WEEKDAY_UTCS) {
      const anchor = recentDateForUtcDayOfWeek(dow, ref, lagDays);
      const [y, m, d] = anchor.split("-").map(Number);
      const anchorDate = new Date(Date.UTC(y, m - 1, d));

      for (let week = 0; week < weeksBack; week++) {
        const date = new Date(anchorDate);
        date.setUTCDate(date.getUTCDate() - week * 7);
        const iso = isoFromUtcDate(date);
        if (deriveHspDaysFromDate(iso) === "WEEKDAY") {
          dates.add(iso);
        }
      }
    }
    return [...dates].sort();
  }

  const targetDow = options.dayType === "SATURDAY" ? 6 : 0;
  const anchor = recentDateForUtcDayOfWeek(targetDow, ref, lagDays);
  const [y, m, d] = anchor.split("-").map(Number);
  const anchorDate = new Date(Date.UTC(y, m - 1, d));

  const dates: string[] = [];
  for (let week = 0; week < weeksBack; week++) {
    const date = new Date(anchorDate);
    date.setUTCDate(date.getUTCDate() - week * 7);
    const iso = isoFromUtcDate(date);
    if (deriveHspDaysFromDate(iso) === options.dayType) {
      dates.push(iso);
    }
  }

  return dates;
}

export function expectedSampleCountForDayType(dayType: HspDays, weeksBack = 12): number {
  return dayType === "WEEKDAY" ? weeksBack * 5 : weeksBack;
}

/** @deprecated Use historicalDatesForFullCoverage */
export function historicalDatesForAllWeekdays(options: {
  dayType: HspDays;
  weeksBack?: number;
  referenceDate?: string;
  lagDays?: number;
}): string[] {
  return historicalDatesForFullCoverage(options);
}

function historicalDatesForSlotSameDow(options: {
  dayType: HspDays;
  weeksBack?: number;
  referenceDate?: string;
  lagDays?: number;
}): string[] {
  const weeksBack = options.weeksBack ?? 12;
  const lagDays = options.lagDays ?? 2;
  const ref = options.referenceDate ?? new Date().toISOString().slice(0, 10);
  const anchor = recentDateForUtcDayOfWeek(utcDayOfWeek(ref), ref, lagDays);
  const [y, m, d] = anchor.split("-").map(Number);
  const anchorDate = new Date(Date.UTC(y, m - 1, d));

  const dates: string[] = [];
  for (let week = 1; week <= weeksBack; week++) {
    const date = new Date(anchorDate);
    date.setUTCDate(date.getUTCDate() - (week - 1) * 7);
    const iso = isoFromUtcDate(date);
    if (deriveHspDaysFromDate(iso) === options.dayType) {
      dates.push(iso);
    }
  }

  return dates;
}

/** Past ISO dates matching day type, excluding too-recent dates HSP may not have settled. */
export function historicalDatesForSlot(options: {
  dayType: HspDays;
  weeksBack?: number;
  referenceDate?: string;
  lagDays?: number;
  /** When true, fetch full coverage (all Mon-Fri for WEEKDAY; all weeks for Sat/Sun). */
  allWeekdays?: boolean;
  fullCoverage?: boolean;
}): string[] {
  if (options.fullCoverage || options.allWeekdays) {
    return historicalDatesForFullCoverage(options);
  }
  return historicalDatesForSlotSameDow(options);
}

export function mergeDelaySamples(
  existing: HspDelaySample[],
  incoming: HspDelaySample[],
): HspDelaySample[] {
  const byKey = new Map<string, HspDelaySample>();
  for (const sample of [...existing, ...incoming]) {
    byKey.set(`${sample.travelDate}|${sample.rid}`, sample);
  }
  return [...byKey.values()].sort((a, b) => a.travelDate.localeCompare(b.travelDate));
}
