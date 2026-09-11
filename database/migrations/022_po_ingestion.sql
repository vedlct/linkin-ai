-- =============================================================================
--  Linkin AI ERP  ·  Migration 022  ·  Purchase Order Ingestion Pipeline
-- -----------------------------------------------------------------------------
--  CLIENT ANSWERS THIS MIGRATION IMPLEMENTS
--
--    Q14 "First a lagbe"  → Automated ingestion of buyer Excel and PDF files is
--                           required in the first release, not a later phase.
--    Q27 "Agee lagbe"     → The seven studied formats are the launch set.
--    Q28 "Computer a"     → The PDFs are digitally generated, not scanned. No
--                           optical character recognition is needed, so parsing
--                           is deterministic and its accuracy risk is low.
--    Q29 "Amder"          → We maintain the template mappings after go-live, so
--                           a mapping must be editable data with a version
--                           history — not code that needs a release to change.
--
--  HOW THE PIPELINE WORKS
--    1. A buyer file arrives and is stored whole in source_files.
--    2. The file is matched to a buyer_templates row, which holds the field
--       mapping as JSON — which column or PDF region feeds which of our fields.
--    3. Rows are extracted into po_staging / po_staging_lines, untouched.
--    4. Buyer status wording is translated through buyer_status_maps.
--    5. A merchandiser reviews the staged rows and confirms. Only then is a live
--       purchase order written.
--
--  Nothing reaches purchase_orders without a person confirming it. A parse is a
--  proposal, not a fact.
--
--  Depends  : 016, 017
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  buyer_templates  (Q29 — editable, versioned, maintained by us)
-- -----------------------------------------------------------------------------
CREATE TABLE buyer_templates (
    template_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    buyer_id          BIGINT UNSIGNED   NOT NULL,
    company_id        TINYINT UNSIGNED      NULL                      COMMENT 'NULL = usable by both companies',
    template_code     VARCHAR(40)       NOT NULL                      COMMENT 'e.g. BESTSELLER_MAIN, VS_PINK_PO',
    template_name     VARCHAR(150)      NOT NULL,
    file_format       ENUM('excel','csv','pdf') NOT NULL,
    order_type        ENUM('SAMPLE','BULK','BOTH') NOT NULL DEFAULT 'BULK',
    version_no        SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    is_current        BOOLEAN           NOT NULL DEFAULT 1,

    -- Layout hints
    header_row        SMALLINT UNSIGNED     NULL                      COMMENT 'Excel row holding column names',
    data_start_row    SMALLINT UNSIGNED     NULL,
    sheet_name        VARCHAR(80)           NULL,

    -- Locale handling — Strauss writes 10,5 for ten point five
    decimal_separator CHAR(1)           NOT NULL DEFAULT '.',
    thousand_separator CHAR(1)              NULL,
    date_format       VARCHAR(30)       NOT NULL DEFAULT 'Y-m-d',
    language_code     VARCHAR(10)       NOT NULL DEFAULT 'en'         COMMENT 'Kariban writes statuses in French',

    field_mapping     JSON              NOT NULL                      COMMENT 'Our field name → source column or PDF region',
    validation_rules  JSON                  NULL                      COMMENT 'Required fields, numeric ranges, allowed values',
    sample_file_path  VARCHAR(500)          NULL                      COMMENT 'A known-good example, for regression testing',

    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    notes             VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (template_id),
    UNIQUE KEY uq_template_version (buyer_id, template_code, version_no),
    KEY idx_template_current (buyer_id, is_current, is_active),
    KEY idx_template_format  (file_format),

    CONSTRAINT fk_bt_buyer
        FOREIGN KEY (buyer_id)   REFERENCES buyers (buyer_id)       ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_bt_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id)  ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_bt_user
        FOREIGN KEY (created_by) REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Per-buyer file layouts and field mappings, held as editable data.';


