/** One instance per background job; during shutdown no new work starts and the current tick is allowed to settle. */
export function runPeriodic(
  interval: number,
  task: () => Promise<unknown>,
  report: () => void,
) {
  let running: Promise<void> | undefined;
  let stopped = false;
  const tick = () => {
    if (stopped || running) return;
    running = Promise.resolve()
      .then(task)
      .then(() => undefined, report)
      .finally(() => {
        running = undefined;
      });
  };
  tick();
  const timer = setInterval(tick, interval);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}

interface Drain {
  network: () => Promise<void>;
  jobs: () => Promise<void>;
  database: () => Promise<void>;
  /** Last resort after the bounded grace; the real service exits non-zero. */
  force: () => void;
  graceMs: number;
}

/** Idempotent even if SIGINT and SIGTERM arrive together. Database remains available to existing handlers. */
export function createDrain({
  network,
  jobs,
  database,
  force,
  graceMs,
}: Drain) {
  let pending: Promise<void> | undefined;
  return () => {
    pending ??= Promise.resolve().then(async () => {
      const deadline = setTimeout(force, graceMs);
      deadline.unref();
      try {
        const tasks = await Promise.allSettled([
          Promise.resolve().then(network),
          Promise.resolve().then(jobs),
        ]);
        await database();
        if (tasks.some((r) => r.status === "rejected"))
          throw new Error("Bazı işlerin kapanışı doğrulanamadı.");
      } finally {
        clearTimeout(deadline);
      }
    });
    return pending;
  };
}
