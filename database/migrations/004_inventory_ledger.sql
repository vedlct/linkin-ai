-- =============================================================================
--  Linkin AI ERP  ·  Migration 004  ·  Unified Inventory Ledger
-- -----------------------------------------------------------------------------
--  WHY THIS REPLACES SEPARATE YARN / STORE INVENTORY TABLES
--
--  Holding available / reserved / issued / current_stock as four independently
--  updated columns lets them drift: a crashed request or a hand-edited row
--  leaves a balance nothing can reconstruct. This migration instead uses the
--  classic ledger pattern that stock systems are built on:
--
--    stock_locations   where stock physically sits (yarn store, floors, …)
--    stock_items       one lot of one material at one location
--    stock_movements   an append-only ledger — the single source of truth
--
--  Balances on stock_items are maintained by trigger from the ledger and the
--  on-hand / available figures are GENERATED columns, so they cannot be set by
--  hand and cannot disagree with the movements that produced them. Deleting a
--  movement is blocked; a mistake is corrected by posting a reversing entry,
--  which is what an auditor expects to see.
--
--  Module-shaped views (vw_yarn_inventory, vw_store_inventory) are provided in
--  migration 011 so the Yarn and Store screens keep their familiar shape.
--
--  Depends  : 002_master_data.sql, 003_purchase_orders.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  stock_locations
--  Every place stock can rest. The location_type discriminator is what lets one
--  ledger serve both the Yarn store and the Accessories store.
-- -----------------------------------------------------------------------------
CREATE TABLE stock_locations (
    location_id       SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    location_code     VARCHAR(30)       NOT NULL,
    location_name     VARCHAR(120)      NOT NULL,
    location_type     ENUM('yarn_store','accessories_store','knitting_floor',
                           'linking_floor','finishing_floor','shipping','quarantine')
                                        NOT NULL                      COMMENT 'Determines which module sees this location',
    unit_id           TINYINT UNSIGNED      NULL                      COMMENT 'Production unit this location belongs to',
    is_active         BOOLEAN           NOT NULL DEFAULT 1,

    PRIMARY KEY (location_id),
    UNIQUE KEY uq_location_code (location_code),
    KEY idx_location_type (location_type),

    CONSTRAINT fk_location_unit
        FOREIGN KEY (unit_id) REFERENCES production_units (unit_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Physical stock locations across the factory.';


-- -----------------------------------------------------------------------------
--  stock_items
--  One row per (material, location, lot). The qty_* columns are running totals
--  maintained by the ledger trigger; qty_on_hand and qty_available are derived
--  and therefore always internally consistent.
-- -----------------------------------------------------------------------------
CREATE TABLE stock_items (
    stock_item_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    material_id       BIGINT UNSIGNED   NOT NULL,
    location_id       SMALLINT UNSIGNED NOT NULL,
    lot_no            VARCHAR(60)       NOT NULL                      COMMENT 'Supplier lot / batch reference; use "-" when not lot-tracked',
    supplier_id       BIGINT UNSIGNED       NULL                      COMMENT 'Origin supplier, for traceability',
    po_id             BIGINT UNSIGNED       NULL                      COMMENT 'Set when the lot is earmarked for one order',
    uom_id            SMALLINT UNSIGNED NOT NULL,

    -- Running totals, written only by trg_stock_movements_ai --------------
    qty_received      DECIMAL(16,3)     NOT NULL DEFAULT 0,
    qty_issued        DECIMAL(16,3)     NOT NULL DEFAULT 0,
    qty_adjusted      DECIMAL(16,3)     NOT NULL DEFAULT 0            COMMENT 'Signed: positive for gains, negative for losses',
    qty_reserved      DECIMAL(16,3)     NOT NULL DEFAULT 0,

    -- Derived, never written directly ------------------------------------
    qty_on_hand       DECIMAL(16,3)
                      GENERATED ALWAYS AS (qty_received - qty_issued + qty_adjusted) STORED
                                                                      COMMENT 'Physical stock present at this location',
    qty_available     DECIMAL(16,3)
                      GENERATED ALWAYS AS (qty_received - qty_issued + qty_adjusted - qty_reserved) STORED
                                                                      COMMENT 'On hand minus reservations — what may still be issued',

    first_received_at DATETIME              NULL,
    last_movement_at  DATETIME              NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (stock_item_id),
    UNIQUE KEY uq_stock_item (material_id, location_id, lot_no),
    KEY idx_stock_location  (location_id),
    KEY idx_stock_supplier  (supplier_id),
    KEY idx_stock_po        (po_id),
    KEY idx_stock_available (material_id, qty_available)              COMMENT 'Supports "what can I issue" lookups',

    CONSTRAINT fk_stock_material
        FOREIGN KEY (material_id) REFERENCES materials (material_id)      ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_stock_location
        FOREIGN KEY (location_id) REFERENCES stock_locations (location_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_stock_supplier
        FOREIGN KEY (supplier_id) REFERENCES suppliers (supplier_id)      ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stock_po
        FOREIGN KEY (po_id)       REFERENCES purchase_orders (po_id)      ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stock_uom
        FOREIGN KEY (uom_id)      REFERENCES units_of_measure (uom_id)    ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT chk_stock_totals   CHECK (qty_received >= 0 AND qty_issued >= 0 AND qty_reserved >= 0)
) ENGINE = InnoDB
  COMMENT = 'A lot of one material at one location, with ledger-derived balances.';


-- -----------------------------------------------------------------------------
--  stock_movements
--  The ledger. Append-only: a BEFORE DELETE trigger (migration 012) rejects
--  removal, so history cannot be rewritten. Corrections are posted as new
--  movements, optionally pointing at the row they reverse.
--
--  quantity is always positive except for 'adjustment', which may be negative
--  to record a loss — enforced by chk_movement_qty below.
-- -----------------------------------------------------------------------------
CREATE TABLE stock_movements (
    movement_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    stock_item_id     BIGINT UNSIGNED   NOT NULL,
    movement_type     ENUM('receipt','issue','reservation','release',
                           'adjustment','transfer_in','transfer_out')
                                        NOT NULL,
    quantity          DECIMAL(16,3)     NOT NULL                      COMMENT 'Positive, except adjustments which may be negative',
    po_id             BIGINT UNSIGNED       NULL                      COMMENT 'Order this movement was made for, when applicable',

    -- What caused this movement ------------------------------------------
    source_table      VARCHAR(60)           NULL                      COMMENT 'e.g. yarn_delivery_batches, store_accessory_receipts',
    source_id         BIGINT UNSIGNED       NULL                      COMMENT 'Primary key inside source_table',
    reverses_movement_id BIGINT UNSIGNED    NULL                      COMMENT 'Set when this row corrects an earlier one',

    moved_by          BIGINT UNSIGNED       NULL,
    moved_at          DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    remarks           VARCHAR(500)          NULL,

    PRIMARY KEY (movement_id),
    KEY idx_movement_item_time (stock_item_id, moved_at)              COMMENT 'Stock card for one lot, in order',
    KEY idx_movement_po        (po_id),
    KEY idx_movement_type_time (movement_type, moved_at),
    KEY idx_movement_source    (source_table, source_id),

    CONSTRAINT fk_movement_item
        FOREIGN KEY (stock_item_id)        REFERENCES stock_items (stock_item_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_movement_po
        FOREIGN KEY (po_id)                REFERENCES purchase_orders (po_id)     ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_movement_user
        FOREIGN KEY (moved_by)             REFERENCES users (user_id)             ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_movement_reverses
        FOREIGN KEY (reverses_movement_id) REFERENCES stock_movements (movement_id) ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_movement_qty
        CHECK (quantity <> 0 AND (movement_type = 'adjustment' OR quantity > 0))
) ENGINE = InnoDB
  COMMENT = 'Append-only stock ledger — the single source of truth for all balances.';


-- -----------------------------------------------------------------------------
--  stock_reservations
--  A soft claim on stock for a purchase order, released when the material is
--  actually issued or the order is cancelled. Reservations are what make
--  qty_available meaningful when several orders compete for the same lot.
-- -----------------------------------------------------------------------------
CREATE TABLE stock_reservations (
    reservation_id    BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    stock_item_id     BIGINT UNSIGNED   NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    reserved_qty      DECIMAL(16,3)     NOT NULL,
    released_qty      DECIMAL(16,3)     NOT NULL DEFAULT 0,
    outstanding_qty   DECIMAL(16,3)
                      GENERATED ALWAYS AS (reserved_qty - released_qty) STORED,
    status            ENUM('active','partially_released','released','cancelled')
                                        NOT NULL DEFAULT 'active',
    reserved_by       BIGINT UNSIGNED       NULL,
    reserved_at       DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    released_at       DATETIME              NULL,

    PRIMARY KEY (reservation_id),
    KEY idx_reservation_item   (stock_item_id, status),
    KEY idx_reservation_po     (po_id, status),

    CONSTRAINT fk_reservation_item
        FOREIGN KEY (stock_item_id) REFERENCES stock_items (stock_item_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_reservation_po
        FOREIGN KEY (po_id)         REFERENCES purchase_orders (po_id)     ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_reservation_user
        FOREIGN KEY (reserved_by)   REFERENCES users (user_id)             ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_reservation_qty CHECK (reserved_qty > 0 AND released_qty >= 0 AND released_qty <= reserved_qty)
) ENGINE = InnoDB
  COMMENT = 'Soft claims on stock held for a specific purchase order.';
