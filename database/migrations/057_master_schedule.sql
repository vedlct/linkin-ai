-- =============================================================================
--  Linkin AI ERP  ·  Migration 057  ·  The Client's Master Schedule
-- -----------------------------------------------------------------------------
--  WHAT WAS ALREADY HERE
--
--  An order, a pre-booking, a machine, a month of capacity. What was missing is
--  the shape the client actually runs the factory in, which is one workbook —
--  MASTER SCHEDULE OF 2026 — with a sheet per month, a capacity sheet and a
--  production summary. This migration gives that workbook somewhere to land
--  without inventing anything the workbook does not say.
--
--  1. CAPACITY IS PLANNED BY GAUGE GROUP
--     The floor does not plan 5 GG and 7 GG separately: the same multi-gauge
--     machines knit both, and every capacity figure in the workbook is written
--     for "MULTI (5+7)". 12 and 14 GG share machines the same way, and 3 GG is
--     planned with 3.5. An order still carries its own gauge; the group is what
--     its minutes are booked against. 9 GG, which the workbook uses throughout,
--     was missing from the gauge list altogether.
--
--  2. SURABARI
--     The capacity sheet counts three factories — Best Wool, Surabari and
--     Dynamic. Surabari is Best Wool's second unit.
--
--  3. A MACHINE IS FOR SAMPLING OR FOR PRODUCTION
--     168 of the client's 2,081 machines knit samples, and capacity is worked
--     out from the production machines alone. Without knowing which is which,
--     the capacity figure cannot be reproduced.
--
--  4. WHAT A SCHEDULE ROW SAYS ABOUT AN ORDER
--     The minutes per piece the order was costed at (the whole capacity
--     calculation is quantity × these minutes), the proposed inspection date,
--     where the local and imported yarn stand, the production status as the
--     planner writes it, the merchandiser, the brand, and whether the order was
--     cancelled — which the workbook marks with a red row.
--
--  5. THE EXPORT SUMMARY
--     Shipped value by month is kept as the workbook states it. Those months
--     were invoiced before the system existed; there are no shipments to add
--     them up from, and fabricating shipments to make a total come out would be
--     worse than keeping the total.
--
--  6. EVERY IMPORT IS RECORDED
--     Which file, its checksum, the date it says it was updated, what it
--     brought in, and how its totals reconciled against the workbook's own
--     summary sheet.
--
--  Depends  : 002, 003, 016, 024, 036, 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  1. Gauge groups
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gauge_groups (
    group_id                 TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    group_code               VARCHAR(20)       NOT NULL                 COMMENT '3GG, MULTI, 9GG, 12GG',
    group_name               VARCHAR(60)       NOT NULL                 COMMENT 'As the capacity sheet writes it',
    representative_gauge_id  TINYINT UNSIGNED      NULL                 COMMENT 'The gauge a capacity row for the whole group is filed under',
    sort_order               SMALLINT UNSIGNED NOT NULL DEFAULT 0,

    PRIMARY KEY (group_id),
    UNIQUE KEY uq_gauge_group_code (group_code),

    CONSTRAINT fk_gauge_group_representative
        FOREIGN KEY (representative_gauge_id) REFERENCES gauges (gauge_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'The gauges the floor plans capacity for together, because the same machines knit them.';

INSERT INTO gauge_groups (group_code, group_name, sort_order) VALUES
    ('3GG',   '3 / 3.5 GG',      10),
    ('MULTI', 'Multi (5+7 GG)',  20),
    ('9GG',   '9 GG',            30),
    ('12GG',  '12 / 14 GG',      40)
ON DUPLICATE KEY UPDATE
    group_name = VALUES(group_name),
    sort_order = VALUES(sort_order);

-- MULTI is a gauge in its own right on the schedule: an order written "MUL" is
-- knitted on whichever multi-gauge machine is free, at 5 or at 7, and filing it
-- under either would state something the planner did not.
INSERT INTO gauges (gauge_code, description, sort_order) VALUES
    ('9GG',   'Medium-fine knit',                 35),
    ('MULTI', 'Multi-gauge machine, 5 or 7 GG',   32)
ON DUPLICATE KEY UPDATE description = VALUES(description);

-- Room for 9 GG between 7 and 12 in every list that sorts by gauge.
UPDATE gauges
SET sort_order = CASE gauge_code
        WHEN '3GG'   THEN 10
        WHEN '5GG'   THEN 20
        WHEN '7GG'   THEN 30
        WHEN 'MULTI' THEN 32
        WHEN '9GG'   THEN 35
        WHEN '12GG' THEN 40
        WHEN '14GG' THEN 50
        ELSE sort_order
    END;

ALTER TABLE gauges
    ADD COLUMN gauge_group_id TINYINT UNSIGNED NULL
        COMMENT 'The group this gauge is planned in' AFTER sort_order,
    ADD KEY idx_gauges_group (gauge_group_id),
    ADD CONSTRAINT fk_gauges_group
        FOREIGN KEY (gauge_group_id) REFERENCES gauge_groups (group_id) ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE gauges g
JOIN gauge_groups gg
  ON gg.group_code = CASE g.gauge_code
        WHEN '3GG'  THEN '3GG'
        WHEN '5GG'  THEN 'MULTI'
        WHEN '7GG'  THEN 'MULTI'
        WHEN 'MULTI' THEN 'MULTI'
        WHEN '9GG'  THEN '9GG'
        WHEN '12GG' THEN '12GG'
        WHEN '14GG' THEN '12GG'
     END
SET g.gauge_group_id = gg.group_id;

UPDATE gauge_groups gg
JOIN gauges g
  ON g.gauge_code = CASE gg.group_code
        WHEN '3GG'   THEN '3GG'
        WHEN 'MULTI' THEN '7GG'
        WHEN '9GG'   THEN '9GG'
        WHEN '12GG'  THEN '12GG'
     END
SET gg.representative_gauge_id = g.gauge_id;


-- -----------------------------------------------------------------------------
--  2. The three factories, named as the client names them
-- -----------------------------------------------------------------------------
INSERT INTO production_units (unit_code, unit_name, company_id, is_active)
SELECT 'SRB', 'Surabari', c.company_id, 1
FROM companies c
WHERE c.company_code = 'BWSL'
ON DUPLICATE KEY UPDATE
    unit_name  = VALUES(unit_name),
    company_id = VALUES(company_id),
    is_active  = 1;


-- -----------------------------------------------------------------------------
--  3. Sampling machines and production machines
-- -----------------------------------------------------------------------------
ALTER TABLE machines
    ADD COLUMN purpose ENUM('Production','Sample') NOT NULL DEFAULT 'Production'
        COMMENT 'Capacity is worked out from production machines only' AFTER status,
    ADD KEY idx_machine_purpose (company_id, unit_id, purpose);


-- -----------------------------------------------------------------------------
--  4. What a schedule row says about an order
-- -----------------------------------------------------------------------------
ALTER TABLE purchase_orders
    ADD COLUMN brand_id BIGINT UNSIGNED NULL
        COMMENT 'The buyer''s brand — J&J Premium, Lane Bryant' AFTER buyer_id,
    ADD COLUMN merchandiser_name VARCHAR(80) NULL
        COMMENT 'As the schedule names them; most have no login' AFTER buyer_id,
    ADD COLUMN is_cancelled BOOLEAN NOT NULL DEFAULT 0
        COMMENT 'A red row on the schedule. Kept, not deleted: it was booked' AFTER status_id,
    ADD COLUMN cancelled_at DATETIME NULL AFTER status_id,
    ADD COLUMN cancel_reason VARCHAR(255) NULL AFTER status_id,
    ADD COLUMN costing_minutes DECIMAL(8,2) NULL
        COMMENT 'SMPL/COSTING MIN — minutes per piece the order was costed at' AFTER unit_price,
    ADD COLUMN total_minutes DECIMAL(16,2)
        GENERATED ALWAYS AS (order_qty * COALESCE(costing_minutes, 0)) STORED
        COMMENT 'Machine minutes the order books against capacity' AFTER unit_price,
    ADD COLUMN schedule_month DATE NULL
        COMMENT 'First day of the month sheet the order is planned on' AFTER delivery_date,
    ADD COLUMN inspection_date DATE NULL
        COMMENT 'PRPSED INSP DT' AFTER delivery_date,
    ADD COLUMN yarn_local_status VARCHAR(120) NULL
        COMMENT 'Local yarn: an in-house date, or where it stands' AFTER yarn_eta,
    ADD COLUMN yarn_import_status VARCHAR(120) NULL
        COMMENT 'Imported yarn: an in-house date, or where it stands' AFTER yarn_eta,
    ADD COLUMN yarn_in_house BOOLEAN NOT NULL DEFAULT 0
        COMMENT 'Every yarn the order needs is in the building' AFTER yarn_eta,
    ADD COLUMN production_status_note VARCHAR(60) NULL
        COMMENT 'PROD STATUS as the planner writes it — RUNNING BW, CLOSE' AFTER pp_status,
    ADD COLUMN source_ref VARCHAR(120) NULL
        COMMENT 'For an imported order: the sheet and row it came from' AFTER remarks,
    ADD COLUMN schedule_key CHAR(40) NULL
        COMMENT 'Stable identity of the schedule row, so a newer workbook updates the order instead of adding it again' AFTER source_ref,
    ADD UNIQUE KEY uq_po_schedule_key (schedule_key),
    ADD KEY idx_po_schedule_month (company_id, schedule_month),
    ADD KEY idx_po_inspection (company_id, inspection_date),
    ADD CONSTRAINT fk_po_brand
        FOREIGN KEY (brand_id) REFERENCES buyer_brands (brand_id) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE pre_bookings
    ADD COLUMN brand_id BIGINT UNSIGNED NULL AFTER buyer_id,
    ADD COLUMN merchandiser_name VARCHAR(80) NULL AFTER buyer_id,
    ADD COLUMN costing_minutes DECIMAL(8,2) NULL
        COMMENT 'Minutes per piece the booking was planned at' AFTER booking_qty,
    ADD COLUMN total_minutes DECIMAL(16,2)
        GENERATED ALWAYS AS (booking_qty * COALESCE(costing_minutes, 0)) STORED
        COMMENT 'Machine minutes the booking holds against capacity' AFTER booking_qty,
    ADD COLUMN source_ref VARCHAR(120) NULL AFTER remarks,
    ADD COLUMN schedule_key CHAR(40) NULL AFTER source_ref,
    ADD COLUMN merchandiser_note VARCHAR(255) NULL
        COMMENT 'What the row names instead of a style — "6 STYLES", "8-12 STYLES- BOOKED"' AFTER source_ref,
    ADD UNIQUE KEY uq_prebooking_schedule_key (schedule_key),
    ADD CONSTRAINT fk_prebooking_brand
        FOREIGN KEY (brand_id) REFERENCES buyer_brands (brand_id) ON DELETE SET NULL ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  A cancelled order stays cancelled until somebody restores it.
--
--  It is kept rather than deleted — the pipeline counts it, and the capacity it
--  gave back has to be explainable — but it must not keep moving through the
--  departments as if it were live.
-- -----------------------------------------------------------------------------
DELIMITER $$

DROP TRIGGER IF EXISTS trg_po_cancel_bi$$
CREATE TRIGGER trg_po_cancel_bi
BEFORE INSERT ON purchase_orders
FOR EACH ROW
BEGIN
    IF NEW.is_cancelled = 1 AND NEW.cancelled_at IS NULL THEN
        SET NEW.cancelled_at = NOW();
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_po_cancel_bu$$
CREATE TRIGGER trg_po_cancel_bu
BEFORE UPDATE ON purchase_orders
FOR EACH ROW
BEGIN
    IF OLD.is_cancelled = 1 AND NEW.is_cancelled = 1 AND NEW.status_id <> OLD.status_id THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'A cancelled order cannot move through the workflow. Restore it first.';
    END IF;

    IF NEW.is_cancelled = 1 AND OLD.is_cancelled = 0 AND NEW.cancelled_at IS NULL THEN
        SET NEW.cancelled_at = NOW();
    END IF;

    IF NEW.is_cancelled = 0 THEN
        SET NEW.cancelled_at = NULL;
    END IF;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  5. The export summary, as the workbook states it
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS export_month_summaries (
    summary_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id     TINYINT UNSIGNED      NULL
        COMMENT 'NULL where the workbook gives the month for both companies together',
    company_key    TINYINT UNSIGNED
        GENERATED ALWAYS AS (COALESCE(company_id, 0)) STORED,
    summary_month  DATE              NOT NULL COMMENT 'First day of the month',
    order_qty      DECIMAL(14,2)     NOT NULL DEFAULT 0,
    shipped_qty    DECIMAL(14,2)     NOT NULL DEFAULT 0,
    excess_qty     DECIMAL(14,2)     NOT NULL DEFAULT 0,
    shipped_value  DECIMAL(16,2)     NOT NULL DEFAULT 0,
    currency_code  CHAR(3)           NOT NULL DEFAULT 'USD',
    source_ref     VARCHAR(120)          NULL,
    created_at     TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (summary_id),
    UNIQUE KEY uq_export_month (company_key, summary_month),

    -- RESTRICT both ways: a foreign key on the base column of a stored
    -- generated column may not cascade.
    CONSTRAINT fk_export_month_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE = InnoDB
  COMMENT = 'Monthly shipped quantity and value as the master schedule records them.';


-- -----------------------------------------------------------------------------
--  6. Every import, and how its totals reconciled
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS master_schedule_imports (
    import_id            BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    file_name            VARCHAR(255)     NOT NULL,
    file_sha256          CHAR(64)         NOT NULL,
    schedule_updated_at  DATETIME             NULL COMMENT 'The Update date the workbook prints on itself',
    imported_by          BIGINT UNSIGNED      NULL,
    imported_at          TIMESTAMP        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    counts               JSON                 NULL COMMENT 'Rows brought in, by kind',
    reconciliation       JSON                 NULL COMMENT 'Imported totals against the workbook''s own summary, month by month',
    warnings             JSON                 NULL COMMENT 'Rows skipped, and why',

    PRIMARY KEY (import_id),
    KEY idx_schedule_import_file (file_sha256),

    CONSTRAINT fk_schedule_import_user
        FOREIGN KEY (imported_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Each time the master schedule was read into the system.';


-- -----------------------------------------------------------------------------
--  7. The production dashboard, on the menu
-- -----------------------------------------------------------------------------
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, '/management/production-dashboard', 'Production Dashboard', NULL, 5
FROM modules m
WHERE m.module_key = 'reports'
ON DUPLICATE KEY UPDATE
    screen_name = VALUES(screen_name),
    module_id   = VALUES(module_id),
    sort_order  = VALUES(sort_order);
