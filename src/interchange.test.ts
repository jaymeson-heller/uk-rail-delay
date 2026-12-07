import { describe, expect, it } from "vitest";
import {
  interchangeDepartureStations,
  minConnectionMinutes,
  minutesBetween,
  parseHmMinutes,
} from "./interchange";

describe("interchange", () => {
  it("uses 8 minutes for same-station changes", () => {
    expect(minConnectionMinutes("LIV", "LIV")).toBe(8);
  });

  it("uses walk time for Liverpool Central to Lime Street", () => {
    expect(minConnectionMinutes("LVC", "LIV")).toBe(12);
  });

  it("returns cluster stations for Liverpool Central arrivals", () => {
    expect(interchangeDepartureStations("LVC")).toEqual(
      expect.arrayContaining(["LIV", "LVC", "LPY", "LVJ", "MRF"]),
    );
  });

  it("returns cluster stations for Manchester Victoria arrivals", () => {
    expect(interchangeDepartureStations("MCV")).toEqual(
      expect.arrayContaining(["MAN", "MCV", "MCO"]),
    );
  });

  it("parses HH:MM to minutes", () => {
    expect(parseHmMinutes("09:30")).toBe(570);
  });

  it("computes wait between arrival and departure", () => {
    expect(minutesBetween("10:15", "10:45")).toBe(30);
  });
});
