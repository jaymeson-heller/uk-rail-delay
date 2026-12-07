import { computeDelayMinutes, normalizeHspTime, parseTimeToMinutes } from "./time";
import {
  findDestinationLocation,
  getCoastBranchMetricsSearches,
  isCoastBranchDestination,
  resolveArrivalAtDestination,
} from "./hsp-inference";
import { stationGroupTimingPoints } from "./station-groups";

export const NRDP_HSP_BASE = "https://hsp-prod.rockshore.net/api/v1";
export const RDM_HSP_BASE =
  "https://api1.raildata.org.uk/1010-historical-service-performance-_hsp_v1/api/v1";

export type HspProvider = "nrdp" | "rdm";

export interface HspBasicConfig {
  provider: "nrdp" | "rdm";
  username: string;
  password: string;
  baseUrl?: string;
}

export interface HspApiKeyConfig {
  provider: "rdm";
  apiKey: string;
  baseUrl?: string;
}

export type HspClientConfig = HspBasicConfig | HspApiKeyConfig;

export type HspDays = "WEEKDAY" | "SATURDAY" | "SUNDAY";

const HSP_RETRYABLE_STATUSES = new Set([429, 503]);
const HSP_MAX_ATTEMPTS = 5;

function isRetryableHspStatus(status: number): boolean {
  return HSP_RETRYABLE_STATUSES.has(status);
}

function hspRetryDelayMs(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** attempt);
}

export interface ServiceMetricsParams {
  fromLoc: string;
  toLoc: string;
  fromDate: string;
  toDate?: string;
  fromTime: string;
  toTime: string;
  days?: HspDays | "ALL";
}

export function deriveHspDaysFromDate(travelDate: string): HspDays {
  const [year, month, day] = travelDate.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (weekday === 0) return "SUNDAY";
  if (weekday === 6) return "SATURDAY";
  return "WEEKDAY";
}

export interface ServiceMetricsResponse {
  Services?: Array<{
    rid: string;
    time: string;
  }>;
}

interface RawServiceMetricsItem {
  rid?: string;
  time?: string;
  serviceAttributesMetrics?: {
    rids?: string[];
    gbtt_ptd?: string;
  };
}

function normalizeServiceMetricsResponse(
  provider: HspProvider,
  raw: { Services?: RawServiceMetricsItem[] },
): ServiceMetricsResponse {
  if (provider !== "rdm") {
    return {
      Services: (raw.Services ?? [])
        .filter((service): service is RawServiceMetricsItem & { rid: string } =>
          Boolean(service.rid),
        )
        .map((service) => ({ rid: service.rid, time: service.time ?? "" })),
    };
  }

  const services = raw.Services?.flatMap((service) => {
    if (service.rid) {
      return [{ rid: service.rid, time: service.time ?? "" }];
    }

    const attrs = service.serviceAttributesMetrics;
    if (!attrs?.rids?.length) return [];

    const time = attrs.gbtt_ptd ?? "";
    return attrs.rids.map((rid) => ({ rid, time }));
  });

  return { Services: services };
}

export interface ServiceLocation {
  location: string;
  gbtt_pta?: string;
  gbtt_ptd?: string;
  actual_ta?: string;
  actual_td?: string;
  late_canc_reason?: string;
}

export interface ServiceDetailsResponse {
  serviceAttributesDetails?: {
    rid: string;
    toc_code: string;
    date_of_service: string;
    locations: ServiceLocation[];
  };
}

function defaultBaseUrl(provider: HspProvider): string {
  return provider === "rdm" ? RDM_HSP_BASE : NRDP_HSP_BASE;
}

function resolveHspProvider(value?: string): HspProvider {
  return value?.toLowerCase() === "rdm" ? "rdm" : "nrdp";
}

export function createHspClientFromEnv(env: NodeJS.ProcessEnv = process.env): HspClient | null {
  const provider = resolveHspProvider(env.HSP_PROVIDER);

  if (env.RDM_HSP_API_KEY) {
    return new HspClient({
      provider: "rdm",
      apiKey: env.RDM_HSP_API_KEY,
      baseUrl: env.RDM_HSP_BASE_URL,
    });
  }

  const username = env.NRDP_USERNAME ?? env.HSP_USERNAME ?? env.RDM_USERNAME;
  const password = env.NRDP_PASSWORD ?? env.HSP_PASSWORD ?? env.RDM_PASSWORD;
  if (!username || !password) return null;

  return new HspClient({
    provider,
    username,
    password,
    baseUrl: provider === "rdm" ? env.RDM_HSP_BASE_URL : env.HSP_BASE_URL,
  });
}

