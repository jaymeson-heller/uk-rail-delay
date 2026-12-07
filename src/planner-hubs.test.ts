import { describe, expect, it } from "vitest";
import { resolveStationCrs } from "./stations";
import { allPlannerStationCodes, pickPlannerHubs } from "./planner-hubs";
import { isKnownStationCrs } from "./station-index";

describe("planner station codes", () => {
  it("uses valid CRS codes for all planner hubs and walk clusters", () => {
    const invalid = allPlannerStationCodes().filter((crs) => !isKnownStationCrs(crs));
    expect(invalid).toEqual([]);
  });

  it("resolves Hooton to HOO not HTO (Hightown)", () => {
    expect(resolveStationCrs("hooton")).toBe("HOO");
    expect(resolveStationCrs("hightown")).toBe("HTO");
  });

  it("picks geographically sensible hubs for Manchester to Hooton", () => {
    const hubs = pickPlannerHubs("MAN", "HOO", 5);
    expect(hubs).not.toContain("LVC");
    expect(hubs).not.toContain("LVS");
    expect(hubs).toContain("CTR");
    expect(hubs).toContain("CRE");
    expect(hubs[0]).not.toBe("EUS");
  });
});
