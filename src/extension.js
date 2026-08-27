const vscode = require("vscode");
const { isSupportedPlatform, makeMatcher, listListeningPorts, describeProcess } = require("./ports");
const { probeAll, pruneProbeCache, overallState, SERVING, WAKING } = require("./probe");
const { portSummary, shorten, health, killPrompt } = require("./format");

const STATUS = {
  idle: { icon: "circle-outline", color: "descriptionForeground", word: "idle" },
  [SERVING]: { icon: "circle-filled", color: "charts.green", word: "serving" },
  [WAKING]: { icon: "circle-filled", color: "charts.yellow", word: "starting" },
};

const BTN = {
  open: { iconPath: new vscode.ThemeIcon("globe"), tooltip: "Open in browser" },
  copy: { iconPath: new vscode.ThemeIcon("clippy"), tooltip: "Copy http://localhost:PORT" },
  force: { iconPath: new vscode.ThemeIcon("zap"), tooltip: "Force kill (SIGKILL)" },
};

const cfg = () => vscode.workspace.getConfiguration("devports");
const urlFor = (e) => `http://localhost:${e.port}`;
// $(icon) inside a QuickPickItem label always renders monochrome. The renderer
// only applies a colour via iconPath, where it reads ThemeIcon.color.
const dotFor = (state) => {
  const look = STATUS[state] ?? STATUS[SERVING];
  return new vscode.ThemeIcon(look.icon, new vscode.ThemeColor(look.color));
};

