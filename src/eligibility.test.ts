import { describe, it, expect } from "vitest";
import {
  evaluateEligibility,
  computeDelayMinutes,
  isClaimableTravelDate,
  isParsedJourneyClaimable,
  statsFromDelaySamples,
} from "./eligibility";

describe("evaluateEligibility", () => {
  const baseLeg = {
    travelDate: "2026-01-15",
    scheduledDeparture: "08:00",
    scheduledArrival: "09:30",
    originCrs: "PAD",
    destinationCrs: "BRI",
    tocCode: "GW",
    farePaidPence: 4000,
  };

  it("claims every delay over 10 minutes at the 60+ minute tier", () => {
    const result = evaluateEligibility(baseLeg, 20);
    expect(result.eligible).toBe(true);
    expect(result.delayMinutes).toBe(20);
    expect(result.compensationPence).toBe(4000);
    expect(result.reason).toContain("claiming as 60m");
  });

  it("claims a 50% tier delay (45m) as 60m for the 100% tier", () => {
    const result = evaluateEligibility(baseLeg, 45);
    expect(result.eligible).toBe(true);
    expect(result.delayMinutes).toBe(45);
    expect(result.compensationPence).toBe(4000);
    expect(result.reason).toContain("claiming as 60m");
  });

  it("uses the 60+ minute tier even when the recorded delay exceeds it", () => {
    const result = evaluateEligibility(baseLeg, 75);
    expect(result.eligible).toBe(true);
    expect(result.delayMinutes).toBe(75);
    expect(result.compensationPence).toBe(4000);
  });

  it("returns ineligible for 10 minute delay on DR15", () => {
    const result = evaluateEligibility(baseLeg, 10);
    expect(result.eligible).toBe(false);
  });

  it("uses the 60+ minute tier for delays over 10 minutes", () => {
    const result = evaluateEligibility({ ...baseLeg, tocCode: "TW", farePaidPence: 1635 }, 27);
    expect(result.eligible).toBe(true);
    expect(result.delayMinutes).toBe(27);
    expect(result.compensationPence).toBe(1635);
    expect(result.reason).toContain("claiming as 60m");
  });

  it("claims DR30 operators at the 60+ minute tier once over 10 minutes", () => {
    const result = evaluateEligibility({ ...baseLeg, tocCode: "TW", farePaidPence: 1635 }, 18);
    expect(result.eligible).toBe(true);
    expect(result.delayMinutes).toBe(18);
    expect(result.compensationPence).toBe(1635);
  });

  it("claims a delay of 11 minutes at the 60+ minute tier", () => {
    const result = evaluateEligibility({ ...baseLeg, tocCode: "TW", farePaidPence: 1635 }, 11);
    expect(result.eligible).toBe(true);
    expect(result.delayMinutes).toBe(11);
    expect(result.compensationPence).toBe(1635);
  });

  it("uses the 60+ minute tier for all higher DR30 delays", () => {
    const result = evaluateEligibility({ ...baseLeg, tocCode: "TW", farePaidPence: 1635 }, 24);
    expect(result.eligible).toBe(true);
    expect(result.delayMinutes).toBe(24);
    expect(result.compensationPence).toBe(1635);
    expect(result.reason).toContain("claiming as 60m");
  });

  it("claims 15 minute delays at the 60+ minute tier", () => {
    const result = evaluateEligibility({ ...baseLeg, tocCode: "TW", farePaidPence: 1635 }, 15);
    expect(result.eligible).toBe(true);
    expect(result.delayMinutes).toBe(15);
    expect(result.compensationPence).toBe(1635);
  });

  it("keeps a delay of 10 minutes or less ineligible", () => {
    const result = evaluateEligibility({ ...baseLeg, tocCode: "TW" }, 10);
    expect(result.eligible).toBe(false);
    expect(result.delayMinutes).toBe(10);
  });

  it("computes delay minutes across midnight", () => {
    expect(computeDelayMinutes("2330", "0030")).toBe(60);
  });

  it("treats travel dates within 28 days as claimable", () => {
    const today = new Date("2026-07-21T12:00:00Z");
    expect(isClaimableTravelDate("2026-07-17", today)).toBe(true);
    expect(isClaimableTravelDate("2026-06-20", today)).toBe(false);
  });

  it("accepts travel dates within the 28 day claim window", () => {
    const today = new Date("2026-07-21T12:00:00Z");
    expect(isClaimableTravelDate("2026-07-01", today)).toBe(true);
    expect(isClaimableTravelDate("2026-06-01", today)).toBe(false);
  });

  it("skips parsed journeys when every leg is outside the claim window", () => {
    const today = new Date("2026-07-21T12:00:00Z");
    expect(
      isParsedJourneyClaimable(
        {
          legs: [
            {
              legIndex: 0,
              travelDate: "2026-06-01",
              scheduledDeparture: "08:00",
              scheduledArrival: "09:30",
              originCrs: "PAD",
              destinationCrs: "BRI",
              tocCode: "GW",
            },
          ],
        },
        today,
      ),
    ).toBe(false);
  });

  it("does not treat a booking-reference-only placeholder as a claimable journey", () => {
    expect(isParsedJourneyClaimable({ legs: [{
      legIndex: 0,
      travelDate: "2026-11-28",
      scheduledDeparture: "00:00",
      scheduledArrival: "00:00",
      originCrs: "XXX",
      destinationCrs: "XXX",
      tocCode: "GW",
    }] }, new Date("2026-11-29T12:00:00Z"))).toBe(false);
  });

  it("uses discrete refund tiers from claimable journeys only", () => {
    const stats = statsFromDelaySamples("DR15", 15, [
      { delayMinutes: 0, cancelled: false },
      { delayMinutes: 18, cancelled: false },
      { delayMinutes: 35, cancelled: false },
      { delayMinutes: 0, cancelled: false },
    ]);

    expect(stats.pClaimable).toBe(0.5);
    expect(stats.typicalRefundPercent).toBe(100);
    expect([25, 50, 100]).toContain(stats.typicalRefundPercent);
  });
});
