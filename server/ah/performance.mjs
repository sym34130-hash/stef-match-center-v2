// Optional, synchronous phase measurements. Nothing is added to snapshots.
let active = null;
export function measurePhase(name, action) {
  if (!active) return action();
  const start = performance.now();
  try { return action(); } finally {
    const item = active[name] ??= {calls: 0, milliseconds: 0};
    item.calls++; item.milliseconds += performance.now() - start;
  }
}
export function profileCalculation(action) {
  if (active) throw new Error('Nested profiling is not supported');
  active = {};
  try { const result = measurePhase('total', action); return {result, phases: active}; }
  finally { active = null; }
}
// Pure lookup cache: eviction affects work only, never the returned value.
export function boundedMemo(fn, key = value => value, limit = 8192) {
  const values = new Map();
  return value => {
    const id = key(value);
    if (values.has(id)) return values.get(id);
    const result = fn(value); values.set(id, result);
    if (values.size > limit) values.delete(values.keys().next().value);
    return result;
  };
}
