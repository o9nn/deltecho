/**
 * Like setInterval, but never the reason a Node process stays alive.
 *
 * For rhythms that run as a side effect of loading a module. In a browser this
 * is plain setInterval.
 */
export function backgroundInterval(
  callback: () => void,
  ms: number
): ReturnType<typeof setInterval> {
  const timer = setInterval(callback, ms);
  (timer as { unref?: () => void }).unref?.();
  return timer;
}
