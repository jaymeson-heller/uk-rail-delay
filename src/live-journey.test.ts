import { describe, expect, it, vi } from "vitest";
import {
  fetchLiveJourneyStatus,
  mergeWithCachedCallingPoints,
  propagateRunningDelay,
  resolveNextStopDetails,
  type LiveCallingPoint,
} from "./live-journey";
import type { LdbwsClient } from "./ldbws";

describe("fetchLiveJourneyStatus", () => {
  it("returns not_today for future travel dates", async () => {
    const client = {
      getDepBoardWithDetails: async () => ({ trainServices: [] }),
      getServiceDetails: async () => ({}),
      findDirectServices: async () => [],
    } as unknown as LdbwsClient;

    const status = await fetchLiveJourneyStatus(client, {
      originCrs: "MAN",
      destinationCrs: "EUS",
      travelDate: "2099-01-01",
      scheduledDeparture: "18:00",
    });

    expect(status.state).toBe("not_today");
  });

  it("builds calling point timeline including previous stops from service details", async () => {
    const client = {
      getDepBoardWithDetails: async () => ({
        generatedAt: "2026-07-22T19:00:00",
        locationName: "Manchester Piccadilly",
        trainServices: [
          {
            serviceID: "svc1",
            std: "19:14",
            etd: "19:20",
            platform: "14",
            operator: "Avanti West Coast",
            operatorCode: "VT",
            destination: [{ locationName: "London Euston", crs: "EUS" }],
            subsequentCallingPoints: [
              {
                callingPoint: [
                  { locationName: "Stockport", crs: "SPT", st: "19:22", et: "19:28" },
                  { locationName: "London Euston", crs: "EUS", st: "21:34", et: "21:40" },
                ],
              },
            ],
          },
        ],
      }),
      getServiceDetails: async () => ({
        locationName: "Manchester Piccadilly",
        crs: "MAN",
        std: "19:14",
        etd: "19:20",
        platform: "14",
        operator: "Avanti West Coast",
        previousCallingPoints: [
          {
            callingPoint: [{ locationName: "Crewe", crs: "CRE", st: "18:50", et: "On time" }],
          },
        ],
        subsequentCallingPoints: [
          {
            callingPoint: [
              { locationName: "Stockport", crs: "SPT", st: "19:22", et: "19:28" },
              { locationName: "London Euston", crs: "EUS", st: "21:34", et: "21:40" },
            ],
          },
        ],
      }),
      findDirectServices: async () => [],
    } as unknown as LdbwsClient;

    const today = new Date().toISOString().slice(0, 10);
    const status = await fetchLiveJourneyStatus(
      client,
      {
        originCrs: "MAN",
        destinationCrs: "EUS",
        travelDate: today,
        scheduledDeparture: "19:14",
        scheduledArrival: "21:34",
      },
      "Manchester Piccadilly",
    );

    expect(status.serviceId).toBe("svc1");
    expect(status.platform ?? status.boardedPlatform).toBe("14");
    expect(status.callingPoints.length).toBeGreaterThanOrEqual(4);
    expect(status.callingPoints[0]?.crs).toBe("CRE");
    expect(status.callingPoints.some((p) => p.crs === "MAN")).toBe(true);
    expect(status.callingPoints.at(-1)?.crs).toBe("EUS");
    expect(status.originDelayMinutes).toBe(6);
    expect(status.callingPoints.some((p) => p.progress === "past" || p.progress === "upcoming")).toBe(true);
  });

  it("borrows a fuller route when the matched service has no calling points", async () => {
    let call = 0;
    const client = {
      getDepBoardWithDetails: async () => {
        call++;
        if (call === 1) {
          return {
            locationName: "Manchester Piccadilly",
            trainServices: [
              {
                serviceID: "past-svc",
                std: "19:54",
                etd: "19:57",
                platform: "6",
                operator: "Avanti West Coast",
                destination: [{ locationName: "London Euston", crs: "EUS" }],
              },
            ],
          };
        }
        return {
          locationName: "Manchester Piccadilly",
          trainServices: [
            {
              serviceID: "past-svc",
              std: "19:54",
              etd: "19:57",
              platform: "6",
              operator: "Avanti West Coast",
              destination: [{ locationName: "London Euston", crs: "EUS" }],
            },
            {
              serviceID: "donor-svc",
              std: "19:54",
              etd: "On time",
              platform: "8",
              operator: "Avanti West Coast",
              destination: [{ locationName: "London Euston", crs: "EUS" }],
              subsequentCallingPoints: [
                {
                  callingPoint: [
                    { locationName: "Stockport", crs: "SPT", st: "20:03", et: "On time" },
                    { locationName: "London Euston", crs: "EUS", st: "22:14", et: "On time" },
                  ],
                },
              ],
            },
          ],
        };
      },
      getServiceDetails: async () => {
        throw new Error("unavailable");
      },
      findDirectServices: async () => [],
    } as unknown as LdbwsClient;

    const today = new Date().toISOString().slice(0, 10);
    const status = await fetchLiveJourneyStatus(client, {
      originCrs: "MAN",
      destinationCrs: "EUS",
      travelDate: today,
      scheduledDeparture: "19:54",
      scheduledArrival: "22:14",
    });

    expect(status.callingPoints.length).toBeGreaterThanOrEqual(3);
    expect(status.callingPoints[0]?.crs).toBe("MAN");
    expect(status.callingPoints[0]?.platform).toBe("6");
    expect(status.callingPoints.some((p) => p.crs === "SPT")).toBe(true);
    expect(status.callingPoints.at(-1)?.crs).toBe("EUS");
    expect(status.callingPoints.at(-1)?.scheduledTime).toBe("22:14");
  });

  it("reports origin delay while the train is still en route", async () => {
    const client = {
      getDepBoardWithDetails: async () => ({
        locationName: "Manchester Piccadilly",
        trainServices: [
          {
            serviceID: "svc1",
            std: "19:14",
            etd: "19:26",
            platform: "5",
            operator: "Avanti West Coast",
            destination: [{ locationName: "London Euston", crs: "EUS" }],
            subsequentCallingPoints: [
              {
                callingPoint: [
                  { locationName: "Stockport", crs: "SPT", st: "19:22", et: "On time" },
                  { locationName: "London Euston", crs: "EUS", st: "23:58", et: "On time" },
                ],
              },
            ],
          },
        ],
      }),
      getServiceDetails: async () => {
        throw new Error("unavailable");
      },
      findDirectServices: async () => [],
    } as unknown as LdbwsClient;

    const today = new Date().toISOString().slice(0, 10);
    const status = await fetchLiveJourneyStatus(client, {
      originCrs: "MAN",
      destinationCrs: "EUS",
      travelDate: today,
      scheduledDeparture: "19:14",
      scheduledArrival: "21:34",
    });

    expect(status.headline).toBe("DELAYED - 12 MINS");
    expect(status.delayMinutes).toBe(12);
    expect(status.callingPoints.at(-1)?.scheduledTime).toBe("21:34");
  });

  it("does not mark a train as arrived before its scheduled arrival", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-22T19:00:00Z"));

    const client = {
      getDepBoardWithDetails: async () => ({
        locationName: "Manchester Piccadilly",
        trainServices: [
          {
            serviceID: "svc1",
            std: "19:14",
            etd: "19:26",
            platform: "5",
            operator: "Avanti West Coast",
            destination: [{ locationName: "London Euston", crs: "EUS" }],
          },
        ],
      }),
      getServiceDetails: async () => {
        throw new Error("unavailable");
      },
      findDirectServices: async () => [],
    } as unknown as LdbwsClient;

    try {
      const status = await fetchLiveJourneyStatus(client, {
        originCrs: "MAN",
        destinationCrs: "EUS",
        travelDate: "2026-07-22",
        scheduledDeparture: "19:14",
        scheduledArrival: "21:34",
      });

      expect(status.state).toBe("in_progress");
      expect(status.headline).toBe("DELAYED - 12 MINS");
      expect(status.callingPoints.length).toBeGreaterThanOrEqual(2);
      expect(status.callingPoints.at(-1)?.progress).toBe("upcoming");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reuses cached calling points when live board data is sparse", () => {
    const cached = [
      { crs: "MAN", name: "Manchester Piccadilly", scheduledTime: "19:54", progress: "past" as const },
      { crs: "SPT", name: "Stockport", scheduledTime: "20:23", progress: "current" as const },
      { crs: "EUS", name: "London Euston", scheduledTime: "22:31", progress: "upcoming" as const },
    ];
    const fresh = [{ crs: "MAN", name: "Manchester Piccadilly", scheduledTime: "19:54", progress: "past" as const }];
    const merged = mergeWithCachedCallingPoints(cached, fresh);
    expect(merged).toHaveLength(3);
    expect(merged.map((p) => p.crs)).toEqual(["MAN", "SPT", "EUS"]);
  });
});

