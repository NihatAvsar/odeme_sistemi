import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { runPeriodic, createDrain } from "./lifecycle.js";
const latch = () => {
  let release!: () => void;
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
};
test("a real in-flight response completes before the DB closes; duplicate termination shares one drain", async () => {
  const seq: string[] = [],
    entered = latch(),
    finish = latch(),
    work = latch();
  const server = http.createServer(async (_req, res) => {
    entered.release();
    await finish.promise;
    seq.push("handler finished");
    res.end("saved");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(typeof address === "object" && address);
    const response = fetch("http://127.0.0.1:" + address.port);
    await entered.promise;
    const drain = createDrain({
      graceMs: 2000,
      force: () => assert.fail("premature force"),
      network: () =>
        new Promise<void>((r, j) =>
          server.close((err) => (err ? j(err) : r())),
        ),
      jobs: async () => {
        await work.promise;
        seq.push("job finished");
      },
      database: async () => {
        seq.push("database disconnected");
      },
    });
    const first = drain();
    assert.equal(drain(), first);
    work.release();
    finish.release();
    assert.equal(await (await response).text(), "saved");
    await first;
    assert.equal(seq.at(-1), "database disconnected");
    assert.equal(seq.length, 3);
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise((r) => server.close(r));
  }
});
test("background sweeps never overlap and shutdown waits instead of cancelling active work", async () => {
  let runs = 0;
  const current = latch(),
    began = latch();
  const stop = runPeriodic(
    5,
    async () => {
      runs++;
      began.release();
      await current.promise;
    },
    () => assert.fail("unexpected failure"),
  );
  await began.promise;
  await delay(25);
  assert.equal(runs, 1);
  let ended = false;
  const stopping = stop().then(() => {
    ended = true;
  });
  await delay(10);
  assert.equal(ended, false);
  current.release();
  await stopping;
  await delay(10);
  assert.equal(runs, 1);
});
test("one failing drain still completes the other work and disconnects; an expired grace invokes its stop action", async () => {
  let disconnected = 0,
    forced = 0;
  const waiting = latch();
  const stop = createDrain({
    graceMs: 5,
    network: async () => {
      throw Error("fixture");
    },
    jobs: () => waiting.promise,
    database: async () => {
      disconnected++;
    },
    force: () => {
      forced++;
      waiting.release();
    },
  });
  const fails = assert.rejects(stop(), /kapanışı/);
  await delay(20);
  await fails;
  assert.equal(disconnected, 1);
  assert.equal(forced, 1);
});
