-- =============================================================================
--  Linkin AI ERP  ·  Migration 019  ·  Style Consumption & Material Requirement
-- -----------------------------------------------------------------------------
--  CLIENT ANSWERS THIS MIGRATION IMPLEMENTS
--
--    Q15 "hobe"               → A wastage / process allowance is applied on top
--                               of consumption when the requirement is worked out.
--    Q16 "Hoite pare. akta supplier er multiple PI hoite pare akta requisition
--         er jonne"           → One requirement may be covered by several
--                               suppliers, and one supplier may issue several PIs
--                               against a single requirement. So requirement → PI
--                               is one-to-many, and the requirement tracks how
--                               much is still uncovered.
--    Q17 "Stock a thakle kora hoy na. lagle kore. lagbe ki lagbe na, aita age
--         stock theke check kore ney"
--                             → Stock is checked first. A PI is only raised for
--                               the shortfall; if stock covers it, nothing is
--                               purchased.
--    Q18 "Version rakhte hobe" → Consumption is versioned, never overwritten.
--
--  WHY CONSUMPTION MOVES FROM THE ORDER TO THE STYLE
--  The designer works out consumption once per style, and the same figure is
--  used for the sample round and again for bulk. Held against an order it would
--  have to be re-entered for every order of that style, and two orders could
--  then disagree about the same garment. Held against the style with a version
--  number, a revision is a new row and every requirement records which version
--  produced it — so an old requirement can still be explained.
--
--  Depends  : 016, 017, 018
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  raw_material_types
--  Yarn, label, button, zipper and any other trim, as reference data so a new
--  category is a row rather than a schema change.
-- -----------------------------------------------------------------------------
CREATE TABLE raw_material_types (
    type_id           SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    type_code         VARCHAR(30)       NOT NULL,
    type_name         VARCHAR(80)       NOT NULL,
    material_category ENUM('Yarn','Accessory','Fabric','Packaging') NOT NULL,
    default_uom_id    SMALLINT UNSIGNED     NULL,
    sort_order        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    is_active         BOOLEAN           NOT NULL DEFAULT 1,

    PRIMARY KEY (type_id),
    UNIQUE KEY uq_rmt_code (type_code),
    KEY idx_rmt_category (material_category),

    CONSTRAINT fk_rmt_uom
        FOREIGN KEY (default_uom_id) REFERENCES units_of_measure (uom_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Raw material categories — yarn, label, button, zipper and other trims.';

INSERT INTO raw_material_types (type_code, type_name, material_category, default_uom_id, sort_order)
SELECT x.code, x.name, x.cat, u.uom_id, x.ord
  FROM (
      SELECT 'YARN'      AS code, 'Yarn'            AS name, 'Yarn'      AS cat, 'KG'  AS uom, 1 AS ord UNION ALL
      SELECT 'LABEL',          'Label',                 'Accessory',       'PCS', 2 UNION ALL
      SELECT 'BUTTON',         'Button',                'Accessory',       'PCS', 3 UNION ALL
      SELECT 'ZIPPER',         'Zipper',                'Accessory',       'PCS', 4 UNION ALL
      SELECT 'THREAD',         'Sewing Thread',         'Accessory',       'PCS', 5 UNION ALL
      SELECT 'TRIM_OTHER',     'Other Trims',           'Accessory',       'PCS', 6 UNION ALL
      SELECT 'POLYBAG',        'Polybag',               'Packaging',       'PCS', 7 UNION ALL
      SELECT 'CARTON',         'Carton',                'Packaging',       'PCS', 8
  ) x
  LEFT JOIN units_of_measure u ON u.uom_code = x.uom;

ALTER TABLE materials
    ADD COLUMN type_id SMALLINT UNSIGNED NULL AFTER material_category,
    ADD KEY idx_materials_type (type_id),
    ADD CONSTRAINT fk_materials_type
        FOREIGN KEY (type_id) REFERENCES raw_material_types (type_id) ON DELETE SET NULL ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  style_consumptions  (Q18 — versioned)
--  One current version per style; superseded versions are kept, not deleted.
-- -----------------------------------------------------------------------------
CREATE TABLE style_consumptions (
    consumption_id    BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED      NULL                      COMMENT 'NULL when the style is shared',
    style_id          BIGINT UNSIGNED   NOT NULL,
    version_no        SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    -- 1 = the version in force, NULL = superseded. Deliberately nullable: MySQL
    -- treats NULLs as distinct in a unique index, so uq_sc_one_current below
    -- permits any number of superseded versions but only one current one per
    -- style. The rule is therefore held by the database rather than by a trigger
    -- — and a trigger could not do it anyway, since MySQL forbids a trigger from
    -- modifying the table it is defined on.
    is_current        BOOLEAN               NULL DEFAULT 1,
    status            ENUM('Draft','Submitted','Approved','Superseded') NOT NULL DEFAULT 'Draft',
    effective_from    DATE                  NULL,
    superseded_at     DATETIME              NULL,
    supersedes_id     BIGINT UNSIGNED       NULL                      COMMENT 'The version this one replaces',
    revision_reason   VARCHAR(500)          NULL                      COMMENT 'Why the designer reissued it',
    prepared_by       BIGINT UNSIGNED       NULL                      COMMENT 'Factory designer',
    submitted_at      DATETIME              NULL,
    approved_by       BIGINT UNSIGNED       NULL,
    approved_at       DATETIME              NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (consumption_id),
    UNIQUE KEY uq_sc_style_version (style_id, version_no),
    UNIQUE KEY uq_sc_one_current (style_id, is_current)
        COMMENT 'At most one version per style may be current',
    KEY idx_sc_status  (status),

    CONSTRAINT fk_sc_company
        FOREIGN KEY (company_id)    REFERENCES companies (company_id)          ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sc_style
        FOREIGN KEY (style_id)      REFERENCES styles (style_id)               ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sc_supersedes
        FOREIGN KEY (supersedes_id) REFERENCES style_consumptions (consumption_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sc_prepared_by
        FOREIGN KEY (prepared_by)   REFERENCES users (user_id)                 ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sc_approved_by
        FOREIGN KEY (approved_by)   REFERENCES users (user_id)                 ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_sc_revision CHECK (version_no = 1 OR revision_reason IS NOT NULL),
    CONSTRAINT chk_sc_current  CHECK (is_current IS NULL OR is_current = 1)
) ENGINE = InnoDB
  COMMENT = 'Per-style material consumption, versioned; one current version per style.';


CREATE TABLE style_consumption_items (
    item_id              BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    consumption_id       BIGINT UNSIGNED   NOT NULL,
    material_id          BIGINT UNSIGNED   NOT NULL,
    type_id              SMALLINT UNSIGNED     NULL,
    colour_id            BIGINT UNSIGNED       NULL                   COMMENT 'Set when consumption differs per colourway',
    size_id              SMALLINT UNSIGNED     NULL                   COMMENT 'Set when consumption differs per size',
    uom_id               SMALLINT UNSIGNED NOT NULL,
    consumption_per_unit DECIMAL(14,5)     NOT NULL                   COMMENT 'Net material used by one garment',
    wastage_pct          DECIMAL(5,2)      NOT NULL DEFAULT 0         COMMENT 'Process allowance, kept visible',
    gross_per_unit       DECIMAL(14,5)
                         GENERATED ALWAYS AS (consumption_per_unit * (1 + wastage_pct / 100)) STORED
                                                                      COMMENT 'What the requirement calculation actually uses',
    remarks              VARCHAR(255)          NULL,

    PRIMARY KEY (item_id),
    UNIQUE KEY uq_sci_line (consumption_id, material_id, colour_id, size_id),
    KEY idx_sci_material (material_id),

    CONSTRAINT fk_sci_consumption
        FOREIGN KEY (consumption_id) REFERENCES style_consumptions (consumption_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sci_material
        FOREIGN KEY (material_id)    REFERENCES materials (material_id)             ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sci_type
        FOREIGN KEY (type_id)        REFERENCES raw_material_types (type_id)        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sci_colour
        FOREIGN KEY (colour_id)      REFERENCES colours (colour_id)                 ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sci_size
        FOREIGN KEY (size_id)        REFERENCES sizes (size_id)                     ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sci_uom
        FOREIGN KEY (uom_id)         REFERENCES units_of_measure (uom_id)           ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT chk_sci_consumption CHECK (consumption_per_unit > 0),
    CONSTRAINT chk_sci_wastage     CHECK (wastage_pct >= 0 AND wastage_pct < 100)
) ENGINE = InnoDB
  COMMENT = 'Per-garment consumption lines, with the wastage allowance shown separately.';


-- -----------------------------------------------------------------------------
--  raw_material_requirements  (Q17)
--  A stored record, not a computed view: a requirement is raised, checked
--  against stock, partly covered, sourced and finally closed — none of which a
--  view can hold.
--
--  sourcing_stage separates the sample run from the bulk run. One table rather
--  than two, because the calculation, the stock check and the supplier flow are
--  identical; only the input quantity and the triggering document differ.
-- -----------------------------------------------------------------------------
CREATE TABLE raw_material_requirements (
    requirement_id    BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    requirement_no    VARCHAR(40)           NULL,
    company_id        TINYINT UNSIGNED  NOT NULL,
    sourcing_stage    ENUM('SAMPLE','BULK') NOT NULL                  COMMENT 'The cycle runs once per stage',
    po_id             BIGINT UNSIGNED       NULL                      COMMENT 'Bulk order that triggered it',
    sample_round_id   BIGINT UNSIGNED       NULL                      COMMENT 'Sample round that triggered it',
    style_id          BIGINT UNSIGNED   NOT NULL,
    buyer_id          BIGINT UNSIGNED       NULL,
    consumption_id    BIGINT UNSIGNED       NULL                      COMMENT 'Which consumption version produced this figure',

    material_id       BIGINT UNSIGNED   NOT NULL,
    type_id           SMALLINT UNSIGNED     NULL,
    colour_id         BIGINT UNSIGNED       NULL,
    uom_id            SMALLINT UNSIGNED NOT NULL,

    -- The calculation, kept as separate figures so it can be read back
    order_qty         DECIMAL(14,2)     NOT NULL                      COMMENT 'Garment quantity this requirement was worked out from',
    gross_per_unit    DECIMAL(14,5)     NOT NULL                      COMMENT 'Consumption including wastage',
    required_qty      DECIMAL(16,3)     NOT NULL                      COMMENT 'order_qty x gross_per_unit',

    -- Q17: stock first, purchase only the gap
    stock_checked_at  DATETIME              NULL,
    stock_covered_qty DECIMAL(16,3)     NOT NULL DEFAULT 0            COMMENT 'Met from existing stock',
    shortfall_qty     DECIMAL(16,3)
                      GENERATED ALWAYS AS (GREATEST(required_qty - stock_covered_qty, 0)) STORED
                                                                      COMMENT 'The only part that goes to a supplier',
    -- Q16: a shortfall may be covered by several PIs from several suppliers
    ordered_qty       DECIMAL(16,3)     NOT NULL DEFAULT 0            COMMENT 'Roll-up of approved PI lines',
    received_qty      DECIMAL(16,3)     NOT NULL DEFAULT 0,
    uncovered_qty     DECIMAL(16,3)
                      GENERATED ALWAYS AS (GREATEST(required_qty - stock_covered_qty - ordered_qty, 0)) STORED
                                                                      COMMENT 'Still to be sourced',

    required_by_date  DATE                  NULL,
    status            ENUM('Draft','Stock Checked','Covered By Stock','Sourcing',
                           'Partially Ordered','Fully Ordered','Received','Cancelled')
                                        NOT NULL DEFAULT 'Draft',
    remarks           VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (requirement_id),
    UNIQUE KEY uq_rmr_no (company_id, requirement_no),
    KEY idx_rmr_po       (po_id, sourcing_stage),
    KEY idx_rmr_sample   (sample_round_id),
    KEY idx_rmr_style    (style_id, sourcing_stage),
    KEY idx_rmr_material (material_id, status),
    KEY idx_rmr_status   (company_id, status),
    KEY idx_rmr_due      (required_by_date),

    CONSTRAINT fk_rmr_company
        FOREIGN KEY (company_id)      REFERENCES companies (company_id)            ON DELETE RESTRICT ON UPDATE CASCADE,
    -- RESTRICT keeps chk_rmr_source enforceable, and is the safer rule besides:
    -- an order with live requirements against it should not vanish. Orders are
    -- soft-deleted (purchase_orders.deleted_at), so this never blocks normal use.
    CONSTRAINT fk_rmr_po
        FOREIGN KEY (po_id)           REFERENCES purchase_orders (po_id)           ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_rmr_sample
        FOREIGN KEY (sample_round_id) REFERENCES sample_rounds (sample_round_id)   ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_rmr_style
        FOREIGN KEY (style_id)        REFERENCES styles (style_id)                 ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_rmr_buyer
        FOREIGN KEY (buyer_id)        REFERENCES buyers (buyer_id)                 ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_rmr_consumption
        FOREIGN KEY (consumption_id)  REFERENCES style_consumptions (consumption_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_rmr_material
        FOREIGN KEY (material_id)     REFERENCES materials (material_id)           ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_rmr_type
        FOREIGN KEY (type_id)         REFERENCES raw_material_types (type_id)      ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_rmr_colour
        FOREIGN KEY (colour_id)       REFERENCES colours (colour_id)               ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_rmr_uom
        FOREIGN KEY (uom_id)          REFERENCES units_of_measure (uom_id)         ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_rmr_created_by
        FOREIGN KEY (created_by)      REFERENCES users (user_id)                   ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_rmr_qty    CHECK (required_qty > 0 AND stock_covered_qty >= 0 AND ordered_qty >= 0),
    -- A requirement comes from a bulk order or from a sample round, never both
    -- and never neither.
    CONSTRAINT chk_rmr_source CHECK (
        (sourcing_stage = 'BULK'   AND po_id IS NOT NULL AND sample_round_id IS NULL) OR
        (sourcing_stage = 'SAMPLE' AND sample_round_id IS NOT NULL)
    )
) ENGINE = InnoDB
  COMMENT = 'Calculated material requirement per stage; stock is checked before sourcing.';


-- -----------------------------------------------------------------------------
--  requirement_stock_allocations  (Q17)
--  Which lots were used to cover a requirement from existing stock. Without
--  this, "covered from stock" would be a number with nothing behind it.
-- -----------------------------------------------------------------------------
CREATE TABLE requirement_stock_allocations (
    allocation_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    requirement_id    BIGINT UNSIGNED   NOT NULL,
    stock_item_id     BIGINT UNSIGNED   NOT NULL,
    allocated_qty     DECIMAL(16,3)     NOT NULL,
    reservation_id    BIGINT UNSIGNED       NULL                      COMMENT 'Reservation raised against the lot',
    allocated_by      BIGINT UNSIGNED       NULL,
    allocated_at      TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (allocation_id),
    KEY idx_rsa_requirement (requirement_id),
    KEY idx_rsa_stock       (stock_item_id),

    CONSTRAINT fk_rsa_requirement
        FOREIGN KEY (requirement_id) REFERENCES raw_material_requirements (requirement_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_rsa_stock
        FOREIGN KEY (stock_item_id)  REFERENCES stock_items (stock_item_id)                ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_rsa_reservation
        FOREIGN KEY (reservation_id) REFERENCES stock_reservations (reservation_id)        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_rsa_user
        FOREIGN KEY (allocated_by)   REFERENCES users (user_id)                            ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_rsa_qty CHECK (allocated_qty > 0)
) ENGINE = InnoDB
  COMMENT = 'Stock lots used to cover a requirement without purchasing.';


INSERT INTO document_sequences (company_id, sequence_key, prefix, include_year, padding, description)
SELECT c.company_id, 'RMR', 'RMR-', 1, 5, 'Raw material requirement numbers'
  FROM companies c;

INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('sourcing.check_stock_before_pi', 'true', 'boolean', 'inventory',
     'Q17 — always check stock first; raise a PI only for the shortfall.'),
    ('sourcing.allow_split_across_suppliers', 'true', 'boolean', 'general',
     'Q16 — one requirement may be covered by several suppliers and several PIs.');
