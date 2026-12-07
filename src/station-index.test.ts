import { describe, expect, it } from "vitest";
import { getStationCoords, isKnownStationCrs, searchStations } from "./station-index";

describe("station index", () => {
  it("searches the built-in station table without a downloaded cache", () => {
    const results = searchStations("manchester", 5);
    expect(results.map((station) => station.crs)).toContain("MAN");
  });

  it("resolves coordinates for a known station", () => {
    expect(getStationCoords("EUS")?.name).toBe("London Euston");
    expect(isKnownStationCrs("MAN")).toBe(true);
  });
});
