const runSelect = document.getElementById("runSelect");
const btnScan = document.getElementById("btnScan");
const btnSettings = document.getElementById("btnSettings");
const btnSaveSettings = document.getElementById("btnSaveSettings");
const btnToggleForward = document.getElementById("btnToggleForward");
const btnCsv = document.getElementById("btnCsv");
const btnJson = document.getElementById("btnJson");
const emptyState = document.getElementById("emptyState");
const runView = document.getElementById("runView");
const settingsPanel = document.getElementById("settingsPanel");
const statusPill = document.getElementById("statusPill");

let state = { runs: [], settings: {} };
let selectedKey = "";

function setStatus(msg, kind) {
  statusPill.className = "status-pill mono" + (kind ? " " + kind : "");
  statusPill.textContent = msg;
}

function fmtSigned(v) {
  const n = Number(v || 0);
  const abs = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n > 0 ? "+$" : n < 0 ? "-$" : "$") + abs;
}

function fmtDd(v) {
  const n = Math.abs(Number(v || 0));
  const formatted = n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n > 0 ? "-$" : "$") + formatted;
}

function activeRun() {
  return state.runs.find((r) => r.key === selectedKey) || state.runs[0] || null;
}

function render() {
  runSelect.innerHTML = "";
  if (!state.runs.length) {
    runSelect.innerHTML = '<option value="">No strategy runs yet</option>';
    emptyState.classList.remove("hidden");
    runView.classList.add("hidden");
    btnToggleForward.disabled = true;
    return;
  }

  emptyState.classList.add("hidden");
  runView.classList.remove("hidden");
  btnToggleForward.disabled = false;

  for (const r of state.runs) {
    const opt = document.createElement("option");
    opt.value = r.key;
    opt.textContent = `${r.strategy} · ${r.version} · ${r.symbol}`;
    runSelect.appendChild(opt);
  }

  const run = activeRun();
  selectedKey = run.key;
  runSelect.value = selectedKey;

  const isStarted = run.forwardStartTs > 0;
  btnToggleForward.textContent = isStarted ? "Reset Split" : "Start Forward";
  btnToggleForward.className = isStarted ? "btn sm" : "btn sm green";

  document.getElementById("fwSince").textContent = isStarted
    ? "Forward since " + new Date(run.forwardStartTs).toLocaleDateString()
    : "Backtest only — click Start Forward";

  const bt = run.backtest;
  const fw = run.forward;

  const btPnlEl = document.getElementById("btPnl");
  btPnlEl.textContent = fmtSigned(bt.netPnl);
  btPnlEl.className = "pane-pnl mono num " + (bt.netPnl > 0 ? "pos" : bt.netPnl < 0 ? "neg" : "");
  document.getElementById("btCount").textContent = bt.trades + "t";
  document.getElementById("btPf").textContent = bt.trades ? bt.profitFactor.toFixed(2) : "—";
  document.getElementById("btWr").textContent = bt.trades ? bt.winRate + "%" : "—";
  document.getElementById("btDd").textContent = fmtDd(bt.maxDrawdown);

  const fwPnlEl = document.getElementById("fwPnl");
  fwPnlEl.textContent = fmtSigned(fw.netPnl);
  fwPnlEl.className = "pane-pnl mono num " + (fw.netPnl > 0 ? "pos" : fw.netPnl < 0 ? "neg" : "");
  document.getElementById("fwCount").textContent = fw.trades + "t";
  document.getElementById("fwPf").textContent = fw.trades ? fw.profitFactor.toFixed(2) : "—";
  document.getElementById("fwWr").textContent = fw.trades ? fw.winRate + "%" : "—";
  document.getElementById("fwDd").textContent = fmtDd(fw.maxDrawdown);

  const driftTag = document.getElementById("driftTag");
  driftTag.className = run.driftWarning ? "tag warn" : "tag hidden";

  const evalTag = document.getElementById("evalTag");
  const evalStatus = isStarted ? fw.evalStatus : bt.evalStatus;
  evalTag.textContent = evalStatus;
  evalTag.className =
    "tag " + (evalStatus === "BLOWN" ? "err" : evalStatus === "PASSED" ? "ok" : "ok");

  const target = Number(state.settings.propProfitTarget || 1500);
  const activePnl = isStarted ? fw.netPnl : bt.netPnl;
  const pct = Math.max(0, Math.min(100, Math.round((activePnl / target) * 100)));
  document.getElementById("evalLabel").textContent = isStarted ? "Forward Eval Target" : "Backtest Eval Target";
  document.getElementById("evalNums").textContent = `${fmtSigned(activePnl)} / $${target.toLocaleString()}`;
  const fill = document.getElementById("evalFill");
  fill.style.width = (activePnl < 0 ? 100 : pct) + "%";
  fill.className = activePnl < 0 || evalStatus === "BLOWN" ? "eval-fill bad" : "eval-fill";
}

