-- =============================================================================
--  Linkin AI ERP  ·  Migration 023  ·  Buyer Purchase Order Structure
-- -----------------------------------------------------------------------------
--  Q27 confirmed the seven studied formats as the launch set. Each of them
--  needs something the plain colour × size grid cannot hold:
--
--    JACK & JONES (Bestseller)   per-country distribution, box packing, per-size EAN
--    MGF Sourcing (Lane Bryant)  customer / ship-to / vendor / factory / bill-to
--                                on one order, prepack SKUs
--    Victoria's Secret / PINK    three external reference numbers on one order,
--                                per-line ship-to, three price components
--    Strauss Operations          simple line-per-size, comma decimals (handled by
--                                the template in migration 022)
--    Kariban                     style/colour/size grid, box/pack/bundle counts
--
--  These tables extend the order rather than replacing it: po_items still holds
--  the colour and size grid, and everything here hangs off it or off the header.
--
--  Depends  : 016, 022
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  po_external_references
--  Victoria's Secret sends three different numbers for one order. Modelled as
--  rows so a fourth costs nothing.
-- -----------------------------------------------------------------------------
CREATE TABLE po_external_references (
    ref_id            BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    ref_type          VARCHAR(40)       NOT NULL                      COMMENT 'CPO, VPO, customer PO, department, contract …',
    ref_value         VARCHAR(80)       NOT NULL,
    ref_label         VARCHAR(120)          NULL                      COMMENT 'The buyer''s own wording for this number',
    is_primary        BOOLEAN           NOT NULL DEFAULT 0,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (ref_id),
    UNIQUE KEY uq_poref (po_id, ref_type, ref_value),
    KEY idx_poref_value (ref_value),

    CONSTRAINT fk_poref_po
        FOREIGN KEY (po_id) REFERENCES purchase_orders (po_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Several external order numbers on one order (Victoria''s Secret / PINK).';


-- -----------------------------------------------------------------------------
--  parties + po_party_roles
--  On an MGF order the customer, the ship-to, the vendor, the factory and the
--  bill-to can all be different organisations. One party table with a role
--  bridge holds any combination without five sets of columns on the order.
-- -----------------------------------------------------------------------------
CREATE TABLE parties (
    party_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED      NULL                      COMMENT 'NULL = shared',
    party_code        VARCHAR(40)           NULL,
    party_name        VARCHAR(200)      NOT NULL,
    party_type        ENUM('customer','ship_to','bill_to','vendor','factory','agent','purchaser','other')
                                        NOT NULL DEFAULT 'other'      COMMENT 'Usual role; the actual role per order is on po_party_roles',
    buyer_id          BIGINT UNSIGNED       NULL                      COMMENT 'Set when the party belongs to a buyer group',
    contact_person    VARCHAR(120)          NULL,
    phone             VARCHAR(30)           NULL,
    email             VARCHAR(160)          NULL,
    address           VARCHAR(500)          NULL,
    country           VARCHAR(80)           NULL,
    country_code      VARCHAR(10)           NULL,
    tax_id            VARCHAR(60)           NULL,
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (party_id),
    UNIQUE KEY uq_party_code (company_id, party_code),
    KEY idx_party_buyer (buyer_id),
    KEY idx_party_name  (party_name),

    CONSTRAINT fk_party_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_party_buyer
        FOREIGN KEY (buyer_id)   REFERENCES buyers (buyer_id)      ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Organisations named on an order — customer, ship-to, vendor, factory, bill-to.';


CREATE TABLE po_party_roles (
    role_link_id      BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    party_id          BIGINT UNSIGNED   NOT NULL,
    role_type         ENUM('customer','ship_to','bill_to','vendor','factory','agent','purchaser')
                                        NOT NULL,
    po_item_id        BIGINT UNSIGNED       NULL                      COMMENT 'Set for a line-level override (Victoria''s Secret ships per line)',
    distribution_id   BIGINT UNSIGNED       NULL                      COMMENT 'Set when the role applies to one country split',
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (role_link_id),
    UNIQUE KEY uq_ppr (po_id, party_id, role_type, po_item_id),
    KEY idx_ppr_po    (po_id, role_type),
    KEY idx_ppr_party (party_id),

    CONSTRAINT fk_ppr_po
        FOREIGN KEY (po_id)      REFERENCES purchase_orders (po_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_ppr_party
        FOREIGN KEY (party_id)   REFERENCES parties (party_id)      ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_ppr_item
        FOREIGN KEY (po_item_id) REFERENCES po_items (po_item_id)   ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Which party plays which role on an order, header or line level.';


-- -----------------------------------------------------------------------------
--  po_distributions
--  Bestseller splits one order across countries and assortments. Each split
--  carries its own transport mode and cargo closing date.
-- -----------------------------------------------------------------------------
CREATE TABLE po_distributions (
    distribution_id   BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    country_code      VARCHAR(10)           NULL,
    country_name      VARCHAR(80)           NULL,
    assortment_code   VARCHAR(60)           NULL,
    colourway         VARCHAR(80)           NULL,
    colour_id         BIGINT UNSIGNED       NULL,
    ship_to_party_id  BIGINT UNSIGNED       NULL,

    distribution_qty  DECIMAL(14,2)     NOT NULL DEFAULT 0,
    port_of_loading   VARCHAR(120)          NULL,
    transport_mode    ENUM('Sea','Air','Road','Courier','Rail') NULL,
    cargo_closing_date DATE                 NULL,
    cancel_date       DATE                  NULL,
    delivery_date     DATE                  NULL,
    remarks           VARCHAR(255)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (distribution_id),
    KEY idx_pod_po      (po_id),
    KEY idx_pod_country (country_code),

    CONSTRAINT fk_pod_po
        FOREIGN KEY (po_id)            REFERENCES purchase_orders (po_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pod_colour
        FOREIGN KEY (colour_id)        REFERENCES colours (colour_id)     ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pod_party
        FOREIGN KEY (ship_to_party_id) REFERENCES parties (party_id)      ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_pod_qty CHECK (distribution_qty >= 0)
) ENGINE = InnoDB
  COMMENT = 'Per-country / assortment / colourway split of an order (JACK & JONES).';

ALTER TABLE po_party_roles
    ADD CONSTRAINT fk_ppr_distribution
        FOREIGN KEY (distribution_id) REFERENCES po_distributions (distribution_id)
        ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE po_items
    ADD COLUMN distribution_id BIGINT UNSIGNED NULL
        COMMENT 'The country / assortment split this line belongs to' AFTER po_id,
    ADD KEY idx_po_items_distribution (distribution_id),
    ADD CONSTRAINT fk_po_items_distribution
        FOREIGN KEY (distribution_id) REFERENCES po_distributions (distribution_id)
        ON DELETE SET NULL ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  line_codes
--  One order line can carry an EAN, a buyer SKU, a prepack code and a customs
--  code at once. Rows rather than columns, so a new code type is data.
-- -----------------------------------------------------------------------------
CREATE TABLE line_codes (
    code_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_item_id        BIGINT UNSIGNED   NOT NULL,
    code_type         VARCHAR(30)       NOT NULL                      COMMENT 'EAN, UPC, SKU, PREPACK, HS, ARTICLE …',
    code_value        VARCHAR(80)       NOT NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (code_id),
    UNIQUE KEY uq_line_code (po_item_id, code_type),
    KEY idx_line_code_value (code_type, code_value),

    CONSTRAINT fk_lc_item
        FOREIGN KEY (po_item_id) REFERENCES po_items (po_item_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Buyer-specific codes on an order line — EAN, SKU, prepack.';


-- -----------------------------------------------------------------------------
--  po_packing
--  Box-level packing. Bestseller verifies shipments against it, and Kariban
--  sends box / pack / bundle counts on the order itself.
-- -----------------------------------------------------------------------------
CREATE TABLE po_packing (
    packing_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id             BIGINT UNSIGNED   NOT NULL,
    distribution_id   BIGINT UNSIGNED       NULL,
    po_item_id        BIGINT UNSIGNED       NULL,

    box_no            VARCHAR(40)           NULL,
    carton_no         VARCHAR(40)           NULL,
    pack_type         ENUM('solid','assorted','prepack','bundle') NOT NULL DEFAULT 'solid',
    colour_id         BIGINT UNSIGNED       NULL,
    size_id           SMALLINT UNSIGNED     NULL,
    ean_code          VARCHAR(40)           NULL,

    qty_per_box       DECIMAL(12,2)         NULL,
    box_count         INT UNSIGNED          NULL,
    total_qty         DECIMAL(14,2)
                      GENERATED ALWAYS AS (COALESCE(qty_per_box, 0) * COALESCE(box_count, 0)) STORED,
    packs_per_bundle  INT UNSIGNED          NULL,
    net_weight_kg     DECIMAL(12,3)         NULL,
    gross_weight_kg   DECIMAL(12,3)         NULL,
    carton_dimensions VARCHAR(60)           NULL                      COMMENT 'L x W x H',
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (packing_id),
    KEY idx_pack_po           (po_id),
    KEY idx_pack_distribution (distribution_id),
    KEY idx_pack_item         (po_item_id),
    KEY idx_pack_ean          (ean_code),

    CONSTRAINT fk_pack_po
        FOREIGN KEY (po_id)           REFERENCES purchase_orders (po_id)         ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pack_distribution
        FOREIGN KEY (distribution_id) REFERENCES po_distributions (distribution_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_pack_item
        FOREIGN KEY (po_item_id)      REFERENCES po_items (po_item_id)           ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pack_colour
        FOREIGN KEY (colour_id)       REFERENCES colours (colour_id)             ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pack_size
        FOREIGN KEY (size_id)         REFERENCES sizes (size_id)                 ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_pack_qty CHECK (qty_per_box IS NULL OR qty_per_box > 0)
) ENGINE = InnoDB
  COMMENT = 'Box-level packing detail for shipment verification.';


-- -----------------------------------------------------------------------------
--  po_item_prices
--  Victoria's Secret sends three price components on one line — FOB, markup and
--  a landed figure. Held as rows so the components stay visible instead of
--  being collapsed into a single number nobody can take apart later.
-- -----------------------------------------------------------------------------
CREATE TABLE po_item_prices (
    price_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_item_id        BIGINT UNSIGNED   NOT NULL,
    price_type        VARCHAR(40)       NOT NULL                      COMMENT 'FOB, markup, landed, commission, freight …',
    amount            DECIMAL(14,4)     NOT NULL,
    currency_code     CHAR(3)               NULL,
    is_total          BOOLEAN           NOT NULL DEFAULT 0            COMMENT '1 on the component that is the agreed unit price',
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (price_id),
    UNIQUE KEY uq_item_price (po_item_id, price_type),

    CONSTRAINT fk_pip_item
        FOREIGN KEY (po_item_id)    REFERENCES po_items (po_item_id)      ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pip_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Price components on an order line (Victoria''s Secret sends three).';
