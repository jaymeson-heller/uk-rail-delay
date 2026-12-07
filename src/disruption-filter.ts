import type { StationDisruption } from "./disruptions";

/** True when the disruption lists this TOC in affectedOperators. */
export function disruptionAffectsOperator(
  disruption: StationDisruption,
  operatorCode?: string,
): boolean {
  if (!operatorCode) return false;

  const ops = disruption.affectedOperators ?? [];
  if (ops.length === 0) return false;

  const toc = operatorCode.toUpperCase();
  return ops.some((op) => op.tocCode?.toUpperCase() === toc);
}

/** Disruptions that explicitly name this operator. Ignores generic station-wide incidents. */
export function filterDisruptionsForJourney(
  disruptions: StationDisruption[],
  operatorCode?: string,
): StationDisruption[] {
  if (!operatorCode) return [];
  return disruptions.filter((d) => disruptionAffectsOperator(d, operatorCode));
}

export function countOperatorDisruptions(
  disruptions: StationDisruption[],
  operatorCode?: string,
): { disruptionCount: number; operatorAffected: boolean } {
  const relevant = filterDisruptionsForJourney(disruptions, operatorCode);
  return {
    disruptionCount: relevant.length,
    operatorAffected: relevant.length > 0,
  };
}
