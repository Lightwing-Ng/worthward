# Known issues and operating constraints

## Holdings disclosure and divider integration, 31 Dec 2026

Version `v13.0.3` applies pending size and limit changes before a new
keyboard command or pointer sample. While the divider holds capture, its
resize keys refresh the measured accessible range without moving the split.
Backtest retains its own keyboard behavior. On desktop, resizing space
below a fully visible table preserves the chart position. A change to the
visible area or a row anchor can still reposition a followed disclosure.

A retained page detaches its listeners and observers, cancels pending
input frames, and restores one binding with the committed split ratio.
Replacing a divider retires the previous owner. A retired Backtest disposer
cannot clear the current History minimum. In stacked Holdings the History
floor also applies with no detail open. A passive clamp rechecks an
ambiguous first scrollbar measurement before reporting the chart height.

## Holdings disclosure and divider follow-up, 30 Dec 2026

Candidate `v13.0.2` reserves the wrapped transaction heading and the first
rows in the stacked History track. An opening disclosure can return excess
workspace scrolling when the provisional header shrinks. A later manual
scroll still takes priority. The desktop split keeps its existing clamp
behavior. When a font loads or a column width changes, the layout updates
the inset and split together so the selected row stays aligned. The expanded
table uses the same whole CSS-pixel inset as the divider even when a
fractional device scale rounds the header reservation upward. Under Reduced
Motion, the open Holdings layout changes size without intermediate transitions.
The column labels in the open Holdings header reserve a line height of
1.2 times their font size. This keeps the stacked rows aligned even if the
browser paints the new face before notifying the layout controller.

## Holdings disclosure and divider, 29 Dec 2026

Candidate version `v13.0.0`. A ticker settles against its full content
when opening finishes. Reversing the animation keeps the current scroll
owner. A short workspace exposes the selected row first and scrolls just
enough to reveal the reachable chart area. The chart minimum and History
remain in the grid. If the viewport cannot contain the whole group, the
outer workspace can scroll independently. If opening finishes during
a drag, cancellation preserves that alignment unless the user scrolled.
After collapse, release the chart minimum before measuring the focused
ticker. Correct its vertical position only as far as necessary. If the
link is entirely outside the table horizontally, reveal it at the nearer
edge. A partially visible link keeps its offset. A later change of focus
or a different horizontal offset at the end of the animation takes
precedence over horizontal recovery. A pan back to the same offset is
indistinguishable from no pan in this check.

A desktop divider keeps its proportion for the lifetime of the binding
while a stacked grid sizes itself, even if Metrics hides Holdings.
Restore that proportion before the first desktop drag or key, including
an input that arrives before the resize callback. On a desktop, resolve
changes in available height before accepting a command, even while a
workspace or title resize is waiting for its frame. If a shorter Holdings
header or a change to the History minimum releases a bound without
changing available height, use the saved proportion to resolve the new
track before measuring the starting point of a key or drag. Check the
restored split as well. Home and End can mask a lost proportion until
the window grows again. Report the measured height to assistive
technology when the split ignores a fractional move.
Canceling restores the original proportion and scroll ownership. A newer
vertical scroll takes priority.
Track and viewport boxes use the same precision so crossing a fixed stop
does not lose overtravel. Keyboard and pointer input on a stacked grid
leave its measured floor intact. The stacked range reports the measured
height even while Metrics hides Holdings. A retained Investment page
releases any capture on pagehide and restores the handle once on pageshow
with the saved proportion. A permanent departure removes the binding.

Canceling preserves the last deliberate vertical target in each scrollport
separately. A normal release keeps the actual offsets. A followed disclosure
uses the current viewport when the workspace changes during capture.
If an effective drag outlasts a desktop resize, account for the newly
scrollable workspace while following the row. A newer manual scroll
still takes priority. A row or table can move without resizing the
enclosing boxes. Desktop and stacked layouts compare row and detail
positions in content coordinates after badge, text, and font updates.
On short desktops, track the table relative to the workspace and
observe the title's border box so a padding change still moves a
followed disclosure into view.

A shrinking range can force a fractional outer offset below its rounded
maximum. A taller intermediate window can also clamp the offset before
either resize or scroll arrives. While following a row, compare against
the last settled workspace dimensions. When the workspace becomes
shorter with unchanged content height, a lower offset without other
input evidence can be a temporary clamp. Observe vertical wheel and
scroll keys, touch movement and direct workspace presses through the
pending layout frame. A manual scroll already seen at a stable size
still takes precedence, even for a one-pixel move. The model cannot
distinguish every unobserved move from a clamp or prove that a nearby
input caused a particular offset change.

Independently rounded client and border measurements can suggest a different
scrollbar inset on every move. Keep a fixed reservation during a drag
while the measurements admit a common inset. Disjoint intervals reset
blocked travel even if the rounded reservation is unchanged. Measure the
track after installing a new minimum so a reversal delivered only on
release still uses the new lower bound. Refine the first rounded inset
when later measurements prove that it reserved too little space, keeping
the original drag reference. The model can reserve one spare pixel.
Changes within overlapping intervals can remain indistinguishable.

Mobile test checkpoints read the active ticker transaction header and
require the ordinary History host to be hidden. Check vertical clipping
by ancestors with one pixel of tolerance in total. Intersect the
surviving header with fixed clips at one reachable workspace offset.
A wide transaction header must intersect the visible width. Preserve
fractional padding edges when subtracting estimated whole-pixel
scrollbar gutters on either side. Nonintegral gutters and native
pixel snapping still need device verification. Only the workspace's
own scroll range can move the header past a fixed outer clip. Frame
checks cover both horizontal edges of the controls and charts after
opening. Font tests sample the drag after the handle starts, around
font delivery, just before requesting release, and on pointerup before
teardown. Record interruptions without reading layout and distinguish
manual scrolling from a missed wheel event after release.

A settled disclosure requires both plots. Opening frames check each
mounted plot, its clipping ancestors and plot separation. The font case
without layout reads checks event delivery and ownership. A separate
observed case measures signed wheel travel. Event metadata alone cannot
establish signed travel in the same run.

During collapse, a passive horizontal clamp can look like a deliberate
pan. The priority of a newer vertical scroll during close remains open.
Actual page retention, touch input and scrollbar rounding still depend
on the browser and device.

## Holdings startup scroll, 28 Dec 2026

Holdings and legacy ticker links size the table without the loading
skeleton during the final progress frame. Opening a ticker brings its row
into view. Toggling Portfolio overview preserves the active detail's
position, including with reduced motion. If the browser clamps the
scroll offset during a resize, the selected row can return when the
range grows again. A vertical scroll stops pending automatic positioning,
including font and animation work. A divider gesture follows the chart
only once it changes the track height. A stationary press or a key
already at the limit preserves the scroll position. Scrolling after
pressing the divider takes precedence even before the first effective
vertical move. If the window changes size during a drag, the next move
starts at the latest pointer coordinate and rendered height, even if
only the permitted range changed. At a fixed boundary, reversing a
drag first consumes the travel past the limit. These rules also apply
without an open ticker. Cancellation restores the original split ratio
at the current window size. Other workspaces retain their existing
cancellation and release behavior.

The Holdings scrollport leaves vertical positioning to the row
controller. Browser scroll anchoring stays disabled across font swaps
and stationary presses. A vertical scroll of even one pixel can still
relinquish positioning. Horizontal scrolling does not.

### Stacked Holdings links

The preexisting stacked layout could hide a deep ticker behind an
expanded Portfolio overview. Below the content breakpoint, the report
now reserves the live header and the mobile card margin before fitting
the selected row and as much of its chart as the viewport permits.
The same rules apply to legacy and ticker-only links. A previously
observed first-callback geometry mismatch under Reduced Motion does
not establish that a physical display showed a flash.

## Tablet overlays, 26 Dec 2026

WebKit on touch devices can render underlying text sharply through a
filtered layer. Cards and menus use a denser tint there while keeping
the backdrop filter. A sidebar over the workspace blocks controls beneath
it until dismissal. The waiting dialog also covers the sidebar toggle.
Investment import continues to offer the theme button after rotation.
The waiting dialog releases the background synchronously on dismissal so
that a saved dividend selection can restore keyboard focus immediately.
Holdings can paint before its last progress frame. Wait for Investment
startup to finish before operating the sidebar or Rewards by keyboard.

## Comparing Holdings charts, 24 Dec 2026

Expand Portfolio overview and one ticker to compare equity with price.
Picking a range on either chart updates both. When an older link names
two ranges, the explicit summary range takes precedence. Auto follows the
ticker's trade window and is available on the summary only during comparison.
The allocation donut and ticker cost lots keep their own data and value axes.

The charts share a calendar axis. Friday to Monday takes three times the
space of Thursday to Friday. Gaps between observations are straight segments.
Hover either plot to compare the same exchange date or minute. An "As of"
heading gives the actual observation time when the cursor falls in a gap.
Before the first available observation the chart shows "No earlier data".
Moving off the plot clears both guides.

Changing the paired range updates the selected stock link. Opening or
closing the overview recalculates the ticker window even when the range
name stays the same. A portfolio with newer observations can shift the end
of the visible window without adding a price for that ticker.

The time scale accepts weekend and overnight timestamps. It does not
change which sessions the feed covers or the portfolio can value. Drawing
a gap never creates quotes, valuations, trades, or cost lots.

## Holdings and frosted surfaces, 23 Dec 2026

US Holdings compares the current price with the previous trading day's
regular close. For verified Longbridge quotes, overnight and premarket
use the reference from the active session. Regular and postmarket quotes
use the regular session's reference. When the quote lacks a reference and
the trading calendar covers the session, a missing close for the preceding
trading day leaves the daily change unavailable. Older cached closes cannot
stand in for that date.

The fixed Holdings row sums the daily unrealized changes of eligible open
positions in the current scope. If only some can be priced, the existing
clock appears beside the subtotal. Its tooltip and accessible description
report the count, missing symbols, and any delayed observations. One clock
covers both conditions. A missing quote never counts as zero. No qualifying
observations hide the badge, while a verified zero remains visible. This
does not change the cumulative valuation or qualify a chart for live status.

Holdings, Stock details, and History scroll their live rows behind a single
fixed header. The measured header height reserves the first row's initial
position and the visible area for keyboard navigation and row expansion.
Pagination menus and dock tooltips sample the page independently of their
parent controls. Loading masks stay in place while the highlight moves.
The browser regression checks use a striped background in an isolated page
to detect opaque covers, sharp stripes, and stale table copies.

Language, language history, local market data and strategy parameters use
the same fixed-header marker, including during Settings navigation. Mobile
parameter cards remove the header inset. Open Settings selectors keep the
panel material on a separate layer so text in neighboring fields blurs.
The Stock details time filter uses the standard popover material.

When the Transaction history header sits near the bottom of the viewport,
the currency menu opens above its trigger if there is more room there. It
scrolls internally when neither side has enough space for the full list.

## Static audit remediation

The 10 Dec 2026 audit hardened investment and strategy renderers, bounded
language spreadsheet and logo processing, and made background chart cleanup
cancel stale work. The Local Market Store uses a bulk profile snapshot and
reuses its history date bounds when classifying cache freshness. Credit card,
cash, investment, and broker credential stores retain their existing ownership.

Two deployment and authorization decisions remain with the maintainer.

- The server still uses its configured `0.0.0.0` bind. Changes to the bind
  address or to LAN access for session security tokens require an explicit
  deployment decision.
- Changes to live-trading unlock and order CSRF requirements or PIN attempt
  throttling require an explicit authorization decision. The existing live
  order gate and default PIN behavior are preserved.

