const os = require("node:os");
const path = require("node:path");
const { WAKING } = require("./probe");

const INLINE_LIMIT = 3;

/** Beyond a few ports the numbers stop fitting the status bar; the tooltip still lists them all. */
function portSummary(ports) {
  if (ports.length === 0) return "All inactive";
  if (ports.length > INLINE_LIMIT) return `${ports.length} active`;
  return ports.join(", ");
}

function shorten(dir) {
  const home = os.homedir();
  if (!dir) return "";
  return dir === home ? "~" : dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir;
}

function health(entry) {
  if (entry.state === WAKING) return "not answering";
  // status stays null when the health check is switched off; claiming a failure
  // there would report a probe that never ran.
  return typeof entry.status === "number" ? `HTTP ${entry.status}` : "listening";
}

/**
 * Builds the confirmation for a bulk kill. A port that never answered HTTP may be
 * a database or a debugger rather than a dev server, so it is called out by name
 * instead of being buried in a count.
 */
function killPrompt(entries) {
  const risky = entries.filter((e) => e.state === WAKING);
  const ordered = [...entries].sort(
    (a, b) => Number(a.state === WAKING) - Number(b.state === WAKING) || a.port - b.port,
  );
  const lines = ordered.map((e) => `:${e.port}  ${e.app}  ·  ${health(e)}  ·  pid ${e.pid}`);

  const notes = [];
  if (risky.length === 1) {
    notes.push(`${risky[0].app} never answered HTTP — it may not be a dev server.`);
  } else if (risky.length > 1) {
    notes.push(`${risky.length} of these never answered HTTP — they may not be dev servers.`);
  }
  notes.push("Each gets SIGTERM, the same signal Ctrl-C sends.");

  const one = entries.length === 1;
  return {
    message: one ? `Kill ${entries[0].app} on :${entries[0].port}?` : `Kill ${entries.length} processes?`,
    detail: [...lines, "", ...notes].join("\n"),
    confirmLabel: one ? "Kill" : `Kill ${entries.length}`,
  };
}

module.exports = { portSummary, shorten, health, killPrompt, INLINE_LIMIT };
