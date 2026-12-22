# Sales Force Incentive Engine - inspection findings and plan (22-Dec-2026) - AWAITING APPROVAL
No code written. Inspected: Code.gs, DEV sheet tabs/headers, admin/salesman/distributor pages.

## What exists (verified)
- Orders: one row per line; Status (Pending/Accepted/Dispatched/Cancelled), Invoice No, Dispatch Date, Distributor ID, Salesman ID, Buyer ID.
- Master_Salesmen: ID, Territory, Target (monthly), Distributor, Active. NO designation, NO manager/ASM link.
- New_Parties: Added By, Added At, Status (usable for "new retailer"; first qualifying order derivable from Orders).
- Master_Distributors: no appointment date / approval / agreement / first-order fields.
- Dispatch_Details: header only (empty). Audit_Log: legacy test rows.
- Pack/carton conversion: NOT in live Master_Products; exists in DEV product table built from Item Master.
- Reusable: RuleCore (conditions AND/OR, slabs RETROSPECTIVE/INCREMENTAL, versioning, audit pattern, simulator) in SchemeEngine.gs.
- Auth: PIN only (admin PIN, salesman PIN, distributor PIN). No ASM role.

## What does NOT exist (blocks parts of the spec)
- ASM / Sales Officer hierarchy and designations (Director's structure unconfirmed).
- Collections / payments (Outstanding is a manually typed number) -> collection incentives impossible.
- Returns / credit notes -> net-sales basis impossible.
- Effective-dated employee mappings (transfers, joining, exit).
- Partial dispatch quantities per order line (accepted qty exists via distModifyOrder; dispatched qty per line to be verified).

## Proposed phases (approval gate after each)
0 Backup exists (backup branch + BACKUP sheet). Rehearse on DEV only.
1 Design: tabs, metric catalogue, measurement bases; extract RuleCore to shared RuleCore.gs (both engines use it, neither depends on the other).
2 Core: Incentive_* tabs, salesman-level metrics (sales value, qty, boxes/cartons, SKU/category, new retailers, target %), slabs, caps, simulator, versioning, audit, maker-checker.
3 Calculation service: period results, qualifying-transaction register (no double counting), recalculation, period close/reopen.
4 Approval + payout records (status chain), statements, Excel export.
5 Screens: admin builder + reports; salesman dashboard with next-slab hint.
6 Deferred until data exists: ASM/team incentives, collections, returns/credit-note adjustments, new-distributor appointment, effective-dated transfers.

## Build status (22-Dec-2026, DEV only)
Built: IncentiveEngine.gs (pure IncentiveCore + glue), OrgStructure.gs. Tests: incentive_core (20), incentive_glue (14), org_structure (31), org_glue (9) + scheme tests (28+25).
Supported now: metrics SALES_VALUE, UNITS, BOXES, CARTONS, ORDERS, RETAILERS_BILLED, TARGET_PCT, NEW_RETAILERS; benefits FIXED_IF_MET, PER_UNIT, EVERY_N, PERCENT (incl. above-target), SLAB_FIXED, SLAB_PERCENT, SLAB_PER_UNIT (retrospective/incremental); AND/OR conditions; cap; minimum threshold; periods daily..annual/custom; bases BOOKED/ACCEPTED/DISPATCHED; versions; maker-checker (script property INCENTIVE_MAKER_CHECKER=Y); register of qualifying transactions; ESTIMATED results.
Known limits: DISPATCHED counts the whole order line once the order status is Dispatched (no per-line dispatched quantity exists yet); dispatch date comes from Dispatch_Details if present, else order date; accepted date not stored so ACCEPTED uses order date.
NOT built yet: approval/payout workflow, period close/reopen, adjustments, ASM/team roll-up (org tree ready), admin screens, salesman dashboard screen, statements/Excel, collections, returns, new-distributor appointment.

## 12. Added 22-Dec-2026 (DEV only)
- **Distributor "Mark as paid"**: one button per accepted/dispatched order (undo available), PIN-checked, no amounts typed. Writes `Incentive_Payments`; an incentive with `paymentRule: FULLY_PAID` counts only those bills. Default stays "ANY".
- **New-distributor incentives**: metric `NEW_DISTRIBUTORS`, tab `Distributor_Appointments` (one row per distributor, one credited employee, changes need a reason and are audited). Per incentive the admin ticks which conditions must be met (approved, agreement, first order, first dispatch) and an optional minimum first order. A distributor counts once, in the month it first meets every condition; withdrawn/rejected never count. Managers are credited for anyone in their team.
- **Shared territories**: team mapping `TERRITORY_SHARE`. Each order goes to the retailer's territory (New_Parties column 7, matched by name to Geo_Nodes); coverage is looked up on the territory, then upward to the nearest area with coverage on the order date. Value and quantity are split by share %, so managers never add up to more than the order. Count metrics (orders, shops) count the order once per manager holding a share. Orders in territories nobody covers go to nobody.
- **Manager console** (`manager.html`): own ID + PIN (tab `Org_Access`, PIN stored as a hash, set in admin Structure tab). Shows team sales, per-salesman, products, distributors, new shops/distributors, own incentives with next-slab hint and Estimated→Paid status. Sees only salesmen below him/her.
- **Salesman incentive tab**: status chips Estimated → Verified → Submitted → Approved → Payable → Paid, with approved, adjustments, paid amount, date and reference.
- Known limit: the Super Stockist accept screen is still not built.
- **Super Stockist console (22-Dec-2026, DEV)**: an SS is a record in Master_Distributors AND an Org entity (level SS, linkType DISTRIBUTOR). He logs into the same distributor console with his own ID/PIN: orders addressed to him are accepted / dispatched / marked paid exactly like any distributor's. A "Network" tab (shown only when Org has distributors below him) lists, read-only, the orders placed on distributors/sub-distributors below him. Each distributor still accepts his own orders. Open question: whether an order must be accepted by the distributor AND then by the SS (a two-step chain) - not built, needs the Director's decision.
