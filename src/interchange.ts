/** Minimum connection time when arriving and departing at the same CRS. */
const SAME_STATION_MINUTES = 8;

/** Default minimum when changing between different stations. */
const DEFAULT_CROSS_STATION_MINUTES = 15;

/** Known walk times between nearby stations (minutes, keyed arrival|departure). */
const WALK_MINUTES: Record<string, number> = {
  "LVC|LIV": 12,
  "LIV|LVC": 12,
  "LVC|LPY": 15,
  "LPY|LVC": 15,
  "LIV|LPY": 18,
  "LPY|LIV": 18,
  "LVC|LVJ": 8,
  "LVJ|LVC": 8,
  "LVC|MRF": 8,
  "MRF|LVC": 8,
  "MAN|MCV": 10,
  "MCV|MAN": 10,
  "EUS|KGX": 12,
  "KGX|EUS": 12,
  "MAN|MCO": 8,
  "MCO|MAN": 8,
  "MCV|MCO": 8,
  "MCO|MCV": 8,
};

/** Station clusters where passengers may interchange on foot. */
export const STATION_CLUSTERS: Record<string, readonly string[]> = {
  liverpool: ["LIV", "LVC", "LPY", "LVJ", "MRF"],
  manchester: ["MAN", "MCV", "MCO"],
  london_euston_kings: ["EUS", "KGX"],
};

const CLUSTER_BY_STATION = new Map<string, readonly string[]>();
for (const cluster of Object.values(STATION_CLUSTERS)) {
  for (const crs of cluster) {
    CLUSTER_BY_STATION.set(crs, cluster);
  }
}

export function minConnectionMinutes(arrivalCrs: string, departureCrs: string): number {
  const arrival = arrivalCrs.toUpperCase();
  const departure = departureCrs.toUpperCase();
  if (arrival === departure) return SAME_STATION_MINUTES;
  const key = `${arrival}|${departure}`;
  return WALK_MINUTES[key] ?? DEFAULT_CROSS_STATION_MINUTES;
}

/** Stations a passenger can reach on foot after arriving at `arrivalCrs`. */
export function interchangeDepartureStations(arrivalCrs: string): string[] {
  const arrival = arrivalCrs.toUpperCase();
  const cluster = CLUSTER_BY_STATION.get(arrival);
  if (!cluster) return [arrival];
  return [...new Set(cluster.map((crs) => crs.toUpperCase()))];
}

export function parseHmMinutes(value: string): number {
  const [hh, mm] = value.split(":").map(Number);
  return (hh ?? 0) * 60 + (mm ?? 0);
}

export function minutesBetween(arrivalHm: string, departureHm: string): number {
  const arrival = parseHmMinutes(arrivalHm);
  const departure = parseHmMinutes(departureHm);
  if (departure >= arrival) return departure - arrival;
  return 24 * 60 - arrival + departure;
}
