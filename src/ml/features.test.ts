import { describe, expect, it } from "vitest";
import { buildFeatureVector, FEATURE_NAMES, hashCode, routePairHash } from "./features";

describe("ml features", () => {
  it("builds a fixed-length feature vector with route pair hash", () => {
    const vec = buildFeatureVector({
      originCrs: "MAN",
      destinationCrs: "EUS",
      scheduledDeparture: "18:30",
      travelDate: "2026-03-15",
      dayType: "WEEKDAY",
      tocCode: "VT",
      temperatureCelsius: 6,
      slotMedianDelay: 8,
      slotPClaimable: 0.2,
      slotSampleSize: 12,
    });

    expect(vec.length).toBe(FEATURE_NAMES.length);
    expect(vec[2]).toBe(routePairHash("MAN", "EUS"));
    expect(vec[16]).toBe(6); // temperature_c
    expect(vec[2]).not.toBe(hashCode("MAN"));
  });
});
