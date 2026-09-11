-- =============================================================================
--  Linkin AI ERP  ·  Migration 033  ·  Sample Status Board
-- -----------------------------------------------------------------------------
--  WHAT THIS IMPLEMENTS
--
--  The client circulates "SAMPLE STATUS OF ALL BUYER.BRAND" as a workbook: one
--  sheet per buyer/brand group, dated, sent out by the merchandising team. Every
--  sheet carries the same thirteen columns:
--
--      BUYER/BRAND · MERCHANDISER NAME · DESIGNER · STYLE · TYPE OF SAMPLE ·
--      QTY REQUIRED · YARN POSITION · TRIMS POSITION · REQUIRED EX-FACTORY DATE ·
--      RECEIVING DATE (FOR DELAY SUBMISSION) · PRIORITY (IF NEEDED) ·
--      MERCHANDISER COMMENT (IN CASE QUALITY ISSUES) · REMARKS
--
--  Migration 018 modelled the sample round itself — who asked, which style, how
--  many rounds, what the buyer said. It did not model the operational half that
--  the workbook is actually about: who is chasing it, whether the yarn and trims
--  are in the building, when it must leave the factory, when it actually did,
--  and what is going wrong. Those columns are added here.
--
--  WHY BRAND IS A COLUMN AND NOT A BUYER
--  The workbook's first column mixes both: "VEROMODA" and "J&J- REBEL" are
--  brands under one buyer, "DUSTIN" and "GREEN COST LADIES" under another. The
--  buyer is the party on the order; the brand is a label the buyer groups its
--  own work by, and the sheets are cut along it. It therefore sits beside
--  buyer_id rather than replacing it, and the report groups on the pair.
--
--  WHY MERCHANDISER IS BOTH AN ID AND A NAME
--  The sheets say "SHAZAL/MAHFUZ" and "MOMINUL/ UZZAL" — two people share the
--  file. An id alone cannot hold that, and a name alone cannot be reported on.
--  Both are kept: the id is who owns it in the system, the name is what the
--  sheet has always said.
--
--  WHY TYPE OF SAMPLE IS A REFERENCE TABLE
--  The source file holds 172 distinct spellings of about a dozen real types —
--  "PP SAMPLE", "pp sample", "PP( 2 COMBO )", "3 COMBO PP SAMPLE SEND". Free
--  text cannot be filtered or counted, which is the first thing anyone asks of
--  this report. sample_types carries the dozen; sample_name keeps the buyer's
--  own wording alongside it, so nothing is lost in the tidying.
--
--  YARN AND TRIMS POSITION STAY TEXT
--  Overwhelmingly "IN-HOUSE", but the exceptions carry the information that
--  matters — "ONE COLOR DUE (WILL INHOUSE 2ND FEB)", "LAB DIP SENT TO BUYER
--  7.4.26 WAITING FOR APPROVAL". A status enum would throw that away. The
--  common case gets a flag that can be counted; the sentence is kept as-is.
--
--  Depends  : 018, 027
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  sample_types — the dozen real types behind the workbook's 172 spellings
-- -----------------------------------------------------------------------------
CREATE TABLE sample_types (
    sample_type_id  TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    type_code       VARCHAR(20)       NOT NULL,
    type_name       VARCHAR(60)       NOT NULL,
    description     VARCHAR(160)          NULL,
    sort_order      TINYINT UNSIGNED  NOT NULL DEFAULT 0,
    is_active       BOOLEAN           NOT NULL DEFAULT 1,

    PRIMARY KEY (sample_type_id),
    UNIQUE KEY uq_sample_type_code (type_code),
    KEY idx_sample_type_active (is_active, sort_order)
) ENGINE = InnoDB
  COMMENT = 'Kinds of sample a buyer asks for. Configured, not hardcoded.';

INSERT INTO sample_types (type_code, type_name, description, sort_order) VALUES
    ('DEVELOPMENT', 'Development',        'R&D and development sample, before any style is settled',        10),
    ('PROTO',       'Proto / 1st Sample', 'First made-up sample of a new style',                            20),
    ('FIT',         'Fit Sample',         'Fit and measurement submission, including revised fits',         30),
    ('SIZE_SET',    'Size Set',           'One garment per size in the scale',                              40),
    ('SMS',         'SMS / Sales Sample', 'Salesman, meeting and showroom samples',                         50),
    ('OFFER',       'Offer Sample',       'Costing and offer submission',                                   60),
    ('APPROVAL',    'Approval Sample',    'Submitted for the buyer to seal',                                70),
    ('PP',          'PP Sample',          'Pre-production sample, in actual yarn and trims',                 80),
    ('LC',          'LC Sample',          'Sample against the letter of credit',                            90),
    ('SHIPPING',    'Shipping Sample',    'Retained against the shipment',                                  100),
    ('MARKETING',   'Marketing Sample',   'Warehouse, photo and marketing samples',                         110),
    ('OTHER',       'Other',              'Anything the list above does not cover; use the sample name',    250);


