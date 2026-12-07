import type { ClaimOutlook, ClaimOutlookLabel } from "./claim-outlook";

function labelForScore(score: number): ClaimOutlookLabel {
  if (score >= 7) return "HIGH";
  if (score >= 4) return "MEDIUM";
  return "LOW";
}

/** Conservative blend: probability at least one leg is claimable. */
export function combineClaimOutlooks(outlooks: ClaimOutlook[]): ClaimOutlook {
  if (outlooks.length === 0) {
    throw new Error("combineClaimOutlooks requires at least one outlook");
  }
  if (outlooks.length === 1) return outlooks[0]!;

  const pClaimable = 1 - outlooks.reduce((acc, o) => acc * (1 - o.pClaimable), 1);
  const pCancelled = 1 - outlooks.reduce((acc, o) => acc * (1 - o.pCancelled), 1);
  const pDelay15 = 1 - outlooks.reduce((acc, o) => acc * (1 - o.pDelay15), 1);
  const pDelay30 = 1 - outlooks.reduce((acc, o) => acc * (1 - o.pDelay30), 1);
  const pDelay60 = 1 - outlooks.reduce((acc, o) => acc * (1 - o.pDelay60), 1);
  const expectedDelayMinutes = Math.max(...outlooks.map((o) => o.expectedDelayMinutes));
  const medianDelayMinutes = Math.max(...outlooks.map((o) => o.medianDelayMinutes));
  const typicalRefundPercent = Math.max(...outlooks.map((o) => o.typicalRefundPercent));
  const expectedCompensationPercent = Math.max(...outlooks.map((o) => o.expectedCompensationPercent));
  const expectedCompensationPence = outlooks
    .map((o) => o.expectedCompensationPence)
    .filter((v): v is number => v != null)
    .reduce((sum, v) => sum + v, 0);

  const score = Math.min(10, Math.round(pClaimable * 10 * 10) / 10);
  const historical = outlooks[0]!.historical;
  const factors = outlooks.flatMap((o) => o.factors);
  const claimPct = Math.round(pClaimable * 100);

  return {
    score,
    label: labelForScore(score),
    mode: outlooks.some((o) => o.mode === "live_heavy")
      ? "live_heavy"
      : outlooks.some((o) => o.mode === "blended")
        ? "blended"
        : "historical",
    pClaimable,
    pDelay15,
    pDelay30,
    pDelay60,
    pCancelled,
    expectedDelayMinutes,
    medianDelayMinutes,
    typicalRefundPercent,
    expectedCompensationPercent,
    expectedCompensationPence: expectedCompensationPence > 0 ? expectedCompensationPence : undefined,
    historical,
    live: outlooks.find((o) => o.live)?.live ?? null,
    weather: outlooks.find((o) => o.weather)?.weather ?? null,
    factors,
    context: `${claimPct}% chance of a claimable delay on at least one leg`,
  };
}
