-- =============================================================================
--  Linkin AI ERP  ·  Migration 008  ·  Production — Knitting, Linking, Finishing
-- -----------------------------------------------------------------------------
--  The three floors share one shape: a plan, daily output, and a hand-over to
--  the next stage. Rather than three near-identical sets of tables, this
--  migration models the pattern once and discriminates by stage:
--
--    production_plans      what each floor intends to make, and when
--    production_progress   daily produced / rejected quantity per floor
--    production_transfers  quantity handed from one floor to the next
--
--  The Knitting, Linking and Finishing screens already built in the frontend
--  each read the slice of these tables matching their stage, which is why the
--  BWSL/DISL summary can compare floors without a UNION across three schemas.
--
--  Depends  : 003_purchase_orders.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  production_stages
--  The floors themselves, as reference data so capacity and sequence can be
--  edited without a migration.
-- -----------------------------------------------------------------------------
CREATE TABLE production_stages (
    prod_stage_id     TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    stage_code        ENUM('Knitting','Linking','Finishing','Packing') NOT NULL,
    stage_name        VARCHAR(60)       NOT NULL,
    sequence_order    TINYINT UNSIGNED  NOT NULL,
    po_stage_id       TINYINT UNSIGNED      NULL                      COMMENT 'Matching workflow stage on the PO tracker',

    PRIMARY KEY (prod_stage_id),
    UNIQUE KEY uq_prod_stage_code (stage_code),

    CONSTRAINT fk_prod_stage_po_stage
        FOREIGN KEY (po_stage_id) REFERENCES po_stages (stage_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Production floors in sequence.';


-- -----------------------------------------------------------------------------
--  production_plans
--  What a floor commits to producing for one order. planned vs produced is the
--  basis of every capacity and delay report.
-- -----------------------------------------------------------------------------
CREATE TABLE production_plans (
    plan_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    prod_stage_id     TINYINT UNSIGNED  NOT NULL,
    unit_id           TINYINT UNSIGNED      NULL                      COMMENT 'Production unit executing the plan (BWSL / DISL)',
    planned_qty       DECIMAL(14,2)     NOT NULL,
    produced_qty      DECIMAL(14,2)     NOT NULL DEFAULT 0            COMMENT 'Roll-up of production_progress, maintained by trigger',
    completion_pct    DECIMAL(5,2)
                      GENERATED ALWAYS AS (
                          CASE WHEN planned_qty > 0
                               THEN LEAST(ROUND(produced_qty / planned_qty * 100, 2), 999.99)
                               ELSE 0 END
                      ) STORED                                        COMMENT 'Progress against plan, shown on the floor dashboards',
    planned_start_date DATE                 NULL,
    planned_end_date   DATE                 NULL,
    actual_start_date  DATE                 NULL,
    actual_end_date    DATE                 NULL,
    machine_allocation VARCHAR(150)         NULL                      COMMENT 'Machines or lines assigned to this plan',
    status            ENUM('Planned','In Progress','Completed','On Hold','Cancelled')
                                        NOT NULL DEFAULT 'Planned',
    remarks           VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (plan_id),
    UNIQUE KEY uq_plan_po_stage (po_id, prod_stage_id),
    KEY idx_plan_stage_status (prod_stage_id, status),
    KEY idx_plan_unit         (unit_id),
    KEY idx_plan_dates        (planned_start_date, planned_end_date),

    CONSTRAINT fk_plan_po
        FOREIGN KEY (po_id)         REFERENCES purchase_orders (po_id)            ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_plan_stage
        FOREIGN KEY (prod_stage_id) REFERENCES production_stages (prod_stage_id)  ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_plan_unit
        FOREIGN KEY (unit_id)       REFERENCES production_units (unit_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_plan_user
        FOREIGN KEY (created_by)    REFERENCES users (user_id)                    ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_plan_qty   CHECK (planned_qty > 0 AND produced_qty >= 0),
    CONSTRAINT chk_plan_dates CHECK (planned_end_date IS NULL OR planned_start_date IS NULL OR planned_end_date >= planned_start_date)
) ENGINE = InnoDB
  COMMENT = 'Per-floor production plan for an order.';


-- -----------------------------------------------------------------------------
--  production_progress
--  One row per order, floor and day. The unique key makes double entry for the
--  same day impossible, which is the most common data-quality problem on a
--  hand-keyed daily production sheet.
-- -----------------------------------------------------------------------------
CREATE TABLE production_progress (
    progress_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    prod_stage_id     TINYINT UNSIGNED  NOT NULL,
    plan_id           BIGINT UNSIGNED       NULL,
    unit_id           TINYINT UNSIGNED      NULL,
    production_date   DATE              NOT NULL,
    shift             ENUM('A','B','C','General') NOT NULL DEFAULT 'General',
    produced_qty      DECIMAL(14,2)     NOT NULL DEFAULT 0,
    rejected_qty      DECIMAL(14,2)     NOT NULL DEFAULT 0,
    rework_qty        DECIMAL(14,2)     NOT NULL DEFAULT 0,
    good_qty          DECIMAL(14,2)
                      GENERATED ALWAYS AS (produced_qty - rejected_qty) STORED
                                                                      COMMENT 'Output that passed at this stage',
    manpower_count    SMALLINT UNSIGNED     NULL                      COMMENT 'Operators on the floor, for efficiency reporting',
    machine_hours     DECIMAL(8,2)          NULL,
    remarks           VARCHAR(500)          NULL,
    recorded_by       BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (progress_id),
    UNIQUE KEY uq_progress_day (po_id, prod_stage_id, production_date, shift)
                                                                      COMMENT 'One entry per order, floor, day and shift',
    KEY idx_progress_date       (production_date),
    KEY idx_progress_stage_date (prod_stage_id, production_date),
    KEY idx_progress_unit_date  (unit_id, production_date)            COMMENT 'Drives the BWSL/DISL production summary',
    KEY idx_progress_plan       (plan_id),

    CONSTRAINT fk_progress_po
        FOREIGN KEY (po_id)         REFERENCES purchase_orders (po_id)           ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_progress_stage
        FOREIGN KEY (prod_stage_id) REFERENCES production_stages (prod_stage_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_progress_plan
        FOREIGN KEY (plan_id)       REFERENCES production_plans (plan_id)        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_progress_unit
        FOREIGN KEY (unit_id)       REFERENCES production_units (unit_id)        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_progress_user
        FOREIGN KEY (recorded_by)   REFERENCES users (user_id)                   ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_progress_qty      CHECK (produced_qty >= 0 AND rejected_qty >= 0 AND rework_qty >= 0),
    CONSTRAINT chk_progress_rejected CHECK (rejected_qty <= produced_qty)
) ENGINE = InnoDB
  COMMENT = 'Daily production output per order and floor.';


-- -----------------------------------------------------------------------------
--  production_transfers
--  Hand-over of garments between floors. Recording both sides of the transfer
--  is what allows work-in-progress to be located rather than inferred.
-- -----------------------------------------------------------------------------
CREATE TABLE production_transfers (
    transfer_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    transfer_no       VARCHAR(40)       NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    from_stage_id     TINYINT UNSIGNED      NULL                      COMMENT 'NULL when goods enter the first floor',
    to_stage_id       TINYINT UNSIGNED  NOT NULL,
    transfer_date     DATE              NOT NULL,
    transferred_qty   DECIMAL(14,2)     NOT NULL,
    received_qty      DECIMAL(14,2)         NULL                      COMMENT 'Confirmed by the receiving floor; a gap flags a discrepancy',
    discrepancy_qty   DECIMAL(14,2)
                      GENERATED ALWAYS AS (transferred_qty - COALESCE(received_qty, transferred_qty)) STORED,
    status            ENUM('Sent','Received','Disputed') NOT NULL DEFAULT 'Sent',
    transferred_by    BIGINT UNSIGNED       NULL,
    received_by       BIGINT UNSIGNED       NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (transfer_id),
    UNIQUE KEY uq_transfer_no (transfer_no),
    KEY idx_transfer_po    (po_id, transfer_date),
    KEY idx_transfer_to    (to_stage_id, status),

    CONSTRAINT fk_transfer_po
        FOREIGN KEY (po_id)          REFERENCES purchase_orders (po_id)           ON DELETE CASCADE  ON UPDATE CASCADE,
    -- Fully RESTRICT: production_stages is fixed reference data, and MySQL
    -- forbids a CHECK on a column carrying a cascading action — chk_transfer_move
    -- (no floor hands over to itself) is the more valuable of the two.
    CONSTRAINT fk_transfer_from
        FOREIGN KEY (from_stage_id)  REFERENCES production_stages (prod_stage_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_transfer_to
        FOREIGN KEY (to_stage_id)    REFERENCES production_stages (prod_stage_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_transfer_sender
        FOREIGN KEY (transferred_by) REFERENCES users (user_id)                   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_transfer_receiver
        FOREIGN KEY (received_by)    REFERENCES users (user_id)                   ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_transfer_qty  CHECK (transferred_qty > 0 AND (received_qty IS NULL OR received_qty >= 0)),
    CONSTRAINT chk_transfer_move CHECK (from_stage_id IS NULL OR from_stage_id <> to_stage_id)
) ENGINE = InnoDB
  COMMENT = 'Garment hand-overs between production floors.';
