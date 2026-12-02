# BTC Pattern Watch

Live Bitcoin (BTC/USD) 5-minute candlestick chart that automatically finds classic chart patterns, scores them, and predicts the next candle.

**Live app:** https://arrakistacos.github.io/btc-patterns/

## What it does

- **Live red/green candles** streamed straight from the exchange into your browser — no server, no API key.
- **26 classic patterns**, each switchable on/off:
  - *Candlestick:* Bullish/Bearish Engulfing, Hammer, Inverted Hammer, Shooting Star, Hanging Man, Morning/Evening Star, Three White Soldiers, Three Black Crows, Bullish/Bearish Harami, Piercing Line, Dark Cloud Cover, Doji.
  - *Chart:* Double Top/Bottom, Head & Shoulders (+ inverse), Ascending/Descending/Symmetrical Triangle, Rising/Falling Wedge, Bull/Bear Flag.
- **Support & resistance levels** (toggle + minimum touches 2–6): horizontal levels that swing highs or lows have touched N+ times with no candle closing through since. Each line shows its touch count on the price axis, with a dot at every touch.
- **Pattern confidence** (0–100%): how textbook the shape is — swing/trendline fit, size vs ATR, the trend leading in, volume, and breakout confirmation.
- **Hit rate** per pattern, measured walk-forward on ~4 days of history: when it appeared, did the next candle close its way?
- **Next-candle prediction**: direction with confidence, predicted close, and a 68% range, drawn on the chart as a hollow "ghost" candle with dashed price lines.
- **Honest scoreboard**: walk-forward accuracy of the combined prediction, average miss vs a "no change" guess, and a live tally kept in your browser.

Patterns are evaluated on **closed candles only**, so nothing repaints.

## How it stays live

The **health monitor** in the header shows each feed (Coinbase price, Polymarket odds) with a dot and the seconds since its last new data. A dot turns **red after 5 seconds** without data, and the app then re-syncs and reconnects on its own.

1. Loads ~1,200 candles of history over REST.
2. Streams trades over a WebSocket and builds the forming candle tick by tick.
3. Re-syncs from REST every 60 s (every 8 s if the socket is down), on tab focus, and after any gap.
4. Reconnects with backoff if the socket goes quiet for 25 s.
5. Fails over **Coinbase → Binance.US → Kraken** automatically (or pick one in the Source menu).

## Calibration against Polymarket

The **This window vs Polymarket** card shows our live P(Up) for the current 5-minute window next to Polymarket's live odds for its "Bitcoin Up or Down" market. The odds come from Polymarket's public market WebSocket, with a REST fallback.

The window model is: P(Up) = Φ((price − start price) / (σ·√time left)). σ is recent volatility (Parkinson high/low estimator), and the result is shifted in log-odds by the pattern lean and a velocity term. Its parameters live in `params.json`, tuned by:

```bash
node tools/backfill.mjs 4   # resolved 5m markets + minute odds + Coinbase candles → data/backfill.json
node tools/tune.mjs         # grid search; test = last 30% of windows → params.json + data/calibration.json
```

**Training uses Polymarket US data.** For every window, the backfill reads the official **price to beat** and **settlement price** from Polymarket US. The model is trained with that official start price, scored on the US result (settlement ≥ price to beat), and priced with the 60-second-average close that US uses. Polymarket's minute odds still come from polymarket.com, the only public odds history; those odds track the US market closely. If US data is unavailable, training falls back to polymarket.com results. Each run also scores the settings that were live before it on the same held-out windows and shows both on the calibration page.

The calibration page has a **Calibrate now** button. It runs the same backfill and tuning in your browser using the shared `calib.js` (4 or 7 days of history, about 1–2 minutes) and applies the result to the chart in that browser. A link there starts the GitHub Action, which updates the site for every device.

