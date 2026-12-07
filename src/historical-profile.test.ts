import { describe, expect, it, vi } from "vitest";
import { buildHistoricalDelayProfile, resetHistoricalProfileCache } from "./historical-profile";
import { HspClient } from "./hsp";

describe("buildHistoricalDelayProfile", () => {
  it("builds a claim profile from HSP samples", async () => {
    resetHistoricalProfileCache();
    const client = new HspClient({ provider: "rdm", apiKey: "test" });
    vi.spyOn(client, "serviceMetrics").mockResolvedValue({
      Services: [{ rid: "RID-1", time: "1015" }],
    });
    vi.spyOn(client, "serviceDetails").mockResolvedValue({
      serviceAttributesDetails: {
        rid: "RID-1",
        toc_code: "VT",
        date_of_service: "2026-11-07",
        locations: [
          { location: "MAN", gbtt_ptd: "1015", actual_td: "1015" },
          { location: "EUS", gbtt_pta: "1245", actual_ta: "1300" },
        ],
      },
    });

    const profile = await buildHistoricalDelayProfile(client, {
      originCrs: "MAN",
      destinationCrs: "EUS",
      travelDate: "2026-11-14",
      scheduledDeparture: "10:15",
      operatorCode: "VT",
      weeksBack: 1,
      maxLiveFetchDates: 1,
    });

    expect(profile.sampleSize).toBe(1);
    expect(profile.pClaimable).toBe(1);
    expect(profile.typicalRefundPercent).toBe(100);
    expect(profile.tocCode).toBe("VT");
    expect(profile.sampleSource).toBe("live");
    expect(profile.cachedSampleCount).toBe(0);
  });
});
