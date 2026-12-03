export interface CircuitState {
  failures: number;
  state: "CLOSED" | "OPEN" | "HALF_OPEN";
  openedAt: number | null;
}

const circuits = new Map<string, CircuitState>();
const FAILURE_THRESHOLD = 4;
const COOLDOWN_MS = 30_000;

export function getCircuitStatus(key: string): CircuitState {
  const current = circuits.get(key) ?? { failures: 0, state: "CLOSED", openedAt: null };
  if (current.state === "OPEN" && current.openedAt && Date.now() - current.openedAt >= COOLDOWN_MS) {
    const halfOpen: CircuitState = { ...current, state: "HALF_OPEN" };
    circuits.set(key, halfOpen);
    return halfOpen;
  }
  return current;
}

export function recordCircuitSuccess(key: string): void {
  circuits.set(key, { failures: 0, state: "CLOSED", openedAt: null });
}

export function recordCircuitFailure(key: string): CircuitState {
  const current = getCircuitStatus(key);
  const failures = current.failures + 1;
  const state: CircuitState["state"] = failures >= FAILURE_THRESHOLD ? "OPEN" : "CLOSED";
  const next: CircuitState = {
    failures,
    state,
    openedAt: state === "OPEN" ? Date.now() : current.openedAt,
  };
  circuits.set(key, next);
  return next;
}

export function resetAllCircuits(): void {
  circuits.clear();
}

export function listAllCircuits(): Array<{ key: string } & CircuitState> {
  return Array.from(circuits.entries()).map(([key, st]) => ({ key, ...st }));
}
