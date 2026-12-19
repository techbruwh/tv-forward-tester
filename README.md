<p align="center">
  <img src="assets/logo.png" alt="Pine Forward Tester logo" width="88" height="88" />
</p>

<h1 align="center">Pine Forward Tester</h1>

<p align="center">
  Local-first Chrome extension + Pine Script v6 bridge for <strong>forward testing TradingView strategies</strong>—with automatic Backtest vs. Forward (Out-of-Sample) splitting, realistic futures fees &amp; slippage, CME 18:00 UTC-5 rollover, and virtual prop-firm drawdown simulation.
</p>

<p align="center">
  Works on <strong>Free TradingView</strong> (zero server required).
</p>

## Features

- **Backtest vs. Forward Drift Tracking**: Click **Start Forward** to stamp `forwardStartTs`. Every closed trade before that timestamp stays in *Backtest*; every live trade after it tracks in *Forward* with an automatic drift warning if Forward Profit Factor drops >30% below Backtest.
- **Strategy Versioning**: Tag entries with `ft:<strategy>|<version>|<setup>` so tweaking parameters (`v1 → v2`) tracks as a separate run.
- **Realism Engine**: Applies per-contract commissions (default `$1.84/ct`), tick slippage (`MNQ`, `MES`, `MGC`, `MCL`, `NQ`, `ES`, `GC`, `CL`), CME 18:00 UTC-5 daily rollover, and virtual prop-firm eval rules (Max Drawdown + Profit Target).
- **100% Local-First + Optional Webhook**: Stores runs in `chrome.storage.local` with one-click CSV/JSON export and an optional Bearer-authenticated POST webhook for external dashboards.

## Quickstart (2 Minutes)

1. **Load the Chrome Extension**
   - Open `chrome://extensions`
   - Enable **Developer mode**
   - Click **Load unpacked** and select `extension/` (the folder containing `manifest.json`)

2. **Add a Strategy to TradingView**
   - Open `pine/example_orb.pine` and paste it into TradingView's **Pine Editor**, then click **Add to chart** (e.g. `MNQ1!` on `1m` or `5m`).
   - Or drop the `ftTag(...)` helper from `pine/ft_bridge.pine` into your own Pine Script strategy:
     ```pine
     strategy.entry("L", strategy.long, comment="ft:orb|v1|ny_open|sl=27440|tp=27520")
     ```

3. **Start Forward Testing**
   - Open **Strategy Tester → List of Trades** on TradingView.
   - Click the **Pine Forward Tester** extension icon → **Scan TV** to capture your baseline backtest.
   - Click **Start Forward** to lock the split timestamp. Every new closed trade going forward is tracked in the **Forward** pane automatically.

## Developing with AI Agents

See [AGENTS.md](AGENTS.md) for architecture notes, file map, DOM parser conventions, and verification commands.

## License

MIT
