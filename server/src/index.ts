import "./config/load-env.js";
import { createDrain } from "./lib/lifecycle.js";
import { prisma } from "./lib/prisma.js";
import { startSessionCleanup } from "./auth/maintenance.js";
import http from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { realtimeGateway } from "./lib/realtime.js";
import { startTableReleaseSweeper } from "./services/table-release.service.js";

const app = createApp();
const server = http.createServer(app);

realtimeGateway.attach(server, app.get("trust proxy fn"));
const jobs: Array<() => Promise<void>> = [];
const drain = createDrain({
  network: () => realtimeGateway.close(),
  jobs: async () => {
    await Promise.all(jobs.map((stop) => stop()));
  },
  database: () => prisma.$disconnect(),
  graceMs: 15_000,
  force: () => {
    console.error("Kapanış süresi doldu.");
    process.exit(1);
  },
});
const onStop = () => {
  void drain().catch(() => {
    console.error("Uygulama temiz biçimde kapatılamadı.");
    process.exitCode = 1;
  });
};
process.on("SIGINT", onStop);
process.on("SIGTERM", onStop);

server.listen(env.port, env.host, () => {
  jobs.push(startTableReleaseSweeper(), startSessionCleanup());
  // eslint-disable-next-line no-console
  console.log(
    `Server listening on http://${env.host.includes(":") ? "[" + env.host + "]" : env.host}:${env.port}`,
  );
});
