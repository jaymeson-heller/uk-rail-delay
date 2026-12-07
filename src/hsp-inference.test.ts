import { describe, it, expect } from "vitest";
import { inferArrivalFromCallingPoints, resolveArrivalAtDestination } from "./hsp-inference";

describe("inferArrivalFromCallingPoints", () => {
  it("interpolates between neighbouring stops on the Cambrian coast", () => {
    const locations = [
      { location: "BRM", gbtt_pta: "1357", actual_ta: "1413" },
      { location: "LBR", gbtt_pta: "1412" },
      { location: "LDN", gbtt_pta: "1416", actual_ta: "1442" },
    ];

    const result = inferArrivalFromCallingPoints(locations, locations[1]!);
    expect(result.actualArrival).toBe("1436");
    expect(result.basedOn).toEqual(["BRM", "LDN"]);
  });

  it("marks destination cancelled when HSP reports disruption without actual times", () => {
    const result = resolveArrivalAtDestination(
      [{ location: "HOO", gbtt_pta: "0810", late_canc_reason: "574" }],
      "HOO",
    );

    expect(result.cancelled).toBe(true);
    expect(result.actualArrival).toBeUndefined();
    expect(result.scheduledArrival).toBe("0810");
  });

  it("resolves LBR when ticket destination is LLB", () => {
    const result = resolveArrivalAtDestination(
      [
        { location: "BRM", gbtt_pta: "1357", actual_ta: "1413" },
        { location: "LBR", gbtt_pta: "1412" },
        { location: "LDN", gbtt_pta: "1416", actual_ta: "1442" },
      ],
      "LLB",
    );

    expect(result.scheduledArrival).toBe("1412");
    expect(result.actualArrival).toBe("1436");
    expect(result.arrivalInferred).toBe(true);
    expect(result.inferenceBasedOn).toEqual(["BRM", "LDN"]);
  });
});
