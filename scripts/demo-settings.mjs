/** Pure input validation; never include the DSN or other credentials in errors. */
export function localDemoSettings(env) {
  if (
    env.NODE_ENV === "production" ||
    (env.PAYMENT_PROVIDER && env.PAYMENT_PROVIDER !== "mock-stripe")
  ) {
    throw new Error(
      "Demo yalnız yerel simülatörle çalışır. Üretim veya sağlayıcı ayarlarına dokunulmadı.",
    );
  }
  let parsed;
  try {
    parsed = new URL(env.DATABASE_URL ?? "");
  } catch {
    throw new Error(
      "server/.env içindeki yerel demo DATABASE_URL ayarını kontrol edin.",
    );
  }
  if (
    parsed.protocol !== "mysql:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) ||
    !parsed.username ||
    !["/restaurant_demo", "/odeme_demo", "/odeme_team_demo"].includes(
      parsed.pathname,
    ) ||
    parsed.hash
  ) {
    throw new Error(
      "Yalnız loopback adresinde restaurant_demo, odeme_demo veya odeme_team_demo adlı demo veritabanı kullanılabilir.",
    );
  }
  function port(value, fallback) {
    const raw = value || String(fallback);
    if (!/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > 65535)
      throw new Error("Demo portları 1–65535 arasında sayılar olmalıdır.");
    return Number(raw);
  }
  const apiPort = port(env.DEMO_API_PORT, 3000),
    sitePort = port(env.DEMO_SITE_PORT, 5173);
  if (apiPort === sitePort)
    throw new Error("Demo API ve site için farklı port seçin.");
  // Explicit IPv4 on every URL and listener, so Windows' localhost IPv6 preference cannot split the clients/cookies.
  return {
    databaseUrl: parsed.href,
    apiPort,
    sitePort,
    api: "http://127.0.0.1:" + apiPort,
    site: "http://127.0.0.1:" + sitePort,
  };
}