-- -----------------------------------------------------------------------------
--  buyer_status_maps
--  Translates a buyer's own status wording into one of our workflow statuses,
--  so "En cours" and "In production" both land in the same place.
-- -----------------------------------------------------------------------------
CREATE TABLE buyer_status_maps (
    map_id            BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    buyer_id          BIGINT UNSIGNED   NOT NULL,
    template_id       BIGINT UNSIGNED       NULL                      COMMENT 'NULL = applies to every template of this buyer',
    raw_status_text   VARCHAR(120)      NOT NULL                      COMMENT 'Exactly as it appears in the buyer file',
    language_code     VARCHAR(10)       NOT NULL DEFAULT 'en',
    status_id         TINYINT UNSIGNED  NOT NULL                      COMMENT 'Our canonical workflow status',
    notes             VARCHAR(255)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (map_id),
    UNIQUE KEY uq_bsm (buyer_id, template_id, raw_status_text),
    KEY idx_bsm_status (status_id),

    CONSTRAINT fk_bsm_buyer
        FOREIGN KEY (buyer_id)    REFERENCES buyers (buyer_id)             ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_bsm_template
        FOREIGN KEY (template_id) REFERENCES buyer_templates (template_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_bsm_status
        FOREIGN KEY (status_id)   REFERENCES po_statuses (status_id)       ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Buyer status wording translated to our workflow statuses.';


-- -----------------------------------------------------------------------------
--  source_files
--  The original file, kept whole. When a figure is later disputed, the file the
--  number came from is still there to look at.
-- -----------------------------------------------------------------------------
CREATE TABLE source_files (
    file_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED  NOT NULL,
    buyer_id          BIGINT UNSIGNED       NULL                      COMMENT 'NULL until the buyer is identified',
    template_id       BIGINT UNSIGNED       NULL                      COMMENT 'NULL if no template matched',

    file_name         VARCHAR(255)      NOT NULL,
    storage_path      VARCHAR(500)      NOT NULL,
    file_type         ENUM('excel','csv','pdf','other') NOT NULL,
    file_size_bytes   BIGINT UNSIGNED       NULL,
    checksum_sha256   CHAR(64)              NULL                      COMMENT 'Detects the same file being uploaded twice',

    received_at       DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    received_via      ENUM('upload','email','api','watched_folder') NOT NULL DEFAULT 'upload',
    uploaded_by       BIGINT UNSIGNED       NULL,

    parse_status      ENUM('Pending','Parsing','Parsed','Partially Parsed','Failed','No Template','Duplicate')
                                        NOT NULL DEFAULT 'Pending',
    parsed_at         DATETIME              NULL,
    rows_detected     INT UNSIGNED          NULL,
    rows_parsed       INT UNSIGNED          NULL,
    rows_failed       INT UNSIGNED          NULL,
    parse_log         JSON                  NULL                      COMMENT 'Per-row errors and warnings, for triage',
    error_summary     VARCHAR(500)          NULL,

    PRIMARY KEY (file_id),
    UNIQUE KEY uq_source_checksum (company_id, checksum_sha256),
    KEY idx_sf_status  (company_id, parse_status, received_at),
    KEY idx_sf_buyer   (buyer_id),
    KEY idx_sf_template (template_id),

    CONSTRAINT fk_sf_company
        FOREIGN KEY (company_id)  REFERENCES companies (company_id)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sf_buyer
        FOREIGN KEY (buyer_id)    REFERENCES buyers (buyer_id)             ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sf_template
        FOREIGN KEY (template_id) REFERENCES buyer_templates (template_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sf_user
        FOREIGN KEY (uploaded_by) REFERENCES users (user_id)               ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Buyer files as received, with their parse outcome.';


-- -----------------------------------------------------------------------------
--  po_staging  —  the Pending Review Queue
--  Parsed but not yet real. A merchandiser confirms each row into a live
--  purchase order; until then nothing downstream can see it.
-- -----------------------------------------------------------------------------
CREATE TABLE po_staging (
    staging_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED  NOT NULL,
    file_id           BIGINT UNSIGNED   NOT NULL,
    template_id       BIGINT UNSIGNED       NULL,
    source_row_no     INT UNSIGNED          NULL                      COMMENT 'Row in the original file, for tracing back',

    -- Extracted values, held as text until confirmed so a bad value cannot
    -- reject the whole file at parse time
    raw_data          JSON              NOT NULL                      COMMENT 'Everything read from the file, unmodified',

    -- Resolved references — NULL where the parser could not match one
    po_number         VARCHAR(40)           NULL,
    buyer_id          BIGINT UNSIGNED       NULL,
    style_id          BIGINT UNSIGNED       NULL,
    season_id         SMALLINT UNSIGNED     NULL,
    order_type        ENUM('SAMPLE','BULK') NOT NULL DEFAULT 'BULK',
    raw_status_text   VARCHAR(120)          NULL,
    mapped_status_id  TINYINT UNSIGNED      NULL,
    order_qty         DECIMAL(14,2)         NULL,
    unit_price        DECIMAL(12,4)         NULL,
    currency_code     CHAR(3)               NULL,
    order_date        DATE                  NULL,
    delivery_date     DATE                  NULL,

    review_status     ENUM('Pending','Needs Attention','Confirmed','Rejected','Duplicate')
                                        NOT NULL DEFAULT 'Pending',
    validation_errors JSON                  NULL                      COMMENT 'What the merchandiser must fix before confirming',
    match_confidence  DECIMAL(5,2)          NULL                      COMMENT '0–100; low values sort to the top of the queue',

    confirmed_po_id   BIGINT UNSIGNED       NULL                      COMMENT 'The live order created from this row',
    reviewed_by       BIGINT UNSIGNED       NULL,
    reviewed_at       DATETIME              NULL,
    review_remarks    VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (staging_id),
    KEY idx_stg_queue    (company_id, review_status, match_confidence),
    KEY idx_stg_file     (file_id),
    KEY idx_stg_po_no    (company_id, po_number),
    KEY idx_stg_buyer    (buyer_id),
    KEY idx_stg_confirmed (confirmed_po_id),

    CONSTRAINT fk_stg_company
        FOREIGN KEY (company_id)       REFERENCES companies (company_id)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_stg_file
        FOREIGN KEY (file_id)          REFERENCES source_files (file_id)        ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_stg_template
        FOREIGN KEY (template_id)      REFERENCES buyer_templates (template_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stg_buyer
        FOREIGN KEY (buyer_id)         REFERENCES buyers (buyer_id)             ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stg_style
        FOREIGN KEY (style_id)         REFERENCES styles (style_id)             ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stg_season
        FOREIGN KEY (season_id)        REFERENCES seasons (season_id)           ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stg_status
        FOREIGN KEY (mapped_status_id) REFERENCES po_statuses (status_id)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stg_currency
        FOREIGN KEY (currency_code)    REFERENCES currencies (currency_code)    ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stg_po
        FOREIGN KEY (confirmed_po_id)  REFERENCES purchase_orders (po_id)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stg_reviewer
        FOREIGN KEY (reviewed_by)      REFERENCES users (user_id)               ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_stg_confidence CHECK (match_confidence IS NULL OR (match_confidence >= 0 AND match_confidence <= 100))
) ENGINE = InnoDB
  COMMENT = 'Pending review queue — parsed orders awaiting a merchandiser.';


CREATE TABLE po_staging_lines (
    staging_line_id   BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    staging_id        BIGINT UNSIGNED   NOT NULL,
    source_row_no     INT UNSIGNED          NULL,
    raw_data          JSON              NOT NULL,

    colour_text       VARCHAR(80)           NULL                      COMMENT 'As written by the buyer',
    colour_id         BIGINT UNSIGNED       NULL                      COMMENT 'Resolved, NULL if unmatched',
    size_text         VARCHAR(40)           NULL,
    size_id           SMALLINT UNSIGNED     NULL,
    quantity          DECIMAL(14,2)         NULL,
    unit_price        DECIMAL(12,4)         NULL,
    ean_code          VARCHAR(40)           NULL,
    sku_code          VARCHAR(60)           NULL,
    country_code      VARCHAR(10)           NULL                      COMMENT 'For per-country distribution',
    validation_errors JSON                  NULL,

    PRIMARY KEY (staging_line_id),
    KEY idx_stgl_staging (staging_id),

    CONSTRAINT fk_stgl_staging
        FOREIGN KEY (staging_id) REFERENCES po_staging (staging_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_stgl_colour
        FOREIGN KEY (colour_id)  REFERENCES colours (colour_id)     ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_stgl_size
        FOREIGN KEY (size_id)    REFERENCES sizes (size_id)         ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Staged order lines awaiting review.';


-- -----------------------------------------------------------------------------
--  value_aliases
--  A buyer writes "NVY", we call it Navy. Learned once, applied thereafter —
--  which is what stops the review queue from asking the same question forever.
-- -----------------------------------------------------------------------------
CREATE TABLE value_aliases (
    alias_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    buyer_id          BIGINT UNSIGNED       NULL                      COMMENT 'NULL = applies to every buyer',
    alias_type        ENUM('colour','size','style','material','uom','country') NOT NULL,
    raw_value         VARCHAR(120)      NOT NULL,
    resolved_id       BIGINT UNSIGNED   NOT NULL                      COMMENT 'Primary key in the matching master table',
    confidence        DECIMAL(5,2)      NOT NULL DEFAULT 100,
    learned_from_staging_id BIGINT UNSIGNED NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (alias_id),
    UNIQUE KEY uq_alias (buyer_id, alias_type, raw_value),
    KEY idx_alias_lookup (alias_type, raw_value),

    CONSTRAINT fk_alias_buyer
        FOREIGN KEY (buyer_id)   REFERENCES buyers (buyer_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_alias_user
        FOREIGN KEY (created_by) REFERENCES users (user_id)   ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Buyer wording learned once and reused by the parser.';


INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('ingestion.enabled', 'true', 'boolean', 'general',
     'Q14 — file ingestion is in the first release.'),
    ('ingestion.pdf_mode', 'digital', 'string', 'general',
     'Q28 — buyer PDFs are digitally generated; no OCR path is required.'),
    ('ingestion.require_review', 'true', 'boolean', 'workflow',
     'No parsed row becomes a live order without a merchandiser confirming it.'),
    ('ingestion.auto_learn_aliases', 'true', 'boolean', 'general',
     'Remember a buyer''s wording once a reviewer resolves it.'),
    ('ingestion.launch_format_count', '7', 'integer', 'general',
     'Q27 — seven buyer formats are the confirmed launch set.');
