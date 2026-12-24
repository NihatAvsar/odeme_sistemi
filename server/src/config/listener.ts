import { isIP } from "node:net";

/** No implicit LAN listener: opt in to a known interface when deploying behind a proxy. */
export function readListener(config: NodeJS.ProcessEnv) {
  const host = config.BIND_ADDRESS ?? "127.0.0.1";
  if (!isIP(host))
    throw new Error("BIND_ADDRESS must be an explicit IPv4 or IPv6 address.");
  const raw = config.PORT ?? "3000";
  if (!/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > 65535)
    throw new Error("PORT must be between 1 and 65535.");
  return { host, port: Number(raw) };
}
