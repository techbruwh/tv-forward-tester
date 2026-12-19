# AGENTS.md — Pine Forward Tester

Instructions for AI coding agents and contributors working on **Pine Forward Tester**.

## Project Overview

Local-first Chrome MV3 extension + Pine Script v6 bridge for forward testing TradingView strategies on the Free plan (no backend required). Captures closed trades from TradingView's **Strategy Tester → List of Trades** DOM, splits them into **Backtest** (`exitTs < forwardStartTs`) and **Forward** (`exitTs >= forwardStartTs`), applies realistic futures fees/slippage + CME 18:00 UTC-5 rollover, and simulates prop-firm drawdown & profit targets.

## Repository Layout

```text
tv-forward-tester/
├── AGENTS.md                 # This file
├── README.md                 # End-user quickstart & features
├── LICENSE                   # MIT
├── assets/
│   └── logo.png              # 256×256 transparent PNG logo for README
├── extension/                # Load THIS folder in chrome://extensions ("Load unpacked")
│   ├── manifest.json         # MV3 manifest (icons, storage, activeTab, tradingview.com)
│   ├── content-tv-ft.js      # TradingView Strategy Tester DOM scraper + MutationObserver
│   ├── background.js         # Storage, dedupe, realism engine, CME rollover, prop-eval metrics, webhook
│   ├── popup.html            # Compact 380px popup UI
│   ├── popup.js              # Popup state rendering, Scan TV, Start/Reset Forward, CSV/JSON export
│   └── icons/                # 16, 32, 48, 128 PNG extension icons
└── pine/
    ├── ft_bridge.pine        # Reusable Pine v6 tagging helper: ftTag(strategy, version, setup, sl, tp)
    └── example_orb.pine      # Ready-to-run 15m NY Opening Range Breakout strategy (margin_long/short = 0)
```

## Quick Setup & Verification

Zero build step — plain ES6 JS + MV3.

1. **Syntax check all extension scripts**:
   ```bash
   node --check extension/content-tv-ft.js
   node --check extension/background.js
   node --check extension/popup.js
   ```
2. **Validate manifest JSON**:
   ```bash
   node -e 'JSON.parse(require("fs").readFileSync("extension/manifest.json", "utf8")); console.log("manifest OK");'
   ```
3. **Load locally in Chrome**:
   - Visit `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `extension/`.
   - After any edit to `extension/*`, click **Reload** on the extension card and refresh the TradingView tab.

## Architecture & Key Conventions

- **No build tools or external npm deps**: Keep `extension/` 100% dependency-free vanilla JS/HTML/CSS so anyone can clone and load unpacked immediately.
- **TradingView DOM Parsing (`extension/content-tv-ft.js`)**:
  - Must support **both** TradingView's 2026 single-row Strategy Tester table (`Trade number`, `Status`, `Entry date`, `Exit date`, `Size`, `Total PnL`, `Total PnL, %`) and the classic 2-row (`Entry`/`Exit`) layout.
  - Exclude `%`, `percent`, `cum`, `run-up`, `drawdown`, and `open` when locating the PnL column so `Total PnL` is matched instead of `Total PnL, %`.
  - `Size` cells in 2026 contain two lines (`1\n55.44 K USD`) — always parse only the first whitespace-delimited token.
  - Handle Unicode minus (`\u2212`) and relative/yearless dates (`Today, HH:MM`, `Yesterday, HH:MM`, `Dec 17, 13:24`).
  - Reject broker open-position tables (`unrealized`, `open p&l`, `margin`).
- **Realism & Rollover (`extension/background.js`)**:
  - Trade deduplication key: `${strategy}|${version}|${symbol}|${tradeNum}|${exitTs}|${grossPnl}`.
  - CME futures session rollover: trades at or after `18:00 UTC-5` roll to the next trading date.
  - Default fees/slippage are configurable in the popup **Rules** panel and persisted in `chrome.storage.local`.
- **Pine Script (`pine/*.pine`)**:
  - Target Pine Script **v6** (`//@version=6`).
  - Always include `margin_long = 0, margin_short = 0` on futures demo strategies so TradingView doesn't silently skip entries due to notional margin on micro contracts (`MNQ1!`, `MES1!`).
  - Tag order comments with `ft:<strategy>|<version>|<setup>|sl=<price>|tp=<price>` for automatic version separation.
- **Privacy & Security**:
  - All data stays in `chrome.storage.local` unless the user explicitly configures a webhook URL + Bearer token in **Rules**.
  - Never hardcode secrets, personal account IDs, or external analytics.
