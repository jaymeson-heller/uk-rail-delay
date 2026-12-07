export const RDM_DISRUPTIONS_DEFAULT_BASE =
  "https://api1.raildata.org.uk/1010-disruptions-experience-api-11_1";

export interface DisruptionsClientConfig {
  apiKey: string;
  baseUrl?: string;
}

export interface StationDisruption {
  id: string;
  summary: string;
  description?: string;
  status?: string;
  isAlert?: boolean;
  isPlanned?: boolean;
  startDateTime?: string;
  affectedOperators?: Array<{ tocCode?: string; tocName?: string }>;
  affectedRoutes?: Array<{ routeDetails?: string }>;
}

export interface StationDisruptionsResponse {
  crsCode: string;
  disruptions: StationDisruption[];
}

export class DisruptionsClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: DisruptionsClientConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? RDM_DISRUPTIONS_DEFAULT_BASE).replace(/\/$/, "");
  }

  async getStationIncidents(crsCode: string): Promise<StationDisruptionsResponse> {
    const crs = crsCode.toUpperCase();
    const url = `${this.baseUrl}/stations/disruptions/incidents?crsCode=${encodeURIComponent(crs)}`;

    const res = await fetch(url, {
      headers: { "x-apikey": this.apiKey, Accept: "application/json" },
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Disruptions API failed (${res.status}): ${body}`);
    }

    const data = (await res.json()) as StationDisruptionsResponse[];
    return data[0] ?? { crsCode: crs, disruptions: [] };
  }

  async getActiveIncidents(crsCodes: string[]): Promise<StationDisruption[]> {
    const unique = [...new Set(crsCodes.map((c) => c.toUpperCase()))];
    const results = await Promise.all(unique.map((crs) => this.getStationIncidents(crs)));
    const byId = new Map<string, StationDisruption>();
    for (const station of results) {
      for (const disruption of station.disruptions) {
        if (disruption.status?.toLowerCase() === "active") {
          byId.set(disruption.id, disruption);
        }
      }
    }
    return [...byId.values()];
  }
}

export function createDisruptionsClientFromEnv(): DisruptionsClient | null {
  const apiKey = process.env.RDM_DISRUPTIONS_API_KEY;
  if (!apiKey) return null;
  return new DisruptionsClient({
    apiKey,
    baseUrl: process.env.RDM_DISRUPTIONS_BASE_URL,
  });
}
