const DEFAULT_SETTINGS = {
  feePerContract: 1.84,
  slippageTicks: 1,
  propAccountSize: 25000,
  propMaxDrawdown: 1500,
  propProfitTarget: 1500,
  webhookUrl: "",
  webhookToken: "",
};

const TICK_VALUE_BY_ROOT = {
  MNQ: 0.5,
  MES: 1.25,
  MYM: 0.5,
  M2K: 0.5,
  MGC: 1.0,
  MCL: 1.0,
  NQ: 5.0,
  ES: 12.5,
  YM: 5.0,
  RTY: 5.0,
  GC: 10.0,
  CL: 10.0,
};

function extractRoot(symbol) {
  const clean = String(symbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const roots = Object.keys(TICK_VALUE_BY_ROOT).sort((a, b) => b.length - a.length);
  for (const r of roots) {
    if (clean.startsWith(r)) return r;
  }
  return "";
}

function toCmeDateUtc5(tsMs) {
  const d = new Date(tsMs - 5 * 3600 * 1000);
  const shifted = d.getUTCHours() >= 18 ? new Date(d.getTime() + 24 * 3600 * 1000) : d;
  const pad = (n) => String(n).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

function applyRealism(trade, settings) {
  const qty = Math.max(1, Number(trade.qty || 1));
  const root = extractRoot(trade.symbol);
  const tickVal = TICK_VALUE_BY_ROOT[root] || 0.5;
  const fee = Math.round(Number(settings.feePerContract || 0) * qty * 100) / 100;
  const slip = Math.round(tickVal * Number(settings.slippageTicks || 0) * qty * 100) / 100;
  const netPnl = Math.round((Number(trade.grossPnl || 0) - fee - slip) * 100) / 100;
  return {
    ...trade,
    fee,
    slippage: slip,
    netPnl,
    cmeDate: toCmeDateUtc5(trade.exitTs),
  };
}

function computeStats(trades, settings) {
  let netPnl = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let wins = 0;
  let losses = 0;
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;

  const sorted = [...trades].sort((a, b) => a.exitTs - b.exitTs);
  for (const t of sorted) {
    const p = Number(t.netPnl ?? t.grossPnl ?? 0);
    netPnl = Math.round((netPnl + p) * 100) / 100;
    if (p > 0) {
      wins++;
      grossProfit = Math.round((grossProfit + p) * 100) / 100;
    } else if (p < 0) {
      losses++;
      grossLoss = Math.round((grossLoss + Math.abs(p)) * 100) / 100;
    }
    equity += p;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDrawdown) maxDrawdown = Math.round(dd * 100) / 100;
  }

  const total = sorted.length;
  const winRate = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 100) : 0;
  const profitFactor =
    grossLoss > 0 ? Math.round((grossProfit / grossLoss) * 100) / 100 : grossProfit > 0 ? 99.99 : 0;

  const maxDDLimit = Number(settings.propMaxDrawdown || 1500);
  const target = Number(settings.propProfitTarget || 1500);
  let evalStatus = "PASSING";
  if (maxDrawdown >= maxDDLimit) evalStatus = "BLOWN";
  else if (netPnl >= target) evalStatus = "PASSED";

  return {
    trades: total,
    wins,
    losses,
    winRate,
    netPnl,
    grossProfit,
    grossLoss,
    profitFactor,
    maxDrawdown,
    evalStatus,
  };
}

async function getState() {
  const data = await chrome.storage.local.get(["ft_runs", "ft_settings"]);
  return {
    runs: data.ft_runs || {},
    settings: { ...DEFAULT_SETTINGS, ...(data.ft_settings || {}) },
  };
}

