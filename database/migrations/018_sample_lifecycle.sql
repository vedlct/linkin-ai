-- =============================================================================
--  Linkin AI ERP  ·  Migration 018  ·  Sample Lifecycle
-- -----------------------------------------------------------------------------
--  CLIENT ANSWERS THIS MIGRATION IMPLEMENTS
--
--    Q4  "Prebook thakbe"       → Pre-booking is retained (see note below).
--    Q5  "Unlimited"            → No cap on sample rounds. A soft warning only.
--    Q6  "New round"            → An outright rejection still opens a new round.
--    Q7  "Akta full product hobe" → A sample is a complete garment, not a swatch
--                                 or a partial. Modelled with its own quantity
--                                 and size breakdown rather than as a card.
--    Q10 "Style a alada alada sample jabe" → Samples are raised per style,
--                                 separately; they are not shared between styles.
--
--  WHERE PRE-BOOKING SITS
--  Q4 confirmed pre-booking stays but did not say where it falls relative to the
--  new sample rounds. They answer different questions — pre-booking is a
--  quantity and capacity commitment, a sample round is a product approval — so
--  neither is modelled as a precondition of the other. Both hang off
--  (company, buyer, style) and the Bulk PO may reference either, both, or
--  neither. If the business does require a strict order, it becomes a rule in
--  the workflow table, not a schema change. Flagged for confirmation.
--
--  WHY SampleRound IS NOT A PurchaseOrder
--  Only Bestseller issues a document for a sample (internally "SMS"). Every
--  other buyer runs sample rounds with no paperwork at all. A nullable
--  sample_po_id carries both cases on one design, with no per-buyer flag.
--
--  Depends  : 016, 017
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  purchase_orders — SAMPLE or BULK
-- -----------------------------------------------------------------------------
ALTER TABLE purchase_orders
    ADD COLUMN order_type ENUM('SAMPLE','BULK') NOT NULL DEFAULT 'BULK'
        COMMENT 'SAMPLE only for buyers who issue a sample document (currently Bestseller / SMS)' AFTER status_id,
    ADD COLUMN approved_sample_round_id BIGINT UNSIGNED NULL
        COMMENT 'The sample round whose approval unlocked this bulk order' AFTER order_type,
    ADD KEY idx_po_order_type (company_id, order_type, status_id);


