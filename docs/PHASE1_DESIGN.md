# Trade Scheme Engine – Phase 1 Design (for approval)
Status: DRAFT – no production code changed. Branch: scheme-engine-dev

## 1. Findings from inspection
- Master_Products: header has 5 columns, data has 6 (Category missing in header). Some rows are shifted (P005, P006, P009, P016 have no category). Duplicate codes: KCCP010250, KCCP01B001. No MRP, GST %, pack or carton conversion exists. Pack size is only in product NAME (e.g. "50pc", "6 Display Box").
  => Scheme engine must NOT guess units. A clean products table is a prerequisite (Phase 2 gate).
- Dispatch_Details (header only, empty) and Audit_Log (Feb-2026 test rows) are NOT referenced by any current code. They are legacy tabs. Audit_Log can be reused; Dispatch_Details is order-level only (no quantity), so partial-dispatch needs new Scheme_Benefit_Ledger.
- Orders: one row per item, 20 columns, price/total trusted from phone. Unchanged by this project.
- Master_Distributors: ID, Name, Territory, GST, CreditLimit etc. Scope by distributor ID is possible now.
- No version marker exists in Code.gs, admin.html, salesman.html, distributor.html.

## 2. Version check (first deliverable)
- Code.gs: const APP_VERSION='YYYY.MM.DD-n'; new read-only action ?action=version returns it.
- Each HTML: const PAGE_VERSION=...; on load compares with server; shows a small red banner "Software update pending" if they differ. Never blocks use.

## 3. New sheets (dev first; live only after approval)
- Schemes: SchemeCode, Name, Type, Status, Priority, StartDate, EndDate, Budget, Version, CreatedBy, ApprovedBy, UpdatedAt
- Scheme_Rules: SchemeCode, Version, RuleJSON (conditions AND/OR, slabs, benefits)
- Scheme_Scope: SchemeCode, ScopeType (Distributor/Salesman/Retailer/SKU), ScopeValue, Include/Exclude
- Scheme_Audit: Time, SchemeCode, Action, Actor, Before, After
- Order_Scheme_Lines: OrderID, SchemeCode, Version, QualifyingSKU, QualQty, RewardSKU, FreeQty, DiscountAmt, SlabHit, NextSlab, Basis, Provisional(Y/N), ConfirmedAt, Explanation
- Scheme_Benefit_Ledger: OrderID, SchemeCode, RewardSKU, Earned, Dispatched, Pending, CancelledApproved, UpdatedAt
- Scheme_Budget_Ledger: EntryID(unique), RequestID(unique), SchemeCode, Type(RESERVE/CONFIRM/RELEASE), Amount/Qty, OrderID, Time
Existing tabs are not edited.

## 4. Scope for first release
Distributor and salesman scope only. Territory/region fields reserved but disabled.

## 5. Example schemes (plain language)
1. Buy 10 Display Boxes, get 1 free (same SKU).
2. Slab: 10-19 boxes 2% off; 20+ boxes 4% off (incremental or retrospective, chosen per scheme).
3. Buy Crazy Poms Jar x5, get 1 Tams Jar free (different reward SKU).
4. Order value over 20,000 gets 1% off whole order.

## 6. Offline orders
Phone shows "Scheme to be confirmed" (provisional). Server recalculates on sync, stores final in Order_Scheme_Lines, highlights any difference. Orders carry a unique client request ID so retries never duplicate. Order shows "submitted" only after server confirmation.

## 7. Phase 1 acceptance tests
A1 version action returns value on DEV. A2 mismatch banner appears when versions differ. A3 products clean-up list approved by owner. A4 sheet layouts approved. A5 live app unchanged (main == 52e5ebb).

## 8. Owner's real schemes (confirmed 21-Dec-2026) = acceptance test cases
S1 "Pouch Discount": every 250g Pouch (all flavours, codes *010250) gets Rs 40 off PER POUCH.
S2 "Display Box Combo": order has 2 Display Boxes (16g, 50 pouches) of DIFFERENT flavours -> each box earns 2 free 16g pouches of the SAME flavour.
S3 "Second Order Bonus": retailer's 2nd order in the calendar month (cancelled orders not counted; all orders count, not only scheme orders) containing 2 Display Boxes of different flavours -> 10 free pouches (10 pouches of ONE reward SKU chosen by admin when creating the scheme; size per that SKU).
Stacking: S2 and S3 BOTH apply when both qualify. S1 independent.
Scope/dates: vary per scheme -> engine must support scope (all / distributor / salesman) and start/end per scheme. More scheme types expected -> rules are data (RuleJSON), not code.
Engine requirement: month-order-count condition (needs per-retailer confirmed-order counter, excludes Cancelled).

