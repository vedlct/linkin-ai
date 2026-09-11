-- =============================================================================
--  Linkin AI ERP  ·  Migration 002  ·  Master & Reference Data
-- -----------------------------------------------------------------------------
--  The shared business vocabulary every module refers to: buyers, styles,
--  suppliers and their contacts, materials, units of measure, colours, sizes,
--  seasons, gauges, currencies and production units.
--
--  Every free-text field that the frontend prototype repeated on each purchase
--  order (buyer, style, supplier, colour, gauge, quality) is normalised here so
--  a rename happens in one place and reports group reliably.
--
--  Depends  : 001_identity_access.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  currencies
-- -----------------------------------------------------------------------------
CREATE TABLE currencies (
    currency_code     CHAR(3)           NOT NULL                      COMMENT 'ISO 4217, e.g. USD, EUR, BDT',
    currency_name     VARCHAR(60)       NOT NULL,
    symbol            VARCHAR(6)            NULL,
    is_base_currency  BOOLEAN           NOT NULL DEFAULT 0            COMMENT 'Exactly one row should carry 1',

    PRIMARY KEY (currency_code)
) ENGINE = InnoDB
  COMMENT = 'Currencies used for supplier pricing and order value.';


-- -----------------------------------------------------------------------------
--  units_of_measure
--  Referenced by materials, consumption and stock so that quantities are never
--  compared across incompatible units by accident.
-- -----------------------------------------------------------------------------
CREATE TABLE units_of_measure (
    uom_id            SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    uom_code          VARCHAR(12)       NOT NULL                      COMMENT 'KG, LBS, PCS, DZN, CONE, MTR',
    uom_name          VARCHAR(50)       NOT NULL,
    uom_family        ENUM('weight','length','count','volume')
                                        NOT NULL                      COMMENT 'Only units in the same family may be converted',
    factor_to_base    DECIMAL(18,8)     NOT NULL DEFAULT 1.0          COMMENT 'Multiplier to the family base unit (KG / MTR / PCS)',

    PRIMARY KEY (uom_id),
    UNIQUE KEY uq_uom_code (uom_code),
    CONSTRAINT chk_uom_factor CHECK (factor_to_base > 0)
) ENGINE = InnoDB
  COMMENT = 'Units of measure with conversion factors.';


-- -----------------------------------------------------------------------------
--  seasons
--  Garment ordering is season-driven; management reports slice by season as
--  well as by calendar month.
-- -----------------------------------------------------------------------------
CREATE TABLE seasons (
    season_id         SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    season_code       VARCHAR(20)       NOT NULL                      COMMENT 'e.g. SS26, AW26',
    season_name       VARCHAR(80)       NOT NULL,
    start_date        DATE                  NULL,
    end_date          DATE                  NULL,

    PRIMARY KEY (season_id),
    UNIQUE KEY uq_seasons_code (season_code),
    CONSTRAINT chk_seasons_dates CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
) ENGINE = InnoDB
  COMMENT = 'Selling seasons used to group orders in management reports.';


-- -----------------------------------------------------------------------------
--  production_units
--  Internal factories / units (BWSL, DISL) whose output the management
--  production summary compares.
-- -----------------------------------------------------------------------------
CREATE TABLE production_units (
    unit_id           TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    unit_code         VARCHAR(20)       NOT NULL                      COMMENT 'BWSL, DISL',
    unit_name         VARCHAR(120)      NOT NULL,
    address           VARCHAR(255)          NULL,
    is_active         BOOLEAN           NOT NULL DEFAULT 1,

    PRIMARY KEY (unit_id),
    UNIQUE KEY uq_units_code (unit_code)
) ENGINE = InnoDB
  COMMENT = 'Internal production units / factories.';


-- -----------------------------------------------------------------------------
--  gauges
--  Knitting machine gauge (GG). Stored as master data because pre-booking,
--  planning and capacity reporting all group by it.
-- -----------------------------------------------------------------------------
CREATE TABLE gauges (
    gauge_id          TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    gauge_code        VARCHAR(20)       NOT NULL                      COMMENT 'e.g. 3GG, 5GG, 7GG, 12GG',
    description       VARCHAR(120)          NULL,
    sort_order        SMALLINT UNSIGNED NOT NULL DEFAULT 0,

    PRIMARY KEY (gauge_id),
    UNIQUE KEY uq_gauges_code (gauge_code)
) ENGINE = InnoDB
  COMMENT = 'Knitting machine gauges (GG).';


