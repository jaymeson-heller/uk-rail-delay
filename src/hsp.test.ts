import { describe, it, expect, vi, afterEach } from "vitest";
import {
  HspClient,
  createHspClientFromEnv,
  deriveHspDaysFromDate,
  checkJourneyDelay,
  extractArrivalFromServiceDetails,
} from "./hsp";
import { formatHspTime } from "./time";

describe("deriveHspDaysFromDate", () => {
  it("returns WEEKDAY for Monday through Friday", () => {
    expect(deriveHspDaysFromDate("2026-07-17")).toBe("WEEKDAY"); // Friday
    expect(deriveHspDaysFromDate("2026-07-20")).toBe("WEEKDAY"); // Monday
  });

  it("returns SATURDAY for Saturday", () => {
    expect(deriveHspDaysFromDate("2026-07-18")).toBe("SATURDAY");
  });

  it("returns SUNDAY for Sunday", () => {
    expect(deriveHspDaysFromDate("2026-07-19")).toBe("SUNDAY");
  });
});

describe("HspClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.RDM_HSP_API_KEY;
    delete process.env.HSP_USERNAME;
    delete process.env.HSP_PASSWORD;
    delete process.env.HSP_PROVIDER;
  });

  it("uses x-apikey for RDM API key auth", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ Services: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-consumer-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    await client.serviceMetrics({
      fromLoc: "MAN",
      toLoc: "SHR",
      fromDate: "2026-07-17",
      fromTime: "0800",
      toTime: "0900",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api1.raildata.org.uk/example/api/v1/serviceMetrics",
      expect.objectContaining({
        headers: expect.objectContaining({
          "x-apikey": "test-consumer-key",
        }),
        body: JSON.stringify({
          from_loc: "MAN",
          to_loc: "SHR",
          from_date: "2026-07-17",
          to_date: "2026-07-17",
          from_time: "0800",
          to_time: "0900",
          days: "WEEKDAY",
        }),
      }),
    );
  });

  it("normalizes RDM serviceMetrics response shape", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        Services: [
          {
            serviceAttributesMetrics: {
              gbtt_ptd: "0830",
              rids: ["202607177138870"],
            },
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-consumer-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    const response = await client.serviceMetrics({
      fromLoc: "MAN",
      toLoc: "SHR",
      fromDate: "2026-07-17",
      fromTime: "0800",
      toTime: "0900",
    });

    expect(response.Services).toEqual([{ rid: "202607177138870", time: "0830" }]);
  });

  it("defaults to ALL days for NRDP when days omitted", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ Services: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "nrdp",
      username: "alice@example.com",
      password: "secret",
    });

    await client.serviceMetrics({
      fromLoc: "MAN",
      toLoc: "SHR",
      fromDate: "2026-07-18",
      fromTime: "0800",
      toTime: "0900",
    });

    const body = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string);
    expect(body.days).toBe("ALL");
  });

  it("uses basic auth for NRDP credentials", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ Services: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "nrdp",
      username: "alice@example.com",
      password: "secret",
    });

    await client.serviceMetrics({
      fromLoc: "MAN",
      toLoc: "SHR",
      fromDate: "2026-07-17",
      fromTime: "0800",
      toTime: "0900",
    });

    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("alice@example.com:secret").toString("base64")}`);
  });

  it("prefers RDM API key when creating from env", () => {
    process.env.RDM_HSP_API_KEY = "consumer-key";
    process.env.HSP_USERNAME = "legacy";
    process.env.HSP_PASSWORD = "legacy";

    const client = createHspClientFromEnv();
    expect(client?.provider).toBe("rdm");
  });

  it("retries serviceDetails after transient 503 responses", async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return { ok: false, status: 503, text: async () => "<html>503</html>" };
      }
      return {
        ok: true,
        json: async () => ({
          serviceAttributesDetails: { rid: "rid-1", locations: [] },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-consumer-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    const details = await client.serviceDetails("rid-1");
    expect(details.serviceAttributesDetails?.rid).toBe("rid-1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("formatHspTime", () => {
  it("formats HHMM as HH:MM", () => {
    expect(formatHspTime("1216")).toBe("12:16");
    expect(formatHspTime("0940")).toBe("09:40");
    expect(formatHspTime("9:40")).toBe("09:40");
  });
});

describe("checkJourneyDelay fallback RID", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses fallback RID when metrics returns no services", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/serviceMetrics")) {
        return {
          ok: true,
          json: async () => ({ Services: [] }),
        };
      }

      return {
        ok: true,
        json: async () => ({
          serviceAttributesDetails: {
            rid: "202607177138589",
            locations: [
              { location: "WLP", gbtt_pta: "1148", actual_ta: "1216" },
              { location: "LLB", gbtt_pta: "1412", actual_ta: "1412" },
            ],
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    const result = await checkJourneyDelay(client, {
      originCrs: "WLP",
      destinationCrs: "LLB",
      travelDate: "2026-07-17",
      scheduledDeparture: "11:49",
      scheduledArrival: "14:12",
      fallbackRids: ["202607177138589"],
    });

    expect(result.rid).toBe("202607177138589");
    expect(result.actualArrival).toBe("1412");
    expect(result.delayMinutes).toBe(0);
    expect(result.lookupMethod).toBe("fallback_rid");
  });

  it("picks the service that departs at the booked time, not the earlier one", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.endsWith("/serviceMetrics")) {
        return {
          ok: true,
          json: async () => ({
            Services: [
              { rid: "EARLY", time: "1948" },
              { rid: "BOOKED", time: "2017" },
            ],
          }),
        };
      }
      const rid = body.rid as string;
      const departure = rid === "BOOKED" ? "2017" : "1948";
      const arrival = rid === "BOOKED" ? "2048" : "2015";
      return {
        ok: true,
        json: async () => ({
          serviceAttributesDetails: {
            rid,
            locations: [
              { location: "MIA", gbtt_ptd: departure, actual_td: departure },
              { location: "SLD", gbtt_pta: arrival, actual_ta: arrival },
            ],
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    const result = await checkJourneyDelay(client, {
      originCrs: "MIA",
      destinationCrs: "SLD",
      travelDate: "2026-10-20",
      scheduledDeparture: "20:17",
      scheduledArrival: "20:43",
    });

    expect(result.rid).toBe("BOOKED");
    expect(result.actualArrival).toBe("2048");
  });

  it("rejects a direct train whose public arrival is not the booked arrival", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/serviceMetrics")) {
        return {
          ok: true,
          json: async () => ({ Services: [{ rid: "THROUGH", time: "0714" }] }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          serviceAttributesDetails: {
            rid: "THROUGH",
            locations: [
              { location: "MAN", gbtt_ptd: "0714", actual_td: "0716" },
              { location: "EUS", gbtt_pta: "0927", actual_ta: "0930" },
            ],
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    const result = await checkJourneyDelay(client, {
      originCrs: "MAN",
      destinationCrs: "EUS",
      travelDate: "2026-10-31",
      scheduledDeparture: "07:06",
      scheduledArrival: "10:24",
    });

    expect(result.rid).toBeUndefined();
    expect(result.lookupMethod).toBe("failed");
  });

  it("looks up Manchester Piccadilly when the ticket destination is the central zone", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.endsWith("/serviceMetrics")) {
        if (body.to_loc === "MCZ") return { ok: true, json: async () => ({ Services: [] }) };
        return { ok: true, json: async () => ({ Services: [{ rid: "PICC", time: "1025" }] }) };
      }
      return {
        ok: true,
        json: async () => ({
          serviceAttributesDetails: {
            rid: "PICC",
            locations: [
              { location: "SPT", gbtt_ptd: "1025", actual_td: "1026" },
              { location: "MAN", gbtt_pta: "1035", actual_ta: "1037" },
            ],
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    const result = await checkJourneyDelay(client, {
      originCrs: "SPT",
      destinationCrs: "MCZ",
      travelDate: "2026-10-24",
      scheduledDeparture: "10:25",
      scheduledArrival: "10:35",
    });

    expect(result.rid).toBe("PICC");
    expect(result.actualArrival).toBe("1037");
  });

  it("ignores a stored RID for a different departure", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/serviceDetails")) {
        return {
          ok: true,
          json: async () => ({
            serviceAttributesDetails: {
              rid: "OUTBOUND",
              locations: [
                { location: "NOT", gbtt_ptd: "1443", actual_td: "1447" },
                { location: "MAN", gbtt_pta: "1630", actual_ta: "1639" },
              ],
            },
          }),
        };
      }
      if (url.endsWith("/serviceMetrics")) {
        return { ok: true, json: async () => ({ Services: [] }) };
      }
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    const result = await checkJourneyDelay(client, {
      originCrs: "NOT",
      destinationCrs: "MAN",
      travelDate: "2026-10-24",
      scheduledDeparture: "05:21",
      scheduledArrival: "07:36",
      storedRids: ["OUTBOUND"],
    });

    expect(result.rid).toBeUndefined();
    expect(result.lookupMethod).toBe("failed");
  });

  it("uses stored RID before metrics search", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/serviceDetails")) {
        return {
          ok: true,
          json: async () => ({
            serviceAttributesDetails: {
              rid: "STORED123",
              locations: [
                { location: "MAN", gbtt_pta: "1000", actual_ta: "1005" },
                { location: "SPT", gbtt_pta: "1020", actual_ta: "1030" },
              ],
            },
          }),
        };
      }
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HspClient({
      provider: "rdm",
      apiKey: "test-key",
      baseUrl: "https://api1.raildata.org.uk/example/api/v1",
    });

    const result = await checkJourneyDelay(client, {
      originCrs: "MAN",
      destinationCrs: "SPT",
      travelDate: "2026-07-17",
      scheduledDeparture: "10:00",
      scheduledArrival: "10:20",
      storedRids: ["STORED123"],
    });

    expect(result.rid).toBe("STORED123");
    expect(result.actualArrival).toBe("1030");
    expect(result.lookupMethod).toBe("stored_rid");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("extractArrivalFromServiceDetails", () => {
  it("reads actual arrival at destination", () => {
    const result = extractArrivalFromServiceDetails(
      {
        serviceAttributesDetails: {
          rid: "1",
          toc_code: "TW",
          date_of_service: "2026-07-17",
          locations: [{ location: "LLB", gbtt_pta: "1412", actual_ta: "1412" }],
        },
      },
      "LLB",
    );

    expect(result.actualArrival).toBe("1412");
    expect(result.scheduledArrival).toBe("1412");
  });
});