function activate(context) {
  const item = vscode.window.createStatusBarItem("devports.status", vscode.StatusBarAlignment.Right, 60);
  item.name = "DevPorts";
  item.command = "devports.show";
  context.subscriptions.push(item);

  let entries = [];
  let timer;
  const probeCache = new Map();

  if (!isSupportedPlatform()) {
    item.text = "$(circle-slash) DevPorts";
    item.tooltip = "DevPorts needs lsof — macOS and Linux only.";
    item.show();
    return;
  }

  async function scan() {
    try {
      const found = await listListeningPorts(makeMatcher(cfg().get("ranges", [])));
      pruneProbeCache(probeCache, found);
      const probed = cfg().get("healthCheck", true)
        ? await probeAll(found, cfg().get("healthTimeoutMs", 900), probeCache)
        : found.map((e) => ({ ...e, state: SERVING, status: null }));
      // describeProcess is memoised per pid, so this costs subprocesses once and
      // then keeps every later paint of the dropdown instant.
      entries = await Promise.all(
        probed.map(async (e) => ({ ...e, ...(await describeProcess(e.pid, e.cmd)) })),
      );
    } catch (err) {
      entries = [];
      item.color = new vscode.ThemeColor("charts.red");
      item.text = "$(error) DevPorts";
      item.tooltip = `DevPorts: port scan failed — ${err.message}`;
      item.show();
      return;
    }
    render();
  }

  function render() {
    const look = STATUS[overallState(entries)];
    item.color = new vscode.ThemeColor(look.color);
    if (entries.length === 0) {
      item.text = `$(${look.icon}) All inactive`;
      item.tooltip = new vscode.MarkdownString(
        `**DevPorts** — all inactive. Nothing listening in \`${cfg().get("ranges", []).join("`, `")}\`.`,
      );
    } else {
      item.text = `$(${look.icon}) ${portSummary(entries.map((e) => e.port))}`;
      item.tooltip = new vscode.MarkdownString(
        [
          `**DevPorts** — ${entries.length} listening, ${look.word}`,
          "",
          ...entries.map((e) => `\`${e.port}\` **${e.app}** — ${health(e)} (pid ${e.pid})`),
          "",
          "_Click to manage._",
        ].join("\n"),
      );
    }
    item.show();
  }

  function toItems(list) {
    if (list.length === 0) {
      return [
        {
          iconPath: dotFor("idle"),
          label: "All inactive",
          description: "no dev servers running",
          detail: `$(search) watching ${cfg().get("ranges", []).join(", ")}`,
        },
      ];
    }
    return [
      ...list.map((e) => ({
        iconPath: dotFor(e.state),
        label: `${e.port}`,
        description: `${e.app ?? e.cmd}  ·  ${e.cmd}  ·  ${health(e)}  ·  pid ${e.pid}`,
        detail: e.cwd ? `$(folder-opened) ${shorten(e.cwd)}` : e.command || undefined,
        buttons: [BTN.open, BTN.copy, BTN.force],
        entry: e,
      })),
      { label: "", kind: vscode.QuickPickItemKind.Separator },
      { label: `$(flame) Kill all ${list.length} ports`, killAll: true },
    ];
  }

  function kill(entry, signal) {
    try {
      process.kill(entry.pid, signal);
      vscode.window.setStatusBarMessage(`DevPorts: ${signal} sent to :${entry.port} (${entry.app})`, 3000);
      return true;
    } catch (err) {
      vscode.window.showWarningMessage(`DevPorts: could not kill :${entry.port} — ${err.message}`);
      return false;
    }
  }

  function show() {
    const qp = vscode.window.createQuickPick();
    qp.title = "DevPorts";
    qp.placeholder = "Enter kills (SIGTERM)  ·  buttons: open, copy URL, force kill";
    qp.matchOnDescription = true;
    qp.matchOnDetail = true;
    qp.buttons = [{ iconPath: new vscode.ThemeIcon("refresh"), tooltip: "Rescan" }];
    // Paint from the last background poll first. Rescanning before this point is
    // what made the dropdown wait a full health-check timeout before appearing.
    qp.items = toItems(entries);
    qp.show();

    let live = true;
    qp.onDidHide(() => {
      live = false;
      qp.dispose();
    });

    async function refreshItems({ recheck = false } = {}) {
      qp.busy = true;
      if (recheck) probeCache.clear();
      await scan();
      if (!live) return;
      const active = qp.activeItems[0]?.entry?.port;
      qp.items = toItems(entries);
      const same = qp.items.find((i) => i.entry?.port === active);
      if (same) qp.activeItems = [same];
      qp.busy = false;
    }

    qp.onDidTriggerButton(() => void refreshItems({ recheck: true }));

    qp.onDidTriggerItemButton(async ({ item: picked, button }) => {
      const e = picked.entry;
      if (!e) return;
      if (button === BTN.open) {
        await vscode.env.openExternal(vscode.Uri.parse(urlFor(e)));
      } else if (button === BTN.copy) {
        await vscode.env.clipboard.writeText(urlFor(e));
        vscode.window.setStatusBarMessage(`DevPorts: copied ${urlFor(e)}`, 3000);
      } else if (button === BTN.force && kill(e, "SIGKILL")) {
        setTimeout(() => void refreshItems(), 400);
      }
    });

    qp.onDidAccept(async () => {
      const picked = qp.selectedItems[0];
      if (picked?.killAll) {
        qp.hide();
        await killAll();
        return;
      }
      if (!picked?.entry) return;
      kill(picked.entry, "SIGTERM");
      setTimeout(() => void refreshItems(), 400);
    });

    void refreshItems();
  }

  async function killAll() {
    await scan();
    if (entries.length === 0) {
      vscode.window.showInformationMessage("DevPorts: nothing to kill.");
      return;
    }
    const prompt = killPrompt(entries);
    const go = await vscode.window.showWarningMessage(
      prompt.message,
      { modal: true, detail: prompt.detail },
      prompt.confirmLabel,
    );
    if (go !== prompt.confirmLabel) return;
    for (const e of entries) kill(e, "SIGTERM");
    setTimeout(() => void scan(), 500);
  }

  function schedule() {
    clearInterval(timer);
    timer = setInterval(() => void scan(), Math.max(1, cfg().get("refreshSeconds", 5)) * 1000);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("devports.show", show),
    vscode.commands.registerCommand("devports.killAll", killAll),
    vscode.commands.registerCommand("devports.refresh", () => {
      probeCache.clear();
      void scan();
    }),
    { dispose: () => clearInterval(timer) },
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("devports")) {
        schedule();
        void scan();
      }
    }),
  );

  schedule();
  void scan();
}

function deactivate() {}

module.exports = { activate, deactivate };