-- -----------------------------------------------------------------------------
--  sample_rounds
--  One row per submission of a sample to a buyer. round_number simply counts
--  up; there is no cap (Q5), and the warning threshold is a setting.
-- -----------------------------------------------------------------------------
CREATE TABLE sample_rounds (
    sample_round_id   BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED  NOT NULL,
    buyer_id          BIGINT UNSIGNED   NOT NULL,
    style_id          BIGINT UNSIGNED   NOT NULL                      COMMENT 'Samples are raised per style',
    season_id         SMALLINT UNSIGNED     NULL,
    round_number      SMALLINT UNSIGNED NOT NULL                      COMMENT 'Counts up from 1; unlimited',
    sample_name       VARCHAR(80)           NULL                      COMMENT 'Buyer-specific label — proto, fit, size set, PP … configured, not hardcoded',
    sample_po_id      BIGINT UNSIGNED       NULL                      COMMENT 'Only for buyers that issue a sample document; NULL for everyone else',

    -- Q7: a sample is a full garment, so it carries a real quantity
    sample_qty        DECIMAL(12,2)     NOT NULL DEFAULT 1,
    gauge_id          TINYINT UNSIGNED      NULL,

    requested_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    required_by_date  DATE                  NULL,
    submitted_date    DATE                  NULL                      COMMENT 'Date the sample went to the buyer',
    status            ENUM('Planned','In Development','Submitted','Approved','Rejected','Revision Requested','Cancelled')
                                        NOT NULL DEFAULT 'Planned',
    is_final          BOOLEAN           NOT NULL DEFAULT 0            COMMENT '1 on the round whose approval released the bulk order',
    previous_round_id BIGINT UNSIGNED       NULL                      COMMENT 'The round this one supersedes',
    remarks           VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (sample_round_id),
    UNIQUE KEY uq_sample_round (company_id, buyer_id, style_id, round_number),
    KEY idx_sample_style   (style_id, status),
    KEY idx_sample_buyer   (company_id, buyer_id, status),
    KEY idx_sample_status  (status, submitted_date),
    KEY idx_sample_po      (sample_po_id),

    CONSTRAINT fk_sample_company
        FOREIGN KEY (company_id)        REFERENCES companies (company_id)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sample_buyer
        FOREIGN KEY (buyer_id)          REFERENCES buyers (buyer_id)             ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sample_style
        FOREIGN KEY (style_id)          REFERENCES styles (style_id)             ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sample_season
        FOREIGN KEY (season_id)         REFERENCES seasons (season_id)           ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sample_gauge
        FOREIGN KEY (gauge_id)          REFERENCES gauges (gauge_id)             ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sample_po
        FOREIGN KEY (sample_po_id)      REFERENCES purchase_orders (po_id)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sample_previous
        FOREIGN KEY (previous_round_id) REFERENCES sample_rounds (sample_round_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sample_created_by
        FOREIGN KEY (created_by)        REFERENCES users (user_id)               ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_sample_round_no CHECK (round_number >= 1),
    CONSTRAINT chk_sample_qty      CHECK (sample_qty > 0)
) ENGINE = InnoDB
  COMMENT = 'Sample submissions to a buyer, one row per round. Rounds are unlimited.';

ALTER TABLE purchase_orders
    ADD CONSTRAINT fk_po_sample_round
        FOREIGN KEY (approved_sample_round_id) REFERENCES sample_rounds (sample_round_id)
        ON DELETE SET NULL ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  sample_round_items
--  Q7 — the sample is a full product, so the colour and size actually made are
--  recorded. Without this, a "size set" round could not be told from a single
--  fit sample.
-- -----------------------------------------------------------------------------
CREATE TABLE sample_round_items (
    item_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    sample_round_id   BIGINT UNSIGNED   NOT NULL,
    colour_id         BIGINT UNSIGNED       NULL,
    size_id           SMALLINT UNSIGNED     NULL,
    quantity          DECIMAL(12,2)     NOT NULL DEFAULT 1,
    remarks           VARCHAR(255)          NULL,

    PRIMARY KEY (item_id),
    UNIQUE KEY uq_sample_item (sample_round_id, colour_id, size_id),

    CONSTRAINT fk_sri_round
        FOREIGN KEY (sample_round_id) REFERENCES sample_rounds (sample_round_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sri_colour
        FOREIGN KEY (colour_id)       REFERENCES colours (colour_id)             ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sri_size
        FOREIGN KEY (size_id)         REFERENCES sizes (size_id)                 ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT chk_sri_qty CHECK (quantity > 0)
) ENGINE = InnoDB
  COMMENT = 'Colour and size actually produced for a sample round.';


-- -----------------------------------------------------------------------------
--  sample_approvals
--  The buyer's verdict. Append-only in practice: a changed mind is a new round,
--  not an edited decision.
-- -----------------------------------------------------------------------------
CREATE TABLE sample_approvals (
    approval_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    sample_round_id   BIGINT UNSIGNED   NOT NULL,
    decision          ENUM('Approved','Rejected','Revision Requested') NOT NULL,
    decision_date     DATE              NOT NULL,
    buyer_reference   VARCHAR(80)           NULL                      COMMENT 'Buyer comment reference, email subject or their own ref',
    remarks           VARCHAR(1000)         NULL                      COMMENT 'What the buyer asked to change',
    next_round_id     BIGINT UNSIGNED       NULL                      COMMENT 'Round opened as a result (reject also opens one)',
    recorded_by       BIGINT UNSIGNED       NULL,
    recorded_at       TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (approval_id),
    UNIQUE KEY uq_approval_round (sample_round_id),
    KEY idx_approval_decision (decision, decision_date),

    CONSTRAINT fk_sa_round
        FOREIGN KEY (sample_round_id) REFERENCES sample_rounds (sample_round_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sa_next
        FOREIGN KEY (next_round_id)   REFERENCES sample_rounds (sample_round_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sa_user
        FOREIGN KEY (recorded_by)     REFERENCES users (user_id)                 ON DELETE SET NULL ON UPDATE CASCADE,

    -- A rejection or a revision request must say why; an approval need not.
    CONSTRAINT chk_sa_reason
        CHECK (decision = 'Approved' OR remarks IS NOT NULL)
) ENGINE = InnoDB
  COMMENT = 'Buyer decision on a sample round.';


-- -----------------------------------------------------------------------------
--  Pre-booking keeps its place (Q4) and gains a link to the style's samples,
--  so a booking can be read alongside the approval progress of the product it
--  refers to — without either becoming a precondition of the other.
-- -----------------------------------------------------------------------------
ALTER TABLE pre_bookings
    ADD COLUMN sample_status ENUM('Not Started','In Progress','Approved','Rejected')
        NOT NULL DEFAULT 'Not Started'
        COMMENT 'Progress of the style''s sample rounds, for the booking dashboard' AFTER status,
    ADD COLUMN final_sample_round_id BIGINT UNSIGNED NULL AFTER sample_status,
    ADD KEY idx_prebooking_sample (final_sample_round_id),
    ADD CONSTRAINT fk_prebooking_sample
        FOREIGN KEY (final_sample_round_id) REFERENCES sample_rounds (sample_round_id)
        ON DELETE SET NULL ON UPDATE CASCADE;


INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('sample.round_warning_threshold', '5', 'integer', 'workflow',
     'Q5 — rounds are unlimited; warn once a style passes this many.'),
    ('sample.require_approval_before_bulk', 'true', 'boolean', 'workflow',
     'A bulk order may not be confirmed until a sample round is approved.'),
    ('prebooking.independent_of_sample', 'true', 'boolean', 'workflow',
     'Q4 — pre-booking and sample rounds run in parallel; neither gates the other. Confirm with client.');
