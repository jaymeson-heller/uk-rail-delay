import { describe, expect, it, vi } from "vitest";
import { liveModifierForService, scoreServiceDelay } from "./delay-score";
import { HspClient } from "./hsp";

describe("liveModifierForService", () => {
  it("returns 10 when cancelled", () => {
    expect(liveModifierForService({ cancelled: true })).toBe(10);
  });

  it("adds modifier for active disruptions", () => {
    expect(liveModifierForService({ activeDisruptionCount: 2 })).toBe(1);
  });
});

describe("scoreServiceDelay", () => {
  it("returns zero sample when no services match", async () => {
    const client = new HspClient({ provider: "rdm", apiKey: "test" });
    vi.spyOn(client, "serviceMetrics").mockResolvedValue({ Services: [] });

    const result = await scoreServiceDelay(client, {
      originCrs: "MAN",
      destinationCrs: "EUS",
      travelDate: "2026-07-23",
      scheduledDeparture: "10:15",
    });

    expect(result.sampleSize).toBe(0);
    expect(result.label).toBe("LOW");
  });
});
