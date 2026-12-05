# Candlestick charts

Show the open, high, low and close of a price for each period.

## Options

Pass one shared `x` column, usually epoch milliseconds, and four equal-length columns: `open`, `high`, `low` and `close`. An optional `volume` column adds volume bars beneath the candles. Columns are borrowed, never copied, so typed arrays work well for long histories. A candle that closes above its open uses `upColor`; one that closes below uses `downColor`.

[example: candlestick-basic](../examples/candlestick-basic.ts)