## 9. Pricing decisions (owner, 22-Dec-2026)
- Price tiers (GST 5% inclusive): MRP, Retailer LC, Distributor, Super Stockist. Formula: LC=MRP/1.2, Dist=LC/1.08, SS=Dist/1.08.
- Salesman orders for retailers use Retailer LC. Wholesalers and sub-distributors use the DISTRIBUTOR price for now; separate price lists later => price tier must be a setting per party type, not hard-coded.
- Scheme 1: Rs40 off per 250g pouch on the GST-inclusive price (retailer pays 168.33).
- Only 20g Tams/Crazy Poms boxes (B006) + refill packs (B007) circulate now; 16g (B001) inactive until launch. Active flags in DEV Master_Products: 32 Yes.
- DEV Master_Products loaded (92 rows). Cols A-F keep legacy layout; extra cols G-N appended. Live sheet untouched.
- Open: Party type column (far right of New_Parties) to choose price tier - needs owner OK before any change.

## 10. Phase 2 status (22-Dec-2026)
Built on scheme-engine-dev (NOT in main, NOT in live): SchemeEngine.gs (RuleCore + TradeScheme + sheet glue), tests/scheme_engine.test.js (19 passing), Code.gs +3 lines (APP_VERSION, ?action=version, ?action=schemePreview). Engine is read-only; order saving is NOT changed.
OPEN: (1) RESOLVED: free pouch codes = Item Master SFG pouches: 16g KC{TM,CP,..}01PSF2, 20g KCTM01PSF4 / KCCP01PSF4 (size follows the box). Note these are SFG items (UOM Kg in Item Master) - dispatch unit to be confirmed; (2) S2 unequal boxes rule still needs owner confirmation; (3) page-side version banner deferred to Phase 3.
NOT YET TESTED: sheet glue inside real Apps Script; concurrency/budget-ledger/duplicate-request safety (needs ledger + LockService + tests on DEV deployment).

## 11. Decision 22-Dec-2026: free pouches are counted and dispatched in NOS (pieces) using the PSF codes above; Item Master UOM Kg applies to production only. Engine free quantity unit = Nos.

## 12. Decisions 22-Dec-2026: S2 unequal boxes = ONE pair only (confirmed). Additional scheme type FREE_PER_N_UNITS added (buy every N boxes of any flavour -> X free, repeat or once per order), 21 tests.

## 13. Phase 2 acceptance results (22-Dec-2026)
- Offline tests: 28 passing (engine, stacking, scope, slabs, budget, ledgers, free-goods).
- DEV real-sheet tests: version check OK (sheetId 15xH6e = DEV); S1/S2/S3 previews match expected (400 off; 4 free; 14 free on 2nd order). One defect found (zero-benefit scheme listed as applied) -> fixed, retested.
- DEV stress test PASSED on real Apps Script: 50 simultaneous requests; budget ledger total exactly 1000 (never overspent); 10 repeats of one requestId -> 1 row; 8 requests got "Busy" on first attempt and succeeded on retry with the same requestId; 0 unanswered after 2 retry rounds. Run took ~35 s for 50 concurrent requests => a script-wide lock serialises writers (throughput limit, see limitations).
- NOT yet built/tested: writing Order_Scheme_Lines snapshot with order, benefit-ledger sheet writers, cancellation reversal, salesman/distributor UI, admin Scheme Management UI (Phase 3-4).

## 14. Phase 3a results (22-Dec-2026) - server side, DEV
- submitOrderV2 / cancelOrderV2 / getOrderSchemes added (old submitOrder untouched). 12 offline integration tests + 28 engine tests pass.
- Bugs found by tests and fixed: (1) retry after failed save did not re-reserve budget; (2) existing saveOrder colours every row => ~20 s/order serialised; V2 uses batched writer (identical rows, tested).
- DEV real-server order test PASSED: 8 simultaneous orders in 23 s (was 163 s), 0 busy, same order x5 saved once, 3 concurrent orders of one retailer => exactly 1 earns S3.
- Open decision: reports show before-scheme or net value (both stored).
- Next (Phase 3b): salesman cart preview + "scheme to be confirmed" banner + retry/offline queue; distributor paid/free/pending view; admin Scheme Management. Needs a DEV-hosted copy of pages (separate free repo/Pages or local file) so live pages stay untouched.

## 15. Phase 3b decisions (22-Dec-2026)
- Reports show BOTH "before schemes" (gross) and "net after schemes" (gross - discount).
- Single free-goods pouches added to DEV Master_Products (Active=No, price 0, category "Free goods pouch"); reward names shown on all screens.
- Admin Schemes tab (DEV): list, builder, simulator, report (CSV), history. Edits to a live scheme create a new version and pause it until re-approved; old orders keep the version they used.
- Maker-checker (creator cannot approve) is OFF by default; turn on with Script Property SCHEME_MAKER_CHECKER=Y.
- Distributor Schemes tab: paid, free earned/dispatched/pending, partial dispatch (retry-safe by requestId).
- Engine 2026.12.22-3, app 2026.12.22-dev4.
