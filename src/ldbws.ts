export const RDM_LDBWS_DEFAULT_BASE =
  "https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120";

export interface LdbwsClientConfig {
  apiKey: string;
  baseUrl?: string;
}

export interface DepBoardQuery {
  crs: string;
  filterCrs?: string;
  filterType?: "to" | "from";
  numRows?: number;
  timeOffset?: number;
  timeWindow?: number;
}

export interface LdbwsLocation {
  locationName?: string;
  crs?: string;
}

export interface LdbwsCallingPoint {
  locationName?: string;
  crs?: string;
  st?: string;
  at?: string;
  et?: string;
  platform?: string;
  isCancelled?: boolean;
}

export interface LdbwsService {
  serviceID?: string;
  std?: string;
  etd?: string;
  sta?: string;
  eta?: string;
  platform?: string;
  operator?: string;
  operatorCode?: string;
  isCancelled?: boolean;
  destination?: LdbwsLocation[] | { location?: LdbwsLocation[] };
  origin?: LdbwsLocation[] | { location?: LdbwsLocation[] };
  previousCallingPoints?: Array<{ callingPoint?: LdbwsCallingPoint | LdbwsCallingPoint[] }>;
  subsequentCallingPoints?: Array<{ callingPoint?: LdbwsCallingPoint | LdbwsCallingPoint[] }>;
}

export interface LdbwsServiceDetailsResponse {
  generatedAt?: string;
  serviceType?: string;
  locationName?: string;
  crs?: string;
  platform?: string;
  std?: string;
  etd?: string;
  sta?: string;
  eta?: string;
  operator?: string;
  operatorCode?: string;
  isCancelled?: boolean;
  previousCallingPoints?: Array<{ callingPoint?: LdbwsCallingPoint | LdbwsCallingPoint[] }>;
  subsequentCallingPoints?: Array<{ callingPoint?: LdbwsCallingPoint | LdbwsCallingPoint[] }>;
}

export interface DepBoardWithDetailsResponse {
  generatedAt?: string;
  locationName?: string;
  crs?: string;
  filterLocationName?: string;
  filtercrs?: string;
  platformAvailable?: boolean;
  trainServices?: LdbwsService[] | { service?: LdbwsService[] };
}

function extractServices(board: DepBoardWithDetailsResponse): LdbwsService[] {
  const trainServices = board.trainServices;
  if (!trainServices) return [];
  if (Array.isArray(trainServices)) return trainServices;
  return trainServices.service ?? [];
}

function extractLocations(
  value: LdbwsService["destination"],
): LdbwsLocation[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return value.location ?? [];
}

export interface JourneyCandidate {
  serviceId: string;
  originCrs: string;
  originName?: string;
  destinationCrs: string;
  destinationName?: string;
  scheduledDeparture: string;
  estimatedDeparture?: string;
  scheduledArrival?: string;
  estimatedArrival?: string;
  platform?: string;
  operator?: string;
  operatorCode?: string;
  cancelled: boolean;
}

