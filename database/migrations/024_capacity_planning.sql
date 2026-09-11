-- =============================================================================
--  Linkin AI ERP  ·  Migration 024  ·  Machine Capacity Planning
-- -----------------------------------------------------------------------------
--  Q26 "ha" → gauge-wise machine-minute capacity planning is required in the
--  first release.
--
--  HOW CAPACITY IS MODELLED
--  A knitting floor's capacity is not one number. It is machine-minutes, and
--  machines differ by gauge — a 12GG order cannot run on 5GG machines however
--  idle they are. So capacity is held per company, unit, gauge and month, and
--  an order consumes from the pool matching its own gauge.
--
--    machines             the physical machines, each with its gauge
--    machine_capacities   available minutes per unit, gauge and month
--    capacity_allocations minutes booked by a specific order
--    style_sam            standard minutes to make one garment of a style
--
--  Booked minutes are a maintained roll-up of the allocations, so the free
--  figure cannot drift from the bookings that produced it.
--
--  Depends  : 016, 018, 019
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  machines
-- -----------------------------------------------------------------------------
CREATE TABLE machines (
    machine_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED  NOT NULL,
    unit_id           TINYINT UNSIGNED  NOT NULL,
    machine_code      VARCHAR(40)       NOT NULL,
    machine_name      VARCHAR(120)          NULL,
    gauge_id          TINYINT UNSIGNED  NOT NULL                      COMMENT 'A machine serves one gauge',
    prod_stage_id     TINYINT UNSIGNED      NULL                      COMMENT 'Knitting, linking, finishing',
    brand             VARCHAR(80)           NULL,
    model             VARCHAR(80)           NULL,
    needle_count      SMALLINT UNSIGNED     NULL,
    installed_date    DATE                  NULL,
    status            ENUM('Running','Idle','Maintenance','Breakdown','Retired')
                                        NOT NULL DEFAULT 'Running',
    daily_minutes     SMALLINT UNSIGNED NOT NULL DEFAULT 1440         COMMENT 'Minutes available per day at full running',
    efficiency_pct    DECIMAL(5,2)      NOT NULL DEFAULT 100          COMMENT 'Realistic output as a share of theoretical',
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    remarks           VARCHAR(255)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (machine_id),
    UNIQUE KEY uq_machine_code (company_id, machine_code),
    KEY idx_machine_unit_gauge (unit_id, gauge_id, status),
    KEY idx_machine_status     (company_id, status),

    CONSTRAINT fk_machine_company
        FOREIGN KEY (company_id)    REFERENCES companies (company_id)            ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_machine_unit
        FOREIGN KEY (unit_id)       REFERENCES production_units (unit_id)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_machine_gauge
        FOREIGN KEY (gauge_id)      REFERENCES gauges (gauge_id)                 ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_machine_stage
        FOREIGN KEY (prod_stage_id) REFERENCES production_stages (prod_stage_id) ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_machine_minutes    CHECK (daily_minutes > 0 AND daily_minutes <= 1440),
    CONSTRAINT chk_machine_efficiency CHECK (efficiency_pct > 0 AND efficiency_pct <= 200)
) ENGINE = InnoDB
  COMMENT = 'Physical machines, each tied to one gauge.';


