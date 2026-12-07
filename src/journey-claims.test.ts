import { describe, it, expect } from "vitest";
import {
  buildJourneyClaimContext,
  computeJourneyDelayFromChecks,
  evaluateJourneyClaimsForGroup,
  groupJourneyLegsForDisplay,
  type JourneyLegLike,
} from "./journey-claims";

function leg(partial: Partial<JourneyLegLike> & Pick<JourneyLegLike, "id" | "legIndex" | "tocCode">): JourneyLegLike {
  return {
    travelDate: "2026-07-17",
    scheduledDeparture: "11:30",
    scheduledArrival: "12:16",
    originCrs: "SHR",
    destinationCrs: "WLP",
    farePaidPence: 1500,
    ...partial,
  };
}

describe("groupJourneyLegsForDisplay", () => {
  it("keeps split-save connections on the same day in one group", () => {
    const legs = [
      leg({ id: "a", legIndex: 0, tocCode: "TW", destinationCrs: "WLP", scheduledArrival: "12:16" }),
      leg({
        id: "b",
        legIndex: 1,
        tocCode: "AW",
        originCrs: "WLP",
        destinationCrs: "LLB",
        scheduledDeparture: "12:51",
        scheduledArrival: "14:12",
      }),
    ];

    const groups = groupJourneyLegsForDisplay(legs);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.primaryLegId).toBe("a");
    expect(groups[0]?.legs).toHaveLength(2);
  });
});

describe("computeJourneyDelayFromChecks", () => {
  it("uses the final segment delay for the whole journey", () => {
    const legs = [
      leg({ id: "a", legIndex: 0, tocCode: "TW" }),
      leg({
        id: "b",
        legIndex: 1,
        tocCode: "AW",
        originCrs: "WLP",
        destinationCrs: "LLB",
        scheduledDeparture: "12:51",
        scheduledArrival: "14:12",
      }),
    ];
    const checks = new Map([
      ["a", { journeyLegId: "a", delayMinutes: 28 }],
      ["b", { journeyLegId: "b", delayMinutes: 24 }],
    ]);

    const result = computeJourneyDelayFromChecks(legs, checks);
    expect(result.hasEndToEndCheck).toBe(true);
    expect(result.delayMinutes).toBe(24);
  });
});

describe("evaluateJourneyClaimsForGroup", () => {
  it("creates one eligible claim per operator on the full route fare", () => {
    const legs = [
      leg({ id: "a", legIndex: 0, tocCode: "GW" }),
      leg({
        id: "b",
        legIndex: 1,
        tocCode: "EM",
        originCrs: "WLP",
        destinationCrs: "LLB",
        scheduledDeparture: "12:51",
        scheduledArrival: "14:12",
      }),
    ];
    const group = groupJourneyLegsForDisplay(legs)[0]!;
    const claimContext = buildJourneyClaimContext(group, 4200, 30, false);
    const evaluations = evaluateJourneyClaimsForGroup(claimContext);

    expect(claimContext.originCrs).toBe("SHR");
    expect(claimContext.destinationCrs).toBe("LLB");
    expect(claimContext.farePaidPence).toBe(3000);
    expect(evaluations).toHaveLength(2);
    expect(evaluations.map((entry) => entry.tocCode).sort()).toEqual(["EM", "GW"]);
    for (const evaluation of evaluations) {
      expect(evaluation.eligible).toBe(true);
      expect(evaluation.compensationPence).toBeGreaterThan(0);
    }
  });
});
