# Linkin AI ERP — Database

MySQL 8 schema for the Linkin AI ERP backend: **125 tables, 26 views, 50 triggers and 19 stored
routines**, covering the full order lifecycle from sample rounds and pre-booking through budget
approval, procurement, production, quality and export.

Verified against **MySQL 8.4.3** — both installers run clean and the behavioural checks in
[Verifying the install](#verifying-the-install) all pass.

## What this schema implements

Revision 2 of the design covered the original five departments. Revision 3 adds the modules the
client confirmed in the clarification questionnaire of 29 July 2026:

| Client answer | What it produced |
| --- | --- |
| Q1 · two separate companies | `companies` + company scoping across every aggregate root |
| Q3 · a user may hold both | `user_companies`, plus the active company on the session |
| Q4 · pre-booking stays | retained, and linked to sample progress without either gating the other |
| Q5 · unlimited sample rounds | `sample_rounds` with a soft warning, no hard cap |
| Q8 · separate budgets | one ceiling per company, buyer, style and stage |
| Q9 · everything in USD | `fx_rates` with dated rates; the rate used is frozen onto each approval |
| Q11 · GM Boss may edit | `budget_revisions` — no ceiling moves without a reason on record |
| Q12 · rejected PI is not edited | a replacement is a new `supplier_pis` row pointing back at it |
| Q14 · ingestion in release 1 | `buyer_templates`, `source_files`, `po_staging` review queue |
| Q16 · split across suppliers | one requirement, many PI lines |
| Q17 · stock checked first | `raw_material_requirements` with a derived shortfall |
| Q18 · consumption versioned | `style_consumptions`, one current version per style |
| Q20 · one LC, several PIs | `lc_pis` bridge |
| Q21 · instalment payments | `supplier_payments`, one row per instalment |
| Q22 · several deliveries per PI | `material_delivery_receipts` |
| Q24 · proper LC rules | `lc_amendments`, retained as history |
| Q26 · capacity planning | gauge-wise `machine_capacities` and `capacity_allocations` |
| Q32 · everyone has a role | GM Boss, Commercial, QC and Sourcing roles added |

Each migration header names the answers it implements.

## Layout

```
database/
├── migrations/     38 numbered files — the source of truth
├── dist/           generated single-file installers (do not edit)
├── build.py        regenerates dist/ from migrations/
└── README.md
```

| Migrations | Contents |
| --- | --- |
| `001`–`015` | Original schema: identity, master data, purchase orders, stock ledger, design, yarn, store, production, shipping, system tables, views, triggers, procedures, seed |
| `016` | Companies and multi-tenancy |
| `017` | User↔company, new roles, approval authorities |
| `018` | Sample lifecycle |
| `019` | Versioned style consumption, raw material requirements |
| `020` | Budgets, FX rates, supplier PIs, the approval gate |
| `021` | Commercial — LC, amendments, payments, goods receipts, export |
| `022` | PO ingestion — templates, status maps, source files, review queue |
| `023` | Buyer PO structure — external refs, parties, distribution, packing, line codes |
| `024` | Machine capacity planning |
| `025`–`027` | Triggers, procedures and views for the sourcing, budget and commercial modules |
| `028` | Quality Control — defect types, checkpoints, inspections and defects |
| `029` | Notification rules and the events that raise alerts |
| `030` | Workflow gates — sample approval before bulk, quality before shipment |
| `031`–`032` | Reference data for the new modules, and optional demonstration data |
| `033` | Sample status board — merchandiser, designer, yarn and trims position, ex-factory and receiving dates, priority, quality comment, plus `sample_types` and `vw_sample_status_report` |
| `034` | Sample people and files — merchandiser and designer as users, a second merchandiser, `sample_attachments` |
| `035` | Demonstration data for the sample status board |
| `036` | Buyer brands, and a second designer — the board's brand becomes a record rather than a spelling |
| `037` | The sample development cycle — phases, custody and handovers, and the buyer's verdict on style, size and colour |
| `038` | Demonstration data for the cycle |
| `039` | PO reading by OCR — buyer templates, source files, the common form and its per-buyer fields |
| `040`–`041` | Status history for a sample round, and dated demonstration journeys through it |
| `042` | Design as its own sample phase, before anything is knitted |
| `043` | Administering people — lockouts, temporary passwords, session revocation, and the module grid |
| `044` | Permission down to the menu item — `screens` and `role_screens` |
| `045` | More of the words buyers use for a quantity, for the PO reader |
| `046` | The production floors as a module — knitting, linking and finishing on the menu |
| `047` | The money modules on the menu — budget, sourcing and commercial screens |
| `048` | Fix: a payment was counted twice when deciding whether its credit was fully drawn |
| `049` | Fix: a requirement's ordered quantity never followed its invoice's status |
| `050` | The inspection register on the menu — quality screens |
| `051` | Fix: an overbooked month could not be saved at all — free_minutes was computed unsigned |
| `052` | The planning board on the menu — capacity screen |
| `053` | Fix: three report views added BWSL and DISL into one row — a wrong figure, not a leak |
| `054` | Fix: an issue never said which requisition line it answered, so no requisition ever closed |
| `055` | Accepting accessories without moving them — sp_inspect_store_line |
| `056` | Fix: six of the seven alert links pointed at routes the application does not have |

## Installing

```bash
# with demo data (development)
mysql -u root -p < database/dist/linkin_ai_erp_full.sql

# reference data only (production)
mysql -u root -p < database/dist/linkin_ai_erp_production.sql

# after editing any migration
python database/build.py
```

`build.py` needs Python 3. Where only Python 2 is installed, the same bundle is
a concatenation of the migrations in numbered order with the database name
rewritten — which is all the script does for the test target:

```bash
cd database/migrations
for f in $(ls *.sql | sort); do
    sed 's/`linkin_ai_erp`/`linkin_ai_erp_test`/g' "$f"
done > ../dist/linkin_ai_erp_test.sql
```

For phpMyAdmin, HeidiSQL or Adminer, open the same file and run it whole. Each installer creates
its own database: the first two `linkin_ai_erp`, and `dist/linkin_ai_erp_test.sql` —
the full bundle retargeted, which `php artisan erp:reset-test-database` installs before a test
run — `linkin_ai_erp_test`.

## Verifying the install

```sql
-- Q1 — each company runs its own number series
CALL sp_next_document_no_company(1, 'PO', @a); CALL sp_next_document_no_company(2, 'PO', @b);
SELECT @a, @b;                       -- PO-2026-00005  |  PO-2026-00001

-- Q9 — a EUR invoice is converted at the dated rate and frozen onto the approval
CALL sp_approve_supplier_pi(1, 'Approved', 1, 'within budget', @ap);
SELECT pi_currency, pi_amount, fx_rate_used, pi_amount_usd,
       budget_remaining_before, budget_remaining_after FROM pi_approvals WHERE approval_id = @ap;

-- Q8 — an invoice over the remaining ceiling is refused
CALL sp_approve_supplier_pi(2, 'Approved', 1, 'try', @ap);
-- ERROR 1644: This invoice exceeds the remaining budget for the style.

-- Q11 — a ceiling cannot move without a reason on record
UPDATE budgets SET allocated_amount = 90000 WHERE budget_id = 1;
-- ERROR 1644: Change a budget through sp_revise_budget so the reason is recorded.

-- Q5 — sample rounds are unlimited; the sixth only warns. NULL phase starts in
-- development, which is where a buyer's idea goes.
CALL sp_open_sample_round(1, 1, 1, NULL, 'extra', 1, NULL, 1, @r, @w);
SELECT @w;                           -- This is Development round 6 for the style — past the usual range.

-- The cycle: the sample is passed from hand to hand, and each pass is recorded
CALL sp_hand_over_sample(@r, 'Designer', 1, NULL, 'Buyer idea passed on');
SELECT custody, custody_since FROM sample_rounds WHERE sample_round_id = @r;

-- The designer team works on development samples and on nothing else
CALL sp_hand_over_sample(<an SMS round>, 'Designer', 1, NULL, NULL);
-- ERROR 1644: The designer team works on development samples. This phase is made by the sample section.

-- A bulk order with no approved sample behind it is refused
CALL sp_confirm_bulk_order(4, 2, 'confirm');
-- ERROR 1644: No approved sample for this style and buyer. Get the sample approved first.

-- A quality verdict follows the counts rather than being typed
CALL sp_record_qc_inspection(1, 9, @v); SELECT @v;   -- Failed, when a critical defect is present

-- Any stock balance that has drifted from its movements (empty = healthy)
CALL sp_reconcile_stock_balances();
```

### Added in the current revision

**Quality Control has records of its own.** A reject count says how many pieces failed; it never
says why. `qc_inspections` is one register for incoming yarn, incoming accessories, in-line,
end-line, final and pre-shipment checks, and `qc_inspection_defects` records each fault by type,
severity and location — so a recurring problem can be traced to a machine, a floor, a supplier lot
or a style. The verdict is derived from the counts by `sp_record_qc_inspection`, so a lot cannot be
passed by hand when the numbers say otherwise, and a single critical defect fails the lot outright.

**Alerts are actually raised.** `notification_rules` holds which events notify whom and at what
threshold, and triggers raise them: an invoice awaiting approval, a budget crossing its warning
level or exhausted, a credit approaching expiry, a sample sent or decided, orders waiting in the
review queue, an overbooked capacity month, a failed inspection. Thresholds are data, so a quieter
inbox is a settings change.

**The sample status board is in the schema, not in a spreadsheet.** The merchandising team
circulates "SAMPLE STATUS OF ALL BUYER.BRAND" every few days: one sheet per buyer/brand, thirteen
columns, re-typed by hand. Migration `018` held the sample round itself — style, round number, the
buyer's verdict — but none of the operational half the workbook is actually about. `033` adds it:
who is chasing the sample, the designer, yarn and trims position, the ex-factory date, the date it
was actually received, priority and the quality comment. `sample_types` tidies the 172 spellings of
about a dozen real sample types the file holds, while the buyer's own wording survives beside it,
and `vw_sample_status_report` returns the sheets with the figures the workbook leaves to the
reader — how many days late a submission was, what is overdue today, and how many rounds the
style has run to. `034` turns the merchandiser and designer from typed names into users (keeping
the names as the fallback for someone with no login) and gives a round somewhere to keep the
buyer's marked-up photographs, which until then lived in somebody's email.

**Sampling is a conversation, and the schema now says so.** The buyer gives the merchandiser an
idea; the merchandiser passes it to the designer team; a sample comes back and goes to the buyer;
the buyer comments; round two begins. When the design settles, the SMS product is made from that
development design and put to the buyer again — with the designer team no longer involved — and
sampling carries on in further categories until the goods ship. `037` models that: `sample_phases`
gives each conversation its own round 1 and says which team makes it, `sample_handovers` records
every pass between hands with `sample_rounds.custody` holding where it is now, and
`sample_feedback` keeps the buyer's verdict on style, size and colour one aspect at a time. The
database refuses a handover that does not move the sample, and refuses to send anything but a
development sample to the designer team.

**Two rules the system stated but did not enforce.** `sp_confirm_bulk_order` refuses to confirm a
bulk order with no approved sample behind it, and `sp_release_shipment` refuses to release a
consignment while a final inspection stands failed and unresolved. Both honour their settings, so a
business that works differently changes a value rather than asking for a release.

## Design notes

**Company scoping.** `company_id` sits on the aggregate roots — the order, the stock lot, the
shipment, the budget, the production unit, the number series. Child rows reach their company
through the parent, so there is one authority per fact and no second copy to drift. Document
numbers are unique *per company*: BWSL and DISL may both hold `PO-2026-00001`.

**Master data is nullable-scoped.** Q1 asked for everything separate; Q19 asked for one central
supplier list. Rather than overrule either, `buyers`, `suppliers`, `styles` and `materials` carry a
nullable `company_id` where `NULL` means shared. Suppliers are seeded shared per Q19; the rest can
be decided per row without another migration. **This is the one open point — see below.**

**The budget gate.** `sp_approve_supplier_pi` locks the budget row, converts the invoice at the
rate in force, refuses anything over the remaining ceiling, and writes the decision with the rate
and the before/after balances. `pi_approvals` rejects UPDATE and DELETE, so a decision cannot be
rewritten. A budget only moves through `sp_revise_budget`, which demands a reason — enforced by
trigger, not convention.

**One ledger.** `stock_movements` remains the single source of truth for every balance, and
`stock_items.qty_on_hand` / `qty_available` are `GENERATED` columns. Goods receipts from the
Commercial module post into the same ledger as yarn and store receipts.

**Ingestion never writes directly.** A parsed buyer file lands in `po_staging`. Only
`sp_confirm_staged_po` turns a reviewed row into a live order, and a row can be confirmed once.

### Open points to confirm with the client

1. **Q1 vs Q19** — "everything separate" against "supplier master central". Implemented as
   nullable scoping; confirm whether buyers, styles and materials should also be shared or split.
2. **Q9** — the rate in force on the **approval date** is used, and stored on the approval.
   Confirm this rather than the PI date or a fixed budget rate
   (`app_settings.budget.fx_rate_basis`).
3. **Q10** — read as sample and bulk carrying **separate** ceilings
   (`app_settings.budget.separate_sample_budget`). Confirm.
4. **Q4** — pre-booking and sample rounds are modelled as **parallel**; neither gates the other
   (`app_settings.prebooking.independent_of_sample`). Confirm the intended order, if any.

Each is a settings flag, so confirming one of these is a configuration change rather than a
migration.

### The application must identify the user

MySQL triggers cannot see who is signed in. The API layer must set these at the start of every
request, or audit rows are written with a `NULL` actor:

```sql
SET @app_user_id = 42, @app_request_id = '9f1c…', @app_ip = '10.0.0.7';
```

### Two MySQL constraints worth knowing

- `SIGNAL` messages are capped at **128 characters**; longer text surfaces as "Data too long".
- A **CHECK constraint cannot reference a column carrying a cascading foreign-key action**. Where
  the two collided the referential action was reduced to `RESTRICT` and the CHECK kept — on
  reference data and soft-deleted records, nothing is given up.

### Scheduled maintenance

```sql
CALL sp_refresh_overdue_flags();      -- nightly
CALL sp_reconcile_stock_balances();   -- periodic; expects an empty result
```

## Compatibility

Targets **MySQL 8.0.16+**, verified on **8.4.3**. MariaDB is not supported without changes.

## Related documents

- `Linkin-AI-ERP-Feature-List.docx` — the product feature list
- `Linkin-AI-ERP-System-Architecture.docx` — layered architecture and module design
- `Linkin-AI-ERP-ER-Diagram.docx` — database structure by subject area
- `Linkin-AI-ERP-Database-Design.docx` — entity dictionary and relationships