-- -----------------------------------------------------------------------------
--  machine_capacities
--  Available minutes per company, unit, gauge and month. This is the pool an
--  order books against.
-- -----------------------------------------------------------------------------
CREATE TABLE machine_capacities (
    capacity_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED  NOT NULL,
    unit_id           TINYINT UNSIGNED  NOT NULL,
    gauge_id          TINYINT UNSIGNED  NOT NULL,
    prod_stage_id     TINYINT UNSIGNED      NULL,
    capacity_month    DATE              NOT NULL                      COMMENT 'Always the first day of the month',

    machine_count     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    working_days      SMALLINT UNSIGNED NOT NULL DEFAULT 26,
    shifts_per_day    TINYINT UNSIGNED  NOT NULL DEFAULT 1,
    minutes_per_shift SMALLINT UNSIGNED NOT NULL DEFAULT 480,
    efficiency_pct    DECIMAL(5,2)      NOT NULL DEFAULT 85,

    total_minutes     INT UNSIGNED      NOT NULL DEFAULT 0            COMMENT 'Theoretical minutes before efficiency',
    available_minutes INT
                      GENERATED ALWAYS AS (FLOOR(total_minutes * efficiency_pct / 100)) STORED
                                                                      COMMENT 'What can realistically be promised',
    booked_minutes    INT UNSIGNED      NOT NULL DEFAULT 0            COMMENT 'Roll-up of capacity_allocations, kept by trigger',
    free_minutes      INT
                      GENERATED ALWAYS AS (FLOOR(total_minutes * efficiency_pct / 100) - booked_minutes) STORED
                                                                      COMMENT 'Negative means the month is overbooked',
    utilisation_pct   DECIMAL(6,2)
                      GENERATED ALWAYS AS (
                          CASE WHEN total_minutes > 0
                               THEN LEAST(ROUND(booked_minutes / (total_minutes * efficiency_pct / 100) * 100, 2), 9999.99)
                               ELSE 0 END
                      ) STORED,

    remarks           VARCHAR(255)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (capacity_id),
    UNIQUE KEY uq_capacity (company_id, unit_id, gauge_id, prod_stage_id, capacity_month),
    KEY idx_capacity_month (capacity_month, gauge_id),
    KEY idx_capacity_unit  (unit_id, capacity_month),

    CONSTRAINT fk_cap_company
        FOREIGN KEY (company_id)    REFERENCES companies (company_id)            ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_cap_unit
        FOREIGN KEY (unit_id)       REFERENCES production_units (unit_id)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_cap_gauge
        FOREIGN KEY (gauge_id)      REFERENCES gauges (gauge_id)                 ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_cap_stage
        FOREIGN KEY (prod_stage_id) REFERENCES production_stages (prod_stage_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_cap_user
        FOREIGN KEY (created_by)    REFERENCES users (user_id)                   ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_cap_efficiency CHECK (efficiency_pct > 0 AND efficiency_pct <= 200),
    CONSTRAINT chk_cap_shifts     CHECK (shifts_per_day BETWEEN 1 AND 3),
    CONSTRAINT chk_cap_days       CHECK (working_days BETWEEN 1 AND 31)
) ENGINE = InnoDB
  COMMENT = 'Gauge-wise machine minutes available per unit and month.';


-- -----------------------------------------------------------------------------
--  style_sam
--  Standard minutes to produce one garment of a style at a given stage. Without
--  this the planner has no way to turn an order quantity into minutes.
-- -----------------------------------------------------------------------------
CREATE TABLE style_sam (
    sam_id            BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    style_id          BIGINT UNSIGNED   NOT NULL,
    prod_stage_id     TINYINT UNSIGNED  NOT NULL,
    gauge_id          TINYINT UNSIGNED      NULL,
    sam_minutes       DECIMAL(10,3)     NOT NULL                      COMMENT 'Standard allowed minutes per garment',
    version_no        SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    is_current        BOOLEAN           NOT NULL DEFAULT 1,
    measured_by       BIGINT UNSIGNED       NULL,
    measured_at       DATE                  NULL,
    remarks           VARCHAR(255)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (sam_id),
    UNIQUE KEY uq_sam (style_id, prod_stage_id, version_no),
    KEY idx_sam_current (style_id, is_current),

    CONSTRAINT fk_sam_style
        FOREIGN KEY (style_id)      REFERENCES styles (style_id)                 ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sam_stage
        FOREIGN KEY (prod_stage_id) REFERENCES production_stages (prod_stage_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sam_gauge
        FOREIGN KEY (gauge_id)      REFERENCES gauges (gauge_id)                 ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sam_user
        FOREIGN KEY (measured_by)   REFERENCES users (user_id)                   ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_sam_minutes CHECK (sam_minutes > 0)
) ENGINE = InnoDB
  COMMENT = 'Standard minutes per garment, per style and stage.';


-- -----------------------------------------------------------------------------
--  capacity_allocations
--  Minutes booked by one order against one capacity pool. A pre-booking can
--  hold minutes too, which is the point of booking capacity before firm orders
--  exist (Q4).
-- -----------------------------------------------------------------------------
CREATE TABLE capacity_allocations (
    allocation_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    capacity_id       BIGINT UNSIGNED   NOT NULL,
    company_id        TINYINT UNSIGNED  NOT NULL,
    po_id             BIGINT UNSIGNED       NULL,
    booking_id        BIGINT UNSIGNED       NULL                      COMMENT 'Pre-booking holding capacity ahead of a firm order',
    style_id          BIGINT UNSIGNED       NULL,
    plan_id           BIGINT UNSIGNED       NULL,

    allocated_qty     DECIMAL(14,2)     NOT NULL                      COMMENT 'Garments this allocation covers',
    sam_minutes       DECIMAL(10,3)     NOT NULL                      COMMENT 'Minutes per garment used for the calculation',
    allocated_minutes INT UNSIGNED      NOT NULL                      COMMENT 'allocated_qty x sam_minutes, rounded up',
    consumed_minutes  INT UNSIGNED      NOT NULL DEFAULT 0            COMMENT 'Actual minutes reported by the floor',

    planned_start_date DATE                 NULL,
    planned_end_date  DATE                  NULL,
    status            ENUM('Tentative','Confirmed','In Progress','Completed','Released','Cancelled')
                                        NOT NULL DEFAULT 'Tentative',
    remarks           VARCHAR(255)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (allocation_id),
    KEY idx_alloc_capacity (capacity_id, status),
    KEY idx_alloc_po       (po_id),
    KEY idx_alloc_booking  (booking_id),
    KEY idx_alloc_dates    (planned_start_date, planned_end_date),

    CONSTRAINT fk_alloc_capacity
        FOREIGN KEY (capacity_id) REFERENCES machine_capacities (capacity_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_alloc_company
        FOREIGN KEY (company_id)  REFERENCES companies (company_id)           ON DELETE RESTRICT ON UPDATE CASCADE,
    -- RESTRICT keeps chk_alloc_source enforceable. Releasing booked capacity is
    -- a status change on the allocation, not a deletion of the order.
    CONSTRAINT fk_alloc_po
        FOREIGN KEY (po_id)       REFERENCES purchase_orders (po_id)          ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_alloc_booking
        FOREIGN KEY (booking_id)  REFERENCES pre_bookings (booking_id)        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_alloc_style
        FOREIGN KEY (style_id)    REFERENCES styles (style_id)                ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_alloc_plan
        FOREIGN KEY (plan_id)     REFERENCES production_plans (plan_id)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_alloc_user
        FOREIGN KEY (created_by)  REFERENCES users (user_id)                  ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_alloc_qty     CHECK (allocated_qty > 0 AND sam_minutes > 0),
    -- An allocation belongs to a firm order or to a pre-booking, not to neither.
    CONSTRAINT chk_alloc_source  CHECK (po_id IS NOT NULL OR booking_id IS NOT NULL)
) ENGINE = InnoDB
  COMMENT = 'Machine minutes booked by an order or a pre-booking.';


INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('capacity.enabled', 'true', 'boolean', 'general',
     'Q26 — gauge-wise machine-minute planning is in the first release.'),
    ('capacity.allow_overbooking', 'false', 'boolean', 'workflow',
     'Refuse an allocation that would push a month past its available minutes.'),
    ('capacity.default_efficiency_pct', '85', 'decimal', 'general',
     'Efficiency applied when a capacity row does not state one.'),
    ('capacity.default_working_days', '26', 'integer', 'general',
     'Working days per month used when creating a capacity row.');
