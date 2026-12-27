// The two quick buttons that fan out when the + is held: where they sit around it, and which one a
// point is on. Also reads the add sheet's `quick` param. No money here.
export type Quick = "spend" | "income";

/** Button diameter, how far each sits from the + centre, and the radius that counts as on it. */
export const FAN = { size: 60, dx: 72, dy: 96, reach: 52 };

/** `x`, `y` is the centre of the +. */
export const fanCentres = (x: number, y: number) =>
  (["spend", "income"] as const).map((quick) => ({ quick, x: x + (quick === "spend" ? -FAN.dx : FAN.dx), y: y - FAN.dy }));

export function fanHit(px: number, py: number, x: number, y: number): Quick | null {
  return fanCentres(x, y).find((b) => Math.hypot(px - b.x, py - b.y) <= FAN.reach)?.quick ?? null;
}

/** A link from outside can carry anything here. */
export const readQuick = (value: unknown): Quick | undefined => (value === "spend" || value === "income" ? value : undefined);
