const http = require("node:http");

const SERVING = "serving";
const WAKING = "waking";

/**
 * A port that never answers is usually not an HTTP service at all (a database, a
 * debugger). Retrying it forever would keep writing to logs for no new information.
 */
const MAX_ATTEMPTS = 5;

/**
 * A LISTEN socket is always TCP-connectable, so a connect test proves nothing.
 * Only an actual HTTP reply distinguishes "serving traffic" from "bound but not
 * answering yet" (compiling, hung, or simply not an HTTP service).
 */
function probeHttp(port, timeoutMs = 900) {
  return new Promise((resolve) => {
    const req = http.request(
      { host: "127.0.0.1", port, method: "HEAD", path: "/", timeout: timeoutMs, agent: false },
      (res) => {
        res.resume();
        resolve({ state: SERVING, status: res.statusCode ?? null });
      },
    );
    const giveUp = () => {
      req.destroy();
      resolve({ state: WAKING, status: null });
    };
    req.on("timeout", giveUp);
    req.on("error", giveUp);
    req.end();
  });
}

const cacheKey = (entry) => `${entry.pid}:${entry.port}`;

/** A settled verdict needs no further requests, which is what keeps dev server logs clean. */
function isSettled(hit) {
  return Boolean(hit) && (hit.state === SERVING || hit.attempts >= MAX_ATTEMPTS);
}

async function probeAll(entries, timeoutMs, cache) {
  return Promise.all(
    entries.map(async (entry) => {
      const key = cacheKey(entry);
      const hit = cache?.get(key);
      if (isSettled(hit)) return { ...entry, state: hit.state, status: hit.status };
      const result = await probeHttp(entry.port, timeoutMs);
      cache?.set(key, { ...result, attempts: (hit?.attempts ?? 0) + 1 });
      return { ...entry, ...result };
    }),
  );
}

/** Drops verdicts for processes that are gone so a recycled pid is never trusted. */
function pruneProbeCache(cache, entries) {
  if (!cache) return;
  const alive = new Set(entries.map(cacheKey));
  for (const key of cache.keys()) if (!alive.has(key)) cache.delete(key);
}

function overallState(entries) {
  if (entries.length === 0) return "idle";
  return entries.some((e) => e.state === WAKING) ? WAKING : SERVING;
}

module.exports = { probeHttp, probeAll, pruneProbeCache, overallState, SERVING, WAKING, MAX_ATTEMPTS };