Results are at **[calibration.html](https://arrakistacos.github.io/btc-patterns/calibration.html)**. A GitHub Action (`.github/workflows/recalibrate.yml`) re-runs both **twice a day** (about 3:17 AM and 3:17 PM Central) and commits the new parameters. The site and the signal bot pick them up automatically; the bot re-reads them every 30 minutes.

### Model settings

Sliders set the **volatility lookback** (1–48 five-minute candles), the **velocity lookback** (1–12 candles) and a **volatility multiplier** (0.5–2×). Each slider shows the tuned value, and a **Reset to tuned** button restores them. Your settings are saved in the browser.

A live readout shows the typical move per minute and over the time left. It also shows the **gap needed for 95% certainty** next to the current gap, plus velocity.

### BUY / WAIT signal

A banner above the chart shows **WAIT** (yellow, with the reason) or **BUY NOW** (green). BUY NOW shows the side, the exact dollar amount and share count for your bankroll, the chance to win, and what you'd win or lose. It turns green only when **all** of these hold:

1. Both data feeds are healthy (no red dots).
2. It is between 0:40 and 4:30 into the window.
3. The gap from the start price has reached the target confidence (default 80%).
4. That side is also Polymarket's favorite.
5. The price is under 95¢.
6. **Both** our live model and the historical win rate beat the price plus fee by at least 2 points.

The bet is ¼ Kelly on the lower of those two win chances, kept between **1% and 2%** of the bankroll. The target confidence is selectable from 60% to 95% (default 80%).

**Which target works best?** For every target at once, the app paper-trades the first BUY signal each target would have given in each window. It scores each one against Polymarket's real result and shows a scoreboard (trades, win rate, profit per $100). It records only while the page is open and is stored in that browser.

### Edge check

Inside the window card, the **edge check** looks at buying the current favorite. It compares the live ask plus Polymarket's taker fee (`0.07 × p × (1 − p)` per share) against how often favorites at that price and minute actually won in the backfill. It counts three signals: our model at least as confident as the market, last-minute momentum, and 5-minute velocity. The history comes from `data/edge.json`, which `tools/tune.mjs` rebuilds nightly.

- **Green:** even the low end of the 95% range beats break-even.
- **Amber:** the average beats break-even but the range doesn't.
- **Grey:** no edge.

A paper trade is logged the first time all three signals agree between 1:40 and 3:20. It is resolved from Polymarket's result, so the app forward-tests itself in your browser.

The edge history is scored on **Polymarket US results**, the market you actually trade.

### Bet sizing

Enter a bankroll in the edge check to get a suggested bet as a percentage of the bankroll, a dollar amount, and a share count, plus what you'd lose or win. Sizing uses the Kelly formula for a binary contract: f = (q − c) / (1 − c). Here q is the win chance from history and c is the ask plus the fee.

Defaults are deliberately conservative:
- **Cautious** uses the low end of the historical range, so it suggests $0 unless the edge is proven.
- **¼ Kelly**, with a **2% cap** per bet.

You can switch to Average, ½ or Full Kelly, and 1–5% caps in Model settings. The bankroll is stored only in your browser.

### Second-by-second recorder (e.g. Raspberry Pi)

```bash
node tools/record.mjs                      # Node 22+; appends to data/recordings/YYYY-MM-DD.jsonl
# keep it running: pm2 start tools/record.mjs --name btc-recorder   (or a systemd service)
```

It logs the Coinbase price and Polymarket's bid/ask for the current window every second. This is finer data than the minute-level backfill, for tuning the last minute of each window.

## Price to beat (Polymarket US)

Polymarket US's 5-minute BTC markets settle on the **CF Benchmarks BRTI** index. The start and end values are each the average of 60 BRTI prices in the minute before that time. The app and the bot read each window's official **price to beat** from Polymarket US's public event API (`signal.js` → `fetchUsTerms`). They price the window as a 60-second average at the close, and **never show or send BUY until the official price is in**, which takes a few seconds into each window. Until then, the app shows a Coinbase estimate marked *est.*

## Phone alerts

A web page can't reliably ring a locked phone: phones pause a page's code soon after the screen turns off. So there are two kinds of alerts:

### 1. Signal bot → ntfy push (works with the phone locked)

`tools/signal-bot.mjs` runs 24/7 on an always-on machine, such as a Raspberry Pi. It watches the same feeds and makes **exactly the same BUY / WAIT decision** as the app, through the shared `signal.js` and `engine.js`. When BUY NOW fires **and** both the model's win chance and Polymarket's odds for that side are at least 80% (`MIN_MODEL` / `MIN_MARKET`, installer `-MinModel` / `-MinMarket`), it sends an urgent push through [ntfy](https://ntfy.sh), a free iPhone/Android app with a loud alert. Each alert is just **🟢 BUY UP** or **🔴 BUY DOWN** with `MODEL x% · POLYMARKET y%`. That's one alert per 5-minute window, so a flickering signal doesn't spam you. Tapping the alert opens that window's market on Polymarket US (`polymarket.us/event/btc-updown-5m-YYYY-MM-DD-HHMMz`, start time in UTC), since polymarket.com blocks trading from the US.

**Phone:** install **ntfy** (App Store / Google Play) → **+** → subscribe to your topic. Pick a long random name: anyone who knows it can read the alerts. On Android, long-press the topic → *Notification settings* → **Max priority** so it sounds even on Do Not Disturb.

**Windows laptop (one line):** open PowerShell with *Run as administrator* and paste:
```powershell
irm https://raw.githubusercontent.com/arrakistacos/btc-patterns/main/tools/install-windows.ps1 -OutFile $env:TEMP\btc-bot.ps1; powershell -ExecutionPolicy Bypass -File $env:TEMP\btc-bot.ps1 -Topic your-topic -Target 80 -Bankroll 1000
```
The installer does the following:
- installs Node.js if needed
- copies the bot to `%USERPROFILE%\dev\btc-patterns-bot`
- sets it to start hidden at logon and restart itself if it stops
- stops the laptop sleeping while plugged in, including with the lid closed (skip with `-KeepAwake:$false`)
- sends a test alert

Run it again to update the bot or change settings; `-Uninstall` removes it. To watch the log: `Get-Content $env:USERPROFILE\dev\btc-patterns-bot\signal-bot.log -Wait -Tail 20 -Encoding UTF8`.

**Raspberry Pi (Node 22+):**
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs git
git clone https://github.com/arrakistacos/btc-patterns && cd btc-patterns
NTFY_TOPIC=your-topic node tools/signal-bot.mjs --test     # phone should ring
NTFY_TOPIC=your-topic TARGET=80 BANKROLL=1000 node tools/signal-bot.mjs   # try it in the foreground
```
To keep it running across reboots, edit `tools/signal-bot.service` (user, folder, topic, target, bankroll), then:
```bash
sudo cp tools/signal-bot.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now signal-bot
journalctl -u signal-bot -f      # watch its log
git pull && sudo systemctl restart signal-bot   # update later
```
It re-reads the tuned settings from the site every 30 minutes. If price data stops for over a minute, it sends a warning push, then an "all clear" when data returns.

### Autopilot: trade the alerts automatically

The signal bot can buy each BUY alert on **Polymarket US** for you, through Polymarket's official API (`tools/autopilot.mjs`). You control and watch it on the **[autopilot page](https://arrakistacos.github.io/btc-patterns/autopilot.html)**.

**How it trades:**
- It trades only when the bot sends a BUY alert, at most once per 5-minute window.
- It reads the live Polymarket US order book and buys the favored side with an **immediate-or-cancel limit order**, at most 1¢ above the best price. It buys only if the model's win chance still beats that price plus Polymarket's fee by 2 points, and the price is under 95¢. "Down" is placed the way Polymarket US requires: buying NO, priced as the YES price.
- **Bet size is a fixed % of the balance: 20% by default**, changeable on the page.
- **Practice mode (the default)** uses the real order book and real results with pretend money; no key is needed. **Live mode** places real orders and needs your API key.
- Every trade is followed to settlement and scored: win rate, profit today and all-time, and a daily table.

**Losing streak pause:** after **2 losses in a row** it pauses for **1 hour**, sends a push, then resumes on its own, and the count starts over. Both numbers are adjustable on the page (0 = never pause), and **Resume** ends a pause early.

**Goal:** set a dollar goal on the page. When the current mode's balance reaches it (practice balance, or your Polymarket US cash once no trades are open), it sends a "GOAL REACHED" push and pauses until you tap **Resume**. Each goal fires once; set a higher one to be told again. 0 turns it off.

**It halts itself and sends an urgent push when:**
- the money runs out: Polymarket US buying power under $1, checked every minute and before every order, or an order refused for insufficient funds;
- the daily loss limit is hit (default 50% of the day's starting balance); it resumes the next day;
- Polymarket rejects the API key.

Tap **Resume** on the page once it's fixed. **Turn off** on the page stops all new trades immediately.

**Which settings work best:** in every window, the bot checks all 80 combinations of gap target (60/70/80/90%), model minimum (off/80/85/90%) and Polymarket minimum (off/70/80/85/90%). It records the first BUY each would make, scores it on the Polymarket US result at Polymarket's price plus the US fee, and the autopilot page ranks them by profit per $100. **Use** switches the bot to that combination. It runs 24/7 with no page open and keeps 30 days in `scoreboard.json`; rankings mean little until rows have about 100 trades.

**Late coin-flip test (practice only):** with 75–30 seconds left in a close window (favorite priced 50–70¢), the bot paper-buys the side our model gives at least 60%, at the live Polymarket US price, $10 a trade, and scores it on the US result. In a backtest this won 65% at about 54¢, but those minute-by-minute prices may have lagged; this checks the idea against real prices. Results are on the autopilot page. **Trade this for real** (off by default, asks to confirm) places real orders while autopilot is Live and on, sized as a fixed dollar amount ($5 to start) or a % of buying power. These count toward your balance, stops, 2-loss pause and goal, and are skipped if a normal trade already happened in that window. **Ladder reset per block:** With *Start each time block at the bottom* (on by default), the ladder starts at its bottom step at 12am, 8am and 4pm Central and stays there until the first real-money loss in that block. **Profits page (`profits.html`):** daily real-money results as a bar chart. The default Balance view stacks each day's balance (blue) with that day's profit on top (green) or the part of the starting balance it lost (red), from $0 up; the $ and % views show profit alone (green/red, axis through $0). Days are calendar days, midnight to midnight Central time (bot ledgers kept in the earlier 8am-to-8am days are rebuilt from the trade records). Tracking starts the day the updated bot first runs. Bars get thinner as days are added until the window (default 500 days) is full, then the chart scrolls (slider, drag or sideways scroll). **Per day / Per time block** toggle: one bar per day, or one per 8-hour block (12am–8am, 8am–4pm, 4pm–12am Central, by when the bet was placed), each block starting from the balance it opened with; the Sense HAT follows the same choice. Older blocks were filled in from the bot's logs. Settings: days on screen, $ or %, start date (an earlier date asks the bot to rebuild its ledger from the real trades it still keeps, `ledgerFrom` command), running-total line, today's in-progress bar; full-screen mode, with a compact connection-health row inside the chart so it stays visible full screen. A Market connections panel shows the laptop bot, Coinbase price feed, polymarket.com odds, the Polymarket US price stream and account, and ntfy. The bot keeps the ledger in its state file (up to 2,000 days), sends today's row with each status, and sends the full history (100 days per message) when the page asks; the page keeps a copy in the browser. **Loss limit per block:** after a set number of real-money coin-flip losses in one 8-hour block (default 2, 0 = never), real coin flips stop until the next block; later flips in that block are tracked as practice, and one phone notification says so. Losses from earlier blocks don't count. **Coin-flip hours:** three checkboxes on the coin-flip card choose when real coin flips are allowed, in Central time (follows daylight saving): 12am–8am, 8am–4pm, 4pm–12am. All on by default. Flips outside the ticked hours are tracked as practice, never move the anticipation ladder, and the card keeps a running tally by block of the flips that pass your filters. In the first live data and the backtest week, filtered flips won 86% from 12am–8am (29 flips) but only 53% from 8am–4pm (30 flips, US market hours). **Anticipation mode (coin flips, off by default):** sizes real coin flips by how recently a coin flip lost: 20% of buying power right after a loss, then 5 points less for each real-money coin flip since (practice, skipped and unfilled flips don't count), down to 10%, back to 20% after the next loss (all three numbers adjustable). It replaces the normal coin-flip bet size while on. In the live flips so far, 18 of 21 flips right after a loss won (62% overall), but in the backtest week a loss made no difference (69% vs 64%), so treat it as an experiment. **Coin flips only:** Settings → *Regular BUY-alert bets* → *Practice only* stops real money on regular BUY alerts while Live, so late coin flips are the only real trades. BUY alerts are then paper-traded on the practice account (their results still show, practice losses never pause real trading, and an empty practice balance never halts anything) and don't block a coin flip in the same window. **Real-money filters:** by default real money only goes in when the model backs Polymarket's favorite (its side priced 50¢ or more) and gives that side at least 65%. In the first 31 live coin flips, underdog picks won 33% (−$62 per $100) while favorite picks won 73% (+$17); favorite plus 65%+ won 86%. Both filters can be changed on the page (untick, or set the minimum to 60). Skipped flips are still tracked as practice, and the page splits results into favorite vs underdog. **Fill audit (Nov 19):** every real order records the best price seen at the trigger (`seen`), and unfilled real orders are settled too (`missed`: would the side have won). The first audit found fills only 0.2¢ worse than the trigger price for regular bets, but 21 of 22 unfilled regular orders and 8 of 8 unfilled teeter-totter orders would have won: the misses are the price running away, which practice and backtests don't capture. The Autopilot page shows the running count. **Teeter-totter (real money, replaces real coin flips):** in the last 60 s of a window the leader on Polymarket US flips back and forth (2+ flips, 47–53¢ ignored); when one side then reaches 85% in the last 30 s, the bot buys that side at the US ask (2% of balance, no daily loss limit by default). Backtest on the bot's own second-by-second recordings, Nov 11–17: 78 bets, 96% won, +4.4% per $1, positive in both halves; the same late 85% move without the flipping lost 4%. In windows where it and a coin flip both fired on opposite sides (9), the teeter-totter won every time. Every trigger is tracked on the Autopilot page whether or not real money went in. Coin flips keep running as practice. **Nov 20 rule change:** after 15 real bets at 10% went 13–2 and still lost $35 (wins averaged +$2.83, losses −$36), the entry was tightened: (1) *fresh cross only* (`teeterFresh`): the side must have been below 85% on the previous reading, so a move that broke out at 35–45 s left isn't bought the moment the 30 s gate opens (5 of those 15 bets fired at exactly 30 s left, 4 of them at 97–98¢); (2) *price cap* (`teeterMaxPx`, 92¢): never buy above it, trigger or limit; (3) the order may pay up to `teeterSlip` (2¢) above the trigger price, capped, to test whether fast moves fill more often (all 10 unfilled real orders so far would have won); (4) back to 2% bets. Replay on the bot's 1-second recordings, Nov 11–20 (118 triggers; outcomes from the start prices in the log, matching all 38 live results): current rule 95.8% won, +3.6% per $1 at the trigger price; 95¢+ triggers 97% won, 0.0% per $1; cap 92¢ alone +6.4% (72); fresh cross alone +4.4% (87); fresh cross + 92¢ cap +6.0% (65), positive in both halves (+7.0%, +5.3%). Those assume every order fills; live, 10 of 38 orders didn't. **Nov 22:** the trigger cap and the order limit are separate (`teeterTrigMax` 92¢, `teeterMaxPx` 94¢; `teeterSlip` is gone): the bot triggers only at 92¢ or less but its order may pay up to 94¢, filling at the best price available, so fast breakouts fill instead of running away (all 4 unfilled new-rule orders won). Stakes are sized at the order limit, so a bet never costs more than its %. Replay Nov 11–22 (fill = the ask one second later within the limit): trigger ≤92 / order ≤94 filled 82% for +6.9% per $1, vs 58% and +6.7% before; trigger ≤88 / order ≤93 filled 86% but only +1.5% (triggers at 88¢ or less won 91.4%). Since Nov 22 every trigger and real order also records `flips` (leader flips between 60 and 30 s left) and `same60` (whether the bet is on the side that led at 60 s left), shown on the Autopilot page; logged only, not rules. (Replay, Nov 9–22, first fresh cross ≤92¢: 2 flips won 30/30 on the 60 s leader's side and 8/8 on the other side; 3 flips 21/22; 4+ flips 20/23; 0–1 flips 114/130.) Stale and over-cap triggers are tracked (not bet), and fills 2¢+ under the trigger price are flagged, so the page shows how each rule is doing. **Pinned model:** the bot reloads `params.json` every 30 minutes, and the twice-daily retune changes it often (13 versions Nov 9–17, with the best version flipping from week to week). A `pinned-params.json` in the bot's folder fixes the model; the retune's suggestions are then only logged. Delete the file to follow the retune again. **Daily loss cap for real regular bets:** after `mainMaxLosses` (6) real BUY-alert losses in a day (bets still waiting for a result count too), the rest of that day's regular bets are practice. With 5% bets that caps regular bets at about −26% a day; coin flips are capped at two losses per block (2% then 5% ≈ −7% a block, −19% across three blocks), so the worst possible day is about −41% and the 50% daily stop can't be reached. **Safety switch for real regular bets:** after `mainGuardN` (30) real BUY-alert bets since they were last switched on, if they're below `mainGuardPct` (−3%) per $1 the bot moves them back to practice by itself and notifies you; coin flips are unchanged. The Settings box shows the running tally. **Price check (on by default):** real money also needs the model's win chance to be at least the all-in price per contract (price plus fee), plus an optional margin in points; the real order's limit is lowered so it never fills above that. Polymarket US sometimes charges well above polymarket.com's price (up to 79¢), and in the real flips from Nov 11–16 the ones bought above the model's own chance lost $89 (6 flips) while the rest made $21 (9 flips); across all 318 recorded flips it was −8% vs +9% per dollar. Untick it on the page to turn it off; a skipped flip shows *real skipped: price above model*. **Start-price gap correction (coin flips, on by default):** Polymarket's start price is the official index's 60-second average before the window opens; Coinbase's average over that same minute is often a few dollars off, and in the coin flips the bot bet on it usually stayed off the same way until the close (26 of 31 real flips with gaps over $2), so the bot saw moves that weren't there. With this on, the coin-flip model shifts Coinbase's price by that start gap before deciding. In a second-by-second replay of Nov 11–17 (the bot's own price recordings), it took fewer flips and turned −1.7% per dollar (179 flips) into +8.0% (62 flips) across all hours, and −12.7% (64) into +3.0% (21) for 12am–8am. Each flip records its gap and the model's chance before the correction. The same replay found waiting later in the window (60 or 45 s left) did worse, so the 75–30 s window stays. **Chart pattern check:** if price is within $20 of a forming triangle, wedge or flag line that would push it against the flip (pressing a top line when buying Up, a bottom line when buying Down), no real money goes in. The trade is still tracked as practice, and the page splits late coin-flip results into pattern against, with, or none, so you can see whether skipping helps.

**US lag test (practice only):** the most profitable wallets on these markets are bots that win on speed, buying before prices catch up with Bitcoin, and copying them even a second late loses money. About once a second during each window, the bot records the Polymarket US best bid/ask (from Polymarket US's live price stream, signed with your API key; without a key, or while the stream is down, it polls the public best-price endpoint every 2 s) next to polymarket.com's (the odds the bot already streams) and the BTC price, in `lag/lag-YYYY-MM-DD.jsonl` (two weeks kept). Every 10 minutes it estimates how many seconds US price changes trail .com's and shows that on the autopilot page. When one side on US is 3¢ or more cheaper than .com says it's worth (20–270 s left, .com spread ≤ 3¢), it paper-buys $10 there, once per window. It first re-checks the US price the way a real order would arrive a moment later, and counts it as not filled if the price moved more than a tick. Results are split by gap size (3–5¢, 5–8¢, 8¢+). If Polymarket US ever says to slow down (HTTP 429) while polling, the recorder pauses for 2 minutes and halves its pace, and it never runs while a real order is going in. `--check-autopilot` also tests the stream.

**Phone notifications:** one message per BUY signal. If autopilot bought it for real, you get **BOUGHT UP/DOWN** (price, amount, model and Polymarket %) instead of the BUY alert. Otherwise you get the usual **BUY** alert, which notes any practice purchase ("practice bought @ 88¢") or why autopilot didn't trade. Optional extras: each real late coin-flip trade, and each win or loss. Halts and switching to live always notify you.

**Setup (Windows):** create an API key at [polymarket.us/developer](https://polymarket.us/developer). It needs your verified Polymarket US account; the secret is shown only once. Then re-run the installer with `-Autopilot`:
```powershell
irm https://raw.githubusercontent.com/arrakistacos/btc-patterns/main/tools/install-windows.ps1 -OutFile $env:TEMP\btc-bot.ps1; powershell -ExecutionPolicy Bypass -File $env:TEMP\btc-bot.ps1 -Topic your-topic -Autopilot
```
It asks for the Key ID, the secret and a password for the autopilot page. It saves them in `polymarket.env` next to the bot, readable only by your Windows account, and checks the key. On a Pi, create that file yourself with `PM_KEY_ID=…`, `PM_SECRET_KEY=…` and `AUTOPILOT_PASSWORD=…` lines. Check a key any time with `node tools/signal-bot.mjs --check-autopilot`.

**How the page connects:** your Polymarket key never leaves the laptop. The bot publishes its status to the ntfy topic `<your-topic>-ap`, encrypted (AES-256-GCM) with a key derived from your autopilot password. The page sends commands to `<your-topic>-apc`, each signed (HMAC-SHA256) and valid for 2 minutes. Anyone who learns the topic sees only scrambled text and can't send commands. Log in with your topic and password.

**Message budget:** free ntfy.sh allows about 250 messages a day per internet connection, shared by alerts and status updates. Once used up, it refills only about one every 6 minutes. So the bot keeps count across restarts (`ntfy-budget.json`). It sends status when you open the page or change a setting, otherwise at most every 20 minutes plus an hourly check-in, and holds status updates while fewer than 60 messages are left, so BUY alerts always get through. Every 10 minutes it checks the real count with ntfy.sh (`/v1/account`; everything published from your home connection counts, the pages' commands included). ntfy.sh counts per address, and IPv4 and IPv6 are counted separately; the bot's messages go out over IPv6 at home, and so do the pages' commands when you're on home Wi-Fi. An HTTP 429 only stops status updates when it's the daily limit (code 42908), not when it's only too many requests at once. On Nov 20 the daily limit ran out mid-morning (each visit to the pages cost about 15 messages: commands plus the bot's replies, the coin-flip archive alone several), so the Profits chart had nothing to load. Now the pages ask for only what's new in the bet history and coin-flip archive, and the Profits page draws from the copy saved in the browser when the bot hasn't sent anything lately. If ntfy still refuses an important alert (HTTP 429), the bot retries it 3 and 6 minutes later. With your own ntfy server or an ntfy access token (`NTFY_TOKEN`) there is no such limit. Settings and history are saved in `autopilot-state.json` next to the bot.

### 2. In-browser alerts (page open)

The **🔔 Alerts** button in the signal banner beeps, vibrates (Android) and shows a system notification on each new BUY NOW, at most once per 20 seconds. It keeps working in a background tab on a computer. On phones it works only while the page is on screen, and on iPhone only from a Home Screen web app. Browsers need one tap after each page load before they allow sound, so the button shows "Tap to arm".

## Files

- `index.html` — layout and styles
- `app.js` — data feed, chart rendering, UI
- `engine.js` — pattern detection, scoring, walk-forward hit rates, prediction (pure JS, also runs in Node)
- `calibration.html` — model vs Polymarket report
- `params.json` — tuned window-model parameters (rewritten twice a day)
- `signal.js` — the BUY / WAIT decision, shared by the app and the signal bot
- `autopilot.html` — autopilot control page; `apcrypto.js` — its encrypted link to the bot; `tools/autopilot.mjs` — the trading module inside the bot
- `sw.js` — tiny service worker so the page can show system notifications
- `tools/signal-bot.mjs` — 24/7 phone-alert bot (ntfy); `tools/install-windows.ps1` (Windows) and `tools/signal-bot.service` (Linux/Pi) keep it running
- `tools/backfill.mjs`, `tools/tune.mjs`, `tools/record.mjs` — data collection and tuning (Node 22+)
- `vendor/` — TradingView Lightweight Charts v4.2.3 (Apache-2.0)

Educational tool, not financial advice.

### Running the bot on a Raspberry Pi (secrets stay on the laptop)

`tools/install-pi.ps1`, run on the Windows laptop as administrator, moves the bot to a Raspberry Pi (64-bit Raspberry Pi OS / Debian 12):

```
irm https://raw.githubusercontent.com/arrakistacos/btc-patterns/main/tools/install-pi.ps1 -OutFile $env:TEMP\btc-pi.ps1; powershell -ExecutionPolicy Bypass -File $env:TEMP\btc-pi.ps1 -PiHost picactus@192.168.1.118
```

- It stops and disables the laptop bot (only one bot may trade), copies its state (trades, ledger, settings, scoreboard) to the Pi the first time, and runs `tools/pi-setup.sh` there: Node.js 22, the bot files in `~/btc-bot`, and a `btc-bot` systemd service that starts at boot and restarts if it stops.
- The Pi never stores the Polymarket key or autopilot password. The service (`tools/pi-launcher.mjs`) starts **locked** and waits on a private unix socket (`/run/btc-bot`, mode 0700); the laptop sends the secrets from its `polymarket.env` over SSH (`tools/pi-unlock.mjs`), and they live only in the bot's memory (the service has swap and core dumps disabled and can only write its own folder). While locked it sends one "Pi bot is locked" alert (then every 6 hours).
- The laptop gets a restricted SSH key (`~/.ssh/btc_pi_unlock`) that can only run `status`, `unlock` or `park`, and a scheduled task ("BTC Pattern Watch Pi unlock") that unlocks the Pi every 5 minutes if it has restarted, even when nobody is logged in.
- `-Status` shows whether the Pi bot is running or locked, `-Unlock` unlocks it now, and `-Back` (as administrator) parks the Pi bot and turns the laptop bot back on. While the Pi runs the bot, `install-windows.ps1` refuses to start the laptop bot.
- Pi log: `ssh picactus@192.168.1.118 tail -f btc-bot/signal-bot.log`; service: `sudo systemctl status btc-bot`.

### Coin-flip nights (autopilot page)

The autopilot page's "Coin-flip nights" card shows what each night would have done with your current real-money rules (ticked blocks, favorite only, model minimum, no chart pattern against, the anticipation ladder and the loss cap), each night from $100, then every way an average night and a busier night can go with today's win rate and average cost. The maths is `flipstats.js`. The bot keeps 60 days of settled coin flips (`S.flips`, seeded once from `flip-seed.json` if present) and sends them when the page asks (command `flips`, 60 rows a message).

### Robot-head case and LED face (Sense HAT)

`hardware/bot-head/` holds a 3D-printable robot-head case for a Pi 5 with a Sense HAT (no GPIO riser): `bot-head.scad` (OpenSCAD, every dimension a parameter) and ready STLs (`face`, `back`, `base`, and `coupon`, a 10-minute test piece of the mouth). The HAT's 8x8 LED matrix is the mouth and shines through 0.6 mm of white PETG; the right eye is a hole over the joystick.

`tools/pi-led.mjs` (service `btc-led`, installed by `pi-setup.sh`) draws on the matrix: the top row is 8 health lights (bot, Bitcoin price, Polymarket odds, Polymarket US, autopilot, phone alerts, Healthchecks, the Pi's temperature/power) that form a dim green line when all is well; below it the Profits page chart for the last 8 days, today on the right (pulsing): a blue balance bar from $0 with the day's profit stacked on top in green or the loss in red, every profit or loss at least one pixel. It starts on the same date as the Profits page's "Chart starts on" setting (the page sends it to the bot). Every minute (`LED_SCROLL_MIN` changes it) the balance (white) and the total profit since that date (green/red, with + or -; no $ sign) scroll by. Joystick: press scrolls them now, up/down changes brightness, left/right switches to the profit view (green up, red down). The bot writes the data to `/run/btc-bot/led.json` (memory, no secrets) once a second when `LED_FILE` is set. `LED_ROTATE` (default 90) turns the picture if the HAT is mounted another way; it dims at night (`LED_NIGHT`, default 22-7 Central).

### Healthchecks.io: an alert when the bot goes quiet

ntfy alerts come from the bot itself, so they can't tell you when the bot, its computer, its Wi-Fi or its power is gone. Healthchecks.io can: the bot pings it every minute, and Healthchecks alerts your phone when the pings stop.

1. On Healthchecks.io, add a check named exactly **`btc-bot`** with **Schedule → Simple**, period **1 minute**, grace **10 minutes** (long enough for the Pi to restart and be unlocked by the laptop's 5-minute task). Use the project's existing email or phone integration.
2. Copy the project's **ping key** (Project Settings → Ping key) into the laptop's `polymarket.env` as a new line `HC_PING_KEY=...`. On the Pi the key arrives with the unlock, like the other secrets, and is never stored there; a laptop bot reads it from the same file. `HC_SLUG` changes the check name; `HC_PING_URL` uses one check's full ping URL instead.

The ping message names the computer and says how old the Bitcoin price and Polymarket odds are. If the bot is up but has had no Bitcoin price for 3 minutes or no Polymarket odds for 5, it pings `/fail`, so the check goes down right away. A locked Pi bot doesn't ping (it has no key until it is unlocked), so a Pi that rebooted while the laptop was off shows up as down too. `signal-bot.mjs --test` also sends a test ping.


## TV Divergence forward test (practice only)

Since Nov 23 the bot logs every trigger of the rule picked by `tools/tv-divergence-backtest.mjs` (30–150 s left; Coinbase spot $35+ past the price to beat for 3 s after being on the other side within a minute; Polymarket's ask for that side at most 70¢). It never places an order. Each trigger records the ask seen, the next second's ask as a simulated fill (+0¢ and +1¢), whether Polymarket rose 5¢+ in 15 s, and the outcome. Real money stays off until 50+ clean triggers hold up, then 2% flat at most.

**Nov 25 fix (v2):** 8 of the first 30 triggers fired while the bot's Coinbase price was frozen: the last 5-minute candle's close stopped following trades partway through a window and sat at an older price until the next window (8% of recorded seconds on Nov 24, 25% on Nov 25; under 1.5% on every earlier day, so the backtests are unaffected). The price to beat was right in every case (it matched Polymarket's own terms and the previous window's settlement). `signal-bot.mjs` now reads spot from the latest trade, refuses future-stamped candles, and a candle guard repairs and logs any mismatch. The tracker also holds back a trigger when the latest trade is over 3 s old, the price hasn't changed in 10 s, or the ask is under 50¢. The 8 frozen triggers are marked `bad` and left out of the counts.

**Nov 26: real-money execution test.** TV Divergence is the only strategy allowed to trade for real (`tvdLive`); teeter-totter, regular bets, coin flips and the US lag test stay practice. On a trigger (the v2 rule: 30–150 s left, latest-trade spot $35+ past the price to beat for 3 s after crossing it, ask 50–70¢, feed guards on) it sends one IOC limit order at min(ask + 1 tick, 71¢), aligned to the market's tick, for `tvdPct` (2%) of buying power sized at that limit with the fee, and holds to settlement. One real order per window. Five real losses in a day (pending bets count) puts it on practice for the rest of the day; after 30 settled real bets it goes back to practice if the return is under −5% per $1. The account-wide daily stop stays armed. The Autopilot page shows a live tally from the moment it went on: orders, fills, partial fills, fill rate, unfilled orders that would have won, ask seen vs fill price, win rate vs break-even, P&L and return per $1. The practice forward test keeps running beside it.

**Fees on real fills.** Each real TV Divergence fill records the fee Polymarket US actually billed (`commissionNotionalCollected` on the fill, else `commissionNotionalTotalCollected` on the order) as `fee` with `feeSrc: 'billed'`, plus the coefficient that implies (`feeCoef` = fee ÷ (shares × p × (1−p))). Only when Polymarket reports no fee does it fall back to the market's listed coefficient, marked `feeSrc: 'estimate'`. Cost, P&L, break-even and return per $1 in the live tally all use that fee, and the page shows total fees and the billed coefficient next to the listed one. Order sizing still uses the listed coefficient (conservative). A rebate paid later as a separate account activity isn't in the per-fill fee. The account-wide daily stop is 15% (from Nov 26).

**Dec 1 changes (after the forensic audit and the v3 backtest).**
- *Recordings kept a year:* the 1-second recordings in `lag/` used to be deleted after 14 days (Nov 14–16 were lost that way); they are now kept 365 days (`lagKeepDays`), about 4 MB a day. Each row also records the Coinbase spot's age and the Polymarket US quote's age (ms, columns 11 and 12).
- *v3 shadow log:* beside the live rule, a practice-only tracker logs what v3 would do (d measured in BRTI terms with the window's Coinbase−BRTI start gap, trigger only on the reading the 3-reading hold completes, and not while |d| is shrinking). It never places an order; the Autopilot page shows its tally next to v2's over the same time.
- *Faster orders:* a real TV Divergence order is sized from a balance the bot refreshes in the background about once a minute, instead of fetching the balance before sending the order.
- *Stale quote guard:* no TV Divergence trigger (live or v3) on a Polymarket US quote more than 2 s old.
- *Fill price:* the price of the side bought is taken from the order's side (Down = 1 − the YES price), no longer guessed from the limit.
- *Safety switch:* its 30-bet tally starts afresh whenever TV Divergence real money is switched back on.

**TV trades view.** The Profits page chart has a third view, **TV trades**: one bar per real TV Divergence order since real money went on (profit in $, or per $1 staked with %), unfilled orders as rings on the zero line, bets still waiting for their result as amber dots, and a running total line on the same scale. Above it: orders, fill rate, unfilled orders that would have won, settled count toward 30, win rate vs break-even, P&L and return per $1, ask seen vs fill, and fees with the billed coefficient. Hover a bar for that order's details. The page asks the bot for these rows (`tvdBook` command, a few ntfy messages) only while the view is open and the status shows new orders or results; the Sense HAT keeps its per-day or per-block view.
