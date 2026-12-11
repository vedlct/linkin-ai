-- =============================================================================
--  Linkin AI ERP  ·  Migration 058  ·  The Rest Of The Master Schedule
-- -----------------------------------------------------------------------------
--  057 brought in what the dashboard needs: the month sheets as orders and
--  pre-bookings, the capacity sheet as machines and minutes, and the export
--  summary. Eight of the workbook's twenty-three sheets stayed outside, and a
--  dozen columns of the month sheets with them. The client asked for all of it.
--
--  Three kinds of thing arrive here.
--
--  1. COLUMNS AN ORDER ALREADY HAD SOMEWHERE ELSE
--     Trims and attachments, when the yarn is projected to reach the floor, the
--     lead times the planner is working to, the certificate the buyer requires.
--     These belong on the order: they are that order's facts.
--
--  2. THE YARN PLAN
--     Four sheets — two date windows and the two factories' April deliveries —
--     list the same eleven columns: which order, which colour of yarn, when the
--     local and the imported yarn are expected. A date where the planner knows
--     one and a sentence where they do not ("ORDERED ETA 25TH APR"), so both are
--     kept: the date to count with, the words as written.
--
--  3. THE PLANNER'S OWN WORKING-OUT
--     Booked against pre-booked per buyer and gauge band, the capacity
--     calculation the planning team keeps beside it, last year's closing output,
--     and the shipment totals by factory and by buyer. None of it is derivable
--     from the orders — it is what the planners decided and compared against —
--     so it is recorded as stated, against the import that carried it.
--
--  Every one of these tables is written whole by an import: the workbook is the
--  record, and a row that leaves the workbook leaves here too.
--
--  Depends  : 057
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  1. What the month sheets say about an order, beyond what 057 took
-- -----------------------------------------------------------------------------
ALTER TABLE purchase_orders
    ADD COLUMN trims_eta VARCHAR(150) NULL
        COMMENT 'TEN. TRMS (SWING+PCKING) ETA, as the sheet writes it' AFTER yarn_import_status,
    ADD COLUMN attachment_note VARCHAR(150) NULL
        COMMENT 'ATTACHMENT: zipper, button, and where they stand' AFTER yarn_import_status,
    ADD COLUMN elastic_note VARCHAR(150) NULL
        COMMENT 'NYL-SPAN / LUREX / NYL / ELASTIC' AFTER yarn_import_status,
    ADD COLUMN projected_local_start DATE NULL
        COMMENT 'PROJECTED LOC YRN PROD. START' AFTER yarn_eta,
    ADD COLUMN projected_import_start DATE NULL
        COMMENT 'PROJECTED IMP YRN PROD. START' AFTER yarn_eta,
    ADD COLUMN projected_start_note VARCHAR(120) NULL
        COMMENT 'Where the projected start is written as words rather than a date' AFTER yarn_eta,
    ADD COLUMN lead_time_local_days SMALLINT UNSIGNED NULL
        COMMENT 'LT FOR LOC YRN' AFTER yarn_eta,
    ADD COLUMN lead_time_import_days SMALLINT UNSIGNED NULL
        COMMENT 'LT FOR IMP YRN' AFTER yarn_eta,
    ADD COLUMN certificate VARCHAR(60) NULL
        COMMENT 'CRTFCTE — GRS, RWS, OCS and the like' AFTER item_name_code,
    ADD COLUMN yarn_local_month VARCHAR(12) NULL
        COMMENT 'The LOC column: the month the local yarn is counted in' AFTER yarn_eta,
    ADD COLUMN yarn_import_month VARCHAR(12) NULL
        COMMENT 'The IMP column: the month the imported yarn is counted in' AFTER yarn_eta,
    ADD COLUMN linking_yarn_status VARCHAR(150) NULL
        COMMENT 'LINKING YRN STATUS — a column January 2027 added' AFTER yarn_import_status;


