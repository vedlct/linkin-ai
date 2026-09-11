-- =============================================================================
--  Linkin AI ERP  ·  Migration 005  ·  Design Module
-- -----------------------------------------------------------------------------
--  Design receives a submitted order and answers one question: how much of each
--  material does one garment consume? That answer drives every downstream
--  requirement — yarn to buy, accessories to book, capacity to plan.
--
--  Consumption is stored per unit (not as a pre-multiplied total) so that a
--  later quantity revision on the order does not silently invalidate it. The
--  required quantity is derived instead, in vw_po_material_requirement.
--
--  Depends  : 003_purchase_orders.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  design_consumption_requests
--  One consumption sheet per order. Kept as its own row (rather than columns on
--  purchase_orders) so that submission, approval and revision have somewhere to
--  live, and so a sheet can be revised without touching the order header.
-- -----------------------------------------------------------------------------
CREATE TABLE design_consumption_requests (
    request_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    revision_no       SMALLINT UNSIGNED NOT NULL DEFAULT 1            COMMENT 'Increments when Design reissues a corrected sheet',
    is_current        BOOLEAN           NOT NULL DEFAULT 1            COMMENT 'Only one revision per order is current',
    status            ENUM('Draft','Submitted','Approved','Rejected')
                                        NOT NULL DEFAULT 'Draft',
    requested_by      BIGINT UNSIGNED       NULL                      COMMENT 'Merchandiser who asked Design for consumption',
    requested_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    prepared_by       BIGINT UNSIGNED       NULL                      COMMENT 'Design user who filled the sheet',
    submitted_at      DATETIME              NULL,
    approved_by       BIGINT UNSIGNED       NULL,
    approved_at       DATETIME              NULL,
    rejection_reason  VARCHAR(500)          NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (request_id),
    UNIQUE KEY uq_dcr_po_revision (po_id, revision_no),
    KEY idx_dcr_po_current (po_id, is_current),
    KEY idx_dcr_status     (status),

    CONSTRAINT fk_dcr_po
        FOREIGN KEY (po_id)        REFERENCES purchase_orders (po_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_dcr_requested_by
        FOREIGN KEY (requested_by) REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_dcr_prepared_by
        FOREIGN KEY (prepared_by)  REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_dcr_approved_by
        FOREIGN KEY (approved_by)  REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_dcr_rejection
        CHECK (status <> 'Rejected' OR rejection_reason IS NOT NULL)
) ENGINE = InnoDB
  COMMENT = 'Design consumption sheets, one current revision per order.';


-- -----------------------------------------------------------------------------
--  design_consumption_items
--  Per-unit material consumption. wastage_pct is separated from the base figure
--  so that planners can see the allowance they are carrying, and the gross
--  requirement is computed rather than typed.
-- -----------------------------------------------------------------------------
CREATE TABLE design_consumption_items (
    item_id              BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    request_id           BIGINT UNSIGNED   NOT NULL,
    material_id          BIGINT UNSIGNED   NOT NULL,
    colour_id            BIGINT UNSIGNED       NULL                   COMMENT 'Set when consumption differs per colourway',
    size_id              SMALLINT UNSIGNED     NULL                   COMMENT 'Set when consumption differs per size',
    uom_id               SMALLINT UNSIGNED NOT NULL,
    consumption_per_unit DECIMAL(14,5)     NOT NULL                   COMMENT 'Net material used by one garment',
    wastage_pct          DECIMAL(5,2)      NOT NULL DEFAULT 0         COMMENT 'Process allowance, e.g. 5.00 for 5%',
    gross_per_unit       DECIMAL(14,5)
                         GENERATED ALWAYS AS (consumption_per_unit * (1 + wastage_pct / 100)) STORED
                                                                      COMMENT 'Consumption including the wastage allowance',
    remarks              VARCHAR(255)          NULL,

    PRIMARY KEY (item_id),
    UNIQUE KEY uq_dci_line (request_id, material_id, colour_id, size_id),
    KEY idx_dci_request  (request_id),
    KEY idx_dci_material (material_id),

    CONSTRAINT fk_dci_request
        FOREIGN KEY (request_id)  REFERENCES design_consumption_requests (request_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_dci_material
        FOREIGN KEY (material_id) REFERENCES materials (material_id)                 ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_dci_colour
        FOREIGN KEY (colour_id)   REFERENCES colours (colour_id)                     ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_dci_size
        FOREIGN KEY (size_id)     REFERENCES sizes (size_id)                         ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_dci_uom
        FOREIGN KEY (uom_id)      REFERENCES units_of_measure (uom_id)               ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT chk_dci_consumption CHECK (consumption_per_unit > 0),
    CONSTRAINT chk_dci_wastage     CHECK (wastage_pct >= 0 AND wastage_pct < 100)
) ENGINE = InnoDB
  COMMENT = 'Per-garment material consumption lines on a Design sheet.';
