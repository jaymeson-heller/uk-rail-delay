export const RDM_KB_STATIONS_DEFAULT_BASE =
  "https://api1.raildata.org.uk/1010-knowlegebase-stations-xml-feed1_1";

/** TOC codes used to bulk-fetch station lists from Knowledgebase. */
export const KB_STATION_TOC_CODES = [
  "NR",
  "VT",
  "GW",
  "AW",
  "TP",
  "NT",
  "XC",
  "EM",
  "SW",
  "SE",
  "SN",
  "TL",
  "GN",
  "GX",
  "LM",
  "LE",
  "SR",
  "TW",
  "ME",
  "HT",
  "GR",
  "CS",
  "HX",
  "WM",
  "LU",
  "CC",
  "CH",
  "GC",
  "LO",
  "EL",
] as const;

export interface KbStation {
  crs: string;
  name: string;
  lat: number;
  lng: number;
  operator?: string;
}

export interface KbStationsClientConfig {
  apiKey: string;
  baseUrl?: string;
}

function parseStationBlock(xml: string): KbStation | null {
  const crs = xml.match(/<CrsCode>([A-Z]{3})<\/CrsCode>/)?.[1];
  const name = xml.match(/<Name>([^<]+)<\/Name>/)?.[1];
  const latRaw = xml.match(/<Latitude>(-?[\d.]+)<\/Latitude>/)?.[1];
  const lngRaw = xml.match(/<Longitude>(-?[\d.]+)<\/Longitude>/)?.[1];
  const operator = xml.match(/<StationOperator>([^<]+)<\/StationOperator>/)?.[1];

  if (!crs || !name || !latRaw || !lngRaw) return null;

  const lat = parseFloat(latRaw);
  const lng = parseFloat(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return { crs, name, lat, lng, operator };
}

export function parseStationListXml(xml: string): KbStation[] {
  const blocks = xml.split(/<Station[\s>]/).slice(1);
  const byCrs = new Map<string, KbStation>();

  for (const block of blocks) {
    const station = parseStationBlock(`<Station ${block}`);
    if (station) byCrs.set(station.crs, station);
  }

  if (byCrs.size === 0) {
    const single = parseStationBlock(xml);
    if (single) byCrs.set(single.crs, single);
  }

  return [...byCrs.values()];
}

export class KbStationsClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: KbStationsClientConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? RDM_KB_STATIONS_DEFAULT_BASE).replace(/\/$/, "");
  }

  async fetchStation(crs: string): Promise<KbStation | null> {
    const url = `${this.baseUrl}/4.0/station-${crs.toUpperCase()}.xml`;
    const res = await fetch(url, {
      headers: { "x-apikey": this.apiKey, Accept: "application/xml" },
    });
    if (!res.ok) return null;
    const xml = await res.text();
    return parseStationListXml(xml)[0] ?? null;
  }

  async fetchStationsForToc(tocCode: string): Promise<KbStation[]> {
    const url = `${this.baseUrl}/4.0/stations-${tocCode.toUpperCase()}.xml`;
    const res = await fetch(url, {
      headers: { "x-apikey": this.apiKey, Accept: "application/xml" },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseStationListXml(xml);
  }

  async fetchAllStations(tocCodes: readonly string[] = KB_STATION_TOC_CODES): Promise<KbStation[]> {
    const byCrs = new Map<string, KbStation>();

    for (const toc of tocCodes) {
      const stations = await this.fetchStationsForToc(toc);
      for (const station of stations) {
        byCrs.set(station.crs, station);
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    return [...byCrs.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}

export function createKbStationsClientFromEnv(): KbStationsClient | null {
  const apiKey = process.env.RDM_KB_STATIONS_API_KEY;
  if (!apiKey) return null;
  return new KbStationsClient({
    apiKey,
    baseUrl: process.env.RDM_KB_STATIONS_BASE_URL,
  });
}
