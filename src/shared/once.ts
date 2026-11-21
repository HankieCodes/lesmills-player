/**
 * Run at most one task per key at a time. Concurrent callers for the same key share the
 * first task's promise instead of starting a duplicate (which is how a burst of LRC loads
 * used to race the cache). The key is forgotten once the task settles, so a later caller
 * may try again.
 */
export function runOnce<T>(inFlight: Map<string, Promise<T>>, key: string, task: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing !== undefined) return existing;
  const promise = task();
  const forget = () => {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  };
  inFlight.set(key, promise);
  promise.then(forget, forget);
  return promise;
}
