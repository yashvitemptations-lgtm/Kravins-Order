# HR, Attendance, Payroll, TA/DA - assessment and plan (22-Dec-2026) - AWAITING APPROVAL
No code written for this module. Inspected: Code.gs, OrgStructure.gs, IncentiveEngine/Workflow.gs, DEV sheet tabs and headers, salesman.html.

## What exists today (verified)
- Master_Salesmen (26 columns): ID, Name, Phone, Address, City, State, PAN, Aadhaar, bank fields, Notes, Active. NO designation, date of joining, email, manager, salary, department.
- Org_Entities / Org_Levels (built for incentives): effective-dated people, levels and reporting lines, all editable data (levels = designations, new ones are just rows). Managers (ASM, RSH...) exist ONLY here, with a name and a parent - no phone, no joining date, no bank.
- Org_Access: manager PIN (hash) + manager.html. Salesmen and distributors log in with PINs in their own pages. Admin PIN = Script Property.
- Visit_Log already stores GPS (lat, long, accuracy) from the browser; salesman.html already asks for location permission. Attendance can reuse this - no paid service.
- Incentive_Results / Workflow / Payouts / Adjustments: approved, payable, paid, held, reversed statuses with pay reference. This is the single source of incentives.
- Audit pattern (who/when/what) exists in Org_Audit, Incentive_Audit.
## What does NOT exist
- Attendance, leave, holidays, shifts: nothing.
- Salary, payroll, payslips, statutory deductions, advances, loans: nothing.
- TA/DA: no module, no tab, no spec in this project. The specification refers to "previously defined TA/DA requirements" - they are not here.
- Accounts/Finance and HR roles: only one admin PIN exists.
- Employee console for non-salesmen (only the manager view of the team).
## Architecture (reuse, do not duplicate)
- ONE employee key: the existing Org entity ID (SMABD1, E003...). New tab Employee_Master holds the extra HR fields per ID (joining date, mobile, email, department, category, base location, policy links). Master_Salesmen and Org_Entities are NOT copied or changed.
- Designation history and reporting history = Org_Entities (already effective-dated).
- New tabs, each with its own calculation code: Salary_Components, Salary_Templates, Salary_Assignments (versioned, never overwritten), Att_Policies, Att_Records (+ Att_Corrections keeps the original), Leave_Types, Leave_Balances, Leave_Requests, Holidays, Payroll_Runs, Payroll_Lines, Payslips, Payroll_Payments, Payroll_Adjustments, Stat_Rules (effective-dated rates), HR_Audit.
- Incentive link: payroll READS approved amounts from the existing Incentive workflow/payout records and, when it pays one, records the payroll run ID as the payout reference using the existing payout record. That one record is the lock: an incentive marked paid anywhere cannot be picked up again. No recalculation, no second ledger.
- Pure-function cores (like IncentiveCore) with offline tests; real-server tests on DEV.
## Honest limits of the free stack
- Google Sheets cannot hide a column per user. Anyone with edit access to the spreadsheet can read salaries and bank details. Recommendation: keep payroll/salary tabs in a SEPARATE Google Sheet that only HR/Accounts can open; Apps Script reads it by ID. (Your decision below.)
- Login is PIN-based. Salary views get their own PIN check per request; PINs are never stored in the browser (same rule as now).
- GPS check-in depends on the phone's permission and can be faked by tools; it is evidence, not proof. No background tracking.
- Payslip PDF: built in Apps Script (Drive scope needed once). Bank files: only after you give the bank's format. No automatic bank transfers.
- Statutory rates (PF, ESI, PT, TDS) are data rows with effective dates. I cannot confirm current Indian law from here: your CA must give the rules and thresholds, I will not invent them.
- Speed: a few dozen employees x 30 days is small for Sheets. Hundreds of employees would need a real database.
## Phases (approval + real DEV test after each)
1 Employee_Master + salary components, templates, assignments, revision history (maker-checker), employee-wise salary view with restricted access.
2 Attendance (field GPS + office), policies with versions, regularisation with original kept, leave, holidays, reporting-head approvals; employee and reporting-head console tabs.
3 Payroll engine: attendance and LOP based salary (calendar / working-day / fixed basis), deductions, workflow Draft->Verified->Approved->Frozen->Paid, exceptions report, payslip PDF, freeze, controlled reopen, post-payroll adjustments in the next run.
4 Incentive integration (read approved, inclusion rule per employee/component, held/reversed, duplicate lock, reconciliation).
5 TA/DA integration - needs the TA/DA specification (see questions).
6 Accounts console, payments, reports/MIS with Excel export, end-to-end test.
## Risks
- Payroll errors affect real pay. Run a parallel month (old method vs system) before relying on it.
- Existing app is not touched: new tabs, new .gs files, new routes, new pages; the only existing record used for writing is the incentive payout reference.
## Questions for the owner
1. TA/DA: send the earlier TA/DA specification, or build it last from a fresh one?
2. Store salary/bank data in a separate restricted Google Sheet (recommended)?
3. Who are HR, Accounts and Senior Management users (names/roles) and how many employees in total?
4. Which employees are under PF / ESI / Professional Tax / TDS, and who is your CA for the rules?
5. Release: ship payroll together with schemes + incentives, or after a one-month parallel run (recommended)?

## Phase 1 build status (23-Dec-2026, DEV only)
Built: HrEngine.gs (HrCore pure rules + glue), hr.html console. Separate restricted HR sheet created by `setupHrSheet` (ID kept in Script Property HR_SHEET_ID).
Tabs (HR sheet only): HR_Employees, HR_EmpHistory, HR_Components, HR_Templates, HR_Salary, HR_Roles, HR_Users, HR_Settings, HR_Lists, HR_Audit.
Decisions applied: roles/permissions and designations/departments/categories are data; salary lines snapshot names so renames never rewrite history; salary revisions are new dated rows; nobody approves their own salary; maker-checker is a setting (off by default); statutory deductions are NOT seeded (add as components later); TA/DA comes last from a fresh specification.
Tests: hr.test.js (17), hr_ui_smoke.js (real hr.html in Chromium against the real server code on a fake sheet).
Not built (later phases): attendance, leave, holidays, payroll, payslips, payments, Accounts console, incentive link, TA/DA, employee console. Existing Master_Salesmen bank columns remain in the sales sheet - clear them once payroll is live.
