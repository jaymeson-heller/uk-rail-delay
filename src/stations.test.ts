import { describe, it, expect } from "vitest";
import { reconcileEmbeddedStationCrs, resolveStationCrs } from "./stations";

describe("reconcileEmbeddedStationCrs", () => {
  it("prefers HOO when email embeds HTO for Hooton", () => {
    expect(reconcileEmbeddedStationCrs("HTO", "Hooton")).toBe("HOO");
    expect(resolveStationCrs("Hooton (HTO)")).toBe("HOO");
  });

  it("keeps HTO for Hightown", () => {
    expect(reconcileEmbeddedStationCrs("HTO", "Hightown")).toBe("HTO");
    expect(resolveStationCrs("Hightown (HTO)")).toBe("HTO");
  });

  it("prefers LLB when email embeds LBR for Llanbedr", () => {
    expect(reconcileEmbeddedStationCrs("LBR", "Llanbedr")).toBe("LLB");
  });

  it("resolves Uber's shortened Liverpool Lime St station name", () => {
    expect(resolveStationCrs("Liverpool Lime St")).toBe("LIV");
  });

  it("falls back to embedded CRS when name has no alias", () => {
    expect(reconcileEmbeddedStationCrs("MAN", "Manchester Piccadilly")).toBe("MAN");
  });
});
