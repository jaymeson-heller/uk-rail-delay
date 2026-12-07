import { statsFromDelaySamples, type DelaySampleStats } from "./eligibility";
import { getToc, resolveTocCode, type DelayScheme } from "./toc-registry";
import { deriveHspDaysFromDate, type HspClient, type HspDays } from "./hsp";
import {
  fetchHspDelaySamplesForDates,
  historicalDatesForSlot,
  mergeDelaySamples,
  type HspDelaySample,
} from "./hsp-samples";

export interface HistoricalProfileInput {
  originCrs: string;
  destinationCrs: string;
  travelDate: string;
  scheduledDeparture: string;
  operatorCode?: string;
  weeksBack?: number;
  /** Cap live HSP fetches during this request. 0 = in-process cache only. */
  maxLiveFetchDates?: number;
}

export interface HistoricalDelayProfile extends DelaySampleStats {
  dayType: string;
  dayOfWeek: string;
  tocCode?: string;
  scheme?: DelayScheme;
  minDelayMinutes: number;
  sampleSource: "cache" | "live" | "blended";
  cachedSampleCount: number;
}

const profileCache = new Map<string, { expiresAt: number; profile: HistoricalDelayProfile }>();
const sampleCache = new Map<string, HspDelaySample[]>();
const MEMORY_TTL_MS = 30 * 60 * 1000;
const MIN_CACHED_SAMPLES = 6;

function dayOfWeekLabel(travelDate: string): string {
  const [y, m, d] = travelDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    weekday: "long",
    timeZone: "UTC",
  });
}

function memoryKey(input: HistoricalProfileInput): string {
  return [
    input.originCrs,
    input.destinationCrs,
    input.travelDate,
    input.scheduledDeparture,
    input.operatorCode ?? "",
    input.weeksBack ?? 12,
  ].join("|");
}

function slotKey(
  originCrs: string,
  destinationCrs: string,
  scheduledDeparture: string,
  dayType: HspDays,
): string {
  return [
    originCrs.toUpperCase(),
    destinationCrs.toUpperCase(),
    scheduledDeparture.replace(":", "").padStart(4, "0"),
    dayType,
  ].join("|");
}

function samplesToStats(
  samples: HspDelaySample[],
  scheme: HistoricalDelayProfile["scheme"],
  minDelayMinutes: number,
  dayType: HspDays,
  travelDate: string,
  tocCode?: string,
  sampleSource: HistoricalDelayProfile["sampleSource"] = "cache",
  cachedSampleCount = samples.length,
): HistoricalDelayProfile {
  const stats = statsFromDelaySamples(
    scheme ?? "DR15",
    minDelayMinutes,
    samples.map((s) => ({ delayMinutes: s.delayMinutes, cancelled: s.cancelled })),
  );

  return {
    ...stats,
    dayType,
    dayOfWeek: dayOfWeekLabel(travelDate),
    tocCode,
    scheme: scheme ?? "DR15",
    minDelayMinutes,
    sampleSource,
    cachedSampleCount,
  };
}

export async function buildHistoricalDelayProfile(
  client: HspClient,
  input: HistoricalProfileInput,
): Promise<HistoricalDelayProfile> {
  const memKey = memoryKey(input);
  const mem = profileCache.get(memKey);
  if (mem && mem.expiresAt > Date.now()) return mem.profile;

  const weeksBack = input.weeksBack ?? 12;
  const dayType = deriveHspDaysFromDate(input.travelDate);

  const tocCode = input.operatorCode ? resolveTocCode(input.operatorCode) : undefined;
  const toc = tocCode ? getToc(tocCode) : undefined;
  const scheme = toc?.scheme ?? "DR15";
  const minDelayMinutes = toc?.minDelayMinutes ?? 15;

  const targetDates = historicalDatesForSlot({
    dayType,
    weeksBack,
    referenceDate: input.travelDate,
  });
  const targetSet = new Set(targetDates);
  const key = slotKey(input.originCrs, input.destinationCrs, input.scheduledDeparture, dayType);

  const cached = (sampleCache.get(key) ?? []).filter((sample) =>
    targetSet.has(sample.travelDate),
  );
  const have = new Set(cached.map((sample) => sample.travelDate));
  const need = targetDates.filter((date) => !have.has(date));

  const maxLiveFetchDates = input.maxLiveFetchDates;
  const canFetchLive = maxLiveFetchDates === undefined || maxLiveFetchDates > 0;
  const datesToFetch = canFetchLive
    ? maxLiveFetchDates === undefined
      ? need
      : need.slice(0, maxLiveFetchDates)
    : [];

  const fetched =
    datesToFetch.length > 0
      ? await fetchHspDelaySamplesForDates(client, {
          originCrs: input.originCrs,
          destinationCrs: input.destinationCrs,
          scheduledDeparture: input.scheduledDeparture,
          dayType,
          travelDates: datesToFetch,
        })
      : [];

  const merged = mergeDelaySamples(cached, fetched);
  if (fetched.length > 0) sampleCache.set(key, merged);

  const samples = merged.filter((sample) => targetSet.has(sample.travelDate));
  const sampleSource: HistoricalDelayProfile["sampleSource"] =
    fetched.length === 0 ? "cache" : cached.length > 0 ? "blended" : "live";

  const profile = samplesToStats(
    samples,
    scheme,
    minDelayMinutes,
    dayType,
    input.travelDate,
    tocCode,
    samples.length >= MIN_CACHED_SAMPLES ? sampleSource : "live",
    cached.length,
  );

  profileCache.set(memKey, { expiresAt: Date.now() + MEMORY_TTL_MS, profile });
  return profile;
}

/** Clear the in-process profile and sample caches. */
export function resetHistoricalProfileCache(): void {
  profileCache.clear();
  sampleCache.clear();
}
