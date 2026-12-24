import assert from "node:assert/strict";
import test from "node:test";
import { readListener } from "./listener.js";
test("local startup does not expose the demo to other interfaces; operator may choose an explicit proxy interface", () => {
  assert.deepEqual(readListener({}), { host: "127.0.0.1", port: 3000 });
  assert.deepEqual(readListener({ BIND_ADDRESS: "::1", PORT: "8000" }), {
    host: "::1",
    port: 8000,
  });
  assert.deepEqual(readListener({ BIND_ADDRESS: "0.0.0.0", PORT: "3001" }), {
    host: "0.0.0.0",
    port: 3001,
  });
  for (const host of ["*", "0.0.0.0:3000", "http://127.0.0.1", ""])
    assert.throws(() => readListener({ BIND_ADDRESS: host }));
  for (const port of ["3000.5", "0", "-1", "80;", "65536", ""])
    assert.throws(() => readListener({ PORT: port }));
});
