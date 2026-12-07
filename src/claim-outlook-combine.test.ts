import { describe, expect, it } from "vitest";
import { combineClaimOutlooks } from "./claim-outlook-combine";
import type { ClaimOutlook } from "./claim-outlook";

function mockOutlook(pClaimable: number): ClaimOutlook {
  return {
    score: pClaimable * 10,
    label: "LOW",
    mode: "historical",
    pClaimable,
    pDelay15: pClaimable * 0.9,
    pDelay30: pClaimable * 0.5,
    pDelay60: pClaimable * 0.2,
    pCancelled: 0.01,
    expectedDelayMinutes: 5,
    medianDelayMinutes: 3,
    typicalRefundPercent: 25,
    expectedCompensationPercent: 10,
    historical: {
      sampleSize: 10,
      dayOfWeek: "Monday",
      dayType: "WEEKDAY",
      pClaimable,
      pDelay15: 0.1,
      pDelay30: 0.05,
      pDelay60: 0.01,
      pCancelled: 0.01,
      expectedDelayMinutes: 5,
      medianDelayMinutes: 3,
      minDelayMinutes: 0,
      expectedCompensationPercent: 10,
      typicalRefundPercent: 25,
      tocCode: "NT",
      sampleSource: "cache",
      cachedSampleCount: 10,
      cancelledCount: 0,
      onTimeCount: 8,
      delays: [0, 0, 8, 12],
    },
    live: null,
    weather: null,
    factors: [],
    context: "test",
  };
}

describe("combineClaimOutlooks", () => {
  it("returns the single outlook unchanged", () => {
    const one = mockOutlook(0.2);
    expect(combineClaimOutlooks([one])).toBe(one);
  });

  it("combines leg claim probabilities conservatively", () => {
    const combined = combineClaimOutlooks([mockOutlook(0.2), mockOutlook(0.3)]);
    expect(combined.pClaimable).toBeCloseTo(1 - 0.8 * 0.7, 5);
  });
});
