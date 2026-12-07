import {
  flattenAllCallingPointGroups,
  type LdbwsCallingPoint,
  type LdbwsClient,
  type LdbwsService,
  type LdbwsServiceDetailsResponse,
} from "./ldbws";

export interface FetchLiveJourneyOptions {
  originName?: string;
}

export interface LiveJourneyQuery {
  originCrs: string;
  destinationCrs: string;
  travelDate: string;
  scheduledDeparture: string;
  scheduledArrival?: string;
  originName?: string;
  destinationName?: string;
}

export interface LiveJourneySegment {
  index: number;
  legId?: string;
  originCrs: string;
  destinationCrs: string;
  originName?: string;
  destinationName?: string;
  scheduledDeparture: string;
  scheduledArrival?: string;
}

export interface LiveCallingPoint {
  crs: string;
  name: string;
  scheduledTime?: string;
  estimatedTime?: string;
  actualTime?: string;
  delayMinutes?: number;
  platform?: string;
  isCancelled?: boolean;
  progress: "past" | "current" | "upcoming";
  segmentIndex?: number;
  isConnection?: boolean;
}

export interface LiveJourneyStatus {
  serviceId?: string;
  state: "not_today" | "not_found" | "not_started" | "in_progress" | "arrived" | "cancelled";
  platform?: string;
  boardedPlatform?: string;
  operator?: string;
  operatorCode?: string;
  headline: string;
  delayMinutes: number;
  originDelayMinutes: number;
  callingPoints: LiveCallingPoint[];
  segments: LiveJourneySegment[];
  activeSegmentIndex: number;
  betweenStations?: { from: string; to: string };
  nextStop?: string;
  nextStopEta?: string;
  nextStopDelayMinutes?: number;
  scheduledDeparture?: string;
  estimatedDeparture?: string;
  scheduledArrival?: string;
  estimatedArrival?: string;
  generatedAt?: string;
}