The bundled ticker logo files identify Alibaba (`BABA`) and Tencent
(`700.HK`). Ticker search can suggest Tencent as `0700.HK` when the user
types `0700` or `700`, including with remote lookup disabled.
The marks come from [CompaniesLogo](https://companieslogo.com/alibaba/logo/)
and [Tencent's media resources](https://www.tencent.com.cn/newsroom/media-resources/logos/).

US quotes, 21 Dec 2026. Active Investment and current one-day Prices
views request quotes every 15 seconds. A slow provider may miss a poll and
a minute feed can repeat the same price. Longbridge availability depends on
the symbol, permissions, and trading session. Yahoo can report extended
hours with zero volume or omit overnight entirely. Prices distinguishes a
quote-only observation from a traded bar. Delayed, unavailable, and closed
prices cannot produce a live portfolio endpoint. A closed-session price
carries the most recent completed trading date.

At the Sunday open, an empty Longbridge overnight session can repeat the
regular close with a new timestamp and zero volume. Worthward now skips
that reset. A quiet security can retain the same verified price for many
polls. Hover over Total equity for each US holding's observation time.
The [quote refresh lifecycle](ARCHITECTURE.md#shared-us-quote-snapshot)
handles suspended tabs and reconnections. A closed page has no browser timer.

Market history checks identify missing regular minutes and daily dates.
Automatic repair runs in bounded windows. Thin trading, halts, provider
retention, permissions, and rate limits can leave legitimate gaps. The app
does not generate replacement trades or infer weekend availability.

The Prices one-day view labels the US exchange/SIP maintenance or pre-open
hour and the official overnight window independently of the availability of
overnight quotes. Before exchange open, broker or ATS quotes can still be
available. The live one-day Price view includes overnight coverage by default
when the official schedule and a configured quote source are available and
enabling it preserves the selected listings. An explicit `overnight=0` disables
that coverage. Longbridge CLI uses one-minute bars for the active overnight
session. A current exchange-session indicator requires an observation within
the official window. The provider may leave the execution venue unspecified.

One-day cross-listed comparisons label the shared axis as New York time.
Each listing keeps its native quote unit and its exchange's trading breaks.
A listing without minutes for the selected day displays an explicit
unavailable state.

Ticker comparison resolves a bare numeric code when local symbol search has
one exact identity, such as `9988` for `9988.HK`. Explicit exchange suffixes
retain their market. When history is unavailable after provider fallback, the
workspace names the affected tickers and keeps the selected slots.

Holdings starts with a collapsible portfolio summary. Its equity chart and
allocation donut expand inside the fixed summary row, above the scrolling
holdings. The summary cells and charts share the header surface in both themes.
The chart controls keep the summary open, and table exports include only
the nine summary values. The charts align with the two chart columns in ticker
details. The summary stays open independently of the single expanded ticker. Legacy Overview
URLs open the summary and preserve its range. The restored range control paints
as one row with the selected range indicator at its measured size and position.
The fixed summary and expanded ticker use the same 24px transparent circular
button with an upward chevron centered on the number column. The icon appears
only when expanded. The full summary row remains clickable and the detail
button retains its 32px hit area. Activating the detail button returns focus
to the ticker link and closes the detail row. Opening a ticker brings its entire
row into the Holdings viewport, including when switching from another ticker.
The chart can extend below the viewport when both cannot fit.
Holdings ticker rows open an inline price chart and cost-lot distribution.
While a ticker is expanded, Transaction history and Markdown export use its
existing ticker-scoped ledger rows and original ledger numbers. The share drawer
moves into the expanded row and aligns with the theme button as far as the
visible table edge permits. Ticker metrics remain included in share exports.
Closing the row restores portfolio-wide history and the top-level share drawer.
The Holdings chart offers a 1M daily line range using the Overview month boundary.
The Holdings chart grid grows from 220px to 440px as the divider moves.
The splitter accounts for controls and row context at its minimum. The
Holdings viewport scrolls during the drag to keep the complete disclosure
visible, and added height above the chart maximum exposes preceding rows.
In Dark mode, the chart hover tooltip uses a translucent tint and backdrop blur.
Opening and closing a ticker animates the inline row height without resizing
the Investment surface. Reduced-motion preferences update the row immediately.
The divider between the selected row and its expanded details is hidden.
Old Stock details links open the matching Holdings row. The Rewards row uses
the same disclosure motion and two-line identity layout as Holdings tickers.

Portfolio and ticker charts share value-scale padding, compact value-axis
measurement, date-label rendering, and lifecycle cleanup. Their data adapters
retain their own equity and price calculations and trade markers.
A Holdings-only alignment plugin reconciles the visible plot boundaries
after layout and maps each observation onto the common calendar. Closing
either chart restores the other chart's standalone spacing. A summary disclosure follows the visible table width while
the remaining columns scroll horizontally.

The Investment drawer privacy toggle hides Stock details cost-lot quantity
labels while preserving the distribution bars and price reference line.
Inline labels and animated amounts in the Holdings summary share a text
baseline. Each metric continues to wrap according to its available width.
The [Holdings P&L display contract](ARCHITECTURE.md#holdings-pl-display-contract)
defines the daily realized badge's cross-broker attribution and fallback.

In Transaction history, an editable HSBC dividend displays the imported
description on the first line and its ticker selector below.

HSBC Copy/paste previews, 16 Nov 2026: the card preview lists additions,
updated transactions, and entries requiring review. An unchanged transaction
is summarized without a detail row. Bank-cash pastes preview cash activity
and balance changes. A complete securities capture previews trade,
settlement, balance, and position changes. The Holding changes table lists each
changed field as a separate bullet. For a collapsed cash amount with
a sale reference, an explicit direction or a matching older running balance
is needed to distinguish proceeds from a debit. An ambiguous row is omitted
and flagged in the preview. The previews are read-only. Saving the capture
still requires the dialog's import action.

HSBC named travel rebate compatibility, 9 Nov 2026: the clipboard parser
recognizes the exact Mastercard travel campaign descriptor with its explicit
bank rebate label, alongside the existing double-label rebate grammar. This
named exception does not admit arbitrary single-label returns. Rebates still
require posted HKD activity with a consistent amount direction, retain the
original source and identity, and use the independent card ledger's existing
deduplication rules.

HSBC same-day Portfolio selection, 21 Nov 2026. When authoritative,
date-only Portfolio records for the same brokerage account otherwise tie,
the active paste can resolve the tie if it uniquely matches the candidate's
linked cash-account, Portfolio, and Order Status artifact bundle. The
recorded snapshot date and evidence ranking still take precedence, and the
realized P&L calculation still verifies positions against the scoped trade
history.

Reward summary availability, 9 Nov 2026: investment FX payloads and cache
completeness checks include supported SGD activity so dated Singapore-dollar
rewards can reach the USD aggregate. The card-ledger reader also retains
explicitly source-labeled, posted HKD rebates as rebates when reparsing
their immutable statement evidence. These compatibility reads preserve
transaction identity and card balances; unknown descriptions, missing FX,
and corrupt card evidence still withhold incomplete reward and P&L totals.

Investment FX availability, 13 Nov 2026: Investment uses local dated FX that
covers the range through the latest completed NYSE trading day before trying
the provider. If a refresh fails, it retains actual cached closes when the
starting and ending observations are within seven calendar days of their
respective boundaries. A preceding close keeps its original date. Missing or
stale fallback evidence still leaves the affected totals unavailable.

Historical position boundaries, 9 Nov 2026: a newer IBKR position snapshot
can omit a closed ticker while retaining older authoritative account evidence.
Supplemental realized-P&L replay now retains that historical evidence as a
boundary candidate when the selected snapshot omits the ticker. Candidates
must share the broker and account, precede the selected boundary, and pass
the existing quantity and cost replay checks; omitted historical positions
still require the explicit partial-history attestation. A historical boundary
does not replace current positions or override a conflicting selected ticker
quantity. Missing or incoherent history remains unavailable.
Supplemental sales retain signed net cash, including zero and fee-driven
negative proceeds; a price-only fallback deducts commission without clamping
the net result or inventing missing execution evidence.

Independent P&L availability, 7 Nov 2026: a historical realized-P&L coverage gap
previously hid otherwise verified current unrealized P&L, and an unknown current
cost could hide an independently verified realized result. Each component now
uses its own proof and FX requirements across Holdings, Stock details, Metrics,
and Overview. Cumulative totals still require both components; incomplete
historical reconciliation and unconfirmed execution prices remain unavailable.
Flat positions do not acquire an unknown unrealized exposure from a historical
realized-P&L gap.

Ticker lookup after rapid refocus, 6 Nov 2026: pressing Enter blurs a ticker
field and schedules suggestion dismissal. That delayed callback now checks
focus before closing the panel, so returning to the field and starting a new
lookup preserves its pending feedback. A genuine blur still dismisses the
panel; symbol validation and exact-match confirmation remain unchanged.

HSBC Portfolio timestamp scope, 5 Nov 2026: an `Updated` line within the page's
market-index widget does not establish a Portfolio quote time. The importer
now excludes that widget's timestamp while retaining independently scoped
Portfolio timestamps. Without a Portfolio timestamp, the snapshot keeps its
explicit date and quantities and enters the existing missing-timestamp review
state; verified bank cash and settlement status remain independently usable.

HSBC settled cash with an unconfirmed price, 5 Nov 2026: a separate sell
cash deduction previously caused a pasted limit to become a derived final
execution price. Such an order now retains its limit as an unconfirmed price,
while verified bank postings clear cash pending and determine net cash and
realized proceeds. Estimated prices do not create settlement residuals. A
repeat import preserves existing settled price evidence for the exact same
transaction identity. History and exports retain the established Description
format; execution-price certainty remains recorded in the source metadata.

Holdings Rewards details, 4 Nov 2026: the Rewards row now expands into
independent reward categories, with native totals and activity-date FX
conversions. Debit-card rebates, credit-card RewardCash, KOL rewards, coupons,
and cash rewards remain distinct; supplied card rebates retain their own kind.
Missing FX preserves native evidence and known categories while withholding
the affected category and overall total. Valuation and card-data refreshes keep
the disclosure open. These details do not enter share or Markdown table rows.

Current-cash FX provenance, 2 Nov 2026: when daily market FX was missing,
current cash could silently reuse an old exchange trade's execution rate,
including a rate from another broker. Current broker and aggregate cash now
require an applicable daily market rate no more than seven calendar days old.
Missing current FX leaves converted cash and total equity unavailable instead
of showing a stale valuation. Native balances, historical execution FX, and
dated RewardCash income remain independent. See the current-cash rule in
[the investment equity replay contract](ARCHITECTURE.md#investment-equity-replay-contract).

HSBC credit-card clipboard imports, 2 Nov 2026: complete English account-page
captures accept `SALES:` purchases, pending CNY authorizations, and expanded
transaction details. Billing, original-currency, and posting evidence remain
separate and are checked against the account and visible row. Only pending
purchases may retain CNY, without a posted liability or inferred HKD conversion;
pending totals stay separate by currency. Expanded details do not change row
identity or prove a foreign authorization matches a later HKD posting.

All three HSBC Copy/paste summary fields accept native keyboard and context-menu
paste through the same merging, classification, and duplicate checks as their
clipboard buttons. When a local HTTP page lacks the Clipboard API or the browser
denies a clipboard read, the button focuses its field and prompts for the
system paste shortcut. Preview and import show progress beside the field and in the
persistent action note. Ready previews disclose captured and duplicate counts
and explain Import now. While card text is being parsed, a frosted notice with
the shared spinner replaces the inline status styling. It clears on success,
failure, or when the source changes. Recognized cash rebates display as Rebate.
Confirmed saves close the dialog and show a dismissible completion notice with
added, updated, and duplicate counts before derived reward views refresh.
Rendering failures cannot turn a saved result into a retryable import error.
Reopening the same broker dialog shows Imported and the saved transactions;
editing the source or changing broker or mode still invalidates it. Imports
remain explicit, and the separate card ledger never changes investment cash.

Composable verification, 31 Oct 2026: local checks can select Python lint,
JavaScript syntax, Python units, JavaScript units, and browser tests independently.
Default checks exclude browsers and tagged local forecasting-model integration;
tagged model tests require explicit inclusion. `--full` retains complete validation and global
coverage floors, and CI selects it explicitly. Focused runs preserve global
coverage reports. See [the testing guide](TESTING.md) for selection examples,
scope requirements, and the imported critical-flow browser boundary.

Closed-session Holdings quotes, 31 Oct 2026: the Longbridge quote adapter
previously skipped closed US sessions, leaving Holdings at the regular close
when Yahoo minute quotes were unavailable. It now reads the latest completed
NYSE trading day's timestamped post-market quote during closed hours, weekends,
and holidays. Missing, stale, future-dated, or out-of-session timestamps remain
ineligible and use the existing Yahoo fallback. These retained quotes value
current holdings without a live-session indicator or a change to daily history,
broker cash, or investment records.

Stock-details purchase-price anchors, 28 Oct 2026: chip price levels retain
an immutable entry-price anchor, using the same rendered-price adjustment as
buy/sell markers. Fees and later accounting-basis corrections do not move those
anchors. Matched disposals retain the surviving source-lot anchors; moving-average
disposals reduce original displayed quantities proportionally instead of replacing
them with a new average-price level. That proportional survival is a display
projection, not broker tax-lot evidence. Imported carried basis without original
purchase-price provenance remains an explicitly labeled cost-basis anchor.
Accounting cost, average cost, realized P&L, and remaining financial quantities
continue to come from the unchanged scoped accounting replay. Chips remain clipped
to the independent stock-price domain and retain the shared price-axis coordinates.

Stock-details allocation labels, 28 Oct 2026: the selected ticker and Cash
use the Allocation range name/value styles with two-decimal percentages, aligned
to the left and right edges above the bar. The bar orders the selected ticker,
other stocks, and cash; other-stock allocation remains in its accessible
description. The chip plot omits its visible date, total share count,
and currency while retaining historical snapshot state and its accessible date
and cost currency.

Stock-details personal chips, 27 Oct 2026: the right column places a compact
allocation bar above the personal remaining-lot distribution. Its segments are
the selected ticker, cash, and other stocks, with total equity as the 100%
denominator. Unknown, negative, or unreconciled components keep the allocation
unavailable; non-stock NAV adjustments are not relabeled as stocks.
Chips reuse the price chart's Y scale and absolute
page coordinates, so each cost occupies the same horizontal line in both
panes. The price chart determines its domain from its existing price, average
cost line, trade-marker, and live-price inputs without including chip costs.
Chips outside that price domain remain in the snapshot but are not painted;
hovering does not expand the price range. Both
panes stay side by side at narrow widths. Price-chart
hover selects the same dated replay snapshot for the chips; pointer exit
restores the final visible snapshot. Bars show share quantity at each remaining
cost, use the active cost-matching method, and retain separate broker, account,
currency, and long/short scopes. Green marks profitable lots and magenta marks
underwater lots relative to that point's last price. The chip labels show share
quantity, right-aligned beside each cost level. The last-price reference line
shares the stock-price horizontal hover guide's solid, muted, 1 px style.
Unknown or partial cost basis and incompatible currencies keep the
distribution unavailable. This display projection does not infer market-wide
ownership or write financial records.

Holdings Rewards aggregation, 23 Oct 2026: `Rewards` includes posted HSBC
RewardCash redemption offsets alongside coupon, cash, and KOL rewards. Each
card row uses its own activity date's FX and contributes once to realized and
cumulative P&L. All and HSBC scopes include the card amount; other broker
scopes exclude it. Historical as-of P&L includes only card activity on or before
that date. Missing card or required FX evidence makes affected converted
rewards and P&L unavailable while retaining native HKD evidence. Card records
remain in their independent ledger and do not change investment cash, NAV,
positions, or the asset-value curve. A successful card import refreshes
Holdings, Metrics, and Overview P&L immediately from existing investment data;
a failed or stale response preserves the prior views. Statement earned and
closing RC balances are separate facts, not additional redemption income.

HSBC credit-card import response, 23 Oct 2026: saving card activity previously
waited for a remote FX refresh while building the Rewards response, after the
card ledger had already been committed. The import response now reads dated
FX from the local cache only. Missing cached FX preserves saved card entries
and native HKD rewards without inventing a converted total.

Stock-details effect clipping, 22 Oct 2026: desktop ticker controls keep their
shared shadow and focus effects outside the view, body, panel, and overview
wrappers. The workspace becomes a vertical scroll owner only when the chart
and history minimum heights exceed its available track height. Short desktop
workspace scrolling, mobile panel scrolling, and local chart/table viewports
retain their existing ownership; no negative margins or extra page width are
used to manufacture effect space.

HSBC debit-card cashback, 22 Oct 2026: supported ordinary cashback, its signed
reversals, and named transit/Meituan campaign credits are recognized across
USD, CNH, and HKD cash accounts. Historical interest/deposit/withdrawal labels
receive an in-memory compatibility classification; the original ledger is not
rewritten by this feature. Rewards separates ordinary and campaign amounts in
their native currencies. Cashback is actual bank cash income, with one realized
P&L contribution and no external-funding or KOL attribution. Missing dated FX
retains native detail and makes affected totals unavailable. Unrecognized
refunds or promotions are not inferred to be rewards, and no transaction-level
purchase linkage is inferred from a rebate description alone.

HSBC Red statement reconciliation and rewards, 21 Oct 2026: the local
`scripts/reconcile_hsbc_credit_card.py` maintenance entrypoint previews PDF/CSV
bundles and saves only through the separate card-ledger service after an
explicit `--commit` and backup. The browser's HSBC Statements mode accepts
cash-account PDFs or matching composite and investment statements. A recognized
HSBC Red statement in this mode directs users to Copy/paste for a complete
account page or to the local PDF reconciliation command. Statement credits
explicitly labeled as rebates reduce card liabilities. Reconciliation preserves
their foreign currency evidence and matches them to equivalent account-page
returns. The account-page `SALES:` prefix is ignored when matching otherwise
identical purchases across sources. File evidence retains raw bytes and explicit
account scope, statement balance and RewardCash continuity, separate posting
dates, and cross-source aliases. Dated statement credit balances must not be
interpreted as unsigned liabilities or replace a selected webpage snapshot.
Metrics includes posted RewardCash in Rewards, separately from KOL rewards.
The 23 Oct 2026 aggregation contract above extends its P&L attribution while
preserving independent card persistence and investment cash and valuation.
Missing card or conversion evidence remains unavailable.

Stock details ticker order, 21 Oct 2026: the ticker selector preserves the
Holdings summary order instead of applying an alphabetical sort. Open positions
appear first in descending absolute market value, followed by closed positions
in descending close-date order with the existing ticker tie-breaker. Canonical
ticker deduplication and the selected ticker's market-suffix alias are retained.

Cold ticker discovery and first submission, 20 Oct 2026: shared workspace
validation distinguishes confirmed symbols, malformed or duplicate input,
and unresolved discovery. Empty or nonexact suggestions and lookup failures
leave a well-formed input neutral and let the same submission resolve actual
comparison data, so a first DYNF or FELC entry does not need a second attempt.
Only exact discovery matches or successfully rendered comparison data confirm
the ticker. An input-local unresolved marker avoids repeating discovery in
the same submission without adding a positive cache entry; editing the symbol
clears that marker and stale error or pending state. Stale discovery responses
cannot overwrite or submit a newly edited symbol, while explicitly equivalent
market suffixes retain canonical confirmation. Duplicate and malformed symbols
remain invalid, and unavailable history retains the existing server error.
Live Trading validation and order authorization keep their separate owner.

HSBC composite-paste settlement carry-forward, 20 Oct 2026: importing the
cash-account, Portfolio, and Order Status pages together now retains the
hidden cash settlement evidence, as cash-only imports already do. The merge
can reconcile an older provisional order even when it is absent from the
latest visible Order Status page. Matching still requires the existing
account, reference, currency, posting identity, and ambiguity checks; the
strict retained-evidence amount-conflict guard is unchanged. Settled orders
leave the pending-cash projection, and principal and fee postings retain
their separate immutable evidence.

Holdings summary layout, 12 Nov 2026: all amounts share one right edge. Each
label wraps independently when it cannot fit alongside its amount. Allocation
badges keep their intrinsic widths and occupy a shared trailing column. When
the summary is 128 px wide or narrower, badges move below the amounts so the
amounts can use the full width.

Broker access, 11 Nov 2026: Settings presents the Longbridge connection
controls directly. Trade → Investment omits IBKR from its import dialog.
Existing IBKR records remain available to Holdings, history, broker filters,
and exports. The offline import API retains its existing compatibility.

Elastic Investment identity columns, 19 Oct 2026: the main Holdings Ticker
and Transaction history Description columns absorb the space left by a shared
grid with a 16px floor and 20px cap per unit. The price pair, Holdings money
trio, and history money quartet keep their respective equal widths; the shared
leading and trailing grid anchors remain aligned. Identity columns have no
fixed percentage. The two tables fit an 869px viewport in either sidebar state;
viewports narrower than the 656px table floor retain horizontal scrolling.
The standard fixed-header controller measures untransformed layout height,
preventing the sidebar scale animation from leaving a stale header offset
after resizing.

Stock details ticker selector, 19 Oct 2026: the identity block uses the
existing Shared select control to switch between all current and historical
holdings in the loaded ledger. Candidates are deduplicated by canonical ticker
and follow the Holdings order; the current selection retains its cached ticker
identifier. Options show the ticker, company name, and available logo. The
viewport-bounded menu uses the existing keyboard controller and overlay host
so the chart panel cannot clip it. Selecting a ticker updates the existing
metrics, price chart, history, and URL in place, preserves the selected range,
and returns focus to the new trigger. Browser Back and Forward restore the
selector, metrics, chart, and history together. Rerendering the panel removes
its old menu before constructing another selector; leaving Stock details also
dismisses the portaled menu.

Stock price chart compression limit, 19 Oct 2026: Stock details preserves a
minimum canvas height of 9/16 of its CSS width. The section resizer includes
the chart's range controls and surrounding report chrome in its lower bound,
including after entering the view or changing the available width. Both drag
and keyboard endpoints use that bound. On a short desktop, the workspace
scrolls vertically rather than compressing the chart or hiding the history
table's minimum rows. Narrow layouts retain their existing panel scrolling
and the same canvas ratio floor. Overview and Holdings keep their existing
resize limits.

Investment column grid, 19 Oct 2026: the main Holdings table uses
4/34/8/8/8/10/10/10/8 percent columns; transaction history uses
4/4/10/6/36/4/8/4/8/8/8. Each table totals 100%, and each allocation is a
multiple of 2% or 5%. Holdings Average price and Last price share an 8% price
width token. Its Market value, Realized P&L, and Unrealized P&L share a
separate 10% money width token. Amount, Market value, Cash, and Equity in
transaction history retain one 8% width token and matching 1 px horizontal
cell padding. Cash and Equity were previously 12% and 14%. Shared interior
boundaries are 4%, 72%, and 92%; Holdings Market value and history Amount
share their 72% right edge, and Holdings allocation aligns with history Equity
at 92–100%. The two Holdings width groups preserve readable prices and P&L
without forcing all five columns to one width. Numeric columns stay
compact while Ticker and Description absorb extra text space. Both tables
use an 850 px minimum width, reduced from 1,080 px; narrower panes retain
bounded horizontal scrolling. Header/body column tokens have one CSS source,
while the existing table controller still accounts for scrollbars and scroll
offsets. Stock details and community-share column allocations remain scoped
separately.

Holdings summary text containment, 19 Oct 2026: unavailable P&L totals now
wrap inside their summary cells instead of inheriting the non-wrapping numeric
layout and covering adjacent Market value amounts. An unavailable cumulative
total can use the full metric row width. Numeric formatting,
coverage status, and ledger calculations retain their existing contracts. The
Holdings and transaction-history tables share a readable minimum width and
bounded horizontal scrolling, preserving aligned header and body columns.
The history shell clips its fixed header while the table scrolls horizontally.

HSBC credit-card routing, 14 Oct 2026: card pages sent through cash validation
previously produced a missing-available-balance error. The first account-page
field in HSBC Copy/paste now recognizes card pages and automatically runs a
read-only preview in that panel; importing still requires the existing submit
action. The separate preview/saved-card buttons and summary paragraphs have
been removed. All six activity columns share the available width with
14%, 10%, 32%, 14%, 12%, and 18% allocations and wrap without horizontal scrolling.
At viewport widths up to 600px, columns use 14%, 14%, 24%, 14%,
14%, and 20%. A failed preview can be retried by pasting the page again.
Mixed cash/card captures require explicit separation. The cash parser rejects
recognized card evidence before account, available-balance, or cash-transaction
parsing and directs users to refresh Import, select HSBC and Copy/paste, and
preview one complete card page in the first field. Ordinary credit-card
navigation and payment descriptions in a cash page remain valid.

HSBC credit-card import, 14 Oct 2026: the first HSBC Copy/paste account field
accepts the full English HKD card-page text and keeps card liability,
repayments, RewardCash offsets,
and pending authorizations in a separate card ledger. The browser input does
not accept credit-card PDF/CSV files or infer a complete monthly statement from the visible
transaction window. Unknown or ambiguous copied rows block import rather than
guessing their direction. Pending matching cannot establish a cancellation
from an absent row. Same-date identities can be promoted automatically;
possible postings 1–7 days later require review, and later matches remain
unresolved. The bank's displayed
balance is preserved independently of partial-history totals. Verification
and sample imports must use isolated stores; source changes do not establish
adoption by a running user-owned service.

Follow-up audit, 13 Oct 2026: additional Claude audit entries were independently
checked with isolated regressions. Confirmed merge defects included reused
execution occurrences, repeated FX legs collapsed into one occurrence,
positional money-market identities, cross-account grant reconciliation,
duplicated closed-lot metadata, and falsely continuous GainsKeeper coverage.
The fixes conserve transaction counts and amounts across repeated imports and
preserve report totals when individual lot attribution is ambiguous. Transfer
choices survive uniquely evidenced reexports; unresolved choices stay inactive
and reviewable. Cache publication, strict storage decoding, zero balances,
dated cash provenance, and account-scoped snapshots have dedicated regressions.
These are source and isolated-test results; they do not establish that a live
service has adopted the source or that missing historical documents exist. The
complete gate in [Testing](TESTING.md#complete-audit-verification) applies to the
verified local snapshot before integration with `origin/main` `f24d2429`, not to
the integrated PR head.

Pending cash and linked trade dates, 13 Oct 2026: isolated regressions reproduced
two previously static findings. Pending HSBC history rows discarded foreign
cash when replacing the replay with the native USD boundary. The projection now
replaces only USD and retains the row's dated foreign balances, with signed
pending cash added once. Tests include a later HSBC transaction so the final-row
balance override cannot hide the error. Schwab linked-trade validation formerly
included the day before every Hong Kong capture, even when New York had the same
date. It now reconstructs the eligible dates from the complete timestamp and
time-zone rules, preserving genuine ambiguity and revision checks.

Claude audit completion, 13 Oct 2026: the interrupted CI work was recovered
from its temporary worktrees by individual changes. HSBC browser fixtures now
carry valid immutable posting evidence, source order, and producer-valid order
references without changing their accounting oracles. UI checks follow the
current overlay and circular-button contracts. Dark pressed strategy-tuning
actions retain their transparent surface with an accessible blue tint, and
motion tests capture the real animation before sampling to avoid a completion
race. These changes do not synchronize sibling applications or prove adoption
by a running user-owned service.

The same audit reproduced two import-boundary defects using temporary stores.
Schwab rows marked Canceled, Working, or Unfilled were accepted when a Price
column was present, and a substring check treated Unfilled as Filled. Explicit
securities status now requires execution evidence, and an explicit filled
quantity takes precedence over order quantity. A supported canceled or working
order retains its evidenced partial fill rather than discarding an execution.
Separately, a second
valid import could finish between the first import's write and readback,
causing the first successful write to be reported as a mismatch. The production
composition now holds the reentrant ledger lock through readback and evidence
verification, without removing corruption checks or changing stored records.

The lot audit also reproduced a loss of basis after a FIFO-reconstructed
security transfer under a different buy/sell matcher. An equal per-share
adjustment clipped individual lot prices at zero while leaving the aggregate
cost unchanged, so later liquidation consumed a different basis. Reconstructed
transfers use available FIFO lots only when they reproduce the evidenced basis;
otherwise the selected matcher remains authoritative for available inventory.
Residual basis adjustments conserve the sum of remaining lot costs. The regression includes zero-cost grants and a
complete subsequent sale; no persisted transfer records are rewritten.

The legacy CMB Wing Lung email-builder audit reproduced a related evidence
failure: a canceled sell could fall back to requested quantity and limit price,
and a sale without earlier purchases could create an inferred zero-cost bonus
grant. Email builders now require explicit execution quantity and price, retain
evidenced partial fills, and warn about incomplete trade history without
inventing grants. Actual sales remain eligible for incremental import because
earlier purchases may exist in the stored ledger. Existing manual grants are
unchanged. This repair is verified through the public Python builders and
registry; the web import route has no dedicated CMB Wing Lung email branch.

HSBC multicurrency dated cash, 10 Oct 2026: Transaction History Cash and
Equity for HSBC rows from the USD Savings ledger date onward fell by the USD
value of the HKD and CNH balances plus one settlement correction, then
rebounded to the correct value on the latest row. Holdings Cash, market value,
holdings, and the Overview curve were correct. Four defects combined:

- The broker summary's `ending_cash_base_currency` is the native USD Savings
  balance, but the dated cash projection treated it as total cash, so anchored
  rows omitted HKD and CNH cash. It also anchored every currency on the USD
  component date although the HKD and CNH components were dated later.
- Transaction History computed the matching settlement correction against the
  replay USD balance and then added it to Cash that the dated snapshot had
  already replaced, deducting it twice.
- The latest row correctly received the complete current cash snapshot, which
  exposed both errors as a rebound.
- Pasted USD Savings rows carrying the legacy CSV `chronological` marker failed
  the direct-cash contract. Their balances became unscoped deltas, settlement
  evidence on their dates failed closed, and a global pre-pass marked every
  earlier USD Savings row provisional.

Fixes: `core-cash.js` v1.3.0 resolves an explicit per-currency balance map as
native anchors, each dated by its own components (for HSBC, the latest
component post date; an undated, malformed, or non-summing component leaves
that currency on its replay balance), and projects Cash as the converted sum of
the projected balances. A scalar-only snapshot keeps its total-in-base meaning.
`workspace-controls.js` v1.5.0 applies the anchors and publishes each row's
active anchors to Transaction History. The new `history-cash-anchors.js`
v1.0.0, loaded by `history-projection.js` v1.4.0, retires same-currency
settlement corrections on anchored rows and keeps a row provisional when a
settlement posting is dated after its anchor. `history-evidence.js` v1.1.0
accepts the legacy marker only on a pasted USD Savings row whose row and ledger
sequence are identical; settlement postings stay strict in the importer and the
browser, and `history-cash-corroboration.js` v1.0.1 drops its now-redundant
marker exception. The current Holdings snapshot, its pending-settlement
projection, and the latest-row override are unchanged.

A read-only replay of the captured production payload through the real browser
modules reproduced the defect first and then produced the expected Cash and
Equity on every affected row, with pending settlement applied once. Holdings
Cash, market value, holdings, and every daily Overview point were identical
before and after, and no other broker's Transaction History value changed.
Accepting the legacy rows also anchors USD Savings to their bank balances,
which closes several earlier pre-existing Cash gaps and removes the provisional
flag that the pre-pass had applied retroactively. The 13 Oct 2026 follow-up
also reproduced and fixed reversed execution/posting order. History projects a
comparable bank boundary into execution order by excluding later executions
already posted and including earlier executions not yet posted. Buy/sell pairs,
interleaved principal and fees, and intervening deposits have isolated monetary
oracles; incomparable source domains still cannot establish that chronology.
The Overview's final point can still step when brokers outside the current-cash
scope keep residual replay cash, as described in the 22 Sep 2026 entry below.
The repair did not rewrite the production ledger, caches, or evidence, and no
stop or restart command was sent to the user-owned 8688 process. Development
reload behavior is not live-service acceptance. The final offline replay still has two historical cash rows
without eligible on-or-before FX evidence. Those values remain unavailable;
future quotes and missing source documents are not fabricated. An ambiguous
oldest HSBC cash row is now rejected with a warning, but already persisted
guessed rows are not silently rewritten without new source evidence.

Overlay backdrop hover lift and stale E2E expectations, 10 Oct 2026: the
sidebar backdrop and the Backtest/Prices controls backdrop are full-viewport
`button` dismissal targets, so they inherited the generic `button:hover`
`translateY(-1px)` lift. While hovered, each backdrop left an uncovered 1px strip
at the bottom of the viewport; the existing iPad overlay regression caught this
intermittently because hover depended on pointer timing. Both backdrops now pin
`transform: none` in every state (`responsive.css` v3.37.6, `workspace.css`
v1.30.5, `app.css` v0.104.9). The same change realigned E2E expectations that
predated documented contracts: the 32px circular target with its 44px coarse
hit region and the resulting 276px compact sidebar overlay (28 Sep), the
notification Frosted Glass variant for modals and banners (26 Sep), the
transparent Dark pressed tuning action (24 Sep), and the HSBC pending marker
that appears only on the order reference (22 Sep). Two measurement races now
wait for the settled theme transition and the redrawn Stock details chart.
At the 10 Oct checkpoint, the Dark pressed tuning glyph measured about 2.96:1
against the page background, below the 4.5:1 its regression required, and eight
HSBC replay regressions lacked settlement or direct-cash evidence required by the
21 Sep contract. The 13 Oct audit above resolved the contrast and completed the
fixtures while retaining their accounting oracles. The earlier repair did not
read or write a production store or restart the user-owned 8688 service.

Econometric Price Field audit follow-up, 1 Oct 2026: an independent Codex
audit of the four econometric Price Field strategies rated a warmup gap medium
and a BOA test gap low; both are now fixed. The warmup request did not cover the
rolling 252-session variance floor under the earliest fitted row, so where
floors bind, on zero-range or illiquid bars and routinely in close-only mode,
where squared returns fall below 5% of their median, HAR Range and Score-Driven
forecasts could still depend on older history. `FIT_LOOKBACK_BARS` is now
`42 + MEDIAN_WINDOW` (strategy adapter v1.0.1), so the request is
`base + ceil(0.08 * base) + 60` bars with
`base = max(fit window + refit interval + 42 + 252, drift window + 252)`: 2,560
bars by default for HAR Range, Rough Volatility, and CRPS Learning, replacing
2,287, and 1,693 for Score-Driven, unchanged. The BOA tests now include an
independent oracle that scores every matured pair with the weights issued at its
origin. Rough Volatility v1.1.0 fits the variogram by exact constrained least
squares (`a >= 0`, `b >= 1e-6`) instead of flooring a negative slope without
refitting the intercept, which changed no NVDA or panel value at the defaults,
and drops the unused, non-reproducible `park` prior set and proxy option.
`scripts/econometric_price_field_research.py` v1.0.0 is a new offline,
read-only provenance CLI (`--describe`, `priors`, and `panel`; exit codes 0, 1,
2, and 3). Its 14:10 to 14:13 CST runs reproduced all 66 stored prior values at
their stored precision and, on the research row-index grid, every per-ticker
research-harness panel value; its date-anchored panel pre-window means are
3.0883, 3.1460, 3.0761, and 3.2166 for HAR Range, Score-Driven, Rough
Volatility, and CRPS Learning. Its Score-Driven standard-deviation reproduction
depends on the research range-proxy formula at the `1e-10` level, the stored
`omega` center is an unused placeholder, the stored spreads pool tickers and
dates, AVGO has only 1,802 pre-cutoff bars, and the panel's KPI end dates differ
by ticker. `scripts/strategy_tune.py` v1.3.1 moves its unchanged store guard
into the shared `app/services/research/output_guard.py`.

The final offline NVDA KPIs (13:43 CST) are 3.1167 (headline 3.12, HAR Range),
2.6402 (2.64, Score-Driven), 3.3227 (3.32, Rough Volatility), and 3.2044 (3.20,
CRPS Learning); from `--from 2023-10-02` Rough Volatility returned 3.3231 and
CRPS Learning 3.2051 (headline 3.21). They supersede the 07:21 CST values in the
entry below (Rough Volatility 3.3149 and CRPS Learning 3.1961), which only the
larger warmup changed, because both models accumulate state from the first
loaded bar by design. On the holdout, LSTM (2.33), PatchTST (2.16), and Bayesian
(1.81) still beat the best new model, Rough Volatility (1.092). The research
contract now corrects the round-3 CRPS Learning panel pre-window mean to 3.21
(3.2146), not 3.22, and qualifies the selection claim: the archived final
ranking used the panel pre-window and the priors only pre-2016-10-01
data, but exploratory research rounds displayed NVDA three-year results next to
the candidates, so the KPI window is not a pristine holdout. The audit found
no concrete evidence that a shipped default was chosen by maximizing the NVDA
KPI; candidate-generation independence remains unverified. The provenance CLI
reproduces the final priors and scores, not historical candidate grids or
selection decisions.
The acceptance follow-up on 2 Oct 2026 reconfirmed that drift dominates the KPI:
with `use_drift` off the four NVDA KPIs are 0.0854, −0.3269, 0.3079, and 0.1991,
and in its 2022 bear window all 32 default model-ticker combinations on eight
tickers were negative, each improved by disabling the drift. It also fixed the
provenance CLI's incomplete-horizon false success: fewer than 21 scored sessions
now fail the canonical Backtest evidence gate. The finalized source passed
2,469 Python tests with 6 skipped and 507 JavaScript checks with 1 optional
sibling check skipped. Playwright reported 518 passed and 32 failed, compared
with 520 passed and 30 failed on `403ced29`; all 30 shared failures matched,
and both additional failures reproduced identically in baseline repeats.
No new failure was found in the frozen Price Field rework, but the complete
gate remains red. Concurrent Beta work was outside this acceptance scope. See
[Econometric Price Field research](ECONOMETRIC_PRICE_FIELD_RESEARCH.md) and
[Historical testing evidence](TESTING_HISTORY.md).

Econometric Price Fields and CRPS research objective, 1 Oct 2026: four daily
Price Field strategies, `har-range-price-field`, `score-driven-price-field`,
`rough-volatility-price-field`, and `crps-learning-price-field`, now follow TFT
in Price Field Models, so Backtest and Settings list 15 Price Field strategies
and 23 enabled strategies. They forecast Gaussian 1–20 day log-return marginals
from daily OHLCV only around a shared Bayesian Sharpe-ratio drift, need no
training, and start from frozen specifications selected on a 16-ticker panel
pre-window rather than by the NVDA GA. Most of their NVDA skill comes from that
positive drift, which scores worse than a zero drift in bear markets, and at
the defaults they request 2,287 bars of warmup (1,693 for Score-Driven); see
[Econometric Price Field research](ECONOMETRIC_PRICE_FIELD_RESEARCH.md). Their
next-session trading intents are a compatibility display: at the default 60%
entry probability they took no position in the dated NVDA KPI runs.
`scripts/strategy_tune.py` v1.3.0 adds `--objective crps-skill` for daily Price
Field strategies, which ranks candidates by the mean of the Backtest's own
complete-evidence CRPS headline over the validation windows; `--offline`, which
disables remote market access before any provider access; and a reporting-only
`full_window` that overlaps the selection windows. Validation and holdout
windows are scored on the search session's single warmup-inclusive load, sized
with every searched numeric parameter at its upper bound and every searched
switch on, and clipped at each window's end
(`history_basis` `session-bundle-clipped-at-fold-end`), so their values depend
on the search bounds and are not Backtest values for the fold dates.
`full_window` instead reloads the provider with the best parameters for the
exact requested range (`history_basis` `exact-range-backtest-load`), so it
reproduces the Backtest headline in every search mode for a Backtest whose From
and To are the typed `--from` and `--to`; a failed reload fails the run closed
with exit code 1. `--output` inside the repository's own `market_store/` or
`settings_store/` is refused with exit code 2 even when the store variables are
redirected, and, because the guard also compares filesystem identity, when the
path differs from a store only in letter case on a case-insensitive volume.
`--describe` and `--catalog` list each strategy's supported
objectives, and the return objectives are unchanged.
`complete_distribution_skill()` in `strategies/backtest.py` and
`clip_price_field_bundle()` in `strategies/price_field/pipeline.py` serve that
path; `scripts/price_field_research.py` delegates its bundle clipping to the
latter without a behavior change. The shared neural adapter v1.6.1 moved its
prediction columns, signals, scoring, and presentation into
`strategies/price_field/direct_horizon.py`, and its output was byte-identical
before and after the move. `plain_market_bundle()` now lives in
`strategies/price_field/pipeline.py`, from which the research adapter imports
it; `strategies/price_field/neural/inputs.py` v1.0.2 re-exports it. An offline CLI run writes no market rows, but the
market reader leaves `historical/<TICKER>.parquet.lock` and may create empty
`logos/`, `profiles/`, and settings `search/` directories in whichever stores the
process uses, so run KPI commands against a scratch store copy. A previously
running user-owned 8688 service keeps its already imported modules until its
ordinary restart.

The econometric models refit at date-anchored business-day blocks of the session
dates, not every refit interval from the first loaded bar, so the
`Refit interval` parameter counts weekdays, exchange holidays only shorten a
block, and HAR Range and Score-Driven forecasts do not depend on where the
loaded history starts once their fit windows lie inside it. The warmup request is now
`base + ceil(0.08 * base) + 60` bars with
`base = max(fit window + refit interval + 42, drift window + 252)`, replacing
`max(fit window, drift window + 252) + 160`: the 42-bar lookback loads the fit
input of the refit block that holds the first visible origin, so HAR Range
forecasts on the first visible rows do not depend on the typed start date, and
the 8% allowance covers holiday-dense calendars such as Hong Kong. Rough
Volatility and CRPS Learning still depend slightly on the loaded start by
design, because the frozen expanding log-variance mean and learner weights
accumulate from the first loaded bar: the final offline NVDA KPI moved from
3.3149 to 3.3156 (headline 3.31 to 3.32) and from 3.1961 to 3.1978 when
`--from 2023-10-01` became `--from 2023-10-02`, while HAR Range and Score-Driven
agreed within `1e-13`. Standalone Score-Driven skips fits that serve only hidden warmup
rows without changing visible outputs. HAR Range and Score-Driven variance
floors now ignore zero proxies; one zero or non-finite close removes only the
HAR Range regression rows whose windows touch it instead of degrading every later
forecast; and a HAR Range insanity filter clips each fitted log rate to its fit
window's matured-target range widened by `ln 10`, which binds in degenerate
short windows but did not bind at the defaults on any of the 16 panel tickers.
A factor switch is `insufficient` when
the forecasts never use its input rather than below a fixed observation count.
After these fixes the final 1 Oct 2026 offline NVDA KPIs (07:21 CST) are 3.12
(HAR Range), 2.64 (Score-Driven), 3.31 (Rough Volatility), and 3.20 (CRPS
Learning). They supersede the 06:08 CST values of 3.30 and 3.18 for the two
start-dependent models, which only the larger warmup changed, and the pre-fix
3.12, 2.67, 3.33, and 3.19; the best existing strategy on the same full window
is LSTM at 1.98. On the short holdout slice, LSTM (2.33), PatchTST (2.16), and
Bayesian (1.81) beat every new model (best: Rough Volatility, 1.10), so the
full-window lead is not out-of-sample evidence.

Complete gate for the econometric change, 1 Oct 2026, 06:36 to 07:10 CST, run
before the warmup-sizing, `Refit interval` wording, and case-variant output-guard
changes above: Ruff and JavaScript syntax passed; pytest reported 2,434 passed,
0 failed, and 6 skipped with 372 subtests at 76.96% coverage; and all 508
JavaScript unit tests passed. Playwright E2E reported 519 passed and 31 failed,
so this is not a green complete gate. All 31 failures also fail identically on a
clean copy of HEAD `403ced29`: they are pre-existing touch-target size,
frosted-glass token, and HSBC replay expectations that this change does not
touch, and they remain open. After the three later changes, a focused run of
`tests/python/strategies/test_econometric_price_field_strategy.py` and
`tests/python/tooling/test_strategy_tune_options.py` reported 127 passed; no
complete gate after those changes is recorded. See
[Historical testing evidence](TESTING_HISTORY.md).

HSBC same-day position snapshot ranking, 30 Sep 2026: broker snapshot
evidence is ranked by snapshot day and then by the Portfolio market-data
timestamp. The snapshot day is the capture-side Order Status window end, while
the timestamp is a U.S. ET moment, so a capture taken after the prior U.S. close
carried the same snapshot day as a capture taken during the next session. When
the in-session Portfolio paste omitted the index widget that carries
`Updated hh:mm:ss on D Mon YYYY U.S. ET`, its empty timestamp sorted below the
earlier capture and the pre-trade Portfolio stayed the authoritative HSBC
position snapshot. Transaction-history Market value and Equity for that day's
HSBC rows were then reverse-replayed from the stale positions and understated by
the net value of that day's orders. A timestamp dated before its snapshot day
now ranks the evidence on the timestamp's own day, so it can no longer outrank a
same-day capture without a timestamp. Stored evidence, the ledger, and the
as-of labels are unchanged; selection is recomputed whenever the payload is
normalized. The same paste also left Holdings P&L `Unavailable` for every HSBC
ticker with partial tax-lot history, because a Portfolio without the timestamp
keeps `hsbc_snapshot.status` at `review` and the browser attested tax-lot
realized P&L only for a `validated` snapshot. The browser now also accepts a
snapshot whose single review reason is the missing timestamp; the per-ticker
quantity match against the complete replay is unchanged, so a ticker the
Portfolio does not reflect stays `Unavailable`, as does any snapshot with
another review reason. The importer still stores the snapshot as `review` and
still extends static tax-lot verifications only for a `validated` snapshot. One
constraint remains: two captures on the same snapshot day that both lack a
timestamp tie on capture order and fall through to the remaining ranking fields.

Investment pill motion, 30 Sep 2026: the blue selection pill of the Investment
view switcher and its range controls stuttered because of three independent
causes. The shared segmented-control geometry, motion tokens, and every
accounting path are unchanged. (1) A document-wide repair pass for shared
selects re-sorted the already sorted import-broker options on every run, and
each rewrite fired the observer that scheduled the next pass, so an idle
Investment page produced thousands of DOM mutation records per second and kept
the main thread about half busy. The sort now leaves a sorted list untouched;
the observer coalesces passes and reacts only to an added or re-populated
select, shared-select field, strategy field, or backtest-interval shell; and the
page-wide click handler resolves one reference instead of seven. (2) The
page-wide segmented-control sync and the Investment adapter both wrote the
pill's custom properties, alternating whole-option and measured values, so every
selection restarted the running transition; the adapter also hid the pill and
re-measured it twice. Investment pills are marked
`data-segmented-owner="adapter"` and skipped by the page-wide sync. The adapter
writes geometry once and only when a value changed, keeps the pill visible while
it re-measures, and never marks a control without layout as ready. (3) A
selection rendered the view in the click's own task (Metrics can take seconds),
so the pill's transition could not start. The pill now moves in that task and
the view, table, or chart follows once the pill's first frame is on screen; any
direct view change cancels a selection still waiting. Metrics rendering itself
still recomputes valuation for the whole ledger and is unchanged. Focused unit
and isolated-browser regressions guard each cause, and the user-owned 8688
service needs its ordinary restart and a browser reload to adopt the source.

Standard circular controls, 28 Sep 2026: the 26 Sep narrow 44px painted-button
exception below is superseded. The canonical circle is now 32px at desktop,
overlay, and compact widths with an unchanged 18px glyph. Coarse-pointer users
retain a transparent 44px hit region. The paired global actions use a 12px
coarse-only horizontal rail gap to prevent hit-region overlap while the theme
anchor, sidebar equal-edge insets, and Investment import's separate vertical
10px gap remain unchanged. List-toggle offsets derive from the standard size
and edge gap instead of an old 44px literal. This source update does not imply
adoption by the user-owned 8688 service or a completed cross-project gate.
Dense Investment share and Settings language-file action groups keep their
distinct 32px native center targets instead of overlapping 44px pseudo-targets.

LSTM loading and history, 27 Sep 2026: Compute backend defaults to Auto and its
compact trigger uses ordinary Frosted Glass without a chevron. Auto retains
NumPy CPU for the current tiny origin-local workload while skipping irrelevant
accelerator imports/probes. On the local Apple M1 Max, an isolated default-size
origin benchmark measured warm medians of 11.88 ms on NumPy CPU and 34.37 ms on
MPS across five runs; this is host/workload evidence, not a universal best-device
claim. Explicit GPU remains available. Successful daily Backtest loading records
its actual inline training and measured diagnostic in Training history; duplicate
reloads reuse the same data/configuration identity, and archived records stay
archived. Failed or zero-origin results do not produce completed records. Manual
training retains its separate optimizer budget. No broker or market records are
created by this history metadata path.

Price Field default promotion, 27 Sep 2026: all 11 models now use their frozen
NVDA 1d validation-selected factors and matching training parameters. Paired
holdout completed for all 11; four selections regressed versus their old defaults.
These are NVDA-specific forecast configurations, not a cross-ticker or trading
profit claim. Exact previous-default browser records migrate automatically;
custom records and explicit URLs retain precedence. Source adoption by a running
user-owned service requires its ordinary module reload. See
[Price Field startup defaults](PRICE_FIELD_DEFAULTS.md).

Circular-action size convergence, 26 Sep 2026: standard circular buttons now use
the shared 30px desktop target and unchanged 18px glyph. The existing 900px touch
branch retains 44px targets, including its 600px compact override. Shared rails,
title clearance, sidebar equal-edge insets, and Investment import height read the
canonical token; independent modal dismiss, topic-icon, and Process List sizes
remain unchanged. Compact circular shell anchors also use the canonical 20px
viewport insets rather than the sidebar's 10px outer inset. The Style tokens
compact title adopts the shared title rail with control-derived clearance. The
existing single-line workspace-controls title rail also derives its compact
block start from the global anchor, preserving alignment without changing graph,
result, or other product content styles. Import height measures the
visible rail before falling back to its page-scoped token, preserving the 44px
touch override. A source or isolated-test result does not establish adoption by
the user-owned service on port 8688, which this task does not restart.
The coarse-pointer stationary-toggle rule inherits the same size token, so it
cannot diverge to 44px above the existing 900px responsive boundary.

Holdings measured loading, 26 Sep 2026: the initial Holdings overlay now opts
into the shared determinate ring. It reports four actual completed loading steps,
not estimated seconds or backend record-level progress. While the server request
is pending the indicator correctly remains at 0%; failures never display 100%.
The original fixed SVG and default waiting behavior remain available through
`determinate: false`. The Style tokens modal provides an isolated switch and
0–100% range preview. No accounting or production persistence behavior changes.
The Investment document now renders a loading skeleton before its chart scripts
and JavaScript modules finish. Opening a Holdings deep link in a background tab
begins the initial read when the tab becomes visible. A failed startup or first
read keeps a visible error and a retry link for the same URL.
A timeout while requesting optional intraday prices lets transaction history
continue with its existing daily-price fallback.


Shared select convergence, 26 Sep 2026: the approved Backtest Period menu now owns
the standard dropdown's 62%-opacity theme-adaptive base and 56%-to-16% highlight
gradient through a menu-only opacity token. This preserves Worthward's approved
rendered material without changing general Frosted Glass, triggers, or explicitly
opaque strategy-parameter menus. The standard current-color chevron points right
when closed and down when expanded through the shared rotation tokens. Product
controls and Style tokens consume those same states; keyboard selection, native
form values, responsive geometry, and Reduced Motion remain unchanged.

Interactive Allocation range specimen, 26 Sep 2026: Style tokens and production
strategy controls share `bindAllocationControls(root, options)` from
`assets/js/app/strategy-controls.js`. Labels and track segments update on input,
and both consumers use the same measured collision, edge-label, and close-handle
geometry. The catalog uses illustrative capital of 10,000 with proportional
cash; production retains whole-share purchases and its residual-cash calculation.
Demonstration values are neither submitted nor persisted. All six range thumbs
use the vertical resizer's bordered Frosted Glass material, with the standard blue
focus ring and glow on hover, keyboard focus, and drag. This restores visibility
after the earlier borderless treatment; asset colors remain on tracks and labels.

Approved waiting-notification parity, 26 Sep 2026: centered waiting overlays,
floating banners, and their Style tokens specimens consume one explicit
notification Frosted Glass variant, matching the approved AgenticContext Local
resources waiting surface. The variant preserves the shared two-row geometry,
uses 18px saturated blur, 15px semibold headings, 15px regular supporting copy,
and a 12px dismiss glyph. Ordinary controls keep their existing 62%-opacity,
12px-blur material. Product-specific Investment feedback remains 460px wide;
full-page import and PIN forms retain their independent content layout. The PIN
surface inherits the canonical shader and soft scrim instead of adding its own
opaque surface and second overlay blur. Ordinary numbered copy, including
Investment feedback, is muted; explicit inline emphasis stays semantic. A wrapped
title may grow its row while the close target keeps equal top and left insets.
No real import, order, or deletion was performed. The user-owned 8688 process was
not restarted, so rendered live adoption remains a separate owner-controlled
verification boundary.

Style tokens specimen width tiers, 25 Sep 2026: the Shared select dropdown,
Shared select filter, and Strategy tuning control demos use the existing 384px
control token while their preview column is narrower than the 640px content
tier, then use the 640px content token when that column reaches the wider tier.
Below 384px they fit the column. The preview column itself is a resizable CSS
container, so the tier follows divider drags at a fixed viewport width. Shared
select menus retain their separate 384px maximum; production controls keep
their standard sizing. The resizer's accessible minimum, maximum, and current
values refresh when the column changes width, including viewport resize.

Style tokens number and Process List specimens, 25 Sep 2026: all 12 decimal
values in the Investment Holdings allocation specimen already use the shared
numeric display's major/minor typography and 0.76 fraction scale. The actual
Holdings badge reuses the same parts; its glyph slots preserve width during
updates. Desktop and narrow browser regressions now guard this contract.
The Process List specimen no longer renders Python's dictionary `copy` method
as text. Its four steps now demonstrate an ordered list, an unordered list, a
plain paragraph, and a read-only field assembled from shared controls.

Settings sidebar and allocation handles, 24 Sep 2026: Settings keeps its
heading and toggle fixed while the section navigation scrolls within the
sidebar, with dock clearance for the last link on desktop and narrow layouts.
The Allocation range Style tokens specimen and its Leveraged Rotation controls
now draw all six range thumbs from the shared Frosted Glass resizer-handle
material. The latest 26 Sep 2026 update restores shared thumb borders and adds a
standard blue interaction glow while keeping primary and leveraged colors on their
tracks and labels. The older active-theme-canvas
limit-thumb treatment described below is superseded; range hit areas and
constraints are unchanged.

Investment share action placement, 24 Sep 2026: `contain: layout` on the
Investment workspace header, added to keep gel transforms out of root scroll
geometry, also makes that header the containing block of the fixed share
action group. Viewport coordinates therefore landed offset by the header's
position: 10px left of the global theme anchor's centerline and 10px below the
view selector, which let the button cross the Holdings card edge. The share
sync now measures the rendered group and removes that offset, so its centerline
matches the theme anchor horizontally and the view selector vertically. At
compact widths it reserves inline-end room in the view selector row only when
the centered selector would otherwise run under the share button.

Process List surface blending, 24 Sep 2026: numbered markers now leave their
centers and surrounding connector gaps transparent. A fixed page-background fill
and matching solid halo had produced visible disks on glass and modal surfaces,
especially in Dark mode. The shared 32px marker and 4px connector clearance
remain unchanged. The user-owned 8688 service was not restarted, so its current
page may continue serving the earlier CSS until the owner relaunches it.

Investment import session readiness, 24 Sep 2026: the import dialog could
accept chosen files and only then reject the import with "Investment changes
require a valid session security token", because a server restart regenerates
the Flask secret and invalidates the token rendered into an already-open page.
Opening the dialog now confirms the browser write session and keeps Import
disabled until it is ready. An unreachable server is reported inside the dialog
immediately. The session is refreshed again before each HSBC paste or workbook
validation and before the import request, so a restart while files are being
chosen no longer wastes the selection. The write boundary is unchanged: the
refresh route answers only same-origin local pages and is never cached.

Strategy-tuning Dark mode surface, 24 Sep 2026: the pressed round action now
uses a transparent fill so the sidebar background shows through. Light mode
keeps its adaptive-white fill; the primary-blue glyph, border, active shadow,
and press transform continue to identify the pressed state.

HSBC same-day settlement replay, 23 Sep 2026: an Overview trough around the
August SGOV sale came from discarding its evidenced SEC posting chain when a
same-day pasted cash row belonged to another source-sequence domain. The
independent USD Savings CSV supplies a chronological balance chain whose
opening balance exactly matches that cash row. Historical replay now accepts
that narrow corroboration, keeps the sale proceeds as a receivable from trade
date, and transfers them to settled cash on the CSV posting date. A mismatched
opening balance, broken posting chain, or additional incomparable cash row
continues to fail closed. The production ledger and the user-owned 8688
process were not rewritten or restarted for this source change.

Overview hover Realized P&L, 22 Sep 2026: historical hover previously rebuilt
realized P&L by point-in-time replay with broker performance calibrations
disabled, so any calibrated or partially covered ticker made the whole row
Unavailable while Holdings showed a value. Realized P&L now follows the
Holdings attribution timeline described in the Architecture Tooltip contract
and equals Holdings at the latest point. This supersedes the realized half of the 8 Sep 2026 statement
that hover P&L uses only the hovered point's replay. Broker performance
baselines are dated to the scope's last disposal on or before their as-of
date because their per-sale timing is not evidenced; before that disposal the
baseline is not yet counted. Unrealized and Cumulative P&L still use the
point-in-time replay and remain Unavailable on dates with partial basis; a
Holdings-consistent unrealized rollback is not yet implemented.

The 6 Dec 2026 Overview hover fix restores verified daily realized amounts
for accounts with undated performance totals. A closed position's confirmed
trading balance carries forward from its final disposal while subsequent
income retains its payment date. Between disposals, a fully evidenced ledger
amount has an explicit ledger label when the broker's adjustment has no
known date. A market-closed point valued from current
Holdings also uses the Holdings P&L values.

The 6 Dec 2026 transfer and intraday P&L fixes preserve each evidenced
incoming transfer lot during account replay. Partial sales consume
individual carried lots, so the split between realized and unrealized P&L
uses the selected matcher. Total carried cost reconciles to the transfer.
The 1W and 1M tooltips include realized trades when the corresponding
holdings become effective, including the next trading-day opening for
date-only fills.

HSBC historical cash double count, 22 Sep 2026: the Overview equity curve showed
roughly 1.5 times the real portfolio from late June to late August 2026, then
fell back when a fully evidenced HSBC balance row appeared. Market value was
correct; only HSBC USD cash was inflated. Two defects combined:

- Legacy USD Savings CSV rows had no chronological sequence provenance and
  carried a corroborating statement PDF digest in `statement_pdf_source_sha256`.
  The strict direct-cash contract rejected them, so their amounts became
  unscoped deltas while the exact USD Savings scope stayed at zero.
- The history projection computed each settlement correction against that zero
  scoped balance but added it to the full USD balance, counting every unscoped
  delta twice. Days with rejected rows also dropped same-day settlement
  boundaries as sequence-incomparable, delaying buy debits.

Fixes: `history-projection.js` folds the unscoped same-currency delta into the
only same-currency scope when correcting; the merge stores a corroborating PDF
digest as `statement_pdf_corroboration_sha256`; and the production ledger was
repaired by merging the current HSBC USD Savings CSV through the import commit
pipeline after isolated verification. The pre-repair store is preserved as
`settings_store/investment.parquet.before-hsbc-usd-csv-provenance-20260922T1059+0800.bak`.
The repaired curve peaks near the current portfolio value and matches the raw
CSV running balance. Lessons for agents: reconcile a suspicious curve against
the broker's raw running balance first; an import simulation without the
configured HSBC account reports false duplicates; and no HTTP or UI import
mode yet exists for the USD Savings CSV. A residual IBKR CNH/HKD balance
remains after FX conversions whose `forex_trade_component` rows carry only
the FX P&L; its net effect is a few hundred USD and is not yet corrected.
The Python merge change is adopted by the user-owned 8688 process at its next
manual restart.

HSBC pending-marker ownership, 22 Sep 2026: Transaction history renders one
visible trailing `*` on the compact order reference of each genuinely unresolved
HSBC order. The same state is not repeated before Cash, Equity, or the current
cash total; those values retain their evidence explanation in accessible title
and supporting copy. With the current production ledger, the sole marker belongs
to the 21 Sep 2026 sale of 5 EUV shares. The user-owned 8688 process was not
restarted, so manual restart remains the adoption boundary for this source and
asset-chain change.

Shared modal and banner alignment, 21 Sep 2026: centered progress dialogs and
top floating notices now use one two-column, two-row contract. Their title shares
the dismiss control's centerline, while the unchanged topic icon and body copy or
list share the next row's top edge. Numbered copy retains hanging wrapped lines,
and dynamic message containers preserve the same structure. The user-owned 8688
process was deliberately not restarted, so this source change is not live there
until the owner performs the normal manual restart and verifies the served asset
versions.

HSBC post-import audit follow-up, 21 Sep 2026: the source now keeps pasted cash
rows in ledger sequence, prevents a transfer constraint from delaying its
receipt behind unrelated same-day transactions, scopes settlement corrections
to the exact customer account, cash account type, and native currency, and
prevents an older or sequence-incomparable same-day cash row from clearing
newer settlement evidence. Zero balances remain explicit at this boundary, so
another same-currency subaccount or foreign-currency balance is retained.
Settlement evidence is now a closed immutable domain: SHA and row aliases must
agree, one physical `(SHA-256, row)` belongs to one owner and one posting, and
provenance repair commits only after whole-order validation. Invalid calendar
dates, non-integral rows, conflicting direct-cash aliases, and ambiguous
same-day CSV balance order stay provisional and cannot create a synthetic cash
boundary. Direct cash also requires the producer's exact file-kind, account,
currency, authority flag, account scope, nonzero type/sign, balance, SHA, row,
and ledger-sequence matrix. Structured settlement legs require canonical raw
amount and balance fields plus exact decimal identity; scalar-only legacy
summaries cannot change cash or realized proceeds.
Cash-only dividend candidate inputs now accept only
explicitly USD same-account Order Status rows and position-snapshot entries;
eligible quantity remains Order Status-derived. Cash-only evidence periods
describe the earliest-to-latest visible posting range, and identical evidence
can correct the legacy one-day metadata on re-import. The production investment
stores were not rewritten. The user-owned
8688 process was deliberately not restarted during this repair, so neither the
Python changes nor the new `investment-v2.151.8` asset chain should be treated
as adopted there until the owner performs the normal manual restart and checks
the served versions.

HSBC cash-only dividend attribution, 21 Sep 2026: a newly pasted USD
corporate-event payment can now be attributed during the atomic incremental
merge when the existing same-account Order Status ledger and the complete local
dividend-action candidate set produce exactly one match. Existing manual or
statement-backed ticker provenance wins unchanged. Missing local history,
cross-account evidence, and ambiguous matches remain explicitly unresolved.
This is a source change; the user-owned 8688 process keeps its startup-loaded
Python modules until the owner performs the normal manual restart.

HSBC sell-fee replay, 21 Sep 2026: separately posted fees now reduce realized
sell proceeds exactly once when the settlement postings and commission fields
form one closed evidence set. Malformed, conflicting, non-HSBC, and buy-side
postings retain the prior amount instead of triggering an inferred adjustment.
The same user-owned 8688 restart boundary applies to the frontend module graph.

Investment-import physical effects, 21 Sep 2026: the source now gives the
broker-import scrollport explicit adaptive effect clearance and keeps its modal
and field-group effect hosts open, so Broker controls and all import-field cards
are no longer cut at the scroll boundary. The user-owned 8688 process keeps its
startup-cached template and stylesheet chain until the owner performs the normal
manual restart; isolated verification uses 8699.

Complete-gate baseline, 21 Sep 2026: the post-change static checks, complete
Python suite, and all 399 Node tests passed. The complete Chromium run reached
425 passes and retained eight unrelated failures; rerunning exactly those eight
reproduced all eight. Seven are existing layout/style-token cases with 38px or
58px document overflow (Collapse motion, Collapse trailing icons, workspace gel,
Style-token alignment, and Style-token physical effects). The eighth is the
Frontier CPU probability-model case, whose `skill` value is non-finite. These
failures do not intersect the Investment-import selectors or the three-viewport
physical-effect regression and remain outside this repair.

Cold ticker validation, 22 Sep 2026: autocomplete, blur, change, and submit-time
validation now share one in-flight exact-symbol lookup. A newly entered ticker
with no local search cache therefore cannot be marked unsupported by a later
duplicate lookup that returns an empty result after an earlier lookup already
confirmed the symbol. The isolated regression uses SPYI and makes every
hypothetical duplicate response empty so the cold-cache race stays reproducible.
The user-owned 8688 process remains on its currently served asset graph until
the owner performs the normal manual restart.

New US listings in Return comparison, 20 Nov 2026: exact ticker search uses
configured Longbridge security metadata when Yahoo lacks the exact code or the
local profile contains only the code. The fallback verifies the US symbol and
USD currency and retains the verified company name. A delayed Recent response
cannot replace the active query, and a leading exact match keeps its position
when suggestions are grouped by source. An instrument with one
closing price in the displayed range has a single chart marker at its starting
value. The return summary remains unavailable until a second close is present.
Earlier dates stay blank for that instrument, and the established curves keep
their selected range.

Return-comparison ticker memory, 20 Sep 2026: a successfully rendered ticker
set is now retained in browser-local storage. Returning through an unparameterized
`/workspaces/compare` entry restores that set, including across browser sessions;
an explicit ticker query remains authoritative and replaces the remembered set.
Only ticker symbols are persisted by this contract. The user-owned 8688 process
keeps serving its cached template and asset keys until the owner performs the
normal manual restart.

Market-session consolidation, 20 Sep 2026: `app/core/market_sessions.py` is
now the one maintained owner of every supported market family's regular
session, and the browser chart, SVG exporter, and date controls consume a
serialized projection of it instead of private rule tables. Four intentional
behavior fixes ride along with that consolidation.

- Buenos Aires (`.BA`) and Istanbul (`.IS`) are now their own market families in
  the browser. The chart and the SVG exporter previously drew them on Mexico
  City and Paris time with those markets' session hours, so one-day cross-market
  windows, session guides, and market-local hover times were wrong for Argentine
  and Turkish tickers. The backend was already correct.
- The Australian (`.AX`) regular session now opens at 10:00 Sydney time
  everywhere. `app/services/comparisons.py` used 09:00, which is the ASX
  pre-open phase; the browser chart and `broker_market_data.py` already used
  10:00. ASX cash-market normal trading is 10:00 to 16:00 Sydney time.
  Intraday gap filling no longer synthesizes 09:00 to 09:59 ASX rows.
- Broker candlestick filtering now keeps the closing-auction bar stamped on the
  session boundary for Euronext, Helsinki, India, Taiwan, Thailand, and Tel
  Aviv. `broker_market_data.py` used a half-open window for those markets and
  dropped that final bar, while `comparisons.py` already kept it.
- The one-day SVG export window now ends at the right edge of the last included
  minute bar for those same six markets, which previously clipped a half minute
  short of it. Every other market's export window is unchanged.

Live-session activity checks for Euronext and Helsinki now end at the 17:30
closing boundary rather than including that minute, matching Taiwan, India,
Thailand, and Tel Aviv. The user-owned 8688 process keeps serving its cached
template and asset keys until the owner performs the normal manual restart.

Ticker-comparison controls overlay, 16 Sep 2026: at the registered 900 px
sidebar-overlay breakpoint and below, the Ticker comparison controls now reuse
Backtest's shared workspace-controls overlay instead of consuming a permanent
312 px results column. The panel defaults closed, keeps an independent remembered
session state, returns focus after Escape, and cannot remain open beside global
navigation. Desktop widths retain the existing two-column layout. The user-owned
8688 process may continue serving its cached template and asset keys until the
owner performs the normal manual restart.

Stock-details interaction performance, 16 Sep 2026: price-chart pointer events
are coalesced to one commit per animation frame, while the geometry- and
theme-dependent trade-marker Glow raster is reused across hover-only redraws.
Unchanged tooltip presentations no longer replace or remeasure their DOM. Theme
switching updates the active Stock-details chart in place and limits motion to
the compositor-friendly theme-toggle icon; the former universal descendant and
pseudo-element transition is removed. Hidden Investment charts are not rebuilt
for a Stock-details theme switch. The user-owned 8688 process still requires an
owner-controlled restart before this source change is adopted live.

Price Field detail responsive protection, 15 Sep 2026: the contained detail
plot now consumes the complete inline width assigned by its panel; available
height no longer creates a narrower centered plot with unused side space. Its
minimum height follows container width and the shared Backtest splitter gives
that history budget priority only while `Price Field` is active. At the exact
732 by 1,318 responsive viewport, the 20-by-24 lattice retains 480 square cells
of at least 12px, 2px gaps, full-width plot ownership, and zero plot, panel, or
document overflow. A desktop endpoint regression proves that moving the
splitter to its limit does not reduce the width-limited cell resolution.

LSTM Web-training and CLI-GA boundary, 15 Sep 2026: Start training sends the
current private controls through `--selected-params`, bypasses crossover and
mutation, and retains the 180-second minimum optimizer-work contract before the
completed configuration can be applied to LSTM Price Field. The standalone CLI
owns the 36,000-second genetic search and now defaults to the same strict 1–20 day
CRPS skill versus causal baseline that Backtest displays. Every validation fold
requires all 20 horizons and complete eligible-pair coverage; the final holdout
is evaluated only after selection is frozen. Completed robust GA runs remain
readable in shared compute history and replay their complete seed-42 member
because an aggregate parameter set without a seed is not executable. Protocol v3
disables the browser action against a cached pre-exact-training Python service;
the user-owned 8688 service requires an owner-controlled restart before the new
launch contract is live. Existing history is not rewritten, no training starts
merely by loading Backtest, and the runner budget remains a scheduling deadline,
not the strict outer wall-clock supervisor described in
`docs/LSTM_PROBABILITY_TUNING.md`.

Strategy-tuning pressed state, 15 Sep 2026: the active round control now uses an
opaque adaptive-white surface with the standard primary-blue SVG glyph and border.
It keeps a restrained blue shadow and press transform so it remains distinct from
the idle frosted control in both themes. This updates the shared token contract;
the sibling product still requires an explicit adaptation before convergence.

Settings navigation and effect-boundary repair, 14 Sep 2026: Settings section
links now have one optimistic-navigation owner. The global hard-navigation path
does not intercept those links, and the Settings replacement path does not run a
document View Transition. The final region replaces the complete skeleton wrapper
and its live status, preventing current content from remaining under `aria-hidden`.
The optimistic skeleton now reproduces the real content-scrollport hierarchy; the
scrollport no longer expands 48px beyond its inline parent, while network service
rows clip their own pending effects. Language save actions use the standard action
row aligned to the form end, and allocation-limit handles use the active theme canvas
instead of adaptive white. The isolated `1,007 × 1,355` dark-mode regression retains
one document, bounds the skeleton, and completes without a full-page exposure flash.

Price Field metric interpretation, 14 Sep 2026: Backtest Metrics now presents
standardized 1–20 day CRPS skill against a causal zero-drift volatility
baseline instead of the ambiguous `100% * (1 - Brier loss)` probability score.
The headline is the equal mean of horizon-specific relative skills for days 1
through 20, with days 1, 5, 10, and 20 visible underneath. The headline is
`N/A` unless all 20 horizons and every causally eligible pair have valid
forecasts. Its companion reports valid-versus-eligible forecast coverage,
realized central-80% interval coverage, and mean price span relative to the
forecast median. Skill uses equal horizon weights; interval evidence uses
valid-pair weights. Hidden pre-range history supplies causal context, but scored
outcomes remain inside the visible range. Origin and horizon outcomes overlap,
and the displayed pair count is not an independent-sample count. The legacy
executable-direction and Brier fields remain compatibility diagnostics; the
LSTM training-history badge retains its separately labelled training score and
is not numerically comparable with the new Backtest skill card.

Price Field rendering audit, 13 Sep 2026: direct-horizon neural models now use
the central 95% Gaussian envelope for their finite detail viewport. The former
99% viewport spent multiple rows on tail mass that an ordinary 2% cell display
threshold could never show, so otherwise square PatchTST, TSMixer, N-HiTS,
TimeXer, iTransformer, TiDE, ModernTCN, and TFT lattices appeared as horizontal
bands. The shared nonlinear color scale remains normalized within each selected
field: its winner is fully opaque, values continuously approach transparency at
the selected display threshold, and below-threshold cells remain hidden. The
display-domain repair does not alter forecasts, signals, probability diagnostics,
or scoring.

Audit remediation, 12 Sep 2026: Settings POST routes now require a local
same-origin request and a session-bound CSRF token. Native forms carry the
token as a hidden field; asynchronous writes use the existing security header
or submitted form data. Settings documents retain only same-origin referrers
so Chromium native submissions preserve Origin proof. This remains a trusted-LAN
application, not a multi-user authenticated administration service.

Settings persistence serializes cooperating threads and processes, atomically
replaces the JSON document with an owner-only temporary file, and refuses to
overwrite malformed existing JSON. Existing production directories and credential
files are not rewritten by an upgrade alone. Browser ticker suggestions escape
external labels and image attributes before markup insertion.

Pytest configures temporary market, settings, and compute directories before
application imports. Remote market downloads and real Longbridge CLI invocation
are disabled by default; transport unit tests explicitly enable their mocked
provider branch. The Playwright launcher binds only to 127.0.0.1:8699 and disables
the real CLI, including account reads and browser OAuth launches. Its market
fixture includes the supported test tickers; disabled remote access also blocks
the direct Yahoo Chart fallback.

Backtest parameter overlay, 10 Sep 2026: at the registered 900 px sidebar-overlay
breakpoint and below, the Backtest controls surface is a default-collapsed fixed
overlay instead of a full-width block above Performance. The result column keeps
the workspace width. The dedicated parameter toggle, backdrop, Escape behavior,
session memory, inert closed state, and global-sidebar mutual exclusion are covered
at the annotated 751 by 912 viewport. The global navigation state hides the parameter
toggle, the global dismissal layer is a transparent zero-radius viewport rectangle,
and workspace destinations use the shared 36 px compact-row token. The collapsed
global toggle uses equal top and left global-anchor distances; desktop retains the
existing two-column layout.

Backtest header clearance, 12 Sep 2026: the 900 px overlay layout keeps
Performance below the Backtest title instead of applying the desktop upward
translation. The title reserves both round controls, whose edges remain 10 px
apart in either parameter-panel state. The existing compact vertical anchors
remain aligned. A 13 Sep 2026 follow-up removed the narrow title card's inherited
60 px safe-top offset: the primary title now shares the vertical centerline of
the sidebar, Backtest-parameter, and theme controls while Performance remains in
compact flow below it. The title-alignment browser regression covers 390, 600,
687, 767, 768, 897, 900, 901, 1,021, and 1,276 px widths.

Bayesian automatic compute, 8 Sep 2026: Bayesian Price Field no longer exposes
a compute-backend selector. Every refresh uses an internal `Auto` policy that
coordinates the bounded local CPU executor with an available Apple MPS or CUDA
device, ignores retired browser or URL overrides, and recomputes the complete
walk-forward pass on CPU after an accelerator failure. LSTM and neural Price
Fields retain their own training backend controls.

Backtest schedule and interval controls, 8 Sep 2026: interval pills retain both
`1d` and `1m` slots after availability resolution; unavailable `1m` remains
visible and disabled through the shared segmented-control state instead of being
removed. Daily chart hover dates omit `00:00`, while one-minute hover dates keep
their time. Registry-driven DCA parameters use generic conditional visibility
and content-sized select metadata: weekly and monthly schedule details are
mutually exclusive, weekday labels run from Monday through Sunday, and weekend
contributions continue to align to the next trading day.

Backtest annotation geometry, 8 Sep 2026: radio-backed segmented labels derive
emphasis only from their checked input; positional skeleton fallbacks do not
override radio or ARIA-tab state. Compute-backend options use a local 32px
minimum with wrapping allowed, without changing the shared 36px menu default.
Training history uses the regular 15px UI label and flush-left empty copy.
Parameter separators paint halfway through the existing 10px row gap; numeric
controls and labels are vertically centered without changing row sizing or
responsive breakpoints. Regression: `tests/e2e/backtest-annotation-geometry.spec.mjs`.

Investment import feedback layer, 8 Sep 2026: validation and clipboard error
banners are portaled to the document root before display. They remain above the
full-screen broker-import modal instead of being trapped inside the earlier
Investment report-card stacking context. While the modal is open, the feedback
banner owns one layer above the global popover token; browser regression also
checks viewport containment and center-point paint ownership.

IBKR CSV interval reconciliation, 9 Sep 2026: partially overlapping Realized
Summary windows no longer add the complete newer period. The importer first
reconciles broker-native stock and Forex detail, adds only realized components
strictly after the prior closed boundary, and adopts the latest unrealized marks.
The USD 2 conversion fee remains included once in the broker-reported Forex P&L.
A newer date-only CSV cash boundary clears an older GainsKeeper timestamp, and
`Total in USD` cash-section rows are treated as summaries; matching legacy false
warnings are removed during the next incremental merge.

Investment P&L audit, 8 Sep 2026: dividend-reinvestment shares now retain their
actual reinvestment cost basis instead of opening zero-cost lots. A reinvestment
without positive quantity-and-value evidence remains explicitly unknown and
produces an import warning. Open positions with unknown or partial carried basis
fail P&L closed, including sales whose realized basis cannot be established. If
one account is incomplete, ticker-level realized, unrealized, and total P&L are
all withheld while complete account evidence remains inspectable. Historical
Overview hover P&L now uses only the hovered point's transaction replay; current
broker performance or position snapshots cannot rewrite earlier chart points.
Missing quotes, previous closes, or FX rates remain unavailable in Holdings;
blank live-badge state cannot be reinterpreted as numeric zero during a session
refresh.

Transfer bindings, 7 Sep 2026: IBKR native-currency replacements migrate uniquely
identified base-currency binding keys using retained replacement evidence.
New imports preserve the replaced date and source identity. Ambiguous mappings
remain unchanged; persisted target ownership survives broker filtering.

Dividend reconciliation, 7 Sep 2026: when an authoritative trading-performance
snapshot precedes later income, dividends, payment in lieu, withholding, and
included cash adjustments after that boundary enter only incremental P&L.
They are not also added to the baseline. Snapshots already including income
retain their reported baseline.

HSBC pending-order history cash, 7 Sep 2026: an unresolved order uses the
authoritative bank cash plus the signed, source-bounded pending amount once.
Earlier settlement replay corrections cannot change this row when the broker
filter changes. The provisional marker remains until settlement is evidenced.

Market factor expansion, 7 Sep 2026: 36 shared Price Field controls now include
13 opt-in historical quantity/price factors. Generic parameter subgroups reuse
the existing Collapse and field primitives. Snapshot-only and undisclosed
research data remain unavailable to causal training. See the factor audit for
formulas, source checks, and eligibility boundaries.

Backtest disclosures and training history, 9 Sep 2026: strategy parameter,
training, and market-factor sections no longer share a native details name, so
all can remain open independently. LSTM training owns Compute backend at its
head and uses 4px inline and zero bottom body padding. Training history entries
use zero padding around a 32px selection control while retaining the 36px compact
row minimum. Factor subgroup summaries append the checked count in plain
parentheses. LSTM backend and factor changes are staged for durable training and
do not recalculate the current backtest; selecting a completed case always
navigates through its saved configuration and recalculates the probability
field, including when the displayed controls already match that case. Expanded
details retain natural height. The selection focus ring aligns with the Training
history heading. A run started on the current page is applied automatically when
it first completes, provided that the strategy and training inputs have not been
edited in the meantime. Failed, stopped, historical, and context-detached runs
remain available for explicit review without causing an unexpected navigation.
Loading a completed training run opens the Price field view directly, including
when transaction details are enabled, so the recomputed probability grid is not
hidden behind the default Metrics or Transactions view.
See [Longbridge factor audit](LONGBRIDGE_FACTOR_AUDIT.md) for current CLI gaps.

Overview tooltip coverage, 7 Sep 2026: historical realized P&L requires complete
reconciliation coverage, but verified unrealized P&L for open positions is evaluated
independently. Missing realized coverage on a closed ticker no longer blanks the
unrealized total. Cumulative P&L remains unavailable unless both components are
known. Pending values show `--`; completed unavailable values show `Unavailable`.
The Investment report card uses zero bottom padding across its tabs and breakpoints;
Backtest and Live trading retain their existing scoped padding.

Settings surface annotations, 7 Sep 2026: language pagination uses the shared
frosted-glass background, border, shadow, blur, and pill radius. Network status
masks stay inside their status boxes, including wrapped text. The SMTP symbol
uses an accent-text mask while preserving the existing image semantics. Strategy
disclosure chevrons sit 12px from the summary top rather than centering against
its full multi-line description. These changes are owned by settings.css v0.27.1.

Stock-details compact layout, 7 Sep 2026: below 768px, the single-column
identity, metrics, price chart, and allocation chart retain their natural heights.
The Stock-details panel owns vertical scrolling. The price chart reuses the equity
stage height token with a 200px floor, so its canvas and date axis remain intact
instead of being compressed beneath the allocation chart. Scroll the upper panel
to inspect its content; the transaction history retains its own scroll position.

Stock-details hover date, 7 Sep 2026: the x-axis date badge shares the Overview
blue date component, typography, date formatter, and chart-axis update helper.
Its two-line date follows the curve intersection rather than a nearby trade marker;
plot exit and chart destruction clear it. Range changes recreate one badge.

Stock-details crosshair, 7 Sep 2026: hover uses the Backtest polyline intersection
at pointer X, clamped to the first/last finite price point. Vertical pointer movement
does not change the guide price. Trade-marker selection retains its linked history
behavior without moving the crosshair away from the price curve. Leaving the plot
clears both guides. All date ranges use the same resolver.

Shared disclosure motion, 7 Sep 2026: `.ui-collapse` expands with the existing
620ms bouncy spring, including a small height overshoot before settling to its
natural size. Native keyboard toggles and named accordion behavior remain intact.
Closing cancels the expansion; reduced-motion preference bypasses it, including
when that preference changes during playback. The Style tokens Collapse specimen
and product disclosures now share `motion.js` v1.2.1, with the initial-velocity
correction described below.

Shared spring initial velocity, 8 Oct 2026: `motion.js` v1.2.1 corrects the
underdamped sine coefficient so the declared `initialVelocity` is the actual
initial normalized displacement velocity. The prior coefficient added twice
the decay rate, producing an 18/s initial velocity for the zero-velocity bouncy
preset. The unchanged mass, stiffness, damping, and duration now produce a
5.83% bouncy peak overshoot, instead of 22.06%. The emphasized spring peaks at
0.39%, and the standard spring approaches its endpoint without overshooting
during its 560ms interval. This affects the shared spring easing, including
disclosure expansion and chip reveal; the separate polynomial easing functions,
CSS timing tokens, numerical Backtest scroll integrator, overdamped branch, and
finite-duration endpoint behavior are unchanged. The template uses the matching
`motion-v1.2.1` cache key. Focused Node tests cover all three presets and signed
nonzero initial velocities. The user-owned 8688 service was not restarted.

Manual LSTM startup, 7 Sep 2026: the CLI now decodes `--selected-params`
JSON before validating the requested compute backend. Previously every web
launch failed before training because a JSON string reached the dictionary-only
validator. Regression coverage follows the web manager's generated command
through the CLI entrypoint and prepared-request claim. Saved failed runs remain
historical records; start a new run to retry.

Backtest loading feedback, 6 Sep 2026: the chart retains a centered spinner and
`Loading backtest…` while a refresh or saved-case navigation is pending, even
when the modal is dismissed. A saved case receives its green check only after
the current charts report readiness; chart initialization failures never mark
it successful.

Verification boundary, 6 Sep 2026: the centered-detail full gate completed with
1,188 Python tests, 333 JavaScript tests, and 332 Chromium scenarios passing.
The earlier 28/29 Jul guide-alignment failure passed in that complete run.
Subsequent square-grid/symmetric-time changes have their own validation record.

Training failure diagnosis, 6 Sep 2026: QQQ runs `260906(02)` and `260906(03)`
recorded `Auto` but failed immediately because the earlier durable-training path
required a working PyTorch MPS/CUDA GPU. Their saved failure evidence is retained.
The corrected worker preserves `Auto` as NumPy CPU; explicit GPU continues to
require an accelerator. The history list now exposes the error without requiring
expansion. A short isolated execution exercised the corrected Auto CPU path;
it is not evidence of a completed production training run.

Market-factor source review, 6 Sep 2026: [TradingView_TA](https://python-tradingview-ta.readthedocs.io/en/stable/faq.html)
explicitly does not retrieve historical data. Its 1-day and 1-minute analysis
intervals are current snapshots, not historical factor series. The original
[repository](https://github.com/AnalyzerREST/python-tradingview-ta) was archived
on 13 Jun 2024. It is not integrated as a historical fallback. Longbridge CLI
already exposes daily/minute OHLCV and server-side `quant run` indicators.
The Price Field provider still lacks defensible point-in-time historical
availability for ownership and short-selling series, and supported historical
capital-flow/broker-aggregation inputs. Current snapshots cannot fill those
past rows. Price Field models currently form daily features and may execute
those daily signals on real minute bars; this is not minute-frequency model
training. Adding technical indicators from local OHLCV would add derived
features, not the missing external observations or independent accuracy proof.

Documentation version: `v1.292.23`

Price Field display-lattice expansion, 14 Sep 2026: every Price Field strategy
now publishes one reusable 20-column by 24-row display lattice with 12 rows
above and 12 rows below the signal-close anchor. The floating field still
applies its plot-height and chart-boundary caps independently, while the
contained detail surface always requests the complete row contract and derives
its square-grid width from the declared shape instead of a ten-row literal.
This is a presentation-resolution change only: the 20 forecast horizons,
direct-horizon identities, strategy signals, model moments, and standardized
CRPS skill versus baseline remain unchanged. Focused Python and JavaScript
contract tests cover the shared shape, the 480-cell detail lattice, exact-square
geometry, asymmetric inputs, and unchanged scoring boundaries. Isolated
Chromium acceptance at the reported 732 by 1,232 viewport passes through the
dedicated Backtest Price Field regression. The overview minimum-height
conversion also reserves one CSS pixel for split-grid rounding, preventing a
stable Home-position chart from dropping the twelfth complete row by a
subpixel.

Local browser infrastructure audit, 6 Sep 2026: the original disclosure-layout
case requested three years of LSTM data with the default GPU backend. It timed
out, then the isolated server aborted with Metal's
`commit command buffer with uncommitted encoder` assertion. Subsequent connection
failures were consequences of that server exit. Layout-only LSTM cases now use
explicit lightweight CPU parameters; their focused checks pass. This isolates
UI tests but does not fix or establish compatibility of the GPU training path.
The native backend failure remains an independent issue requiring a compute-focused
reproduction. No production backend default or UI tolerance was changed.

Browser gate correction, 6 Sep 2026: Investment history now uses the same 4px
article inline padding as Holdings, keeping Market value columns aligned at
856px, 1,024px, and 1,440px without relaxing the 1px tolerance. The Bayesian
chart-edge lattice regression selects an origin with a valid forecast; warmup
points with null predictions correctly have no probability tooltip. The full
20-by-20 detail lattice and edge-capped hover assertions remain enforced.

AAPL Price Field defaults, 9 Sep 2026: Bayesian, LSTM, and the eight direct
neural strategies use the validation-selected startup profiles from their
8 Sep 2026 AAPL family cohorts. Bayesian uses its deterministic winner. LSTM
uses the robust three-seed grid winner with CPU execution. The neural models
use independent architecture profiles with portable `Auto` execution; the
cohort's final GPU reporting policy was not a searched parameter. The shared
cell display threshold is 1% and remains presentation-only. Exact URL values
and browser-local per-strategy preferences still override source defaults and
are not cleared by this change.

The outer family supervisor exited 1 and did not produce a suite aggregate.
LSTM and neural cohort result and status files are internally complete.
Bayesian wrote a complete result and completed status, but its frozen wrapper
then caught the normal `SystemExit(0)` and overwrote only the status as failed.
The promoted profiles are therefore documented as AAPL-derived cohort winners,
not as a formally completed family suite or evidence of cross-ticker advantage.
The neural holdout profiles improve their respective old defaults but remain
slightly below the causal random-walk reference on Brier skill.

LSTM backend audit correction, 6 Sep 2026: model `v1.1.0` standardizes each
origin's inputs using only its causal training sequences before NumPy/Torch
dispatch. Existing tuned GPU configurations must be reevaluated under this
model version; prior scores do not establish performance after preprocessing
changes. NumPy and Torch still differ in initialization, gradient clipping, and
precision, so shared preprocessing does not guarantee equal predictions.
Disabled volume-at-price skips the rolling kernel and contributes no chip-window
warmup in either Price Field model. Latest factor selection now reflects columns
actually used by the final origin, and is empty when that origin cannot train.
Training timing includes model setup and input transfer; inference timing includes
prediction and result readback. Accelerator work is synchronized at the boundary;
these are host elapsed times, not GPU occupancy or kernel-only measurements.
MLX/ANE training and concurrent origins remain unimplemented. Their absence is
not benchmark evidence that using them would improve this small workload.

External Price Field audit follow-up, 6 Sep 2026: the reported Bayesian
loss-exit behavior follows the configured execution policy. This does not
resolve its effect on strategy evaluation or establish that it reduces risk.
`stop_loss=false` deliberately keeps a
strategy sell or cover intent open when its price would realize a loss; use the
explicit `stop_loss=1` URL parameter when evaluating signal-faithful exits.
The local Price Field fallback rejects the requested bundle if any retained
trading date has nonfinite OHLC. It must not delete that date and bridge the
next-open target across the resulting gap. Invalid OHLC outside the requested
interval does not prevent loading valid observations inside it.
Model fingerprints also record the resolved compute device, engine,
numeric precision, and whole-run fallback state. PyTorch 2.14.0 is declared in
the setup requirements; clean installation of that pin remains unverified.
The inspected Python 3.13 environment used PyTorch 2.7.1 with MPS available.
Bayesian acceleration remains scoped to the
confirmed MPS or CUDA posterior backend; full SoC, Neural Engine, and browser
WebGPU utilization are not claimed or verified.

The previous full browser gate reported 320 passes and three failures:
Holdings/history alignment, DCA internal overflow, and Bayesian edge hover.
The edge-hover failure also reproduced alone. A pre-change reproduction was
not obtained for all three failures, so they cannot all be classified as
pre-existing from that evidence.

LSTM GA v0.9.0 added opt-in `--objective probability` and a SHA-256-pinned
`--snapshot-file` input. It ranks chronological validation Brier scores with
missing-prediction penalties and excludes holdout results from selection.
At that historical version, an omitted objective selected the legacy direction
ranking. The current standalone runner defaults to CRPS; direction, probability,
and grid objectives remain explicit compatibility options. See
[LSTM probability tuning](LSTM_PROBABILITY_TUNING.md) for the offline budget,
selection boundaries, and hard-stop limitation. Native disclosure masks now use
the standard blue accent in both open and closed states.

Backtest annotation follow-up, 5 Sep 2026: algorithmic stop-loss exits and trade
details now default off throughout web configuration and URL state. Explicit
opt-ins remain supported. `Market factors` reuses the shared strategy collapse
for real model inputs; technical-indicator strategies do not expose unsupported
Longbridge inputs. The final targeted browser run passed 34 cases. Full Python
and JavaScript checks passed; the pre-existing Holdings/history Market value
alignment issue still prevents a green full browser gate. See
[Backtest validation](BACKTEST_MARKET_FACTORS_VALIDATION.md).

Settings annotation follow-up, 5 Sep 2026: primary action specimens retain intrinsic
width; ticker input controls use the 15px semantic token and their specimen starts
at the content edge. Selected execution options keep the neutral theme surface and
standard blue border. Switch thumbs reuse the shared spatial duration and bouncy
curve, including the existing reduced-motion override. Tooltips resolve their
material through the canonical frosted-glass background alias.

About now summarizes current research, forecast, import, and optional trading
features. Its reading scrollport no longer extends into the sidebar; other elevated
Settings surfaces retain their effect gutters. The risk notice distinguishes
hypothetical results, model and data limitations, capital loss, live-order failures,
and nonwaivable legal rights. It is a disclosure, not proof of legal compliance or
immunity from claims; public distribution or commercial investment use requires a
fact-specific legal review. Sources: [SEC automated investment tools alert](https://www.investor.gov/introduction-investing/general-resources/news-alerts/alerts-bulletins/investor-alerts/investor-56),
[SEC backtest enforcement example](https://www.sec.gov/newsroom/press-releases/2014-289),
and [15 U.S.C. 80b-15](https://www.law.cornell.edu/uscode/text/15/80b-15).

General follows About in both navigation order and the active-index mapping.
Cash-equivalent additions align right. Color reset is the final danger action
package and retains its browser-local reset handler. Network transport diagnostics
use the shared disclosure primitive outside the standard action package. Strategy
summaries use 6px block and 4px inline padding at existing breakpoints. Local-store
pagination remains outside the table scrollport, with an open effect host; only
table data scrolls. No broker, persistence, or order-authorization contract changed.

IBKR supplemental realized-P&L replay accepts complete file history when a
user-confirmed partial position snapshot omits a ticker. Transaction-source
partial-history flags are not prerequisites; complete scoped replay and the
existing position-boundary checks still determine whether reconciliation is available.

Manual LSTM training now requires at least 180 seconds of optimizer work,
distributed across eligible causal origins. Loading and evaluation add wall time.
Additional optimization does not guarantee improved holdout accuracy. History
rows reserve five ems for ticker symbols and right-align percentage badges.

This document is intentionally privacy-safe. It contains no broker account
identifiers, account-holder names, balances, position quantities, order
references, transaction descriptions, or copied statement content.

## LSTM training

- Completed history records restore saved settings, not frozen neural weights
  or predictions. Older result artifacts contain aggregate scores and input
  snapshots only. Applying them recomputes the interactive forecast and does
  not imply that the displayed probabilities reuse durable training output.
- Price Field backtest.js v0.40.0 supports dragging an overflowing future field
  left while preserving cursor alignment and a stationary price axis. All-hidden
  lattices display their threshold and maximum cell probability; lowering a
  display threshold is a user choice, not an automatic model change.

- The prepared-request launch handshake is fixed in manager/runner v0.6.0.
  An already failed history item remains historical evidence; it is not relabeled
  successful or automatically retried. Restart a cached older service through the
  normal user-owned launcher before starting a new run. An exited worker's actual
  startup error is available in its details rather than only `Unavailable`.
- Durable exact-configuration training currently accepts only `1d`. A `1m`
  selection or missing interval is rejected before launch, not silently replaced
  with daily data. The separate daily-model/one-minute Backtest execution bridge
  does not add intraday training support.
- Missing intervals may be read from the saved request or snapshot; the original
  daily-only runner versions can be identified as 1d without rewriting files.
  Legacy multi-seed aggregates without a saved single seed cannot be applied as
  a complete case. Their measured aggregate scores and files remain inspectable.
- Applying a case freezes its actual data dates, not a rolling period ending
  today. A requested one-year period can contain fewer observations for a recent
  listing; both the requested bounds and actual data window remain visible.
- Protocol version 3 is required for exact-configuration training controls. A cached older
  Python service must be restarted by its owner; refreshing static assets alone
  cannot activate the new configuration/delete endpoints.
- Deletion archives inactive compute output under `.deleted/<run-id>` beside the
  active run directories. It is recoverable, not a permanent purge. Running or
  locked jobs and symlink targets cannot be deleted.
- Longbridge factors without verified historical availability remain unavailable,
  not synthetic features. Selecting a factor does not create missing observations.

## Registry-wide CLI research

- Research adapter/search v1.1.0 fixes three audit findings: discarded loaded
  pre-range warmup, eligibility inferred from predictions outside the scored
  window, and coercion of malformed numeric search bounds. Prior tuning outputs
  remain historical artifacts; they are not rewritten or automatically rerun.
  Use a new output directory to evaluate a configuration under the corrected
  scoring contract. The adapter preserves model evidence across the minute bridge.
- The CLI requires at least 40 distinct real trading dates and complete OHLC.
  It never creates missing market history. Default-source strategies read existing
  local files; Price Field strategies retain their declared Longbridge provider.
  Unsupported execution intervals or missing causal bridges fail explicitly.
- Numeric domains without a declared maximum use a finite exploratory bound
  derived from the default, not a claim that this is an economically optimal
  search region. Nullable automatic price limits require explicit bounds.
  Use `--bounds` for a deliberate research range and `--params` for fixed values;
  display-only thresholds and hardware choices cannot enter parameter rankings.
- The random forest is a parameter-search surrogate, not a stock-price predictor.
  More trials or longer training can overfit validation; the untouched holdout is
  reported separately and is never used to choose a winner. There is no profitability
  guarantee. Buy and hold is a one-evaluation baseline, not a fabricated search.
- The time budget is cooperative between evaluations. An expensive in-flight
  strategy completes before the process exits. The output directory must be new
  and outside market/settings stores; every evaluation and holdout error is retained.
- macOS MPS has actual-device verification. Windows CUDA is supported by the
  existing backend dispatcher but has no physical Windows verification in this change.

## Backtest title-rail alignment

Fixed on 4 Sep 2026 in workspace.css v1.22.4: Backtest no longer disables the
shared desktop result-column lift. At widths of at least 768px, Performance
shares the page-title, sidebar-toggle, and theme-control centerline. Below 768px,
the existing stacked flow remains unchanged. The title-rail fix did not change
shared anchor tokens or chart padding. The regression checks five widths from
390px to 1,276px, including chart visibility, splitter placement, and horizontal
overflow.

On 5 Sep 2026, the next annotated Backtest spacing pass updated trade.css v3.61.1:
the Price Field chart stack uses a 4px bottom inset, and the Overview surface uses
6px inline padding through its local result-surface token. The narrow probability
detail panel keeps its dedicated 10px inline margin and 12px inline padding.

The shared-control sample pass also updated forms.css v0.19.9: date-picker values
use a 30px minimum height; strategy parameter rows use a 35px content baseline
with no inter-row top padding, producing 36px bordered rows; and LSTM history
selection buttons use the shared pill radius. These are shared rules rather than
field-specific overrides, so date fields, numeric/select parameters, factor
switches, and history entries keep the same compact geometry.

Validation: the 28 focused layout contracts, the shared-control geometry
regression, and both default-strategy and five-width LSTM title browser
regressions pass. The complete gate passes its
Python and JavaScript stages, then reports 293 Chromium passes and seven failures.
The failures are unrelated share-heading clearance, a market-cap ticker blur
navigation timeout, stale Investment entry-module version, desktop gel-motion
scale, Bayesian axis geometry, the older 6px Backtest result-card expectation,
and the legacy zero-opacity expectation. These failures were not repaired or
independently baseline-reproduced in this spacing-only change.

The subsequent full-gate attempt for this shared-control pass reached 1,155
passed, 6 skipped, 180 subtests, and 73.63% coverage before stopping on the
pre-existing `investment.css` E2E resource-version mismatch: the stylesheet
reports v1.78.8 while a concurrent `critical-flows.spec.mjs` assertion still
uses 1.78.7. The focused JavaScript suite separately passed all 319 tests.

## Browser-gate follow-up

Current verification: the 5 Sep 2026 complete gate passed 304 Chromium cases and
failed four. Three were corrected and passed focused replay. The remaining
Holdings/history Market value alignment differs by 4.25px at an 856px viewport,
exceeding the 1px contract. No tolerance was relaxed; this layout finding remains
open. The full gate was not repeated after the test-only follow-ups.

On 5 Sep 2026, a fresh audit reproduced all five previously listed failures.
The Investment diagnostic map now matches its entry source version, with a
repository regression preventing drift. The detail axis uses measured Canvas
geometry. A visible Backtest share drawer reserves its own heading rail; hidden
drawers retain compact spacing. The spacing assertion follows the existing 2px
contract. Zero-threshold tests retain positive-probability cells and the nonlinear
opacity checks. Automatic-pan coverage uses an interior origin because the final
curve endpoint has no remaining curve content to pan. The existing endpoint and
future-drag tests cover that separate boundary. Returning from Equity to Price
also cancels the queued Equity leave callback before it can erase the new pointer.
See the latest Testing record
for current outcomes; the dated failures below remain historical evidence.


The latest 4 Sep 2026 complete gate passes Python/JavaScript and 294 Chromium
cases but fails six browser cases. Five repeat the recorded Backtest share-heading
clearance, Bayesian axis geometry, 6px versus 2px padding, zero-opacity, and
Investment entry-version map mismatches. The sixth exposed a missing hover
precondition in the narrow desktop history-delete test. That test now reveals the
action before clicking and asserts its opacity and pointer-events; all 11 LSTM
and shared-control browser cases passed on 5 Sep 2026. The five other failures
remain unresolved. The complete gate was not rerun after this test-only correction.
See `TESTING.md` for exact commands and evidence; no clean-baseline attribution
is claimed and concurrent layout work remains preserved.

## Investment imports

- IBKR cash boundaries with explicit intraday times are compared
  chronologically. Reapplying an older same-day web capture cannot overwrite
  newer file cash, and obsolete currency components are removed with the old
  boundary. A newer date-only file boundary also removes an older precise
  timestamp. A canonical verified interval-union CSV performance snapshot
  refreshes the compatibility broker summary, including its independent as-of
  date, without double-counting a shared report boundary.

- Import-complete `Transfer review` feedback is scoped to source rows that
  became actionable during that import. Pre-existing `Unbound` rows remain
  available in Transaction history but are not repeated as work created by an
  unrelated later import; the comparison uses the completed post-commit
  transaction render rather than a pre-import frontend count.

- Schwab transaction exports classify `Non-Qualified Div` as dividend income
  and `NRA Tax Adj` or related withholding-tax actions as
  `foreign_tax_withholding`; date-only exports retain day-level timestamp
  provenance, while an explicit intraday datetime column is preserved when
  present. Incremental re-imports also canonicalize legacy persisted
  `nra_tax_adj` records before duplicate matching and retain the old type as
  source provenance. When Schwab supplies only a date, same-day buy and sell
  chronology follows the inferred source row direction; an explicit user
  confirmation takes precedence in both persisted replay and browser replay.
  A linked dividend or withholding row displays its canonical ticker before
  the preserved broker description.
- Schwab manual workbook trades can be reconciled with a later paired
  Transactions and Positions export through two explicit evidence paths.
  A thinkorswim `TOS-PAGE-...-BUY-...` or `TOS-PAGE-...-SELL-...` reference
  must match the row's Type, ticker, and entered Hong Kong timestamp.
  A date-only `USER-REPORTED-...` reference instead requires explicit
  `source_has_intraday_timestamp=False`, `datetime_precision=day`,
  `execution_evidence_source=user_confirmed_trade_report`, and
  `requires_manual_official_reconciliation=True` metadata on a Schwab manual
  workbook row. This path preserves the reported date and any labeled default
  time; it does not invent a thinkorswim execution timestamp.
  Matching always stays within account, ticker, side, currency, absolute
  quantity, and the original eligible trade dates. Unique exact-price fills
  are reserved before any price-improvement matching, including exact fills
  belonging to date-only reports and executions already linked to another
  reference. A remaining price difference is accepted only for an explicitly
  evidenced limit order: `order_type=limit`, `execution_status=FILLED`, and
  `limit_price_raw` equal to the manual row's price. A buy must execute below
  that limit; a sale must execute above it. Legacy rows without that evidence
  remain strict. Multiple favorable fills remain ambiguous; the importer does
  not choose the closest price or consume a separate legitimate trade.
  The official CSV owns the final execution price, fee, and net amount. The
  linked row retains the original reference, manual record, source digest,
  timestamp precision, eligible dates, and matching method; the manual
  workbook and both official CSV artifacts remain available. Reimporting the
  same official files or the original manual record remains idempotent.
  An original workbook reparse can recover omitted confirmation metadata only
  when its archived digest, sheet, row, scope, and economics agree. Reusing a
  consumed reference with changed evidence or changing the reference on the
  same immutable workbook row stops import for review.
  For timed page evidence, Hong Kong to New York conversion includes
  daylight-saving rules, and an intraday CSV time must agree with the entered
  or converted timestamp. No previous-day candidate is added when conversion
  remains on the same date. Date-only reports retain only their original
  accepted date window. After linkage, that window is recovered from the
  archived manual record only when its provisional reference still validates;
  an arbitrary saved date list cannot expand it.
  Ambiguous or conflicting matches stop import for review. When a later CSV
  lists same-side activity in a linked account, ticker, currency, and date
  window, it must retain the original execution. A missing original row,
  revised quantity, price, date, fee, or net amount, or indistinguishable
  same-price executions stop import rather than adding a duplicate. Distinct
  additional fills remain separate transactions. An initial provisional row
  stays when the CSV has no activity in its eligible scope.
  A stated Schwab `Amount` must reconcile with Quantity, Price, and
  `Fees & Comm`. For paired native evidence whose incoming scoped history
  independently reconciles, a fresh account-scoped holdings result is computed
  from the merged history and Positions boundary. A mismatch rejects import;
  the fresh result is stored separately as `schwab_merged_positions_validation`
  rather than inheriting the incoming file's matched flag. Partial native
  coverage, unsupported split semantics, uncertain time boundaries, or an
  already selected newer snapshot do not produce a fresh validation claim.
  A transaction-only manual import still leaves Cash at the last authoritative
  Positions balance, so Total equity can remain stale until newer paired
  evidence supplies native cash and positions. An older Positions snapshot
  with listed securities cannot roll back newer cash or positions. Cash-only
  Positions exports still lack an empty-holdings snapshot boundary and need
  separate reconciliation before they can clear old holdings.
- An unbound Schwab `Security Transfer` receipt offers only imported source
  `transfer_out` legs from another broker with the same date, ticker, and
  exact quantity; selecting one saves the same manual pair binding as the
  source row. Accounts with unrelated activity, buys, or positions are never
  offered. Until the source broker's transfer-out is imported, the receipt
  shows an explicit awaiting note and stays excluded from aggregate holdings.
  A previously saved aggregate-only attribution remains visible and can be
  cleared.
- IBKR Transactions CSV cash rows have no currency column. Both deposits and
  withdrawals from that file are treated as base-currency (USD) cash for
  internal-transfer matching, so a bank deposit can bind the matching IBKR
  disbursement through the normal binding selector.
- IBKR GainsKeeper imports retain `BUYOTHER` and `SELLOTHER` money-market
  transactions with their immutable FITIDs, exact source timestamps, and
  cash values; legacy stored GainsKeeper timestamps are normalized to the
  source's America/New_York wall-clock convention during incremental merge.
- IBKR web paste is supplemental evidence. Matching CSV or GainsKeeper rows
  remain the higher-precision source when they are available.
- A compact Orders aggregate only supersedes full-page split fills when the
  declared fill count and all signed economic fields reconcile exactly;
  otherwise every independently captured filled row remains in the ledger.
- Immutable GainsKeeper split fills supersede a matching provisional compact
  web aggregate when their unique FITIDs, split count, identity fields, signed
  quantity, and gross trade value reconcile exactly. GainsKeeper commission
  and net-cash values remain authoritative when they differ from the web
  aggregate.
- The optional cash and position boundary comes from a paired IBKR Your
  Holdings page paste. Its account must match Trade Notifications; its raw
  text is retained as immutable evidence, it is dated to the captured fill
  boundary, and it never creates synthetic trades.
- When a Trade Notifications page mixes current-day time-only rows with dated
  history, select the displayed Hong Kong page date. It fills only the omitted
  current-day dates; dated rows remain independent broker evidence.
- Your Holdings parsing requires one account, recognizable Instrument/Position
  rows, and a base-currency Cash Holdings row. Invalid, duplicate, or
  cross-account evidence fails closed.
- Broker account validation is opt-in through local environment configuration;
  no personal account number is stored in source code.
- Local source artifacts may contain sensitive financial evidence. Keep the
  local settings store and exported statements outside Git and unencrypted or
  shared backups. Preserve a binary-safe encrypted local backup when recovery
  is required; do not discard the only evidence sidecar for a ledger that may
  receive later imports.

## Accounting behavior

- Investment FX conversion returns an internal nonfinite sentinel when a nonzero
  foreign amount has no valid rate. Cash arithmetic preserves that unknown;
  Holdings market values and equity expose unavailable values instead of currency
  parity. Zero amounts and base-currency amounts do not require an FX rate.
- Aggregate P&L tracks complete, partial, and unavailable ticker coverage. Partial
  coverage displays `Partial · total unavailable`, and complete totals are withheld
  across Holdings and Metrics. Missing standalone cash-flow FX also withholds the
  total. Valid ticker rows remain individually inspectable.


- Unknown cost basis, incomplete history, and conflicting broker snapshots are
  represented explicitly instead of being replaced with guessed values.
- Mixed-broker snapshots remain scoped by broker and account. Aggregation is
  disabled when the evidence boundary is ambiguous.
- A broker performance snapshot and a position snapshot have independent
  as-of boundaries. Later trades supplement realized P&L from the performance
  boundary while the position snapshot validates inventory; the newer position
  date cannot hide those trades.
- Security-transfer links require explicit evidence and do not invent a
  carried cost basis.
- HSBC settled-order balances use the final chronological principal or fee
  posting. When copy/paste order conflicts with the official USD Savings CSV,
  the CSV's continuous balance sequence is authoritative.
- Current broker cash snapshots are presentation endpoints. HSBC historical
  settlement corrections use the pre-projection broker ledger, so a later
  mixed-broker current cash refresh cannot cancel earlier settled proceeds.
- IBKR statement `Interest Accruals` are a separate NAV component, not cash or
  market value. A reported accrual applies only on its statement as-of date:
  to the broker's last replay row that day, to aggregate rows from that row to
  the end of the day, to that day's daily equity point, and to Holdings Total
  equity only when the current valuation date is that as-of date. It is never
  carried forward or interpolated, so dates between statements and the
  high-precision intraday Overview curve exclude it. A statement with no
  accrual evidence, conflicting NAV and Ending Accrual Balance values, or no
  as-of date leaves the accrual unknown rather than zero. Statements imported
  before this parser existed carry no accrual snapshot until they are
  re-imported, and the CSV pair import still requires identical Transaction
  History and Realized Summary periods.
- IBKR NAV can also report a separate `Dividend Accruals` component. It is not
  yet modeled as an equity component.

## Local store housekeeping

- A machine-local `market_store/` can contain Finder-style collision names such
  as `*_1m-2.parquet` or `*_1m-3.parquet`. Canonical path resolvers do not read
  those names, but that alone does not prove that their bytes are disposable.
  Treat every non-bundled market file as protected local data: verify lineage,
  compare it with the canonical cache, and obtain explicit user authorization
  before removing it. Zero-byte companion locks follow the same ownership
  boundary while a writer may be active.

## LSTM Price Field compute backends

- Interactive LSTM `Auto` uses NumPy CPU because origin-local tiny LSTM training is faster
  on unified-memory CPU than GPU kernel launch. An explicit `GPU` request uses
  Apple MPS or CUDA only after a real tensor readback.
- Durable training uses a minimum 180-second optimizer-work budget while preserving
  the selected compute-backend semantics. `Auto` remains NumPy CPU, matching
  interactive LSTM behavior; an explicit `GPU` request requires confirmed MPS/CUDA,
  and accelerator failures are visible failures rather than silent CPU successes.
  Explicit CPU remains available. The configured epoch count is a floor during
  durable training. MPS was exercised on this Mac; Windows CUDA selection and
  portable process/lock paths have no live Windows hardware proof.
- Neural Engine is never claimed from a static import or an unconfirmed Core ML
  compile. `Auto` does not select it. An explicit `Neural Engine` request falls
  back to CPU when compute-unit execution is not confirmed.
- Walk-forward LSTM origins run serially to bound unified-memory occupancy.
  Intermediate sequences are released after each origin.
- MLX and coremltools are not required packages. They are probed when present
  and otherwise recorded as unavailable.

## Backtest interval constraints

- Bayesian Price Field signals target the executable next-session-open to
  following-session-open return. The absolute-price grid remains visually
  anchored to the signal close because the unknown entry Open does not exist at
  forecast time; this display anchor is not treated as a fill price or model
  target. The Price Field detail panel labels this distinction explicitly. A
  missing execution Open fails closed.
- The 20 browser columns retain their accepted square-cell geometry and may
  cover more than 20 trading days under integer-day quantization. Their
  probability masses use the fitted causal AR(1) return-state transition at the
  selected origin; they are not 20 separately fitted future factor paths.
- Provider factor `status` is separate from latest-origin `eligible` and
  `selected` metadata. An available factor can therefore be intentionally
  excluded by causal incremental evidence, and the UI must not interpret
  availability alone as posterior inclusion.
- Bayesian Price Field remains a daily posterior model. Its `1m` option uses
  real local one-minute bars only for execution prices and the equity axis;
  the daily probability field is intentionally unavailable in that mode. Daily
  signals and intraday bars map through the ticker exchange's local trading
  dates, so Asian sessions are not shifted by UTC or New York midnight.
- One-minute Backtest history follows the local store retention window. A
  longer selected Period is automatically reduced to the final available
  one-minute option, normally `max`, rather than fabricating older minute bars.
- Multi-ticker strategies expose `1m` only when every required ticker has real
  one-minute history and the complete required set shares at least one Period;
  the browser intersects Period choices across that ordered set.
- Bayesian one-minute execution refreshes only its required one-minute cache.
  If refresh fails, Backtest reports the failure before read-only reuse of an
  existing cache; without an existing cache, the request fails closed.

## Security

- Browser Live Trading requires the configured PIN and establishes a signed
  browser session. Non-browser clients require the configured strong access
  token. A request is authorized by one of those boundaries, not by both at
  once; the repository contains neither a default PIN nor a default token.
- IBKR remains file-import-only. No broker session, credential, market-data,
  or order-routing transport is implemented.

GPU worker runtime diagnosis, 6 Sep 2026: a later explicit-GPU training failure
came from the web service's Python 3.14 environment without Torch. The installed
Python 3.13 framework environment confirmed MPS and completed isolated optimizer
work. The training CLI now discovers and verifies a compatible installed GPU
interpreter before replacing its worker process. This does not convert saved
failed runs into successes or establish completion of a new production run.
