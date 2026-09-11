-- =============================================================================
--  Linkin AI ERP  ·  Migration 009  ·  Shipping
-- -----------------------------------------------------------------------------
--  Closes the loop the purchase order opened. A shipment may cover several
--  orders and an order may ship in several consignments, so the relationship is
--  many-to-many through shipment_items — the reason purchase_orders.shipped_qty
--  is a maintained roll-up rather than a column somebody types into.
--
--  Depends  : 003_purchase_orders.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  shipments
-- -----------------------------------------------------------------------------
CREATE TABLE shipments (
    shipment_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    shipment_no       VARCHAR(40)       NOT NULL,
    buyer_id          BIGINT UNSIGNED   NOT NULL,
    shipment_mode     ENUM('Sea','Air','Road','Courier') NOT NULL DEFAULT 'Sea',
    invoice_no        VARCHAR(60)           NULL,
    bl_awb_no         VARCHAR(60)           NULL                      COMMENT 'Bill of lading or air waybill number',
    container_no      VARCHAR(60)           NULL,
    port_of_loading   VARCHAR(120)          NULL,
    port_of_discharge VARCHAR(120)          NULL,
    planned_ship_date DATE                  NULL,
    actual_ship_date  DATE                  NULL,
    delay_days        SMALLINT
                      GENERATED ALWAYS AS (
                          CASE WHEN actual_ship_date IS NULL OR planned_ship_date IS NULL
                               THEN NULL
                               ELSE DATEDIFF(actual_ship_date, planned_ship_date) END
                      ) STORED                                        COMMENT 'Negative = early, positive = late',
    eta_destination   DATE                  NULL,
    total_qty         DECIMAL(16,2)     NOT NULL DEFAULT 0            COMMENT 'Roll-up of shipment_items, maintained by trigger',
    total_cartons     INT UNSIGNED          NULL,
    gross_weight_kg   DECIMAL(12,3)         NULL,
    currency_code     CHAR(3)               NULL,
    invoice_value     DECIMAL(16,2)         NULL,
    status            ENUM('Planned','Ready','Shipped','In Transit','Delivered','Cancelled')
                                        NOT NULL DEFAULT 'Planned',
    remarks           VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (shipment_id),
    UNIQUE KEY uq_shipment_no (shipment_no),
    KEY idx_shipment_buyer  (buyer_id, status),
    KEY idx_shipment_status (status),
    KEY idx_shipment_dates  (planned_ship_date, actual_ship_date),

    CONSTRAINT fk_shipment_buyer
        FOREIGN KEY (buyer_id)      REFERENCES buyers (buyer_id)          ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_shipment_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_shipment_user
        FOREIGN KEY (created_by)    REFERENCES users (user_id)            ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_shipment_qty CHECK (total_qty >= 0)
) ENGINE = InnoDB
  COMMENT = 'Outbound consignments to a buyer.';


-- -----------------------------------------------------------------------------
--  shipment_items
--  The many-to-many bridge between a shipment and the orders it carries.
-- -----------------------------------------------------------------------------
CREATE TABLE shipment_items (
    shipment_item_id  BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    shipment_id       BIGINT UNSIGNED   NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    po_item_id        BIGINT UNSIGNED       NULL                      COMMENT 'Set when shipping a specific colour/size line',
    shipped_qty       DECIMAL(14,2)     NOT NULL,
    carton_count      INT UNSIGNED          NULL,
    remarks           VARCHAR(255)          NULL,

    PRIMARY KEY (shipment_item_id),
    KEY idx_shipment_items_shipment (shipment_id),
    KEY idx_shipment_items_po       (po_id),

    CONSTRAINT fk_shipment_items_shipment
        FOREIGN KEY (shipment_id) REFERENCES shipments (shipment_id)     ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_shipment_items_po
        FOREIGN KEY (po_id)       REFERENCES purchase_orders (po_id)     ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_shipment_items_po_item
        FOREIGN KEY (po_item_id)  REFERENCES po_items (po_item_id)       ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_shipment_items_qty CHECK (shipped_qty > 0)
) ENGINE = InnoDB
  COMMENT = 'Which orders, and how much of each, travel in a shipment.';
