const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

const run = promisify(execFile);

const SUPPORTED_PLATFORMS = new Set(["darwin", "linux"]);

function isSupportedPlatform(platform = process.platform) {
  return SUPPORTED_PLATFORMS.has(platform);
}

function makeMatcher(specs) {
  const ranges = [];
  for (const spec of Array.isArray(specs) ? specs : []) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(String(spec).trim());
    if (!m) continue;
    const lo = Number(m[1]);
    const hi = m[2] === undefined ? lo : Number(m[2]);
    if (!Number.isInteger(lo) || lo < 1 || lo > 65535) continue;
    if (!Number.isInteger(hi) || hi < 1 || hi > 65535) continue;
    ranges.push(lo <= hi ? [lo, hi] : [hi, lo]);
  }
  return (port) => ranges.some(([lo, hi]) => port >= lo && port <= hi);
}

function parseLsof(stdout) {
  const found = new Map();
  let pid = 0;
  let cmd = "";
  let freshPid = false;
  for (const line of String(stdout).split("\n")) {
    const tag = line[0];
    const val = line.slice(1);
    if (tag === "p") {
      pid = Number(val) || 0;
      cmd = "";
      freshPid = true;
    } else if (tag === "c") {
      // !critical: a command line with no preceding pid means truncated lsof output.
      // Inheriting the previous pid here would make the kill target a different process.
      if (!freshPid) pid = 0;
      cmd = val;
      freshPid = false;
    } else if (tag === "n") {
      const port = Number(val.slice(val.lastIndexOf(":") + 1));
      if (!pid || !Number.isInteger(port) || port <= 0 || port > 65535) continue;
      const key = `${port}:${pid}`;
      if (!found.has(key)) found.set(key, { port, pid, cmd });
    }
  }
  return [...found.values()].sort((a, b) => a.port - b.port || a.pid - b.pid);
}

async function listListeningPorts(keep) {
  if (!isSupportedPlatform()) return [];
  let stdout = "";
  try {
    ({ stdout } = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"], { timeout: 5000 }));
  } catch (err) {
    // lsof exits 1 when nothing matches; its partial stdout is still well formed.
    if (typeof err?.stdout !== "string") throw err;
    stdout = err.stdout;
  }
  return parseLsof(stdout).filter((p) => keep(p.port));
}

function parseCwd(stdout) {
  for (const line of String(stdout).split("\n")) {
    if (line[0] === "n") return line.slice(1);
  }
  return "";
}

async function packageName(cwd) {
  if (!cwd) return "";
  try {
    const raw = await readFile(path.join(cwd, "package.json"), "utf8");
    const name = JSON.parse(raw)?.name;
    return typeof name === "string" ? name : "";
  } catch {
    return "";
  }
}

/**
 * lsof truncates COMMAND to nine characters, so every JS dev server reports as
 * "node". The identity a developer actually needs is the project, so prefer the
 * package.json name at the process working directory and fall back outward.
 */
function appLabel({ pkg, cwd, command, cmd }) {
  if (pkg) return pkg;
  const argv = String(command).trim().split(/\s+/).filter(Boolean);
  const script = argv.find((a) => /\.(m?[jt]s|py|rb)$/.test(a));
  if (script) return path.basename(script);
  // "/" and the home directory name nobody as an app; basename("/") is also "".
  const generic = new Set(["/", os.homedir(), os.tmpdir()]);
  if (cwd && !generic.has(cwd)) return path.basename(cwd);
  const bin = argv[0] ? path.basename(argv[0]) : "";
  return bin || cmd || "unknown";
}

const describeCache = new Map();

async function describeProcess(pid, cmd = "") {
  if (!Number.isInteger(pid) || pid <= 0) return { cwd: "", command: "", app: cmd };
  // pids get recycled, so the lsof command name is part of the cache identity.
  const key = `${pid}:${cmd}`;
  const hit = describeCache.get(key);
  if (hit) return hit;

  const [cwd, command] = await Promise.all([
    run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-F", "n"], { timeout: 4000 })
      .then((r) => parseCwd(r.stdout))
      .catch(() => ""),
    run("ps", ["-p", String(pid), "-o", "command="], { timeout: 4000 })
      .then((r) => r.stdout.trim())
      .catch(() => ""),
  ]);
  const pkg = await packageName(cwd);
  const described = { cwd, command, app: appLabel({ pkg, cwd, command, cmd }) };
  if (describeCache.size > 200) describeCache.clear();
  describeCache.set(key, described);
  return described;
}

module.exports = { isSupportedPlatform, makeMatcher, parseLsof, listListeningPorts, parseCwd, appLabel, describeProcess };