-- -----------------------------------------------------------------------------
--  colours
-- -----------------------------------------------------------------------------
CREATE TABLE colours (
    colour_id         BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    colour_code       VARCHAR(30)       NOT NULL,
    colour_name       VARCHAR(80)       NOT NULL,
    hex_value         CHAR(7)               NULL                      COMMENT 'Optional swatch preview colour, e.g. #1F3864',

    PRIMARY KEY (colour_id),
    UNIQUE KEY uq_colours_code (colour_code)
) ENGINE = InnoDB
  COMMENT = 'Colour master used by order lines, yarn and swatch cards.';


-- -----------------------------------------------------------------------------
--  size_scales / sizes
--  A buyer orders against a size scale (e.g. UK Ladies, EU Kids). Keeping the
--  scale separate lets the same size label exist in more than one system.
-- -----------------------------------------------------------------------------
CREATE TABLE size_scales (
    scale_id          SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    scale_code        VARCHAR(30)       NOT NULL,
    scale_name        VARCHAR(80)       NOT NULL,

    PRIMARY KEY (scale_id),
    UNIQUE KEY uq_scale_code (scale_code)
) ENGINE = InnoDB
  COMMENT = 'Named size systems, e.g. UK-LADIES, EU-KIDS.';

CREATE TABLE sizes (
    size_id           SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    scale_id          SMALLINT UNSIGNED NOT NULL,
    size_label        VARCHAR(20)       NOT NULL                      COMMENT 'XS, S, M, L, XL, 2XL …',
    sort_order        SMALLINT UNSIGNED NOT NULL DEFAULT 0            COMMENT 'Display order within the scale',

    PRIMARY KEY (size_id),
    UNIQUE KEY uq_sizes_scale_label (scale_id, size_label),

    CONSTRAINT fk_sizes_scale
        FOREIGN KEY (scale_id) REFERENCES size_scales (scale_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Individual sizes belonging to a size scale.';


-- -----------------------------------------------------------------------------
--  buyers
-- -----------------------------------------------------------------------------
CREATE TABLE buyers (
    buyer_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    buyer_code        VARCHAR(30)       NOT NULL,
    buyer_name        VARCHAR(150)      NOT NULL,
    country           VARCHAR(80)           NULL,
    default_currency  CHAR(3)               NULL,
    default_scale_id  SMALLINT UNSIGNED     NULL                      COMMENT 'Size scale this buyer normally orders against',
    payment_terms     VARCHAR(120)          NULL,
    status            ENUM('Active','Inactive') NOT NULL DEFAULT 'Active',
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at        DATETIME              NULL,

    PRIMARY KEY (buyer_id),
    UNIQUE KEY uq_buyers_code (buyer_code),
    KEY idx_buyers_status (status),
    KEY idx_buyers_name (buyer_name),

    CONSTRAINT fk_buyers_currency
        FOREIGN KEY (default_currency) REFERENCES currencies (currency_code) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_buyers_scale
        FOREIGN KEY (default_scale_id) REFERENCES size_scales (scale_id)     ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_buyers_created_by
        FOREIGN KEY (created_by)       REFERENCES users (user_id)            ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Buyers / brands that place purchase orders.';


-- -----------------------------------------------------------------------------
--  suppliers
-- -----------------------------------------------------------------------------
CREATE TABLE suppliers (
    supplier_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    supplier_code     VARCHAR(30)       NOT NULL,
    supplier_name     VARCHAR(150)      NOT NULL,
    supplier_type     ENUM('Yarn','Accessories','Both') NOT NULL,
    country           VARCHAR(80)           NULL,
    address           VARCHAR(255)          NULL,
    default_currency  CHAR(3)               NULL,
    lead_time_days    SMALLINT UNSIGNED     NULL                      COMMENT 'Typical order-to-delivery days, used to flag late orders',
    rating            DECIMAL(3,2)          NULL                      COMMENT 'Optional 0.00–5.00 performance score',
    notes             VARCHAR(500)          NULL,
    status            ENUM('Active','Inactive') NOT NULL DEFAULT 'Active',
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at        DATETIME              NULL,

    PRIMARY KEY (supplier_id),
    UNIQUE KEY uq_suppliers_code (supplier_code),
    KEY idx_suppliers_type   (supplier_type),
    KEY idx_suppliers_status (status),
    KEY idx_suppliers_name   (supplier_name),

    CONSTRAINT fk_suppliers_currency
        FOREIGN KEY (default_currency) REFERENCES currencies (currency_code) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_suppliers_created_by
        FOREIGN KEY (created_by)       REFERENCES users (user_id)            ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT chk_suppliers_rating CHECK (rating IS NULL OR (rating >= 0 AND rating <= 5))
) ENGINE = InnoDB
  COMMENT = 'Yarn and accessories vendors.';


-- -----------------------------------------------------------------------------
--  party_contacts
--  Buyers and suppliers each have several people. One polymorphic contact table
--  avoids duplicating the same five columns on both parents.
-- -----------------------------------------------------------------------------
CREATE TABLE party_contacts (
    contact_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    party_type        ENUM('buyer','supplier') NOT NULL,
    party_id          BIGINT UNSIGNED   NOT NULL                      COMMENT 'buyers.buyer_id or suppliers.supplier_id per party_type',
    contact_person    VARCHAR(120)      NOT NULL,
    designation       VARCHAR(80)           NULL,
    phone             VARCHAR(30)           NULL,
    email             VARCHAR(160)          NULL,
    is_primary        BOOLEAN           NOT NULL DEFAULT 0,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (contact_id),
    KEY idx_contacts_party (party_type, party_id)
) ENGINE = InnoDB
  COMMENT = 'Contact people for buyers and suppliers (polymorphic by party_type).';


-- -----------------------------------------------------------------------------
--  styles
--  A style is reusable across seasons and buyers; purchase orders reference it
--  rather than repeating the style name as free text.
-- -----------------------------------------------------------------------------
CREATE TABLE styles (
    style_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    style_no          VARCHAR(60)       NOT NULL,
    style_name        VARCHAR(150)      NOT NULL,
    buyer_id          BIGINT UNSIGNED       NULL,
    season_id         SMALLINT UNSIGNED     NULL,
    gauge_id          TINYINT UNSIGNED      NULL,
    quality           VARCHAR(120)          NULL                      COMMENT 'Fabric quality / composition description',
    description       VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (style_id),
    UNIQUE KEY uq_styles_no (style_no),
    KEY idx_styles_buyer  (buyer_id),
    KEY idx_styles_season (season_id),

    CONSTRAINT fk_styles_buyer
        FOREIGN KEY (buyer_id)   REFERENCES buyers (buyer_id)   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_styles_season
        FOREIGN KEY (season_id)  REFERENCES seasons (season_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_styles_gauge
        FOREIGN KEY (gauge_id)   REFERENCES gauges (gauge_id)   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_styles_created_by
        FOREIGN KEY (created_by) REFERENCES users (user_id)     ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Reusable garment styles.';


-- -----------------------------------------------------------------------------
--  materials
--  Yarn, accessories and fabric items. Every stock movement and consumption
--  line resolves to a material, so quantities are always comparable.
-- -----------------------------------------------------------------------------
CREATE TABLE materials (
    material_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    material_code     VARCHAR(40)       NOT NULL,
    material_name     VARCHAR(150)      NOT NULL,
    material_category ENUM('Yarn','Accessory','Fabric','Packaging') NOT NULL,
    composition       VARCHAR(150)          NULL                      COMMENT 'e.g. 100% Cotton, 50/50 Acrylic-Wool',
    count_or_spec     VARCHAR(60)           NULL                      COMMENT 'Yarn count (2/28 Nm) or accessory specification',
    colour_id         BIGINT UNSIGNED       NULL,
    uom_id            SMALLINT UNSIGNED NOT NULL,
    reorder_level     DECIMAL(14,3)         NULL                      COMMENT 'Stock level at which a low-stock warning is raised',
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (material_id),
    UNIQUE KEY uq_materials_code (material_code),
    KEY idx_materials_category (material_category),
    KEY idx_materials_colour   (colour_id),

    CONSTRAINT fk_materials_uom
        FOREIGN KEY (uom_id)    REFERENCES units_of_measure (uom_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_materials_colour
        FOREIGN KEY (colour_id) REFERENCES colours (colour_id)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT chk_materials_reorder CHECK (reorder_level IS NULL OR reorder_level >= 0)
) ENGINE = InnoDB
  COMMENT = 'Yarn, accessory, fabric and packaging item master.';
