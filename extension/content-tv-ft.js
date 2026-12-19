(() => {
  if (window.__PINE_FT_LOADED__) return;
  window.__PINE_FT_LOADED__ = true;

  let scanTimer = null;
  let lastDigest = "";

  const MONTHS = {
    jan: 0,
    feb: 1,
    mar: 2,
    apr: 3,
    may: 4,
    jun: 5,
    jul: 6,
    aug: 7,
    sep: 8,
    oct: 9,
    nov: 10,
    dec: 11,
  };

  function cleanText(el) {
    return (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  }

  function parseNumber(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).replace(/[\u2212\u2013\u2014]/g, "-").trim();
    if (!s || s === "-") return null;
    const isParenNeg = /^\(.*\)$/.test(s);
    const cleaned = s.replace(/[^0-9.\-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === ".") return null;
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return null;
    return isParenNeg ? -Math.abs(n) : n;
  }

  function cleanSymbol(raw) {
    if (!raw) return "";
    return String(raw)
      .split(/[\s\n]+/)[0]
      .replace(/^.*:/, "")
      .toUpperCase()
      .replace(/[^A-Z0-9._!-]/g, "")
      .slice(0, 24);
  }

  function parseTimeMs(raw, now = new Date()) {
    if (!raw) return 0;
    const s = String(raw).replace(/\s+/g, " ").trim();
    if (!s) return 0;

    // Today, HH:MM(:SS)? or Yesterday, HH:MM(:SS)?
    const rel = s.match(/^(today|yesterday),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/i);
    if (rel) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(rel[2]), Number(rel[3]), Number(rel[4] || 0));
      if (rel[1].toLowerCase() === "yesterday") {
        d.setDate(d.getDate() - 1);
      }
      return d.getTime();
    }

    // YYYY-MM-DD HH:MM(:SS)?
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (iso) {
      return new Date(
        Number(iso[1]),
        Number(iso[2]) - 1,
        Number(iso[3]),
        Number(iso[4]),
        Number(iso[5]),
        Number(iso[6] || 0)
      ).getTime();
    }

    // MM/DD/YYYY HH:MM(:SS)?
    const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (us) {
      return new Date(
        Number(us[3]),
        Number(us[1]) - 1,
        Number(us[2]),
        Number(us[4]),
        Number(us[5]),
        Number(us[6] || 0)
      ).getTime();
    }

    // Mon DD, YYYY, HH:MM(:SS)? or Mon DD, HH:MM(:SS)? (2026 TradingView format)
    const mon = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2})(?:,?\s+(\d{4}))?,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (mon) {
      const mIdx = MONTHS[mon[1].slice(0, 3).toLowerCase()];
      if (mIdx !== undefined) {
        let year = mon[3] ? Number(mon[3]) : now.getFullYear();
        let d = new Date(year, mIdx, Number(mon[2]), Number(mon[4]), Number(mon[5]), Number(mon[6] || 0));
        // If year was omitted and parsed date is >2 days in the future, it belongs to the previous year
        if (!mon[3] && d.getTime() - now.getTime() > 2 * 86400_000) {
          d = new Date(year - 1, mIdx, Number(mon[2]), Number(mon[4]), Number(mon[5]), Number(mon[6] || 0));
        }
        return d.getTime();
      }
    }

    const parsed = Date.parse(s.replace(/,\s*(\d{1,2}:\d{2})/, " $1"));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  // Parse structured Pine Script tag from Signal / Comment column:
  // e.g. "ft:orb|v2|ny_open|sl=27440|tp=27520" or "orb|v2|setup"
  function parsePineTag(raw) {
    const out = { strategy: "", version: "v1", setup: "", sl: null, tp: null };
    if (!raw) return out;
    const text = String(raw).trim();
    const cleaned = text.replace(/^ft:/i, "");
    const parts = cleaned.split("|").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      out.strategy = parts[0].slice(0, 32);
      if (/^v\d+/i.test(parts[1])) {
        out.version = parts[1].toLowerCase().slice(0, 12);
        for (let i = 2; i < parts.length; i++) {
          const kv = parts[i].split("=");
          if (kv.length === 2) {
            const k = kv[0].toLowerCase();
            if (k === "sl") out.sl = parseNumber(kv[1]);
            else if (k === "tp") out.tp = parseNumber(kv[1]);
            else if (k === "setup") out.setup = kv[1].slice(0, 32);
          } else if (!out.setup) {
            out.setup = parts[i].slice(0, 32);
          }
        }
      } else {
        out.setup = parts[1].slice(0, 32);
      }
    }
    return out;
  }

  function detectChartSymbol() {
    const selectors = [
      "#header-toolbar-symbol-search",
      '[data-name="symbol-search-dialog-button"]',
      '[class*="title-"][class*="symbol"]',
      '[data-name="legend-source-title"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const fromDom = cleanSymbol(cleanText(el));
      if (fromDom && fromDom !== "MICRO" && fromDom !== "E-MINI") return fromDom;
    }
    try {
      const u = new URL(location.href);
      const sym = u.searchParams.get("symbol");
      if (sym) return cleanSymbol(sym);
    } catch {
      // ignore
    }
    return "CHART";
  }

  function detectStrategyName() {
    const ignored =
      /^(tradovate|trading panel|pine editor|stock screener|paper trading|strategy tester|list of trades|overview|performance summary|properties|default detalization|script execution|mnq|mes|nq|es|cl|gc|btc|eth|\d)/i;
    const isValidTitle = (t) =>
      Boolean(
        t &&
          t.length > 2 &&
          t.length < 64 &&
          !ignored.test(t) &&
          !/futures|index|usd|—/i.test(t)
      );

    // 1. TradingView 2026 bottom bar strategy tab / selector button
    const bottomSelectors = [
      '#bottom-area [role="tab"][aria-selected="true"]',
      '#bottom-area [data-active="true"]',
      '#bottom-area button[aria-haspopup="menu"]',
      '#bottom-area [class*="tab"][class*="active"]',
      '[data-name="bottom-widgetbar-content"] [role="tab"][aria-selected="true"]',
      '[data-name="backtesting"] [class*="title"]',
      '[class*="strategyReport"] [class*="title"]',
    ];
    for (const sel of bottomSelectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        const t = cleanText(el);
        if (isValidTitle(t)) return t;
      }
    }

    // 2. Active strategy title in chart legend
    const legendItems = document.querySelectorAll('[data-name="legend-source-item"]');
    for (const item of legendItems) {
      const titleEl = item.querySelector('[data-name="legend-source-title"]');
      const t = cleanText(titleEl);
      if (isValidTitle(t)) return t;
    }

    return "Pine Strategy";
  }

  function inferSideFromCell(cell, text) {
    const lower = (text || "").toLowerCase();
    if (lower.includes("short") || lower.includes("sell") || text.includes("↘") || text.includes("↓")) {
      return "Short";
    }
    if (lower.includes("long") || lower.includes("buy") || text.includes("↗") || text.includes("↑")) {
      return "Long";
    }
    if (cell) {
      const html = (cell.innerHTML || "").toLowerCase();
      if (/short|sell|arrow-down|south-east|negative|red/.test(html)) return "Short";
      if (/long|buy|arrow-up|north-east|positive|blue/.test(html)) return "Long";
      const icon = cell.querySelector("svg, span[class*='icon'], span[class*='arrow'], span[class*='dir']");
      if (icon) {
        const color = (window.getComputedStyle?.(icon)?.color || "").match(/\d+/g);
        if (color && color.length >= 3) {
          const [r, g, b] = color.map(Number);
          if (r > 150 && r > g + 40 && r > b + 40) return "Short";
          if (b > 140 && b > r + 20) return "Long";
        }
      }
    }
    return "";
  }

  function getHeaderAndRows(table) {
    let headerCells = Array.from(table.querySelectorAll("thead th, thead [role='columnheader']"));
    let rows = Array.from(table.querySelectorAll("tbody tr"));

    if (!headerCells.length) {
      headerCells = Array.from(table.querySelectorAll("[role='columnheader']"));
    }
    if (!rows.length) {
      const allRows = Array.from(table.querySelectorAll("tr, [role='row']"));
      if (allRows.length > 1) {
        if (!headerCells.length) {
          headerCells = Array.from(allRows[0].querySelectorAll("th, td, [role='columnheader'], [role='gridcell'], [role='cell']"));
        }
        rows = allRows.filter((r) => !r.querySelector("th, [role='columnheader']"));
      }
    }
    return { headerCells, rows };
  }

  // Extract Strategy Tester -> "List of Trades" table (supports both 2026 single-row and classic 2-row layouts)
  function extractStrategyTesterTable(table, defaultSymbol, defaultStrategy) {
    const { headerCells, rows } = getHeaderAndRows(table);
    const headers = headerCells.map((h) => cleanText(h).toLowerCase());
    if (!headers.length || !rows.length) return null;

    const findIdx = (patterns, exclude = []) =>
      headers.findIndex(
        (h) => patterns.some((p) => h.includes(p)) && !exclude.some((ex) => h.includes(ex))
      );

    const tradeNumIdx = findIdx(["trade number", "trade #", "#"]);
    const statusIdx = findIdx(["status"]);
    const typeIdx = findIdx(["type"]);
    const signalIdx = findIdx(["signal", "comment"]);
    const entryDateIdx = findIdx(["entry date", "entry time"]);
    const exitDateIdx = findIdx(["exit date", "exit time"]);
    const timeIdx = exitDateIdx >= 0 ? exitDateIdx : findIdx(["date/time", "date", "time"]);
    const priceIdx = findIdx(["price"]);
    const qtyIdx = findIdx(["contracts", "qty", "size", "position size"]);
    const pnlIdx = findIdx(
      ["total pnl", "net profit", "profit", "p&l", "pnl"],
      ["%", "percent", "cum", "run-up", "drawdown", "open"]
    );

    const isModern2026 = pnlIdx >= 0 && (entryDateIdx >= 0 || exitDateIdx >= 0 || statusIdx >= 0);
    const isClassic = pnlIdx >= 0 && timeIdx >= 0 && (typeIdx >= 0 || signalIdx >= 0);

    if (!isModern2026 && !isClassic) return null;
    // Reject broker open-positions tables
    if (headers.some((h) => h.includes("unrealized") || h.includes("open p&l") || h.includes("margin"))) {
      return null;
    }

    const byTradeNum = new Map();
    const standalone = [];

    for (let i = 0; i < rows.length; i++) {
      const cells = Array.from(rows[i].querySelectorAll("td, [role='gridcell'], [role='cell']"));
      if (cells.length < 4) continue;
      const vals = cells.map(cleanText);

      const statusText = statusIdx >= 0 ? (vals[statusIdx] || "").toLowerCase() : "";
      if (statusText.includes("open")) continue;

      const typeText = typeIdx >= 0 ? vals[typeIdx] : "";
      const typeLower = typeText.toLowerCase();
      if (typeLower.includes("open")) continue;

      const sigText = signalIdx >= 0 ? vals[signalIdx] : "";
      const entryTimeText = entryDateIdx >= 0 ? vals[entryDateIdx] : "";
      const exitTimeText = exitDateIdx >= 0 ? vals[exitDateIdx] : vals[timeIdx] || "";
      const entryMs = entryTimeText ? parseTimeMs(entryTimeText) : 0;
      const exitMs = parseTimeMs(exitTimeText);

      const price = priceIdx >= 0 ? parseNumber(vals[priceIdx]) : null;
      // 2026 Size cell has two lines: "1\n55.44 K USD" -> take first token only
      const rawQtyToken = qtyIdx >= 0 ? (vals[qtyIdx] || "").split(/\s+/)[0] : "1";
      const qty = Math.abs(parseNumber(rawQtyToken) || 1);

      // TradingView PnL cell can be "+809.00 USD" or "$120.00\n+0.45%" -> take first token
      const rawPnlToken = (vals[pnlIdx] || "").split(/\s+/)[0];
      const pnl = parseNumber(rawPnlToken);
      const numRaw = tradeNumIdx >= 0 ? (vals[tradeNumIdx] || "").replace(/[^0-9]/g, "") : "";

      const isEntry = typeLower.includes("entry");
      const isExit = typeLower.includes("exit");
      const side =
        inferSideFromCell(typeIdx >= 0 ? cells[typeIdx] : null, typeText) ||
        inferSideFromCell(tradeNumIdx >= 0 ? cells[tradeNumIdx] : null, tradeNumIdx >= 0 ? vals[tradeNumIdx] : "") ||
        "";

      if (numRaw && (isEntry || isExit)) {
        let rec = byTradeNum.get(numRaw);
        if (!rec) {
          rec = {
            tradeNum: numRaw,
            side: "",
            entryTs: 0,
            exitTs: 0,
            entryTime: "",
            exitTime: "",
            entryPrice: null,
            exitPrice: null,
            qty: 1,
            grossPnl: null,
            comment: "",
          };
          byTradeNum.set(numRaw, rec);
        }
        if (side) rec.side = side;
        if (isEntry) {
          rec.entryTs = exitMs || rec.entryTs;
          rec.entryTime = exitTimeText || rec.entryTime;
          if (price !== null) rec.entryPrice = price;
          if (qty) rec.qty = qty;
          if (sigText && !rec.comment) rec.comment = sigText;
        }
        if (isExit) {
          rec.exitTs = exitMs || rec.exitTs;
          rec.exitTime = exitTimeText || rec.exitTime;
          if (price !== null) rec.exitPrice = price;
          if (pnl !== null) rec.grossPnl = pnl;
          if (qty) rec.qty = qty;
          if (sigText && !rec.comment) rec.comment = sigText;
        }
      } else if (pnl !== null && exitMs > 0) {
        // 2026 single-row layout (one row per closed trade)
        standalone.push({
          tradeNum: numRaw || String(i + 1),
          side: side || "Long",
          entryTs: entryMs || exitMs,
          exitTs: exitMs,
          entryTime: entryTimeText || exitTimeText,
          exitTime: exitTimeText,
          entryPrice: price,
          exitPrice: price,
          qty,
          grossPnl: pnl,
          comment: sigText,
        });
      }
    }

    const rawTrades = [...byTradeNum.values(), ...standalone].filter(
      (t) => t.grossPnl !== null && t.exitTs > 0
    );
    if (!rawTrades.length) return null;

    const trades = rawTrades.map((t) => {
      const tag = parsePineTag(t.comment);
      const strategy = tag.strategy || defaultStrategy;
      const version = tag.version || "v1";
      return {
        id: `${strategy}|${version}|${defaultSymbol}|${t.tradeNum}|${t.exitTs}|${t.grossPnl}`,
        tradeNum: t.tradeNum,
        strategy,
        version,
        setup: tag.setup || t.comment.slice(0, 32),
        symbol: defaultSymbol,
        side: t.side || "Long",
        qty: t.qty || 1,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice,
        entryTs: t.entryTs || t.exitTs,
        exitTs: t.exitTs,
        exitTime: t.exitTime,
        grossPnl: Math.round(t.grossPnl * 100) / 100,
        sl: tag.sl,
        tp: tag.tp,
        source: "strategy_tester",
      };
    });

    return { mode: "Strategy Tester", trades };
  }

  // Fallback for virtualized div-based tables where headers and rows live in sibling containers
  function findSplitTableContainers() {
    const roots = [];
    const scope = document.querySelector("#bottom-area") || document.body;
    const headerCandidates = scope.querySelectorAll("th, [role='columnheader'], div, span");
    for (const el of headerCandidates) {
      if (el.children.length > 2) continue;
      const t = cleanText(el).toLowerCase();
      if (t !== "trade number" && t !== "trade #") continue;
      let p = el.parentElement;
      for (let depth = 0; p && depth < 6; depth++, p = p.parentElement) {
        if (p.querySelectorAll("tr, [role='row']").length >= 2) {
          roots.push(p);
          break;
        }
      }
    }
    return roots;
  }

  function scanPage() {
    const symbol = detectChartSymbol();
    const strategy = detectStrategyName();
    const containers = new Set(document.querySelectorAll('table, [role="grid"], [role="table"]'));
    const seen = new Set();
    const trades = [];
    let mode = null;

    function processContainer(c) {
      const res = extractStrategyTesterTable(c, symbol, strategy);
      if (!res) return;
      if (!mode) mode = res.mode;
      for (const t of res.trades) {
        if (!seen.has(t.id)) {
          seen.add(t.id);
          trades.push(t);
        }
      }
    }

    for (const c of containers) processContainer(c);

    if (!trades.length) {
      for (const c of findSplitTableContainers()) {
        if (!containers.has(c)) processContainer(c);
      }
    }

    trades.sort((a, b) => a.exitTs - b.exitTs);
    return { mode, symbol, strategy, trades };
  }

  function isContextValid() {
    try {
      return Boolean(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function teardown() {
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    try {
      observer.disconnect();
    } catch {
      // ignore
    }
  }

  function runAutoCapture() {
    if (!isContextValid()) {
      teardown();
      return;
    }
    const scan = scanPage();
    if (!scan.trades.length) return;
    const digest = `${scan.trades.length}|${scan.trades[scan.trades.length - 1]?.id || ""}`;
    if (digest === lastDigest) return;
    lastDigest = digest;
    try {
      const p = chrome.runtime.sendMessage({
        type: "FT_INGEST_TRADES",
        payload: scan,
      });
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      teardown();
    }
  }

  function scheduleCapture() {
    if (!isContextValid()) {
      teardown();
      return;
    }
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(runAutoCapture, 1800);
  }

  const observer = new MutationObserver(scheduleCapture);
  observer.observe(document.body, { childList: true, subtree: true });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    if (msg.type === "FT_GET_STATUS" || msg.type === "FT_SCAN_NOW") {
      const scan = scanPage();
      if (msg.type === "FT_SCAN_NOW" && scan.trades.length) {
        chrome.runtime
          .sendMessage({ type: "FT_INGEST_TRADES", payload: scan })
          .then((res) => sendResponse({ ok: true, scan, ingest: res }))
          .catch((e) => sendResponse({ ok: false, error: e?.message || "Ingest failed" }));
        return true;
      }
      sendResponse({
        ok: true,
        mode: scan.mode,
        symbol: scan.symbol,
        strategy: scan.strategy,
        count: scan.trades.length,
        trades: scan.trades,
      });
      return true;
    }
    return false;
  });
})();
