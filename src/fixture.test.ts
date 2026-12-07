import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildCheckFromFixture, type RecordedServiceFixture } from "./fixture";

const fixturePath = fileURLToPath(
  new URL("../examples/man-eus.fixture.json", import.meta.url),
);

function loadFixture(): RecordedServiceFixture {
  return JSON.parse(readFileSync(fixturePath, "utf8")) as RecordedServiceFixture;
}

describe("buildCheckFromFixture", () => {
  it("reports the recorded delay and Delay Repay amount", () => {
    const report = buildCheckFromFixture(loadFixture(), {
      originCrs: "MAN",
      destinationCrs: "EUS",
      travelDate: "2026-11-14",
      farePaidPence: 4250,
    });

    expect(report.source).toBe("fixture");
    expect(report.scheduledArrival).toBe("12:45");
    expect(report.actualArrival).toBe("13:20");
    expect(report.delayMinutes).toBe(35);
    expect(report.cancelled).toBe(false);
    expect(report.toc?.code).toBe("VT");
    expect(report.eligibility?.eligible).toBe(true);
    expect(report.eligibility?.compensationPence).toBe(4250);
    expect(report.warnings).toEqual([]);
  });

  it("refuses to present a fixture for a different journey", () => {
    expect(() =>
      buildCheckFromFixture(loadFixture(), {
        originCrs: "MAN",
        destinationCrs: "EUS",
        travelDate: "2026-11-15",
      }),
    ).toThrow(/fixture is for MAN to EUS on 2026-11-14/);
  });

  it("reports a cancellation without inventing an arrival", () => {
    const fixture = loadFixture();
    fixture.service.serviceAttributesDetails!.locations = [
      { location: "MAN", gbtt_ptd: "1015", actual_td: "1018" },
      { location: "EUS", gbtt_pta: "1245", late_canc_reason: "574" },
    ];

    const report = buildCheckFromFixture(fixture, { farePaidPence: 4250 });
    expect(report.cancelled).toBe(true);
    expect(report.actualArrival).toBeUndefined();
    expect(report.delayMinutes).toBe(999);
    expect(report.eligibility?.compensationPence).toBe(4250);
  });
});