-- -----------------------------------------------------------------------------
--  sample_rounds — the operational columns the status workbook reports on
-- -----------------------------------------------------------------------------
ALTER TABLE sample_rounds
    ADD COLUMN brand VARCHAR(80) NULL
        COMMENT 'Brand the sheet is cut along — VEROMODA, REBEL, DUSTIN. NULL when the buyer runs one label'
        AFTER buyer_id,
    ADD COLUMN sample_type_id TINYINT UNSIGNED NULL
        COMMENT 'TYPE OF SAMPLE, tidied. sample_name keeps the buyer''s own wording'
        AFTER sample_name,
    ADD COLUMN merchandiser_id BIGINT UNSIGNED NULL
        COMMENT 'Who owns this sample in the system'
        AFTER brand,
    ADD COLUMN merchandiser_name VARCHAR(120) NULL
        COMMENT 'As the sheet writes it, which is often two people — "SHAZAL/MAHFUZ"'
        AFTER merchandiser_id,
    ADD COLUMN designer_name VARCHAR(120) NULL
        COMMENT 'DESIGNER column — the knit designer who developed the style'
        AFTER merchandiser_name,
    ADD COLUMN yarn_position VARCHAR(255) NULL
        COMMENT 'YARN POSITION, in the merchandiser''s own words'
        AFTER gauge_id,
    ADD COLUMN yarn_in_house BOOLEAN NOT NULL DEFAULT 0
        COMMENT 'The countable half of yarn_position, so a sheet can be filtered on it'
        AFTER yarn_position,
    ADD COLUMN trims_position VARCHAR(255) NULL
        COMMENT 'TRIMS POSITION, in the merchandiser''s own words'
        AFTER yarn_in_house,
    ADD COLUMN trims_in_house BOOLEAN NOT NULL DEFAULT 0
        COMMENT 'The countable half of trims_position'
        AFTER trims_position,
    ADD COLUMN tp_sending_date DATE NULL
        COMMENT 'TP SENDING DATE — when the tech pack went out. Only some buyers track it'
        AFTER required_by_date,
    ADD COLUMN received_date DATE NULL
        COMMENT 'RECEIVING DATE — when the sample actually landed. Past required_by_date it is a delayed submission'
        AFTER tp_sending_date,
    ADD COLUMN priority ENUM('Normal','High','First Priority','Urgent','Fire Urgent')
        NOT NULL DEFAULT 'Normal'
        COMMENT 'PRIORITY (IF NEEDED) — blank on the sheet means Normal'
        AFTER received_date,
    ADD COLUMN priority_note VARCHAR(255) NULL
        COMMENT 'Why it is urgent — "actual button received, need sample by 15th February"'
        AFTER priority,
    ADD COLUMN merchandiser_comment VARCHAR(500) NULL
        COMMENT 'MERCHANDISER COMMENT (IN CASE QUALITY ISSUES) — the buyer''s verdict in plain words'
        AFTER priority_note,

    ADD KEY idx_sample_brand (company_id, buyer_id, brand),
    ADD KEY idx_sample_merchandiser (merchandiser_id, status),
    ADD KEY idx_sample_priority (company_id, priority, required_by_date),
    ADD KEY idx_sample_type (sample_type_id),

    ADD CONSTRAINT fk_sample_merchandiser
        FOREIGN KEY (merchandiser_id) REFERENCES users (user_id)
        ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT fk_sample_type
        FOREIGN KEY (sample_type_id) REFERENCES sample_types (sample_type_id)
        ON DELETE SET NULL ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  vw_sample_status_report
--  The workbook, as a view: one row per sample, the thirteen columns in the
--  order the sheets print them, plus the two facts the sheet leaves to the
--  reader — how many days late a submission was, and whether it is overdue now.
--
--  A sheet is (buyer, brand); the report groups on report_group so a screen or
--  an export can cut the same sheets the merchandising team already circulates.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_sample_status_report AS
SELECT
    sr.sample_round_id,
    sr.company_id,
    c.company_code,
    sr.buyer_id,
    b.buyer_name,
    sr.brand,
    COALESCE(sr.brand, b.buyer_name)                        AS report_group,
    sr.merchandiser_id,
    COALESCE(sr.merchandiser_name, u.full_name)             AS merchandiser,
    sr.designer_name                                        AS designer,
    sr.style_id,
    st.style_no,
    st.style_name,
    sr.sample_type_id,
    stp.type_name                                           AS sample_type,
    sr.sample_name,
    sr.round_number,
    sr.sample_qty                                           AS qty_required,
    sr.yarn_position,
    sr.yarn_in_house,
    sr.trims_position,
    sr.trims_in_house,
    sr.required_by_date                                     AS required_ex_factory_date,
    sr.tp_sending_date,
    sr.received_date                                        AS receiving_date,
    sr.submitted_date,
    sr.priority,
    sr.priority_note,
    sr.merchandiser_comment,
    sr.remarks,
    sr.status,
    sa.decision,
    sa.decision_date,
    sr.is_final,

    -- The sheet writes both dates and leaves the arithmetic to whoever reads it.
    CASE
        WHEN sr.received_date IS NULL OR sr.required_by_date IS NULL THEN NULL
        ELSE DATEDIFF(sr.received_date, sr.required_by_date)
    END                                                     AS delay_days,

    -- Still owed, and the date has passed.
    CASE
        WHEN sr.received_date IS NOT NULL                                   THEN 0
        WHEN sr.status IN ('Approved','Cancelled')                          THEN 0
        WHEN sr.required_by_date IS NULL                                    THEN 0
        WHEN sr.required_by_date < CURDATE()                                THEN 1
        ELSE 0
    END                                                     AS is_overdue
FROM sample_rounds sr
JOIN companies              c   ON c.company_id      = sr.company_id
JOIN buyers                 b   ON b.buyer_id        = sr.buyer_id
JOIN styles                 st  ON st.style_id       = sr.style_id
LEFT JOIN users             u   ON u.user_id         = sr.merchandiser_id
LEFT JOIN sample_types      stp ON stp.sample_type_id = sr.sample_type_id
LEFT JOIN sample_approvals  sa  ON sa.sample_round_id = sr.sample_round_id;


INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('sample.status_report_default_days', '90', 'integer', 'workflow',
     'How far back the sample status board looks when no date range is asked for.');
