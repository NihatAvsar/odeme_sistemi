import assert from "node:assert/strict";
import test from "node:test";
import { observeDuration, renderMetrics, resetMetrics } from "./metrics.js";
test("duration count and sum use the metric name suffix before the Prometheus label block", () => {
  resetMetrics();
  for (const seconds of [0.25, 0.5])
    observeDuration("http_request_duration_seconds", seconds, {
      method: "GET",
      route: "/ready",
    });
  const evidence = renderMetrics().split("\n");
  assert.ok(
    evidence.includes(
      'http_request_duration_seconds_count{method="GET",route="/ready"} 2',
    ),
  );
  assert.ok(
    evidence.includes(
      'http_request_duration_seconds_sum{method="GET",route="/ready"} 0.75',
    ),
  );
  assert.ok(
    !evidence.some((s) => s.includes("}_count") || s.includes("}_sum")),
  );
  resetMetrics();
});