function buildRunSummary(run, settings) {
  const all = Object.values(run.tradesById || {}).map((t) => applyRealism(t, settings));
  const startTs = Number(run.forwardStartTs || 0);
  const backtestTrades = startTs ? all.filter((t) => t.exitTs < startTs) : all;
  const forwardTrades = startTs ? all.filter((t) => t.exitTs >= startTs) : [];
  const backtest = computeStats(backtestTrades, settings);
  const forward = computeStats(forwardTrades, settings);

  let driftWarning = false;
  if (backtest.trades >= 10 && forward.trades >= 5 && backtest.profitFactor > 0) {
    if (forward.profitFactor < backtest.profitFactor * 0.7) driftWarning = true;
  }

  return {
    key: run.key,
    strategy: run.strategy,
    version: run.version,
    symbol: run.symbol,
    forwardStartTs: startTs,
    updatedAt: run.updatedAt,
    backtest,
    forward,
    driftWarning,
    allTrades: all.sort((a, b) => b.exitTs - a.exitTs),
  };
}

async function maybePostWebhook(settings, runKey, newTrades) {
  const url = (settings.webhookUrl || "").trim();
  if (!url || !newTrades.length) return { posted: false };
  try {
    const headers = { "Content-Type": "application/json" };
    if (settings.webhookToken) {
      headers["Authorization"] = `Bearer ${settings.webhookToken.trim()}`;
    }
    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        source: "pine-forward-tester",
        runKey,
        trades: newTrades,
      }),
    });
    return { posted: resp.ok, status: resp.status };
  } catch (e) {
    return { posted: false, error: e?.message || "Webhook error" };
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "FT_INGEST_TRADES") {
    (async () => {
      const { runs, settings } = await getState();
      const trades = Array.isArray(msg.payload?.trades) ? msg.payload.trades : [];
      let added = 0;
      const touchedKeys = new Set();
      const newlyAddedByRun = new Map();

      for (const t of trades) {
        const key = `${t.strategy}|${t.version}|${t.symbol}`;
        if (!runs[key]) {
          runs[key] = {
            key,
            strategy: t.strategy,
            version: t.version,
            symbol: t.symbol,
            forwardStartTs: 0,
            updatedAt: Date.now(),
            tradesById: {},
          };
        }
        if (!runs[key].tradesById[t.id]) {
          runs[key].tradesById[t.id] = t;
          added++;
          if (!newlyAddedByRun.has(key)) newlyAddedByRun.set(key, []);
          newlyAddedByRun.get(key).push(applyRealism(t, settings));
        }
        runs[key].updatedAt = Date.now();
        touchedKeys.add(key);
      }

      await chrome.storage.local.set({ ft_runs: runs });

      for (const [k, list] of newlyAddedByRun.entries()) {
        const startTs = Number(runs[k].forwardStartTs || 0);
        const forwardOnly = startTs ? list.filter((t) => t.exitTs >= startTs) : [];
        if (forwardOnly.length) {
          await maybePostWebhook(settings, k, forwardOnly);
        }
      }

      sendResponse({ ok: true, added, runsCount: Object.keys(runs).length });
    })();
    return true;
  }

  if (msg.type === "FT_GET_STATE") {
    (async () => {
      const { runs, settings } = await getState();
      const summaries = Object.values(runs)
        .map((r) => buildRunSummary(r, settings))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      sendResponse({ ok: true, runs: summaries, settings });
    })();
    return true;
  }

  if (msg.type === "FT_START_FORWARD") {
    (async () => {
      const { runs, settings } = await getState();
      const run = runs[msg.key];
      if (!run) {
        sendResponse({ ok: false, error: "Run not found." });
        return;
      }
      run.forwardStartTs = msg.reset ? 0 : Date.now();
      run.updatedAt = Date.now();
      await chrome.storage.local.set({ ft_runs: runs });
      sendResponse({ ok: true, run: buildRunSummary(run, settings) });
    })();
    return true;
  }

  if (msg.type === "FT_SAVE_SETTINGS") {
    (async () => {
      const { settings } = await getState();
      const next = { ...settings, ...(msg.settings || {}) };
      await chrome.storage.local.set({ ft_settings: next });
      sendResponse({ ok: true, settings: next });
    })();
    return true;
  }

  if (msg.type === "FT_DELETE_RUN") {
    (async () => {
      const { runs } = await getState();
      delete runs[msg.key];
      await chrome.storage.local.set({ ft_runs: runs });
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});
