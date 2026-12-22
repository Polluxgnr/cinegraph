/** Tuning knobs, set by the offline evaluations (lib/engine/*.eval.ts) and kept at their measured best. */
export const KNOBS = {
  popQuick: 1 / 30,
  cfCap: 5,
  /** how fast the ranker's weights follow you, and how hard they're pulled back to the starting ones */
  lr: 0.1,
  pull: 0.02,
  /** a liked series counts for less than a liked film in the collaborative profile: its factors are only predicted */
  predictedTrust: 0.35,
};
