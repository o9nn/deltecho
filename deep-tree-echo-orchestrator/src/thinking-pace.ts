/**
 * Decides whether the mind may ask a language model something nobody asked it.
 *
 * The autonomous loops tick every few seconds. Answering people is never
 * limited, but if each tick could reach a paid model, an idle bot would make
 * thousands of requests a day. All loops share one pace, so adding a loop does
 * not add requests.
 */
export type ThinkingPace = () => boolean;

export const DEFAULT_THINKING_INTERVAL_MS = 15 * 60 * 1000;

/** Allow one thought per interval. An interval of 0 allows all of them. */
export function thinkingPace(intervalMs: number, now: () => number = Date.now): ThinkingPace {
  let next = -Infinity;
  return () => {
    if (now() < next) return false;
    next = now() + intervalMs;
    return true;
  };
}

export const unlimitedPace: ThinkingPace = () => true;
