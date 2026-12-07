import { describe, expect, it } from "vitest";
import {
  expectedSampleCountForDayType,
  historicalDatesForAllWeekdays,
  historicalDatesForFullCoverage,
  historicalDatesForSlot,
  sampleDatesForDayType,
  utcDayOfWeek,
} from "./hsp-samples";

describe("weekday date helpers", () => {
  it("utcDayOfWeek returns correct UTC day", () => {
    expect(utcDayOfWeek("2026-07-20")).toBe(1); // Monday
    expect(utcDayOfWeek("2026-07-24")).toBe(5); // Friday
  });

  it("sampleDatesForDayType returns 5 distinct weekdays for WEEKDAY", () => {
    const dates = sampleDatesForDayType("WEEKDAY", {
      referenceDate: "2026-07-24",
      lagDays: 2,
    });
    expect(dates).toHaveLength(5);
    const dows = new Set(dates.map((d) => utcDayOfWeek(d)));
    expect(dows).toEqual(new Set([1, 2, 3, 4, 5]));
  });

  it("sampleDatesForDayType returns single date for SATURDAY and SUNDAY", () => {
    expect(sampleDatesForDayType("SATURDAY", { referenceDate: "2026-07-24" })).toHaveLength(1);
    expect(sampleDatesForDayType("SUNDAY", { referenceDate: "2026-07-24" })).toHaveLength(1);
  });

  it("historicalDatesForFullCoverage returns weeksBack dates for SATURDAY", () => {
    const dates = historicalDatesForFullCoverage({
      dayType: "SATURDAY",
      weeksBack: 12,
      referenceDate: "2026-07-24",
      lagDays: 2,
    });
    expect(dates).toHaveLength(12);
    for (const date of dates) {
      expect(utcDayOfWeek(date)).toBe(6);
    }
  });

  it("historicalDatesForFullCoverage returns weeksBack dates for SUNDAY", () => {
    const dates = historicalDatesForFullCoverage({
      dayType: "SUNDAY",
      weeksBack: 12,
      referenceDate: "2026-07-24",
      lagDays: 2,
    });
    expect(dates).toHaveLength(12);
    for (const date of dates) {
      expect(utcDayOfWeek(date)).toBe(0);
    }
  });

  it("expectedSampleCountForDayType scales by day type", () => {
    expect(expectedSampleCountForDayType("WEEKDAY", 12)).toBe(60);
    expect(expectedSampleCountForDayType("SATURDAY", 12)).toBe(12);
    expect(expectedSampleCountForDayType("SUNDAY", 12)).toBe(12);
  });

  it("historicalDatesForAllWeekdays returns weeksBack * 5 dates for WEEKDAY", () => {
    const dates = historicalDatesForAllWeekdays({
      dayType: "WEEKDAY",
      weeksBack: 12,
      referenceDate: "2026-07-24",
      lagDays: 2,
    });
    expect(dates).toHaveLength(60);
    for (const date of dates) {
      const dow = utcDayOfWeek(date);
      expect(dow).toBeGreaterThanOrEqual(1);
      expect(dow).toBeLessThanOrEqual(5);
    }
  });

  it("historicalDatesForSlot with fullCoverage matches historicalDatesForFullCoverage", () => {
    const options = {
      dayType: "SATURDAY" as const,
      weeksBack: 4,
      referenceDate: "2026-07-23",
      lagDays: 2,
    };
    expect(historicalDatesForSlot({ ...options, fullCoverage: true })).toEqual(
      historicalDatesForFullCoverage(options),
    );
  });

  it("historicalDatesForSlot without allWeekdays keeps same-DOW behavior", () => {
    const referenceDate = "2026-07-20";
    const dates = historicalDatesForSlot({
      dayType: "WEEKDAY",
      weeksBack: 4,
      referenceDate,
      lagDays: 2,
    });
    expect(dates).toHaveLength(4);
    const expectedDow = utcDayOfWeek(referenceDate);
    for (const date of dates) {
      expect(utcDayOfWeek(date)).toBe(expectedDow);
    }
  });
});