export class LdbwsClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: LdbwsClientConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? RDM_LDBWS_DEFAULT_BASE).replace(/\/$/, "");
  }

  async getDepBoardWithDetails(query: DepBoardQuery): Promise<DepBoardWithDetailsResponse> {
    const crs = query.crs.toUpperCase();
    const params = new URLSearchParams();
    if (query.numRows != null) params.set("numRows", String(query.numRows));
    if (query.filterCrs) {
      params.set("filterCrs", query.filterCrs.toUpperCase());
      params.set("filterType", query.filterType ?? "to");
    }
    if (query.timeOffset != null) params.set("timeOffset", String(query.timeOffset));
    if (query.timeWindow != null) params.set("timeWindow", String(query.timeWindow));

    const qs = params.toString();
    const url = `${this.baseUrl}/GetDepBoardWithDetails/${crs}${qs ? `?${qs}` : ""}`;

    const res = await fetch(url, {
      headers: { "x-apikey": this.apiKey, Accept: "application/json" },
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`LDBWS GetDepBoardWithDetails failed (${res.status}): ${body}`);
    }

    return res.json() as Promise<DepBoardWithDetailsResponse>;
  }

  async findDirectServices(query: DepBoardQuery): Promise<JourneyCandidate[]> {
    const board = await this.getDepBoardWithDetails({
      timeWindow: 120,
      ...query,
    });
    const services = extractServices(board);
    const originCrs = query.crs.toUpperCase();
    const filterCrs = query.filterCrs?.toUpperCase();

    return services
      .map((service) => toJourneyCandidate(service, originCrs, filterCrs, board.locationName))
      .filter((candidate): candidate is JourneyCandidate => candidate != null);
  }

  /**
   * Discover destination CRS codes served from a station by sweeping today's live board.
   */
  async discoverDestinationsFromStation(
    crs: string,
    options?: {
      numRows?: number;
      timeWindow?: number;
      timeOffsets?: number[];
      delayBetweenCallsMs?: number;
    },
  ): Promise<string[]> {
    const hub = crs.toUpperCase();
    const numRows = options?.numRows ?? 15;
    const timeWindow = options?.timeWindow ?? 120;
    const offsets =
      options?.timeOffsets ??
      Array.from({ length: 13 }, (_, index) => index * 120 - 60);
    const delayMs = options?.delayBetweenCallsMs ?? 250;
    const seen = new Set<string>();

    for (const timeOffset of offsets) {
      const board = await this.getDepBoardWithDetails({
        crs: hub,
        numRows,
        timeOffset,
        timeWindow,
      });
      for (const service of extractServices(board)) {
        for (const dest of extractLocations(service.destination)) {
          const code = dest.crs?.toUpperCase();
          if (code && /^[A-Z]{3}$/.test(code)) seen.add(code);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    return [...seen].sort();
  }

  async getServiceDetails(serviceId: string): Promise<LdbwsServiceDetailsResponse> {
    const url = `${this.baseUrl}/GetServiceDetails/${encodeURIComponent(serviceId)}`;
    const res = await fetch(url, {
      headers: { "x-apikey": this.apiKey, Accept: "application/json" },
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`LDBWS GetServiceDetails failed (${res.status}): ${body}`);
    }

    return res.json() as Promise<LdbwsServiceDetailsResponse>;
  }
}

function toJourneyCandidate(
  service: LdbwsService,
  originCrs: string,
  filterCrs: string | undefined,
  originName?: string,
): JourneyCandidate | null {
  if (!service.serviceID || !service.std) return null;

  const dest = extractLocations(service.destination)[0];
  const destinationCrs = dest?.crs ?? filterCrs;
  if (!destinationCrs) return null;

  const arrival = findArrivalAtDestination(service, destinationCrs);

  return {
    serviceId: service.serviceID,
    originCrs,
    originName,
    destinationCrs,
    destinationName: dest?.locationName,
    scheduledDeparture: service.std,
    estimatedDeparture: normalizeEtd(service.etd),
    scheduledArrival: arrival.scheduled,
    estimatedArrival: arrival.estimated,
    platform: service.platform,
    operator: service.operator,
    operatorCode: service.operatorCode,
    cancelled: Boolean(service.isCancelled || service.etd === "Cancelled"),
  };
}

function normalizeArrivalEstimate(value?: string): string | undefined {
  if (!value || value === "On time" || value === "Cancelled" || value === "Delayed") return undefined;
  return value;
}

function findArrivalAtDestination(
  service: LdbwsService,
  destinationCrs: string,
): { scheduled?: string; estimated?: string } {
  const destCode = destinationCrs.toUpperCase();

  if (service.sta) {
    return {
      scheduled: service.sta,
      estimated: normalizeArrivalEstimate(service.eta),
    };
  }

  for (const point of flattenAllCallingPointGroups(service.subsequentCallingPoints)) {
    if (point.crs?.toUpperCase() !== destCode) continue;
    return {
      scheduled: point.st,
      estimated: normalizeArrivalEstimate(point.et ?? point.at),
    };
  }

  return {};
}

function normalizeEtd(etd?: string): string | undefined {
  if (!etd || etd === "On time" || etd === "Cancelled") return undefined;
  return etd;
}

/** Flatten the first "through" calling point list from LDBWS nested groups. */
export function flattenCallingPointGroup(
  groups?: Array<{ callingPoint?: LdbwsCallingPoint | LdbwsCallingPoint[] }>,
): LdbwsCallingPoint[] {
  if (!groups?.length) return [];
  const first = groups[0]?.callingPoint;
  if (!first) return [];
  return Array.isArray(first) ? first : [first];
}

/** Flatten all calling point lists from every LDBWS nested group. */
export function flattenAllCallingPointGroups(
  groups?: Array<{ callingPoint?: LdbwsCallingPoint | LdbwsCallingPoint[] }>,
): LdbwsCallingPoint[] {
  if (!groups?.length) return [];
  return groups.flatMap((group) => {
    const raw = group.callingPoint;
    return Array.isArray(raw) ? raw : raw ? [raw] : [];
  });
}

export function createLdbwsClientFromEnv(env: NodeJS.ProcessEnv = process.env): LdbwsClient | null {
  const apiKey = env.LDBWS_API_KEY ?? env.RDM_LDBWS_API_KEY;
  if (!apiKey) return null;
  return new LdbwsClient({
    apiKey,
    baseUrl: env.LDBWS_BASE_URL ?? env.RDM_LDBWS_BASE_URL,
  });
}

export function isLdbwsConfiguredInEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.LDBWS_API_KEY ?? env.RDM_LDBWS_API_KEY);
}
