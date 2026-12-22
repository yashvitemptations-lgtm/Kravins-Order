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