describe("resolveNextStopDetails", () => {
  it("returns ETA and delay for the next upcoming stop", () => {
    const points: LiveCallingPoint[] = [
      {
        crs: "MAN",
        name: "Manchester Piccadilly",
        scheduledTime: "19:14",
        actualTime: "19:26",
        delayMinutes: 12,
        progress: "past",
      },
      {
        crs: "SPT",
        name: "Stockport",
        scheduledTime: "19:22",
        estimatedTime: "19:34",
        progress: "upcoming",
      },
      {
        crs: "EUS",
        name: "London Euston",
        scheduledTime: "21:34",
        progress: "upcoming",
      },
    ];

    const next = resolveNextStopDetails(points);
    expect(next.name).toBe("Stockport");
    expect(next.estimatedTime).toBe("19:34");
    expect(next.delayMinutes).toBe(12);
  });
});

describe("propagateRunningDelay", () => {
  it("fills estimated times on upcoming stops from origin delay", () => {
    const points: LiveCallingPoint[] = [
      {
        crs: "MAN",
        name: "Manchester Piccadilly",
        scheduledTime: "19:14",
        actualTime: "19:26",
        delayMinutes: 12,
        progress: "past",
      },
      { crs: "SPT", name: "Stockport", scheduledTime: "19:22", progress: "upcoming" },
    ];

    propagateRunningDelay(points, 12);
    expect(points[1]?.estimatedTime).toBe("19:34");
    expect(points[1]?.delayMinutes).toBe(12);
  });
});
