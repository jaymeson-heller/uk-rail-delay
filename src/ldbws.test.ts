import { describe, expect, it } from "vitest";
import type { DepBoardWithDetailsResponse } from "./ldbws";
import { flattenAllCallingPointGroups, flattenCallingPointGroup } from "./ldbws";

describe("LDBWS RDM response shape", () => {
  it("parses trainServices as a top-level array", () => {
    const board: DepBoardWithDetailsResponse = {
      trainServices: [
        {
          serviceID: "abc123",
          std: "18:54",
          etd: "On time",
          platform: "6",
          operator: "Avanti West Coast",
          operatorCode: "VT",
          destination: [{ locationName: "London Euston", crs: "EUS" }],
          subsequentCallingPoints: [
            {
              callingPoint: [
                { locationName: "London Euston", crs: "EUS", st: "21:13", et: "On time" },
              ],
            },
          ],
        },
      ],
    };

    const services = Array.isArray(board.trainServices)
      ? board.trainServices
      : (board.trainServices?.service ?? []);

    expect(services).toHaveLength(1);
    expect(services[0]?.serviceID).toBe("abc123");
    expect(services[0]?.destination).toEqual([
      { locationName: "London Euston", crs: "EUS" },
    ]);
  });

  it("flattens previous and subsequent calling point groups", () => {
    const previous = flattenCallingPointGroup([
      {
        callingPoint: [
          { locationName: "Crewe", crs: "CRE", st: "18:50" },
          { locationName: "Wilmslow", crs: "WML", st: "19:02" },
        ],
      },
    ]);
    const subsequent = flattenCallingPointGroup([
      {
        callingPoint: { locationName: "Stockport", crs: "SPT", st: "19:22" },
      },
    ]);

    expect(previous).toHaveLength(2);
    expect(previous[0]?.crs).toBe("CRE");
    expect(subsequent).toHaveLength(1);
    expect(subsequent[0]?.crs).toBe("SPT");
  });

  it("flattens all calling point groups, not only the first", () => {
    const all = flattenAllCallingPointGroups([
      { callingPoint: [{ locationName: "Crewe", crs: "CRE", st: "18:50" }] },
      { callingPoint: [{ locationName: "Stockport", crs: "SPT", st: "19:22" }] },
    ]);
    expect(all).toHaveLength(2);
    expect(all.map((p) => p.crs)).toEqual(["CRE", "SPT"]);
  });
});