function normalizeHm(value?: string | null): string | undefined {
  if (!value || value === "On time" || value === "Cancelled") return undefined;
  const trimmed = value.trim();
  if (/^\d{1,2}:\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}:${trimmed.slice(2)}`;
  }
  return trimmed;
}

function parseHmMinutes(value: string): number {
  const normalized = normalizeHm(value) ?? value;
  const [h, m] = normalized.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function delayBetween(scheduled?: string, estimated?: string): number | undefined {
  const s = scheduled ? normalizeHm(scheduled) : undefined;
  const e = estimated ? normalizeHm(estimated) : undefined;
  if (!s || !e) return undefined;

  let diff = parseHmMinutes(e) - parseHmMinutes(s);
  if (diff < -12 * 60) diff += 24 * 60;
  return diff > 0 ? diff : 0;
}

function addMinutesHm(value: string, minutes: number): string {
  const total = ((parseHmMinutes(value) + minutes) % (24 * 60) + 24 * 60) % (24 * 60);
  const hh = Math.floor(total / 60)
    .toString()
    .padStart(2, "0");
  const mm = (total % 60).toString().padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Carry a known delay forward to stops that have no live estimate yet. */
export function propagateRunningDelay(points: LiveCallingPoint[], originDelayMinutes: number): void {
  if (originDelayMinutes <= 0) return;

  for (const point of points) {
    if (point.progress === "past" || point.actualTime || point.estimatedTime) continue;
    if (!point.scheduledTime) continue;
    point.estimatedTime = addMinutesHm(point.scheduledTime, originDelayMinutes);
    point.delayMinutes = originDelayMinutes;
  }
}

export interface NextStopDetails {
  name?: string;
  scheduledTime?: string;
  estimatedTime?: string;
  delayMinutes: number;
}

export function resolveNextStopDetails(points: LiveCallingPoint[]): NextStopDetails {
  const currentIdx = points.findIndex((point) => point.progress === "current");
  const nextIdx =
    currentIdx >= 0 ? currentIdx + 1 : points.findIndex((point) => point.progress === "upcoming");

  if (nextIdx < 0 || nextIdx >= points.length) {
    return { delayMinutes: 0 };
  }

  const next = points[nextIdx]!;
  const eta = next.estimatedTime ?? next.actualTime ?? next.scheduledTime;
  const delay = delayBetween(next.scheduledTime, eta) ?? next.delayMinutes ?? 0;

  return {
    name: next.name,
    scheduledTime: next.scheduledTime,
    estimatedTime: eta,
    delayMinutes: delay,
  };
}

function isToday(isoDate: string): boolean {
  return isoDate === new Date().toISOString().slice(0, 10);
}

function minutesUntilDeparture(scheduledDeparture: string): number {
  const target = normalizeHm(scheduledDeparture);
  if (!target) return 0;
  const now = new Date();
  const departure = new Date();
  const [h, m] = target.split(":").map(Number);
  departure.setHours(h ?? 0, m ?? 0, 0, 0);
  return Math.floor((departure.getTime() - now.getTime()) / 60000);
}

function clampOffset(minutes: number): number {
  return Math.max(-119, Math.min(119, minutes));
}

function normalizeEtd(etd?: string): string | undefined {
  if (!etd || etd === "On time" || etd === "Cancelled") return undefined;
  return normalizeHm(etd);
}

function displayEstimatedTime(point: LdbwsCallingPoint): string | undefined {
  const raw = point.et ?? point.at;
  if (!raw || raw === "Cancelled") return normalizeHm(point.st);
  if (raw === "On time") return normalizeHm(point.st);
  return normalizeHm(raw);
}

function pointFromLdbws(point: LdbwsCallingPoint, segmentIndex?: number): LiveCallingPoint {
  const estimated = displayEstimatedTime(point);
  return {
    crs: point.crs?.toUpperCase() ?? "",
    name: point.locationName ?? point.crs?.toUpperCase() ?? "",
    scheduledTime: normalizeHm(point.st),
    estimatedTime: estimated,
    actualTime: point.at ? normalizeHm(point.at) : undefined,
    delayMinutes: delayBetween(point.st, estimated),
    platform: point.platform,
    isCancelled: point.isCancelled,
    progress: "upcoming",
    segmentIndex,
  };
}

function matchService(
  services: Array<{
    serviceId: string;
    scheduledDeparture: string;
    destinationCrs: string;
    cancelled: boolean;
    raw: LdbwsService;
  }>,
  query: LiveJourneyQuery,
): (typeof services)[number] | undefined {
  const targetDep = normalizeHm(query.scheduledDeparture);
  const dest = query.destinationCrs.toUpperCase();

  const exact = services.find(
    (s) =>
      s.destinationCrs.toUpperCase() === dest &&
      normalizeHm(s.scheduledDeparture) === targetDep,
  );
  if (exact) return exact;

  if (!targetDep) return services.find((s) => s.destinationCrs.toUpperCase() === dest);

  const targetMins = parseHmMinutes(targetDep);
  return services
    .filter((s) => s.destinationCrs.toUpperCase() === dest)
    .sort(
      (a, b) =>
        Math.abs(parseHmMinutes(a.scheduledDeparture) - targetMins) -
        Math.abs(parseHmMinutes(b.scheduledDeparture) - targetMins),
    )[0];
}

function buildCallingPointsFromDetails(
  details: LdbwsServiceDetailsResponse,
  boardService: LdbwsService,
  query: LiveJourneyQuery,
  originName: string | undefined,
  segmentIndex: number,
): LiveCallingPoint[] {
  const destinationCrs = query.destinationCrs.toUpperCase();
  const previous = flattenAllCallingPointGroups(details.previousCallingPoints);
  const subsequent = flattenAllCallingPointGroups(details.subsequentCallingPoints);

  const points: LiveCallingPoint[] = [];

  for (const point of previous) {
    if (!point.crs) continue;
    points.push(pointFromLdbws(point, segmentIndex));
  }

  const originCrs = query.originCrs.toUpperCase();
  const hasOrigin = points.some((p) => p.crs === originCrs);
  if (!hasOrigin) {
    points.push({
      crs: originCrs,
      name: originName ?? details.locationName ?? originCrs,
      scheduledTime: normalizeHm(details.std ?? boardService.std),
      estimatedTime: normalizeEtd(details.etd ?? boardService.etd) ?? normalizeHm(details.std ?? boardService.std),
      actualTime:
        details.etd && details.etd !== "On time" && details.etd !== "Cancelled"
          ? normalizeHm(details.etd)
          : undefined,
      delayMinutes: delayBetween(details.std ?? boardService.std, normalizeEtd(details.etd ?? boardService.etd)),
      platform: details.platform ?? boardService.platform,
      isCancelled: details.etd === "Cancelled" || details.isCancelled,
      progress: "upcoming",
      segmentIndex,
    });
  }

  for (const point of subsequent) {
    if (!point.crs) continue;
    if (points.some((p) => p.crs === point.crs?.toUpperCase())) continue;
    points.push(pointFromLdbws(point, segmentIndex));
    if (point.crs.toUpperCase() === destinationCrs) break;
  }

  if (!points.some((p) => p.crs === destinationCrs)) {
    const lastSub = subsequent.find((p) => p.crs?.toUpperCase() === destinationCrs);
    if (lastSub) {
      points.push(pointFromLdbws(lastSub, segmentIndex));
    }
  }

  alignDestinationArrival(points, destinationCrs, query.scheduledArrival);
  return ensureMinimumRoute(points, query, originName);
}

function buildCallingPointsFallback(
  service: LdbwsService,
  query: LiveJourneyQuery,
  originName: string | undefined,
  segmentIndex: number,
): LiveCallingPoint[] {
  const points: LiveCallingPoint[] = [
    {
      crs: query.originCrs.toUpperCase(),
      name: originName ?? query.originCrs.toUpperCase(),
      scheduledTime: normalizeHm(service.std),
      estimatedTime: normalizeEtd(service.etd) ?? normalizeHm(service.std),
      actualTime:
        service.etd && service.etd !== "On time" && service.etd !== "Cancelled"
          ? normalizeHm(service.etd)
          : undefined,
      delayMinutes: delayBetween(service.std, normalizeEtd(service.etd) ?? service.etd),
      platform: service.platform,
      isCancelled: service.etd === "Cancelled" || service.isCancelled,
      progress: "upcoming",
      segmentIndex,
    },
  ];

  const subsequent = flattenAllCallingPointGroups(service.subsequentCallingPoints);
  for (const point of subsequent) {
    if (!point.crs) continue;
    points.push(pointFromLdbws(point, segmentIndex));
    if (point.crs.toUpperCase() === query.destinationCrs.toUpperCase()) break;
  }

  return points;
}

function markProgress(
  points: LiveCallingPoint[],
  nowMinutes: number,
  scheduledArrival?: string,
): LiveCallingPoint[] {
  const arrivalMins = scheduledArrival ? parseHmMinutes(scheduledArrival) : undefined;
  let lastPastIndex = -1;

  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    const isDestination = i === points.length - 1;
    const compareTime = point.actualTime ?? point.estimatedTime ?? point.scheduledTime;
    if (!compareTime) continue;

    if (
      isDestination &&
      !point.actualTime &&
      arrivalMins != null &&
      nowMinutes < arrivalMins - 3
    ) {
      point.progress = "upcoming";
      continue;
    }

    if (parseHmMinutes(compareTime) <= nowMinutes) {
      point.progress = "past";
      lastPastIndex = i;
    } else {
      point.progress = "upcoming";
    }
  }

  if (lastPastIndex >= 0 && lastPastIndex < points.length - 1) {
    points[lastPastIndex]!.progress = "current";
  } else if (lastPastIndex < 0 && points.length > 0) {
    const first = points[0]!;
    const dep = first.scheduledTime ? parseHmMinutes(first.scheduledTime) : undefined;
    if (dep != null && nowMinutes >= dep - 10) {
      first.progress = "current";
    }
  } else if (lastPastIndex === points.length - 1) {
    const last = points[lastPastIndex]!;
    const destArrivalMins =
      arrivalMins ?? (last.scheduledTime ? parseHmMinutes(last.scheduledTime) : undefined);

    if (points.length === 1) {
      points[0]!.progress = "current";
    } else if (destArrivalMins != null && nowMinutes < destArrivalMins - 3 && !last.actualTime) {
      last.progress = "upcoming";
      if (lastPastIndex > 0) points[lastPastIndex - 1]!.progress = "current";
    } else {
      points[lastPastIndex]!.progress = "past";
    }
  }

  return points;
}

function findBetweenStations(points: LiveCallingPoint[]): { from: string; to: string } | undefined {
  const currentIdx = points.findIndex((p) => p.progress === "current");
  if (currentIdx < 0) return undefined;
  const from = points[currentIdx]?.name;
  const to = points[currentIdx + 1]?.name;
  if (!from || !to) return undefined;
  return { from, to };
}

function findNextStop(points: LiveCallingPoint[]): string | undefined {
  const upcoming = points.find((p) => p.progress === "upcoming");
  return upcoming?.name;
}

function hasArrivedAtDestination(
  points: LiveCallingPoint[],
  nowMinutes: number,
  scheduledArrival?: string,
): boolean {
  const last = points[points.length - 1];
  if (!last || points.length < 2) return false;

  if (last.actualTime) {
    return parseHmMinutes(last.actualTime) <= nowMinutes;
  }

  const arrMins = scheduledArrival
    ? parseHmMinutes(scheduledArrival)
    : last.scheduledTime
      ? parseHmMinutes(last.scheduledTime)
      : undefined;

  if (arrMins == null) return false;
  return nowMinutes >= arrMins + 3;
}

function journeyState(
  points: LiveCallingPoint[],
  cancelled: boolean,
  scheduledArrival?: string,
): LiveJourneyStatus["state"] {
  if (cancelled) return "cancelled";
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return "not_found";

  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  const dep = first.scheduledTime ? parseHmMinutes(first.scheduledTime) : undefined;

  if (dep != null && nowMinutes < dep - 20 && first.progress === "upcoming") return "not_started";
  if (hasArrivedAtDestination(points, nowMinutes, scheduledArrival)) return "arrived";
  return "in_progress";
}

function buildHeadline(state: LiveJourneyStatus["state"], delayMinutes: number, cancelled: boolean): string {
  if (cancelled || state === "cancelled") return "CANCELLED";
  if (state === "not_started") return delayMinutes > 0 ? `DELAYED - ${delayMinutes} MINS` : "ON TIME";
  if (state === "arrived") return delayMinutes > 0 ? `ARRIVED ${delayMinutes} MINS LATE` : "ARRIVED ON TIME";
  if (delayMinutes > 0) return `DELAYED - ${delayMinutes} MINS`;
  return "ON TIME";
}

function resolveActiveSegmentIndex(segments: LiveJourneySegment[]): number {
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i]!;
    const dep = parseHmMinutes(seg.scheduledDeparture);
    if (nowMinutes >= dep - 15) return i;
  }
  return 0;
}

function placeholderSegmentPoints(segment: LiveJourneySegment, progress: "past" | "upcoming"): LiveCallingPoint[] {
  return [
    {
      crs: segment.originCrs,
      name: segment.originName ?? segment.originCrs,
      scheduledTime: segment.scheduledDeparture,
      progress,
      segmentIndex: segment.index,
    },
    {
      crs: segment.destinationCrs,
      name: segment.destinationName ?? segment.destinationCrs,
      scheduledTime: segment.scheduledArrival,
      progress,
      segmentIndex: segment.index,
      isConnection: true,
    },
  ];
}

function buildSearchOffsets(scheduledDeparture: string): number[] {
  const primary = clampOffset(minutesUntilDeparture(scheduledDeparture));
  const offsets = new Set<number>([primary]);
  for (const delta of [-120, -90, -60, -45, -30, -15, 15, 30, 45, 60, 90, 120]) {
    offsets.add(clampOffset(primary + delta));
  }
  return [...offsets].sort((a, b) => Math.abs(a - primary) - Math.abs(b - primary));
}

function extractBoardServices(board: { trainServices?: LdbwsService[] | { service?: LdbwsService[] } }): LdbwsService[] {
  const trainServices = board.trainServices;
  if (!trainServices) return [];
  if (Array.isArray(trainServices)) return trainServices;
  return trainServices.service ?? [];
}

function serviceDestinationCrs(service: LdbwsService, fallback: string): string {
  const dest = (Array.isArray(service.destination)
    ? service.destination
    : service.destination?.location ?? [])[0];
  return (dest?.crs ?? fallback).toUpperCase();
}

function countSubsequentPoints(service: LdbwsService): number {
  return flattenAllCallingPointGroups(service.subsequentCallingPoints).length;
}

function ensureMinimumRoute(
  points: LiveCallingPoint[],
  query: LiveJourneyQuery,
  originName?: string,
): LiveCallingPoint[] {
  const originCrs = query.originCrs.toUpperCase();
  const destCrs = query.destinationCrs.toUpperCase();
  if (points.some((point) => point.crs === destCrs)) return points;

  const origin =
    points.find((point) => point.crs === originCrs) ??
    ({
      crs: originCrs,
      name: originName ?? query.originName ?? originCrs,
      scheduledTime: normalizeHm(query.scheduledDeparture),
      progress: "upcoming",
    } satisfies LiveCallingPoint);

  const route = points.filter((point) => point.crs !== originCrs);
  const destination: LiveCallingPoint = {
    crs: destCrs,
    name: query.destinationName ?? destCrs,
    scheduledTime: normalizeHm(query.scheduledArrival),
    progress: "upcoming",
  };

  return [origin, ...route, destination];
}

function departureMinutesDiff(a: string, b: string): number {
  return Math.abs(parseHmMinutes(a) - parseHmMinutes(b));
}

function findDonorService(
  services: LdbwsService[],
  destinationCrs: string,
  scheduledDeparture: string,
): LdbwsService | undefined {
  const dest = destinationCrs.toUpperCase();
  const targetDep = normalizeHm(scheduledDeparture);
  const candidates = services.filter((service) => {
    if (!service.std || !service.serviceID) return false;
    if (serviceDestinationCrs(service, dest) !== dest) return false;
    return countSubsequentPoints(service) > 0;
  });
  if (candidates.length === 0) return undefined;

  if (targetDep) {
    const exact = candidates.find((service) => normalizeHm(service.std) === targetDep);
    if (exact) return exact;

    return candidates.sort(
      (a, b) =>
        departureMinutesDiff(a.std!, targetDep) - departureMinutesDiff(b.std!, targetDep) ||
        countSubsequentPoints(b) - countSubsequentPoints(a),
    )[0];
  }

  return candidates.sort((a, b) => countSubsequentPoints(b) - countSubsequentPoints(a))[0];
}

function alignDestinationArrival(
  points: LiveCallingPoint[],
  destinationCrs: string,
  scheduledArrival?: string,
): void {
  if (!scheduledArrival) return;
  const dest = points.find((p) => p.crs === destinationCrs.toUpperCase());
  if (!dest?.scheduledTime) return;

  if (departureMinutesDiff(dest.scheduledTime, scheduledArrival) > 15) {
    dest.scheduledTime = normalizeHm(scheduledArrival);
    if (dest.estimatedTime && departureMinutesDiff(dest.estimatedTime, scheduledArrival) > 15) {
      dest.estimatedTime = undefined;
    }
  }
}

function resolveHeadlineDelay(
  state: LiveJourneyStatus["state"],
  originDelayMinutes: number,
  destination: LiveCallingPoint | undefined,
): number {
  if (state === "arrived") return destination?.delayMinutes ?? originDelayMinutes;
  return Math.max(originDelayMinutes, destination?.delayMinutes ?? 0);
}

function overlayOriginStop(
  points: LiveCallingPoint[],
  service: LdbwsService,
  query: LiveJourneyQuery,
  originName: string | undefined,
  segmentIndex: number,
): void {
  const originCrs = query.originCrs.toUpperCase();
  const index = points.findIndex((p) => p.crs === originCrs);
  const originStop: LiveCallingPoint = {
    crs: originCrs,
    name: originName ?? originCrs,
    scheduledTime: normalizeHm(service.std),
    estimatedTime: normalizeEtd(service.etd) ?? normalizeHm(service.std),
    actualTime:
      service.etd && service.etd !== "On time" && service.etd !== "Cancelled"
        ? normalizeHm(service.etd)
        : undefined,
    delayMinutes: delayBetween(service.std, normalizeEtd(service.etd) ?? service.etd),
    platform: service.platform,
    isCancelled: service.etd === "Cancelled" || service.isCancelled,
    progress: "upcoming",
    segmentIndex,
  };
  if (index >= 0) {
    points[index] = { ...points[index]!, ...originStop };
  } else {
    points.unshift(originStop);
  }
}

async function enrichUpcomingPlatforms(
  client: LdbwsClient,
  points: LiveCallingPoint[],
  serviceId: string,
  destinationCrs: string,
): Promise<void> {
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  const candidates = points.filter((p) => !p.platform && p.scheduledTime).slice(0, 8);

  for (const point of candidates) {
    const minsUntil = parseHmMinutes(point.scheduledTime!) - nowMinutes;
    if (minsUntil > 60 || minsUntil < -20) continue;

    try {
      const board = await client.getDepBoardWithDetails({
        crs: point.crs,
        filterCrs: destinationCrs.toUpperCase(),
        filterType: "to",
        numRows: 20,
        timeOffset: clampOffset(minsUntil),
        timeWindow: 120,
      });
      const match = extractBoardServices(board).find((s) => s.serviceID === serviceId);
      if (match?.platform) point.platform = match.platform;
    } catch {
      // platform enrichment is best-effort
    }
  }
}

function buildCallingPointsForService(
  service: LdbwsService,
  boardServices: LdbwsService[],
  query: LiveJourneyQuery,
  originName: string | undefined,
  segmentIndex: number,
): LiveCallingPoint[] {
  let points = buildCallingPointsFallback(service, query, originName, segmentIndex);
  if (points.length < 3) {
    const donor = findDonorService(boardServices, query.destinationCrs, query.scheduledDeparture);
    const donorDeparture = donor?.std;
    const canBorrow =
      donor &&
      donor.serviceID !== service.serviceID &&
      donorDeparture &&
      service.std &&
      departureMinutesDiff(donorDeparture, service.std) <= 3;
    if (canBorrow) {
      points = buildCallingPointsFallback(donor, query, originName, segmentIndex);
      overlayOriginStop(points, service, query, originName, segmentIndex);
    }
  }
  alignDestinationArrival(points, query.destinationCrs, query.scheduledArrival);
  return ensureMinimumRoute(points, query, originName);
}

/** Re-apply a cached full route when LDBWS only returns a sparse board row for a departed train. */
export function mergeWithCachedCallingPoints(
  cached: LiveCallingPoint[],
  fresh: LiveCallingPoint[],
): LiveCallingPoint[] {
  if (fresh.length >= 3) return fresh;
  if (cached.length < 3) return fresh.length > 0 ? fresh : cached;

  const freshByCrs = new Map(fresh.map((point) => [point.crs, point]));
  const merged = cached.map((point) => {
    const update = freshByCrs.get(point.crs);
    if (!update) return { ...point };
    return {
      ...point,
      scheduledTime: update.scheduledTime ?? point.scheduledTime,
      estimatedTime: update.estimatedTime ?? point.estimatedTime,
      actualTime: update.actualTime ?? point.actualTime,
      delayMinutes: update.delayMinutes ?? point.delayMinutes,
      platform: update.platform ?? point.platform,
      isCancelled: update.isCancelled ?? point.isCancelled,
    };
  });

  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  return markProgress(merged, nowMinutes);
}

function mapBoardServices(boardServices: LdbwsService[], query: LiveJourneyQuery) {
  return boardServices
    .filter((service) => service.serviceID && service.std)
    .map((service) => ({
      serviceId: service.serviceID!,
      scheduledDeparture: service.std!,
      destinationCrs: serviceDestinationCrs(service, query.destinationCrs),
      cancelled: Boolean(service.isCancelled || service.etd === "Cancelled"),
      raw: service,
    }));
}

async function fetchSegmentLive(
  client: LdbwsClient,
  query: LiveJourneyQuery,
  segmentIndex: number,
  originName?: string,
): Promise<{
  callingPoints: LiveCallingPoint[];
  serviceId?: string;
  platform?: string;
  operator?: string;
  operatorCode?: string;
  cancelled: boolean;
  generatedAt?: string;
}> {
  const offsets = buildSearchOffsets(query.scheduledDeparture);
  let bestMatch: ReturnType<typeof mapBoardServices>[number] | undefined;
  let bestPoints: LiveCallingPoint[] = [];
  let bestBoard: { locationName?: string; generatedAt?: string } | undefined;
  let bestDetails: LdbwsServiceDetailsResponse | undefined;

  const targetDeparture = normalizeHm(query.scheduledDeparture);

  for (const offset of offsets) {
    const board = await client.getDepBoardWithDetails({
      crs: query.originCrs.toUpperCase(),
      filterCrs: query.destinationCrs.toUpperCase(),
      filterType: "to",
      numRows: 15,
      timeOffset: offset,
      timeWindow: 120,
    });

    const boardServices = extractBoardServices(board);
    const mapped = mapBoardServices(boardServices, query);
    const match = matchService(mapped, query);
    if (!match) continue;

    let callingPoints: LiveCallingPoint[];
    let details: LdbwsServiceDetailsResponse | undefined;

    try {
      details = await client.getServiceDetails(match.serviceId);
      callingPoints = buildCallingPointsFromDetails(
        details,
        match.raw,
        query,
        originName ?? board.locationName,
        segmentIndex,
      );
      alignDestinationArrival(callingPoints, query.destinationCrs, query.scheduledArrival);
    } catch {
      callingPoints = buildCallingPointsForService(
        match.raw,
        boardServices,
        query,
        originName ?? board.locationName,
        segmentIndex,
      );
    }

    if (callingPoints.length === 0) {
      callingPoints = buildCallingPointsForService(
        match.raw,
        boardServices,
        query,
        originName ?? board.locationName,
        segmentIndex,
      );
    }

    callingPoints = ensureMinimumRoute(callingPoints, query, originName ?? board.locationName);
    const exactDeparture = normalizeHm(match.scheduledDeparture) === targetDeparture;
    const departureDistance = targetDeparture
      ? departureMinutesDiff(match.scheduledDeparture, targetDeparture)
      : 999;
    const score = departureDistance * 1000 - callingPoints.length - (exactDeparture ? 10_000 : 0);
    const bestScore = bestMatch
      ? (normalizeHm(bestMatch.scheduledDeparture) === targetDeparture ? -10_000 : 0) +
        (targetDeparture ? departureMinutesDiff(bestMatch.scheduledDeparture, targetDeparture) * 1000 : 999_000) -
        bestPoints.length
      : Number.POSITIVE_INFINITY;

    if (score < bestScore) {
      bestPoints = callingPoints;
      bestMatch = match;
      bestBoard = board;
      bestDetails = details;
    }

    if (exactDeparture && callingPoints.length >= 3) break;
  }

  if (!bestMatch) {
    return { callingPoints: [], cancelled: false };
  }

  if (bestPoints.length < 2) {
    bestPoints = ensureMinimumRoute(bestPoints, query, originName);
  }

  await enrichUpcomingPlatforms(client, bestPoints, bestMatch.serviceId, query.destinationCrs);

  return {
    callingPoints: bestPoints,
    serviceId: bestMatch.serviceId,
    platform: bestDetails?.platform ?? bestMatch.raw.platform,
    operator: bestDetails?.operator ?? bestMatch.raw.operator,
    operatorCode: bestDetails?.operatorCode ?? bestMatch.raw.operatorCode,
    cancelled: Boolean(
      bestMatch.cancelled || bestMatch.raw.isCancelled || bestMatch.raw.etd === "Cancelled",
    ),
    generatedAt: bestDetails?.generatedAt ?? bestBoard?.generatedAt,
  };
}

export async function fetchLiveJourneyStatus(
  client: LdbwsClient,
  query: LiveJourneyQuery,
  options?: string | FetchLiveJourneyOptions,
): Promise<LiveJourneyStatus> {
  const resolved =
    typeof options === "string" ? { originName: options } : (options ?? {});

  const result = await fetchLiveJourneyForBooking(client, {
    travelDate: query.travelDate,
    segments: [
      {
        index: 0,
        originCrs: query.originCrs,
        destinationCrs: query.destinationCrs,
        originName: resolved.originName ?? query.originName,
        destinationName: query.destinationName,
        scheduledDeparture: query.scheduledDeparture,
        scheduledArrival: query.scheduledArrival,
      },
    ],
  });
  return result;
}

export async function fetchLiveJourneyForBooking(
  client: LdbwsClient,
  input: {
    travelDate: string;
    segments: LiveJourneySegment[];
  },
): Promise<LiveJourneyStatus> {
  const segments = input.segments;
  const activeSegmentIndex = resolveActiveSegmentIndex(segments);

  if (!isToday(input.travelDate)) {
    return {
      state: "not_today",
      headline: "Live tracking available on travel day only",
      delayMinutes: 0,
      originDelayMinutes: 0,
      callingPoints: [],
      segments,
      activeSegmentIndex,
    };
  }

  const allPoints: LiveCallingPoint[] = [];
  let liveMeta: Awaited<ReturnType<typeof fetchSegmentLive>> | undefined;
  let serviceId: string | undefined;
  let platform: string | undefined;
  let boardedPlatform: string | undefined;
  let operator: string | undefined;
  let operatorCode: string | undefined;
  let cancelled = false;
  let generatedAt: string | undefined;

  for (const segment of segments) {
    if (segment.index < activeSegmentIndex) {
      allPoints.push(...placeholderSegmentPoints(segment, "past"));
      continue;
    }

    if (segment.index > activeSegmentIndex) {
      allPoints.push(...placeholderSegmentPoints(segment, "upcoming"));
      continue;
    }

    const segQuery: LiveJourneyQuery = {
      originCrs: segment.originCrs,
      destinationCrs: segment.destinationCrs,
      travelDate: input.travelDate,
      scheduledDeparture: segment.scheduledDeparture,
      scheduledArrival: segment.scheduledArrival,
      originName: segment.originName,
      destinationName: segment.destinationName,
    };

    liveMeta = await fetchSegmentLive(
      client,
      segQuery,
      segment.index,
      segment.originName,
    );
    if (liveMeta.callingPoints.length === 0) {
      return {
        state: "not_found",
        headline: "Service not on live board",
        delayMinutes: 0,
        originDelayMinutes: 0,
        callingPoints: [],
        segments,
        activeSegmentIndex,
      };
    }

    if (segment.index > 0 && allPoints.length > 0) {
      const last = allPoints[allPoints.length - 1];
      if (last) last.isConnection = true;
    }

    allPoints.push(...liveMeta.callingPoints);
    serviceId = liveMeta.serviceId;
    platform = liveMeta.platform;
    operator = liveMeta.operator;
    operatorCode = liveMeta.operatorCode;
    cancelled = liveMeta.cancelled;
    generatedAt = liveMeta.generatedAt;
  }

  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  const lastSegment = segments[segments.length - 1];
  markProgress(allPoints, nowMinutes, lastSegment?.scheduledArrival);

  const activeSegment = segments[activeSegmentIndex];
  const originPoint = allPoints.find((p) => p.crs === activeSegment?.originCrs.toUpperCase());
  const originDelayMinutes = originPoint?.delayMinutes ?? 0;
  propagateRunningDelay(allPoints, originDelayMinutes);
  markProgress(allPoints, nowMinutes, lastSegment?.scheduledArrival);

  const destination = allPoints[allPoints.length - 1];
  const state = journeyState(allPoints, cancelled, lastSegment?.scheduledArrival);
  const nextStopDetails = resolveNextStopDetails(allPoints);
  const runningDelay =
    state === "arrived"
      ? resolveHeadlineDelay(state, originDelayMinutes, destination)
      : nextStopDetails.delayMinutes > 0
        ? nextStopDetails.delayMinutes
        : originDelayMinutes;

  if (originPoint?.progress === "past" && platform) {
    boardedPlatform = platform;
  }

  const scheduledArrival = lastSegment?.scheduledArrival ?? destination?.scheduledTime;
  const estimatedArrival =
    destination?.estimatedTime ?? destination?.actualTime ?? scheduledArrival;

  return {
    serviceId,
    state,
    platform: state === "not_started" || originPoint?.progress !== "past" ? platform : undefined,
    boardedPlatform,
    operator,
    operatorCode,
    headline: buildHeadline(state, runningDelay, cancelled),
    delayMinutes: runningDelay,
    originDelayMinutes,
    callingPoints: allPoints,
    segments,
    activeSegmentIndex,
    betweenStations: findBetweenStations(allPoints),
    nextStop: nextStopDetails.name ?? findNextStop(allPoints),
    nextStopEta: nextStopDetails.estimatedTime,
    nextStopDelayMinutes: nextStopDetails.delayMinutes,
    scheduledDeparture: activeSegment?.scheduledDeparture,
    estimatedDeparture: originPoint?.estimatedTime ?? originPoint?.actualTime,
    scheduledArrival,
    estimatedArrival,
    generatedAt,
  };
}
