import { describe, expect, it } from "vitest";
import { STATION_GROUP_TIMING_POINTS, stationGroupTimingPoints } from "./station-groups";

describe("station groups", () => {
  it("maps Manchester Central Zone to Piccadilly first", () => {
    expect(stationGroupTimingPoints("MCZ")[0]).toBe("MAN");
    expect(stationGroupTimingPoints("mcz")).toContain("MCV");
  });

  it("maps the other ticket zones and station groups to real stations", () => {
    expect(stationGroupTimingPoints("LON")).toEqual(
      expect.arrayContaining(["EUS", "PAD", "KGX", "STP"]),
    );
    expect(stationGroupTimingPoints("LVP")[0]).toBe("LIV");
    expect(stationGroupTimingPoints("GLW")).toEqual(["GLC", "GLQ"]);
    expect(stationGroupTimingPoints("MCR")[0]).toBe("MAN");
    expect(stationGroupTimingPoints("SPT")).toEqual([]);
  });

  it("only lists three-letter station codes, never the group code itself", () => {
    for (const [group, members] of Object.entries(STATION_GROUP_TIMING_POINTS)) {
      expect(group).toMatch(/^[A-Z]{3}$/);
      expect(members.length).toBeGreaterThan(0);
      for (const member of members) {
        expect(member).toMatch(/^[A-Z]{3}$/);
        expect(member).not.toBe(group);
      }
    }
  });
});