export function isHspConfiguredInEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const username = env.NRDP_USERNAME ?? env.HSP_USERNAME ?? env.RDM_USERNAME;
  const password = env.NRDP_PASSWORD ?? env.HSP_PASSWORD ?? env.RDM_PASSWORD;
  return Boolean(env.RDM_HSP_API_KEY || (username && password));
}

export class HspClient {
  private readonly baseUrl: string;
  private readonly authHeaders: Record<string, string>;
  readonly provider: HspProvider;

  constructor(config: HspClientConfig) {
    this.provider = config.provider;
    this.baseUrl = (config.baseUrl ?? defaultBaseUrl(config.provider)).replace(/\/$/, "");

    if ("apiKey" in config) {
      this.authHeaders = { "x-apikey": config.apiKey };
      return;
    }

    const auth = Buffer.from(`${config.username}:${config.password}`).toString("base64");
    this.authHeaders = { Authorization: `Basic ${auth}` };
  }

  private async postJsonWithRetry(
    endpoint: "serviceMetrics" | "serviceDetails",
    body: Record<string, unknown>,
  ): Promise<unknown> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < HSP_MAX_ATTEMPTS; attempt++) {
      const res = await fetch(`${this.baseUrl}/${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...this.authHeaders,
        },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        return res.json();
      }

      const text = await res.text();
      lastError = new Error(`HSP ${endpoint} failed (${this.provider}): ${res.status} ${text}`);
      if (!isRetryableHspStatus(res.status) || attempt === HSP_MAX_ATTEMPTS - 1) {
        throw lastError;
      }

      await new Promise((resolve) => setTimeout(resolve, hspRetryDelayMs(attempt)));
    }

    throw lastError ?? new Error(`HSP ${endpoint} failed (${this.provider})`);
  }

  async serviceMetrics(params: ServiceMetricsParams): Promise<ServiceMetricsResponse> {
    const body = {
      from_loc: params.fromLoc,
      to_loc: params.toLoc,
      from_date: params.fromDate,
      to_date: params.toDate ?? params.fromDate,
      from_time: params.fromTime,
      to_time: params.toTime,
      days:
        params.days ??
        (this.provider === "rdm" ? deriveHspDaysFromDate(params.fromDate) : "ALL"),
    };

    const raw = (await this.postJsonWithRetry("serviceMetrics", body)) as {
      Services?: RawServiceMetricsItem[];
    };
    return normalizeServiceMetricsResponse(this.provider, raw);
  }

  async serviceDetails(rid: string): Promise<ServiceDetailsResponse> {
    return (await this.postJsonWithRetry("serviceDetails", { rid })) as ServiceDetailsResponse;
  }
}

export type DelayLookupMethod =
  | "stored_rid"
  | "direct"
  | "fallback_rid"
  | "coast_branch"
  | "failed";

export interface DelayCheckInput {
  originCrs: string;
  destinationCrs: string;
  travelDate: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  /** Departure time to use for HSP service lookup (e.g. actual connection time). */
  metricsDeparture?: string;
  /** RIDs from earlier legs on the same train (split-save connections). */
  fallbackRids?: string[];
  /** Previously resolved RIDs to try before live metrics search. */
  storedRids?: string[];
}

export { formatHspTime, normalizeHspTime } from "./time";

export function extractArrivalFromServiceDetails(
  details: ServiceDetailsResponse,
  destinationCrs: string,
): {
  actualArrival?: string;
  scheduledArrival?: string;
  cancelled: boolean;
  arrivalInferred?: boolean;
  inferenceBasedOn?: string[];
} {
  const locations = details.serviceAttributesDetails?.locations ?? [];
  const resolved = resolveArrivalAtDestination(locations, destinationCrs);
  return {
    actualArrival: resolved.actualArrival,
    scheduledArrival: resolved.scheduledArrival,
    cancelled: resolved.cancelled,
    arrivalInferred: resolved.arrivalInferred,
    inferenceBasedOn: resolved.inferenceBasedOn,
  };
}

export interface DelayCheckResult {
  rid?: string;
  delayMinutes: number;
  actualArrival?: string;
  scheduledArrival: string;
  cancelled: boolean;
  arrivalInferred?: boolean;
  inferenceBasedOn?: string[];
  lookupMethod?: DelayLookupMethod;
  metricsRequest: ServiceMetricsParams;
  metricsResponse: ServiceMetricsResponse;
  detailsResponse?: ServiceDetailsResponse;
  provider: HspProvider;
}

const STORED_RID_TOLERANCE_MINUTES = 3;
const SERVICE_MATCH_TOLERANCE_MINUTES = 12;

export function clockDeltaMinutes(left: string, right: string): number | undefined {
  const a = normalizeHspTime(left);
  const b = normalizeHspTime(right);
  if (!a || !b) return undefined;
  const diff = Math.abs(parseTimeToMinutes(a) - parseTimeToMinutes(b));
  return Math.min(diff, 24 * 60 - diff);
}

function originCallTime(details: ServiceDetailsResponse, originCrs: string): string | undefined {
  const locations = details.serviceAttributesDetails?.locations ?? [];
  const origin = locations.find((location) => location.location === originCrs);
  if (!origin) return undefined;
  return normalizeHspTime(origin.gbtt_ptd || origin.gbtt_pta || origin.actual_td || origin.actual_ta);
}

const BOOKED_ARRIVAL_TOLERANCE_MINUTES = 20;

function matchesBookedDeparture(
  details: ServiceDetailsResponse,
  input: DelayCheckInput,
  toleranceMinutes: number,
): boolean {
  const call = originCallTime(details, input.originCrs);
  if (!call) return false;
  const delta = clockDeltaMinutes(call, input.scheduledDeparture);
  return delta !== undefined && delta <= toleranceMinutes;
}

function matchesBookedArrival(details: ServiceDetailsResponse, input: DelayCheckInput): boolean {
  const bookedArrival = normalizeHspTime(input.scheduledArrival);
  const bookedDeparture = normalizeHspTime(input.scheduledDeparture);
  if (!bookedArrival || !bookedDeparture || bookedArrival === bookedDeparture) return true;
  const locations = details.serviceAttributesDetails?.locations ?? [];
  const dest = findDestinationLocation(locations, input.destinationCrs);
  const publicArrival = normalizeHspTime(dest?.gbtt_pta || dest?.gbtt_ptd);
  if (!publicArrival) return true;
  const delta = clockDeltaMinutes(publicArrival, bookedArrival);
  return delta !== undefined && delta <= BOOKED_ARRIVAL_TOLERANCE_MINUTES;
}

function matchesBookedService(
  details: ServiceDetailsResponse,
  input: DelayCheckInput,
  toleranceMinutes: number,
): boolean {
  return matchesBookedDeparture(details, input, toleranceMinutes) && matchesBookedArrival(details, input);
}

function searchDeparture(input: DelayCheckInput): string {
  const booked = input.scheduledDeparture;
  const override = input.metricsDeparture;
  if (!override) return booked;
  const delta = clockDeltaMinutes(override, booked);
  if (delta !== undefined && delta <= 90) return override;
  return booked;
}

function timeWindow(departure: string, paddingMinutes = 30): { fromTime: string; toTime: string } {
  const dep = departure.replace(":", "").padStart(4, "0");
  const h = parseInt(dep.slice(0, 2), 10);
  const m = parseInt(dep.slice(2, 4), 10);
  const fromMin = Math.max(0, h * 60 + m - paddingMinutes);
  const toMin = Math.min(24 * 60 - 1, h * 60 + m + paddingMinutes);
  const fmt = (mins: number) => {
    const hh = Math.floor(mins / 60).toString().padStart(2, "0");
    const mm = (mins % 60).toString().padStart(2, "0");
    return hh + mm;
  };
  return { fromTime: fmt(fromMin), toTime: fmt(toMin) };
}

function buildDelayResult(
  input: DelayCheckInput,
  rid: string,
  detailsResponse: ServiceDetailsResponse,
  metricsRequest: ServiceMetricsParams,
  metricsResponse: ServiceMetricsResponse,
  provider: HspProvider,
  lookupMethod?: DelayLookupMethod,
): DelayCheckResult {
  const arrival = extractArrivalFromServiceDetails(detailsResponse, input.destinationCrs);
  const scheduledArrival =
    arrival.scheduledArrival ?? normalizeHspTime(input.scheduledArrival) ?? input.scheduledArrival;

  const delayMinutes =
    arrival.actualArrival && scheduledArrival
      ? computeDelayMinutes(scheduledArrival, arrival.actualArrival)
      : arrival.cancelled
        ? 999
        : 0;

  return {
    rid,
    delayMinutes,
    actualArrival: arrival.actualArrival,
    scheduledArrival,
    cancelled: arrival.cancelled,
    arrivalInferred: arrival.arrivalInferred,
    inferenceBasedOn: arrival.inferenceBasedOn,
    lookupMethod,
    metricsRequest,
    metricsResponse,
    detailsResponse,
    provider,
  };
}

function destinationIsServed(
  detailsResponse: ServiceDetailsResponse,
  destinationCrs: string,
): boolean {
  const locations = detailsResponse.serviceAttributesDetails?.locations ?? [];
  return Boolean(findDestinationLocation(locations, destinationCrs));
}

function scoreCoastBranchService(
  detailsResponse: ServiceDetailsResponse,
  destinationCrs: string,
  scheduledArrival: string,
): number | undefined {
  const locations = detailsResponse.serviceAttributesDetails?.locations ?? [];
  const dest = findDestinationLocation(locations, destinationCrs);
  const destSched = normalizeHspTime(dest?.gbtt_pta || dest?.gbtt_ptd);
  const targetSched = normalizeHspTime(scheduledArrival);
  if (!dest || !destSched || !targetSched) return undefined;
  return Math.abs(parseTimeToMinutes(destSched) - parseTimeToMinutes(targetSched));
}

async function findCoastBranchService(
  client: HspClient,
  input: DelayCheckInput,
): Promise<
  | {
      rid: string;
      detailsResponse: ServiceDetailsResponse;
      metricsRequest: ServiceMetricsParams;
      metricsResponse: ServiceMetricsResponse;
    }
  | undefined
> {
  if (!isCoastBranchDestination(input.destinationCrs)) return undefined;

  const days = deriveHspDaysFromDate(input.travelDate);
  const searches = getCoastBranchMetricsSearches(input.travelDate, input.scheduledArrival, days);

  let best:
    | {
        rid: string;
        detailsResponse: ServiceDetailsResponse;
        metricsRequest: ServiceMetricsParams;
        metricsResponse: ServiceMetricsResponse;
        score: number;
      }
    | undefined;

  for (const metricsRequest of searches) {
    const metricsResponse = await client.serviceMetrics(metricsRequest);
    for (const service of metricsResponse.Services ?? []) {
      const detailsResponse = await client.serviceDetails(service.rid);
      if (!destinationIsServed(detailsResponse, input.destinationCrs)) continue;

      const score = scoreCoastBranchService(
        detailsResponse,
        input.destinationCrs,
        input.scheduledArrival,
      );
      if (score === undefined) continue;
      if (!best || score < best.score) {
        best = { rid: service.rid, detailsResponse, metricsRequest, metricsResponse, score };
      }
    }
  }

  if (!best) return undefined;
  return {
    rid: best.rid,
    detailsResponse: best.detailsResponse,
    metricsRequest: best.metricsRequest,
    metricsResponse: best.metricsResponse,
  };
}

async function searchMatchingService(
  client: HspClient,
  input: DelayCheckInput,
  window: { fromTime: string; toTime: string },
): Promise<DelayCheckResult | undefined> {
  const metricsRequest: ServiceMetricsParams = {
    fromLoc: input.originCrs,
    toLoc: input.destinationCrs,
    fromDate: input.travelDate,
    toDate: input.travelDate,
    fromTime: window.fromTime,
    toTime: window.toTime,
    days: deriveHspDaysFromDate(input.travelDate),
  };
  const metricsResponse = await client.serviceMetrics(metricsRequest);
  let best: { delta: number; result: DelayCheckResult } | undefined;

  for (const service of metricsResponse.Services ?? []) {
    const detailsResponse = await client.serviceDetails(service.rid);
    if (!destinationIsServed(detailsResponse, input.destinationCrs)) continue;
    if (!matchesBookedService(detailsResponse, input, SERVICE_MATCH_TOLERANCE_MINUTES)) continue;
    const call = originCallTime(detailsResponse, input.originCrs);
    const delta = call ? clockDeltaMinutes(call, input.scheduledDeparture) : undefined;
    if (delta === undefined) continue;
    const result = buildDelayResult(
      input,
      service.rid,
      detailsResponse,
      metricsRequest,
      metricsResponse,
      client.provider,
      "direct",
    );
    if (!result.actualArrival && !result.cancelled) continue;
    if (!best || delta < best.delta) best = { delta, result };
  }

  return best?.result;
}

const MAX_GROUP_LOOKUPS = 8;

/** A zone or station-group code is not a timing point, so search the stations inside it. */
async function searchZoneTimingPoint(
  client: HspClient,
  input: DelayCheckInput,
  departure: string,
): Promise<DelayCheckResult | undefined> {
  const origins = stationGroupTimingPoints(input.originCrs);
  const destinations = stationGroupTimingPoints(input.destinationCrs);
  if (origins.length === 0 && destinations.length === 0) return undefined;

  const originChoices = origins.length > 0 ? origins : [input.originCrs];
  const destinationChoices = destinations.length > 0 ? destinations : [input.destinationCrs];
  let attempts = 0;

  for (const originCrs of originChoices) {
    for (const destinationCrs of destinationChoices) {
      if (originCrs === input.originCrs && destinationCrs === input.destinationCrs) continue;
      if (attempts >= MAX_GROUP_LOOKUPS) return undefined;
      attempts += 1;
      const zoned = { ...input, originCrs, destinationCrs };
      const matched =
        (await searchMatchingService(client, zoned, timeWindow(departure))) ??
        (await searchMatchingService(client, zoned, timeWindow(departure, 120)));
      if (matched) return matched;
    }
  }

  return undefined;
}

export async function checkJourneyDelay(client: HspClient, input: DelayCheckInput): Promise<DelayCheckResult> {
  const departure = searchDeparture(input);
  const emptyMetricsRequest: ServiceMetricsParams = {
    fromLoc: input.originCrs,
    toLoc: input.destinationCrs,
    fromDate: input.travelDate,
    toDate: input.travelDate,
    fromTime: "0000",
    toTime: "2359",
    days: deriveHspDaysFromDate(input.travelDate),
  };
  const emptyMetricsResponse: ServiceMetricsResponse = { Services: [] };

  const storedRids = [...new Set(input.storedRids ?? [])];
  for (const rid of storedRids) {
    const detailsResponse = await client.serviceDetails(rid);
    if (!destinationIsServed(detailsResponse, input.destinationCrs)) continue;
    if (!matchesBookedService(detailsResponse, input, STORED_RID_TOLERANCE_MINUTES)) continue;
    const result = buildDelayResult(
      input,
      rid,
      detailsResponse,
      emptyMetricsRequest,
      emptyMetricsResponse,
      client.provider,
      "stored_rid",
    );
    if (result.actualArrival || result.cancelled) return result;
  }

  const matched =
    (await searchMatchingService(client, input, timeWindow(departure))) ??
    (await searchMatchingService(client, input, timeWindow(departure, 120)));
  if (matched) return matched;

  const zoneMatch = await searchZoneTimingPoint(client, input, departure);
  if (zoneMatch) return zoneMatch;

  const metricsRequest = emptyMetricsRequest;
  const metricsResponse = emptyMetricsResponse;

  const fallbackRids = [...new Set(input.fallbackRids ?? [])];
  for (const rid of fallbackRids) {
    const detailsResponse = await client.serviceDetails(rid);
    if (!destinationIsServed(detailsResponse, input.destinationCrs)) continue;
    if (!matchesBookedService(detailsResponse, input, SERVICE_MATCH_TOLERANCE_MINUTES)) continue;
    const result = buildDelayResult(
      input,
      rid,
      detailsResponse,
      metricsRequest,
      metricsResponse,
      client.provider,
      "fallback_rid",
    );
    if (result.actualArrival || result.cancelled) return result;
  }

  const coastBranch = await findCoastBranchService(client, input);
  if (coastBranch) {
    return buildDelayResult(
      input,
      coastBranch.rid,
      coastBranch.detailsResponse,
      coastBranch.metricsRequest,
      coastBranch.metricsResponse,
      client.provider,
      "coast_branch",
    );
  }

  return {
    delayMinutes: 0,
    scheduledArrival: input.scheduledArrival,
    cancelled: false,
    lookupMethod: "failed",
    metricsRequest,
    metricsResponse,
    provider: client.provider,
  };
}