function hydrateSettingsForm() {
  const s = state.settings;
  document.getElementById("inFee").value = s.feePerContract ?? 1.84;
  document.getElementById("inSlip").value = s.slippageTicks ?? 1;
  document.getElementById("inMaxDd").value = s.propMaxDrawdown ?? 1500;
  document.getElementById("inTarget").value = s.propProfitTarget ?? 1500;
  document.getElementById("inWebhook").value = s.webhookUrl || "";
  document.getElementById("inToken").value = s.webhookToken || "";
}

async function loadState() {
  const res = await chrome.runtime.sendMessage({ type: "FT_GET_STATE" });
  if (res?.ok) {
    state = { runs: res.runs || [], settings: res.settings || {} };
    hydrateSettingsForm();
    render();
  }
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

runSelect.addEventListener("change", () => {
  selectedKey = runSelect.value;
  render();
});

btnSettings.addEventListener("click", () => {
  settingsPanel.classList.toggle("hidden");
});

btnSaveSettings.addEventListener("click", async () => {
  const next = {
    feePerContract: Number(document.getElementById("inFee").value || 0),
    slippageTicks: Number(document.getElementById("inSlip").value || 0),
    propMaxDrawdown: Number(document.getElementById("inMaxDd").value || 1500),
    propProfitTarget: Number(document.getElementById("inTarget").value || 1500),
    webhookUrl: document.getElementById("inWebhook").value.trim(),
    webhookToken: document.getElementById("inToken").value.trim(),
  };
  await chrome.runtime.sendMessage({ type: "FT_SAVE_SETTINGS", settings: next });
  settingsPanel.classList.add("hidden");
  await loadState();
  setStatus("✓ Realism & prop rules saved.", "ok");
});

btnToggleForward.addEventListener("click", async () => {
  const run = activeRun();
  if (!run) return;
  const reset = run.forwardStartTs > 0;
  const res = await chrome.runtime.sendMessage({ type: "FT_START_FORWARD", key: run.key, reset });
  if (res?.ok) {
    await loadState();
    setStatus(
      reset ? "Split reset — all trades back in Backtest." : "✓ Forward test started — future trades track live.",
      reset ? "warn" : "ok"
    );
  }
});

btnScan.addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.includes("tradingview.com")) {
      setStatus("Open a TradingView chart tab first.", "warn");
      return;
    }
    const res = await chrome.tabs.sendMessage(tab.id, { type: "FT_SCAN_NOW" });
    if (!res?.ok) {
      setStatus(res?.error || "Scan failed.", "err");
      return;
    }
    if (!res.scan?.trades?.length) {
      setStatus("Open Strategy Tester → List of Trades, then Scan.", "warn");
      return;
    }
    await loadState();
    const added = res.ingest?.added || 0;
    setStatus(
      added > 0
        ? `✓ Captured +${added} new trade${added === 1 ? "" : "s"} (${res.scan.trades.length} total)`
        : `✓ Up to date (${res.scan.trades.length} trades synced)`,
      "ok"
    );
  } catch {
    setStatus("Reload TradingView tab once to connect.", "warn");
  }
});

btnCsv.addEventListener("click", () => {
  const run = activeRun();
  if (!run) return;
  const header = "bucket,cme_date,strategy,version,setup,symbol,side,qty,entry_price,exit_price,gross_pnl,fee,slippage,net_pnl,exit_time\n";
  const rows = run.allTrades
    .map((t) => {
      const bucket = run.forwardStartTs && t.exitTs >= run.forwardStartTs ? "forward" : "backtest";
      return [
        bucket,
        t.cmeDate,
        t.strategy,
        t.version,
        `"${String(t.setup || "").replace(/"/g, '""')}"`,
        t.symbol,
        t.side,
        t.qty,
        t.entryPrice ?? "",
        t.exitPrice ?? "",
        t.grossPnl,
        t.fee,
        t.slippage,
        t.netPnl,
        `"${String(t.exitTime || "").replace(/"/g, '""')}"`,
      ].join(",");
    })
    .join("\n");
  downloadFile(`${run.strategy}_${run.version}_${run.symbol}.csv`, header + rows, "text/csv");
  setStatus("✓ Exported CSV.", "ok");
});

btnJson.addEventListener("click", () => {
  const run = activeRun();
  if (!run) return;
  downloadFile(`${run.strategy}_${run.version}_${run.symbol}.json`, JSON.stringify(run, null, 2), "application/json");
  setStatus("✓ Exported JSON snapshot.", "ok");
});

loadState();
