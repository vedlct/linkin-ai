-- =============================================================================
--  Linkin AI ERP  ·  Migration 003  ·  Purchase Orders & Workflow Engine
-- -----------------------------------------------------------------------------
--  The heart of the system. A purchase order is the single object that travels
--  through every department, so its lifecycle is modelled as data rather than
--  as code:
--
--    po_stages             the 9 stages drawn on the visual tracker
--    po_statuses           the 20 granular statuses, each inside one stage
--    po_status_transitions which status may follow which, and who may do it
--    purchase_orders       the order header
--    po_items              the colour × size quantity breakdown
--    po_workflow_history   an append-only record of every transition
--
--  Because the legal transitions live in a table, the workflow can be tightened
--  or extended by an administrator without a code deployment, and the stored
--  procedure sp_advance_po_status (migration 013) can refuse an illegal jump.
--
--  Depends  : 001_identity_access.sql, 002_master_data.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  po_stages
--  Coarse lifecycle stages shown on the StageTracker component.
-- -----------------------------------------------------------------------------
CREATE TABLE po_stages (
    stage_id          TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    stage_code        VARCHAR(30)       NOT NULL                      COMMENT 'Draft | Design | Yarn | Store | Knitting | Linking | Finishing | ReadyToShip | Completed',
    stage_name        VARCHAR(60)       NOT NULL,
    owning_module_id  TINYINT UNSIGNED      NULL                      COMMENT 'Module responsible while an order sits in this stage',
    sequence_order    TINYINT UNSIGNED  NOT NULL,

    PRIMARY KEY (stage_id),
    UNIQUE KEY uq_stages_code (stage_code),
    UNIQUE KEY uq_stages_sequence (sequence_order),

    CONSTRAINT fk_stages_module
        FOREIGN KEY (owning_module_id) REFERENCES modules (module_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'The nine high-level stages of the purchase order lifecycle.';


-- -----------------------------------------------------------------------------
--  po_statuses
--  Granular statuses. progress_pct drives the dashboard progress bars and is
--  stored here so the UI and any report agree on one definition.
-- -----------------------------------------------------------------------------
CREATE TABLE po_statuses (
    status_id         TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    status_code       VARCHAR(40)       NOT NULL                      COMMENT 'Machine key, e.g. SENT_TO_YARN',
    status_label      VARCHAR(60)       NOT NULL                      COMMENT 'Display text, e.g. "Sent to Yarn"',
    stage_id          TINYINT UNSIGNED  NOT NULL,
    sequence_order    TINYINT UNSIGNED  NOT NULL,
    progress_pct      TINYINT UNSIGNED  NOT NULL                      COMMENT 'Workflow completion 5–100 shown on dashboards',
    badge_tone        ENUM('default','info','success','warning','danger')
                                        NOT NULL DEFAULT 'default'    COMMENT 'Drives StatusBadge colour in the UI',
    is_terminal       BOOLEAN           NOT NULL DEFAULT 0            COMMENT '1 for Completed / Cancelled — no further transition allowed',

    PRIMARY KEY (status_id),
    UNIQUE KEY uq_statuses_code (status_code),
    UNIQUE KEY uq_statuses_sequence (sequence_order),
    KEY idx_statuses_stage (stage_id),

    CONSTRAINT fk_statuses_stage
        FOREIGN KEY (stage_id) REFERENCES po_stages (stage_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_statuses_progress CHECK (progress_pct BETWEEN 0 AND 100)
) ENGINE = InnoDB
  COMMENT = 'The twenty granular purchase order statuses.';


-- -----------------------------------------------------------------------------
--  po_status_transitions
--  The allow-list of legal status moves. A row means "an order in from_status
--  may move to to_status", optionally restricted to one role.
--
--  A NULL from_status_id marks a valid entry point (order creation).
-- -----------------------------------------------------------------------------
CREATE TABLE po_status_transitions (
    transition_id     SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    from_status_id    TINYINT UNSIGNED      NULL                      COMMENT 'NULL = the order is being created into to_status',
    to_status_id      TINYINT UNSIGNED  NOT NULL,
    required_role_id  TINYINT UNSIGNED      NULL                      COMMENT 'NULL = any role holding the owning module',
    requires_remark   BOOLEAN           NOT NULL DEFAULT 0            COMMENT '1 = the user must supply a reason (e.g. rejection)',
    description       VARCHAR(160)          NULL,

    PRIMARY KEY (transition_id),
    UNIQUE KEY uq_transition_pair (from_status_id, to_status_id),
    KEY idx_transition_to (to_status_id),

    -- RESTRICT rather than CASCADE: a status that still has transitions must not
    -- be deleted out from under the workflow graph. MySQL also forbids CHECK
    -- constraints on columns carrying a cascading referential action, and
    -- chk_transition_not_self below is worth keeping.
    CONSTRAINT fk_transition_from
        FOREIGN KEY (from_status_id)   REFERENCES po_statuses (status_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_transition_to
        FOREIGN KEY (to_status_id)     REFERENCES po_statuses (status_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_transition_role
        FOREIGN KEY (required_role_id) REFERENCES roles (role_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT chk_transition_not_self CHECK (from_status_id IS NULL OR from_status_id <> to_status_id)
) ENGINE = InnoDB
  COMMENT = 'Allow-list of legal status transitions and who may perform them.';


-- -----------------------------------------------------------------------------
--  purchase_orders
--  Order header. Quantities live on po_items; order_qty here is the maintained
--  roll-up so that list screens never need to aggregate on every page load.
-- -----------------------------------------------------------------------------
CREATE TABLE purchase_orders (
    po_id                    BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_number                VARCHAR(40)       NOT NULL               COMMENT 'Business-facing number, generated from document_sequences',
    buyer_id                 BIGINT UNSIGNED   NOT NULL,
    style_id                 BIGINT UNSIGNED       NULL,
    season_id                SMALLINT UNSIGNED     NULL,
    production_unit_id       TINYINT UNSIGNED      NULL,
    gauge_id                 TINYINT UNSIGNED      NULL,
    status_id                TINYINT UNSIGNED  NOT NULL               COMMENT 'Current shared workflow status',

    -- Quantities ------------------------------------------------------------
    order_qty                DECIMAL(14,2)     NOT NULL DEFAULT 0     COMMENT 'Roll-up of po_items.order_qty, maintained by trigger',
    confirmed_qty            DECIMAL(14,2)     NOT NULL DEFAULT 0     COMMENT 'Quantity confirmed by the buyer',
    shipped_qty              DECIMAL(14,2)     NOT NULL DEFAULT 0     COMMENT 'Roll-up of shipment_items, maintained by trigger',
    balance_qty              DECIMAL(14,2)
                             GENERATED ALWAYS AS (confirmed_qty - shipped_qty) STORED
                                                                      COMMENT 'Outstanding quantity still to ship',

    -- Commercial ------------------------------------------------------------
    currency_code            CHAR(3)               NULL,
    unit_price               DECIMAL(12,4)         NULL,
    order_value              DECIMAL(16,2)
                             GENERATED ALWAYS AS (ROUND(confirmed_qty * COALESCE(unit_price, 0), 2)) STORED
                                                                      COMMENT 'Confirmed quantity valued at the agreed unit price',

    -- Dates -----------------------------------------------------------------
    order_date               DATE                  NULL,
    delivery_date            DATE                  NULL               COMMENT 'Committed ship date',
    ccd                      DATE                  NULL               COMMENT 'Consumption confirmation date supplied by Design',
    yarn_eta                 DATE                  NULL,
    consumption_requested_at DATETIME              NULL,

    -- Material roll-ups from the Design consumption sheet --------------------
    total_yarn_kg            DECIMAL(14,3)         NULL,
    total_fabric_kg          DECIMAL(14,3)         NULL,
    total_accessories_qty    DECIMAL(14,3)         NULL,
    required_yarn_qty        DECIMAL(14,3)         NULL,

    -- Descriptive -----------------------------------------------------------
    item_name_code           VARCHAR(100)          NULL,
    pp_status                VARCHAR(60)           NULL               COMMENT 'Pre-production sample status',
    shipment_sample          VARCHAR(100)          NULL,
    remarks                  VARCHAR(1000)         NULL,

    -- Audit -----------------------------------------------------------------
    created_by               BIGINT UNSIGNED       NULL,
    created_at               TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by               BIGINT UNSIGNED       NULL,
    updated_at               TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at               DATETIME              NULL               COMMENT 'Soft delete — orders are archived, never destroyed',

    PRIMARY KEY (po_id),
    UNIQUE KEY uq_po_number (po_number),
    KEY idx_po_buyer         (buyer_id),
    KEY idx_po_style         (style_id),
    KEY idx_po_status        (status_id),
    KEY idx_po_season        (season_id),
    KEY idx_po_unit          (production_unit_id),
    KEY idx_po_delivery      (delivery_date),
    KEY idx_po_deleted       (deleted_at),
    KEY idx_po_buyer_status  (buyer_id, status_id)                    COMMENT 'Covers the buyer-filtered PO list screens',

    CONSTRAINT fk_po_buyer
        FOREIGN KEY (buyer_id)           REFERENCES buyers (buyer_id)              ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_po_style
        FOREIGN KEY (style_id)           REFERENCES styles (style_id)              ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_po_season
        FOREIGN KEY (season_id)          REFERENCES seasons (season_id)            ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_po_unit
        FOREIGN KEY (production_unit_id) REFERENCES production_units (unit_id)     ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_po_gauge
        FOREIGN KEY (gauge_id)           REFERENCES gauges (gauge_id)              ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_po_status
        FOREIGN KEY (status_id)          REFERENCES po_statuses (status_id)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_po_currency
        FOREIGN KEY (currency_code)      REFERENCES currencies (currency_code)     ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_po_created_by
        FOREIGN KEY (created_by)         REFERENCES users (user_id)                ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_po_updated_by
        FOREIGN KEY (updated_by)         REFERENCES users (user_id)                ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_po_quantities  CHECK (order_qty >= 0 AND confirmed_qty >= 0 AND shipped_qty >= 0),
    CONSTRAINT chk_po_overship    CHECK (shipped_qty <= confirmed_qty + 0.001),
    CONSTRAINT chk_po_unit_price  CHECK (unit_price IS NULL OR unit_price >= 0),
    CONSTRAINT chk_po_dates       CHECK (delivery_date IS NULL OR order_date IS NULL OR delivery_date >= order_date)
) ENGINE = InnoDB
  COMMENT = 'Purchase order header — the object every department shares.';


-- -----------------------------------------------------------------------------
--  po_items
--  The colour × size quantity grid. A knit order is never a single number; the
--  prototype's flat quantity field is replaced by this breakdown, and the
--  header roll-up is kept in step by a trigger (migration 012).
-- -----------------------------------------------------------------------------
CREATE TABLE po_items (
    po_item_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    colour_id         BIGINT UNSIGNED       NULL,
    size_id           SMALLINT UNSIGNED     NULL,
    order_qty         DECIMAL(14,2)     NOT NULL DEFAULT 0,
    confirmed_qty     DECIMAL(14,2)     NOT NULL DEFAULT 0,
    unit_price        DECIMAL(12,4)         NULL                      COMMENT 'Overrides the header price when a size carries a surcharge',
    remarks           VARCHAR(255)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (po_item_id),
    UNIQUE KEY uq_po_item_breakdown (po_id, colour_id, size_id)       COMMENT 'One row per colour/size combination on an order',
    KEY idx_po_items_po     (po_id),
    KEY idx_po_items_colour (colour_id),

    CONSTRAINT fk_po_items_po
        FOREIGN KEY (po_id)     REFERENCES purchase_orders (po_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_po_items_colour
        FOREIGN KEY (colour_id) REFERENCES colours (colour_id)     ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_po_items_size
        FOREIGN KEY (size_id)   REFERENCES sizes (size_id)         ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT chk_po_items_qty CHECK (order_qty >= 0 AND confirmed_qty >= 0)
) ENGINE = InnoDB
  COMMENT = 'Colour × size quantity breakdown for a purchase order.';


-- -----------------------------------------------------------------------------
--  po_workflow_history
--  Append-only. Written by sp_advance_po_status and by a safety-net trigger, so
--  no status change can occur without leaving a trace.
-- -----------------------------------------------------------------------------
CREATE TABLE po_workflow_history (
    history_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    from_status_id    TINYINT UNSIGNED      NULL                      COMMENT 'NULL on the row written at order creation',
    to_status_id      TINYINT UNSIGNED  NOT NULL,
    changed_by        BIGINT UNSIGNED       NULL,
    changed_at        DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    duration_seconds  INT UNSIGNED          NULL                      COMMENT 'Seconds spent in from_status — powers stage cycle-time reporting',
    remarks           VARCHAR(500)          NULL,

    PRIMARY KEY (history_id),
    KEY idx_pwh_po_time (po_id, changed_at)                           COMMENT 'Renders a single order timeline in order',
    KEY idx_pwh_to      (to_status_id, changed_at),
    KEY idx_pwh_user    (changed_by),

    CONSTRAINT fk_pwh_po
        FOREIGN KEY (po_id)          REFERENCES purchase_orders (po_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pwh_from
        FOREIGN KEY (from_status_id) REFERENCES po_statuses (status_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pwh_to
        FOREIGN KEY (to_status_id)   REFERENCES po_statuses (status_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pwh_user
        FOREIGN KEY (changed_by)     REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Append-only log of every purchase order status transition.';


-- -----------------------------------------------------------------------------
--  pre_bookings
--  Capacity booked with a buyer before firm orders exist. The Management
--  "Initial Booking vs Confirmed Balance" report is the variance between the
--  booked quantity here and the confirmed quantity that materialised.
-- -----------------------------------------------------------------------------
CREATE TABLE pre_bookings (
    booking_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    booking_no        VARCHAR(40)           NULL,
    buyer_id          BIGINT UNSIGNED   NOT NULL,
    style_id          BIGINT UNSIGNED       NULL,
    season_id         SMALLINT UNSIGNED     NULL,
    gauge_id          TINYINT UNSIGNED      NULL                      COMMENT 'The "GG" column on the pre-booking screen',
    booking_month     DATE              NOT NULL                      COMMENT 'Always stored as the first day of the month',
    booking_qty       DECIMAL(14,2)     NOT NULL DEFAULT 0,
    confirmed_qty     DECIMAL(14,2)     NOT NULL DEFAULT 0,
    balance_qty       DECIMAL(14,2)
                      GENERATED ALWAYS AS (booking_qty - confirmed_qty) STORED
                                                                      COMMENT 'Un-converted booking still open',
    inspection_date   DATE                  NULL,
    status            ENUM('Pending','Confirmed','Partially Confirmed','Cancelled')
                                        NOT NULL DEFAULT 'Pending',
    remarks           VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (booking_id),
    UNIQUE KEY uq_prebooking_no (booking_no),
    KEY idx_prebooking_buyer_month (buyer_id, booking_month),
    KEY idx_prebooking_month       (booking_month),
    KEY idx_prebooking_status      (status),

    CONSTRAINT fk_prebooking_buyer
        FOREIGN KEY (buyer_id)   REFERENCES buyers (buyer_id)   ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_prebooking_style
        FOREIGN KEY (style_id)   REFERENCES styles (style_id)   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_prebooking_season
        FOREIGN KEY (season_id)  REFERENCES seasons (season_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_prebooking_gauge
        FOREIGN KEY (gauge_id)   REFERENCES gauges (gauge_id)   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_prebooking_user
        FOREIGN KEY (created_by) REFERENCES users (user_id)     ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_prebooking_qty CHECK (booking_qty >= 0 AND confirmed_qty >= 0)
) ENGINE = InnoDB
  COMMENT = 'Capacity pre-booked with a buyer ahead of firm orders.';


-- -----------------------------------------------------------------------------
--  pre_booking_orders
--  Links the firm orders that were raised against a pre-booking, so the
--  confirmed quantity can be reconciled instead of typed in by hand.
-- -----------------------------------------------------------------------------
CREATE TABLE pre_booking_orders (
    booking_id        BIGINT UNSIGNED   NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    applied_qty       DECIMAL(14,2)     NOT NULL DEFAULT 0            COMMENT 'How much of the booking this order consumes',
    linked_at         TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (booking_id, po_id),
    KEY idx_pbo_po (po_id),

    CONSTRAINT fk_pbo_booking
        FOREIGN KEY (booking_id) REFERENCES pre_bookings (booking_id)   ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_pbo_po
        FOREIGN KEY (po_id)      REFERENCES purchase_orders (po_id)     ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT chk_pbo_qty CHECK (applied_qty >= 0)
) ENGINE = InnoDB
  COMMENT = 'Which firm orders were raised against which pre-booking.';
