import { describe, expect, it } from "vitest";
import { statsFromDelaySamples } from "./eligibility";
import { composeClaimOutlook } from "./claim-outlook";
import { buildLiveContext, liveDelayAdjustment } from "./live-context";
import { computeWeatherRisk } from "./weather";

describe("statsFromDelaySamples", () => {
  it("computes claim probabilities from delay history", () => {
    const stats = statsFromDelaySamples("DR15", 15, [
      { delayMinutes: 0, cancelled: false },
      { delayMinutes: 20, cancelled: false },
      { delayMinutes: 45, cancelled: false },
      { delayMinutes: 0, cancelled: false },
      { delayMinutes: 0, cancelled: true },
    ]);

    expect(stats.sampleSize).toBe(5);
    expect(stats.pClaimable).toBe(0.6);
    expect(stats.typicalRefundPercent).toBe(100);
    expect(stats.pDelay15).toBe(0.6);
    expect(stats.pDelay30).toBe(0.4);
    expect(stats.pCancelled).toBe(0.2);
  });
});

describe("liveDelayAdjustment", () => {
  it("returns certainty when service is cancelled", () => {
    const live = buildLiveContext({
      candidate: {
        serviceId: "x",
        originCrs: "MAN",
        destinationCrs: "EUS",
        scheduledDeparture: "18:54",
        cancelled: true,
      },
      travelDate: new Date().toISOString().slice(0, 10),
      disruptions: [],
      weather: null,
    });

    const adj = liveDelayAdjustment(live);
    expect(adj.pCancelled).toBe(1);
    expect(adj.pClaimable).toBe(1);
  });
});

describe("composeClaimOutlook", () => {
  it("blends live and historical when live weight is high", () => {
    const historical = {
      sampleSize: 5,
      cancelledCount: 1,
      onTimeCount: 2,
      delays: [0, 20, 45, 0, 120],
      pClaimable: 0.6,
      pDelay15: 0.6,
      pDelay30: 0.4,
      pDelay60: 0.2,
      pCancelled: 0.2,
      medianDelayMinutes: 20,
      expectedDelayMinutes: 37,
      typicalRefundPercent: 50,
      expectedCompensationPercent: 30,
      dayType: "WEEKDAY" as const,
      dayOfWeek: "Wednesday",
      tocCode: "VT",
      scheme: "DR15" as const,
      minDelayMinutes: 15,
      sampleSource: "cache" as const,
      cachedSampleCount: 5,
    };

    const live = buildLiveContext({
      candidate: {
        serviceId: "x",
        originCrs: "MAN",
        destinationCrs: "EUS",
        scheduledDeparture: "18:54",
        estimatedDeparture: "19:12",
        cancelled: false,
        operatorCode: "VT",
      },
      travelDate: new Date().toISOString().slice(0, 10),
      disruptions: [{ id: "1", summary: "Signalling problems" }],
      weather: {
        windSpeedKmh: 70,
        precipitationMm: 5,
        snowfallCm: 0,
        temperatureCelsius: 8,
        weatherCode: 61,
        riskScore: computeWeatherRisk(70, 5, 0, 61, 8),
        summary: "8°C, rain (5.0mm/h), wind (70 km/h)",
      },
    });

    const outlook = composeClaimOutlook(historical, live, liveDelayAdjustment(live), 2500);
    expect(outlook.mode).toMatch(/blended|live_heavy/);
    expect(outlook.pClaimable).toBeGreaterThan(historical.pClaimable);
    expect(outlook.factors.length).toBeGreaterThan(1);
    expect(outlook.expectedCompensationPence).toBeGreaterThan(0);
  });
});
