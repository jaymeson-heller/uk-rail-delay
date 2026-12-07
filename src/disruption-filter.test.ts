import { describe, expect, it } from "vitest";
import {
  countOperatorDisruptions,
  disruptionAffectsOperator,
  filterDisruptionsForJourney,
} from "./disruption-filter";
import type { StationDisruption } from "./disruptions";

const sample: StationDisruption[] = [
  {
    id: "1",
    summary: "Crewe area delays",
    affectedOperators: [{ tocCode: "LM", tocName: "London Northwestern" }],
  },
  {
    id: "2",
    summary: "Generic station issue",
    affectedOperators: [],
  },
];

describe("disruption-filter", () => {
  it("only keeps disruptions naming the journey operator", () => {
    expect(filterDisruptionsForJourney(sample, "VT")).toEqual([]);
    expect(filterDisruptionsForJourney(sample, "LM")).toHaveLength(1);
    expect(disruptionAffectsOperator(sample[0]!, "LM")).toBe(true);
    expect(disruptionAffectsOperator(sample[1]!, "VT")).toBe(false);
  });

  it("counts operator-specific disruptions for ML features", () => {
    const { disruptionCount, operatorAffected } = countOperatorDisruptions(sample, "LM");
    expect(disruptionCount).toBe(1);
    expect(operatorAffected).toBe(true);
  });
});
