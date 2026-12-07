import type {
  DepBoardQuery,
  DepBoardWithDetailsResponse,
  LdbwsClient,
  LdbwsServiceDetailsResponse,
} from "./ldbws";

export interface LdbwsCacheStore {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
}

function depBoardCacheKey(query: DepBoardQuery): string {
  return [
    "ldbws:dep",
    query.crs.toUpperCase(),
    query.filterCrs?.toUpperCase() ?? "",
    query.filterType ?? "to",
    query.numRows ?? "",
    query.timeOffset ?? "",
    query.timeWindow ?? "",
  ].join(":");
}

function serviceDetailsCacheKey(serviceId: string): string {
  return `ldbws:svc:${serviceId}`;
}

export function createCachingLdbwsClient(
  inner: LdbwsClient,
  store: LdbwsCacheStore,
  options?: { ttlSeconds?: number },
): LdbwsClient {
  const ttlSeconds = options?.ttlSeconds ?? 25;
  const originalGetDep = inner.getDepBoardWithDetails.bind(inner);
  const originalGetSvc = inner.getServiceDetails.bind(inner);

  inner.getDepBoardWithDetails = async (query: DepBoardQuery): Promise<DepBoardWithDetailsResponse> => {
    const key = depBoardCacheKey(query);
    const cached = await store.get<DepBoardWithDetailsResponse>(key);
    if (cached) return cached;
    const fresh = await originalGetDep(query);
    await store.set(key, fresh, ttlSeconds);
    return fresh;
  };

  inner.getServiceDetails = async (serviceId: string): Promise<LdbwsServiceDetailsResponse> => {
    const key = serviceDetailsCacheKey(serviceId);
    const cached = await store.get<LdbwsServiceDetailsResponse>(key);
    if (cached) return cached;
    const fresh = await originalGetSvc(serviceId);
    await store.set(key, fresh, ttlSeconds);
    return fresh;
  };

  return inner;
}
