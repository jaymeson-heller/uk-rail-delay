import { describe, it, expect } from "vitest";
import { deriveJourneyLegConnections, stationsConnect } from "./journey-connections";

describe("journey-connections", () => {
  it("marks connected legs as change with change station", () => {
    const metadata = deriveJourneyLegConnections([
      {
        legIndex: 0,
        travelDate: "2025-10-04",
        originCrs: "HOO",
        destinationCrs: "LIV",
        scheduledDeparture: "16:29",
      },
      {
        legIndex: 1,
        travelDate: "2025-10-04",
        originCrs: "LIV",
        destinationCrs: "MAN",
        scheduledDeparture: "17:19",
      },
    ]);

    expect(metadata[0]?.segmentType).toBe("direct");
    expect(metadata[1]).toEqual({
      segmentType: "change",
      changeStationCrs: "LIV",
      inboundLegIndex: 0,
    });
  });

  it("treats cluster stations as connected", () => {
    expect(stationsConnect("MCV", "MAN")).toBe(true);
    const metadata = deriveJourneyLegConnections([
      {
        legIndex: 0,
        travelDate: "2026-07-24",
        originCrs: "SLD",
        destinationCrs: "MCV",
        scheduledDeparture: "16:35",
      },
      {
        legIndex: 1,
        travelDate: "2026-07-24",
        originCrs: "MAN",
        destinationCrs: "SPT",
        scheduledDeparture: "16:55",
      },
    ]);

    expect(metadata[1]?.segmentType).toBe("change");
    expect(metadata[1]?.changeStationCrs).toBe("MCV");
  });

  it("does not treat a next-day return as a connection", () => {
    const metadata = deriveJourneyLegConnections([
      {
        legIndex: 0,
        travelDate: "2026-10-23",
        originCrs: "MAN",
        destinationCrs: "NOT",
        scheduledDeparture: "15:43",
      },
      {
        legIndex: 1,
        travelDate: "2026-10-24",
        originCrs: "NOT",
        destinationCrs: "MAN",
        scheduledDeparture: "05:21",
      },
    ]);

    expect(metadata[1]?.segmentType).toBe("direct");
    expect(metadata[1]?.inboundLegIndex).toBeUndefined();
  });

  it("does not treat a same-day return as a connection", () => {
    const metadata = deriveJourneyLegConnections([
      {
        legIndex: 0,
        travelDate: "2026-10-31",
        originCrs: "MAN",
        destinationCrs: "EUS",
        scheduledDeparture: "07:06",
      },
      {
        legIndex: 1,
        travelDate: "2026-10-31",
        originCrs: "EUS",
        destinationCrs: "MAN",
        scheduledDeparture: "21:01",
      },
    ]);

    expect(metadata[1]?.segmentType).toBe("direct");
    expect(metadata[1]?.inboundLegIndex).toBeUndefined();
  });
});