-- -----------------------------------------------------------------------------
--  2. The yarn plan, row by row, from the four yarn sheets
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schedule_yarn_plans (
    yarn_plan_id      BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    import_id         BIGINT UNSIGNED       NULL,
    source_sheet      VARCHAR(60)       NOT NULL,
    source_row        SMALLINT UNSIGNED NOT NULL,
    -- "YARN INHOUSE DEC", "YARN INHOUSE MARCH": the heading the rows sit under.
    section_label     VARCHAR(80)           NULL,
    company_id        TINYINT UNSIGNED      NULL COMMENT 'Where the sheet is one factory\'s',
    buyer_label       VARCHAR(120)          NULL COMMENT 'The BYR NAME cell, as written',
    buyer_id          BIGINT UNSIGNED       NULL,
    brand_id          BIGINT UNSIGNED       NULL,
    merchandiser_name VARCHAR(80)           NULL,
    style_no          VARCHAR(120)          NULL,
    style_id          BIGINT UNSIGNED       NULL,
    gauge_id          TINYINT UNSIGNED      NULL,
    gauge_label       VARCHAR(20)           NULL,
    order_qty         DECIMAL(14,2)     NOT NULL DEFAULT 0,
    po_id             BIGINT UNSIGNED       NULL COMMENT 'The order this row is about, where one matches',
    inspection_date   DATE                  NULL,
    inspection_note   VARCHAR(255)          NULL COMMENT 'Where the date cell holds a sentence instead',
    local_eta         DATE                  NULL,
    local_eta_note    VARCHAR(255)          NULL,
    import_eta        DATE                  NULL,
    import_eta_note   VARCHAR(255)          NULL,
    composition       VARCHAR(255)          NULL,
    style_details     VARCHAR(255)          NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (yarn_plan_id),
    UNIQUE KEY uq_yarn_plan_row (source_sheet, source_row),
    KEY idx_yarn_plan_order (po_id),
    KEY idx_yarn_plan_buyer (buyer_id),
    KEY idx_yarn_plan_local (local_eta),
    KEY idx_yarn_plan_import (import_eta),

    CONSTRAINT fk_yarn_plan_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_plan_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_plan_buyer FOREIGN KEY (buyer_id) REFERENCES buyers (buyer_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_plan_brand FOREIGN KEY (brand_id) REFERENCES buyer_brands (brand_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_plan_style FOREIGN KEY (style_id) REFERENCES styles (style_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_plan_gauge FOREIGN KEY (gauge_id) REFERENCES gauges (gauge_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_plan_po FOREIGN KEY (po_id) REFERENCES purchase_orders (po_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'The yarn ETA sheets: when each order\'s local and imported yarn is expected.';


-- -----------------------------------------------------------------------------
--  3. Booked against promised, per buyer and gauge band
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schedule_booking_comparison (
    comparison_id BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    import_id     BIGINT UNSIGNED      NULL,
    buyer_label   VARCHAR(120)     NOT NULL COMMENT 'BYR/BRND NAME, as the sheet writes it',
    buyer_id      BIGINT UNSIGNED      NULL,
    gauge_band    VARCHAR(20)      NOT NULL COMMENT '3/5/7 GG, 9/12 GG',
    -- confirmed: orders taken. pre_booked: what was promised at the start of the
    -- year. balance: what the planner still expects to convert.
    measure       ENUM('confirmed','pre_booked','balance') NOT NULL,
    summary_month DATE             NOT NULL,
    qty           DECIMAL(14,2)    NOT NULL DEFAULT 0,
    -- "MGF ALL BRAND" and "BONOBO/CELIO/GMS" add up the buyers listed above
    -- them. They are the sheet's rows, so they are kept; a total over buyers
    -- leaves them out, and then matches the sheet's own grand total exactly.
    is_rollup     TINYINT(1)       NOT NULL DEFAULT 0,
    note          VARCHAR(255)         NULL,

    PRIMARY KEY (comparison_id),
    UNIQUE KEY uq_comparison_row (buyer_label, gauge_band, measure, summary_month),
    KEY idx_comparison_buyer (buyer_id),

    CONSTRAINT fk_comparison_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_comparison_buyer FOREIGN KEY (buyer_id) REFERENCES buyers (buyer_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'COMPARISON sheet: confirmed against initially pre-booked quantity, by buyer, gauge band and month.';


-- -----------------------------------------------------------------------------
--  4. The planning team's own capacity working-out
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schedule_capacity_plan (
    plan_id       BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    import_id     BIGINT UNSIGNED      NULL,
    band_label    VARCHAR(60)      NOT NULL COMMENT 'Multiguage 3-5-7, 9 GG, 12 GG',
    measure       VARCHAR(60)      NOT NULL COMMENT 'capacity minutes, advance production minutes, new qty can take',
    summary_month DATE                 NULL COMMENT 'NULL on the sheet\'s yearly total column',
    value         DECIMAL(16,2)    NOT NULL DEFAULT 0,

    PRIMARY KEY (plan_id),
    UNIQUE KEY uq_capacity_plan_row (band_label, measure, summary_month),

    CONSTRAINT fk_capacity_plan_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'EXCESS QTY BASED CAPACITY sheet: the planning calculation as the planners keep it.';

CREATE TABLE IF NOT EXISTS schedule_planning_notes (
    note_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    import_id   BIGINT UNSIGNED     NULL,
    source_sheet VARCHAR(60)    NOT NULL,
    source_row  SMALLINT UNSIGNED NOT NULL,
    label       VARCHAR(255)    NOT NULL,
    value       VARCHAR(255)        NULL,

    PRIMARY KEY (note_id),
    UNIQUE KEY uq_planning_note (source_sheet, source_row),

    CONSTRAINT fk_planning_note_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'The sentences the planning sheets carry under their figures.';


-- -----------------------------------------------------------------------------
--  5. What the floors finished before this workbook began
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schedule_production_history (
    history_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    import_id    BIGINT UNSIGNED     NULL,
    month_label  VARCHAR(40)     NOT NULL COMMENT "As written: December'24",
    knitting_qty DECIMAL(14,2)   NOT NULL DEFAULT 0,
    linking_qty  DECIMAL(14,2)   NOT NULL DEFAULT 0,
    packing_qty  DECIMAL(14,2)   NOT NULL DEFAULT 0,
    remarks      VARCHAR(255)        NULL,

    PRIMARY KEY (history_id),
    UNIQUE KEY uq_production_history (month_label),

    CONSTRAINT fk_production_history_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'The 2025 closing output the workbook carries on its first sheet.';


-- -----------------------------------------------------------------------------
--  6. Shipment totals the summary sheet states, by factory and by buyer
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS export_factory_months (
    row_id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    import_id     BIGINT UNSIGNED     NULL,
    factory_label VARCHAR(60)     NOT NULL COMMENT 'BEST WOOL-1, BEST WOOL-2, DYNAMIC SWE:',
    unit_id       TINYINT UNSIGNED    NULL COMMENT 'Where the name matches a production unit',
    summary_month DATE            NOT NULL,
    shipped_qty   DECIMAL(14,2)   NOT NULL DEFAULT 0,

    PRIMARY KEY (row_id),
    UNIQUE KEY uq_export_factory (factory_label, summary_month),

    CONSTRAINT fk_export_factory_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_export_factory_unit FOREIGN KEY (unit_id) REFERENCES production_units (unit_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'FACTORY WISE TOTAL SHIPMENT STATUS: pieces shipped per factory per month.';

CREATE TABLE IF NOT EXISTS export_buyer_months (
    row_id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    import_id     BIGINT UNSIGNED     NULL,
    buyer_label   VARCHAR(120)    NOT NULL COMMENT 'The summary sheet\'s own buyer list',
    buyer_id      BIGINT UNSIGNED     NULL,
    summary_month DATE            NOT NULL,
    shipped_qty   DECIMAL(14,2)   NOT NULL DEFAULT 0,

    PRIMARY KEY (row_id),
    UNIQUE KEY uq_export_buyer (buyer_label, summary_month),
    KEY idx_export_buyer (buyer_id),

    CONSTRAINT fk_export_buyer_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_export_buyer_buyer FOREIGN KEY (buyer_id) REFERENCES buyers (buyer_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Buyer-wise shipped quantity per month, as the summary sheet states it.';


-- -----------------------------------------------------------------------------
--  7. The advance-quantity blocks at the foot of the yarn ETA sheets
-- -----------------------------------------------------------------------------
--  Two small grids: how much garment quantity each month's yarn can carry, and
--  the same split by merchandiser. Their columns are month ranges on one sheet
--  and people's names on the other, so the grid is kept as it is written —
--  block, row band, column heading, figure — rather than forced into a shape
--  the next revision would break.
CREATE TABLE IF NOT EXISTS schedule_advance_qty (
    advance_id   BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    import_id    BIGINT UNSIGNED       NULL,
    source_sheet VARCHAR(60)       NOT NULL,
    source_row   SMALLINT UNSIGNED NOT NULL,
    block_label  VARCHAR(120)      NOT NULL COMMENT 'ADVANCE GARMENT QTY PRODUCTION, MERCHANDISER WISE ADVANCE QTY',
    band_label   VARCHAR(60)       NOT NULL COMMENT 'MULTI 3, 5 & 7 / 9 & 12 / TOTAL',
    column_label VARCHAR(120)      NOT NULL COMMENT 'A month range, or a merchandiser',
    qty          DECIMAL(16,2)     NOT NULL DEFAULT 0,

    PRIMARY KEY (advance_id),
    UNIQUE KEY uq_advance_cell (source_sheet, source_row, column_label),

    CONSTRAINT fk_advance_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'The advance-quantity grids under the yarn ETA sheets.';


-- -----------------------------------------------------------------------------
--  8. The slot tables under each month's orders
-- -----------------------------------------------------------------------------
--  Every month sheet ends with the planners' own reckoning: three delivery
--  slots, and for each the minutes available, the minutes booked and the pieces
--  behind them, by gauge. 057 read the orders above these tables and stopped at
--  them; this is what it stopped at.
CREATE TABLE IF NOT EXISTS schedule_month_slots (
    slot_id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    import_id        BIGINT UNSIGNED     NULL,
    schedule_month   DATE            NOT NULL,
    source_sheet     VARCHAR(60)     NOT NULL,
    slot_no          TINYINT UNSIGNED NOT NULL COMMENT '1, 2, 3',
    slot_label       VARCHAR(80)         NULL COMMENT '1ST SLOT- TILL 10TH OCT',
    gauge_label      VARCHAR(20)     NOT NULL COMMENT '3, 5, 7, 9, 12, G.T',
    capacity_minutes DECIMAL(16,2)       NULL,
    booked_minutes   DECIMAL(16,2)       NULL,
    booked_qty       DECIMAL(14,2)       NULL,

    PRIMARY KEY (slot_id),
    UNIQUE KEY uq_month_slot (schedule_month, slot_no, gauge_label),

    CONSTRAINT fk_month_slot_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Slot-wise confirmed and pre-booked minutes, from the foot of each month sheet.';

CREATE TABLE IF NOT EXISTS schedule_month_gauge_stats (
    stat_id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    import_id      BIGINT UNSIGNED     NULL,
    schedule_month DATE            NOT NULL,
    source_sheet   VARCHAR(60)     NOT NULL,
    gauge_label    VARCHAR(20)     NOT NULL,
    measure        VARCHAR(40)     NOT NULL COMMENT 'capacity qty, qty, minutes, capacity minutes, balance minutes',
    value          DECIMAL(16,2)   NOT NULL DEFAULT 0,

    PRIMARY KEY (stat_id),
    UNIQUE KEY uq_month_gauge_stat (schedule_month, gauge_label, measure),

    CONSTRAINT fk_month_gauge_stat_import FOREIGN KEY (import_id) REFERENCES master_schedule_imports (import_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'The gauge-wise capacity and booking figures each month sheet closes with.';
