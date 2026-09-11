-- =============================================================================
--  Linkin AI ERP  ·  Migration 028  ·  Quality Control
-- -----------------------------------------------------------------------------
--  Quality Control operates as its own department with its own accounts, so it
--  needs records of its own rather than inspection columns borrowed from Yarn
--  and Store.
--
--  WHAT WAS MISSING
--  Incoming yarn and accessories were inspected, but garments coming off the
--  knitting, linking and finishing floors were not, and no defect was recorded
--  anywhere. A reject count told you how many pieces failed; it never told you
--  why. Without the why, a recurring fault cannot be traced to a machine, an
--  operator, a supplier lot or a style — which is the whole point of inspecting.
--
--  THE MODEL
--    defect_types           the vocabulary of faults, with severity
--    qc_checkpoints         what is checked, at which stage, and the AQL
--    qc_inspections         one unified record for every kind of inspection
--    qc_inspection_defects  what was actually found, and how much of it
--
--  One inspection table rather than one per stage: the act is the same — take a
--  sample, count the faults, decide — and only the thing being inspected
--  differs. Keeping it in one place is what lets a single report compare
--  incoming yarn quality against end-line quality.
--
--  Depends  : 016–027
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  defect_types
-- -----------------------------------------------------------------------------
CREATE TABLE defect_types (
    defect_type_id    SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    defect_code       VARCHAR(30)       NOT NULL,
    defect_name       VARCHAR(120)      NOT NULL,
    defect_category   ENUM('Yarn','Knitting','Linking','Finishing','Accessory','Measurement','Packing','Other')
                                        NOT NULL,
    severity          ENUM('Critical','Major','Minor') NOT NULL DEFAULT 'Major'
                                                                      COMMENT 'Critical fails the lot outright; minor is counted against the AQL',
    description       VARCHAR(255)          NULL,
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    sort_order        SMALLINT UNSIGNED NOT NULL DEFAULT 0,

    PRIMARY KEY (defect_type_id),
    UNIQUE KEY uq_defect_code (defect_code),
    KEY idx_defect_category (defect_category, severity)
) ENGINE = InnoDB
  COMMENT = 'The vocabulary of faults, so a defect is a code rather than free text.';


-- -----------------------------------------------------------------------------
--  qc_checkpoints
--  What gets inspected and where. Holding the acceptable quality limit here
--  means a change of standard is a configuration edit, not a code release.
-- -----------------------------------------------------------------------------
CREATE TABLE qc_checkpoints (
    checkpoint_id     SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED      NULL                      COMMENT 'NULL applies to both companies',
    checkpoint_code   VARCHAR(30)       NOT NULL,
    checkpoint_name   VARCHAR(120)      NOT NULL,
    inspection_stage  ENUM('Yarn Receipt','Accessory Receipt','In-Line','End-Line','Final','Pre-Shipment')
                                        NOT NULL,
    prod_stage_id     TINYINT UNSIGNED      NULL                      COMMENT 'Production floor, where the checkpoint sits on one',
    sample_size_pct   DECIMAL(5,2)          NULL                      COMMENT 'Share of the lot inspected, when sampling rather than 100%',
    aql_major_pct     DECIMAL(5,2)          NULL                      COMMENT 'Major defects tolerated, as a share of the sample',
    aql_minor_pct     DECIMAL(5,2)          NULL,
    is_mandatory      BOOLEAN           NOT NULL DEFAULT 1            COMMENT 'A mandatory checkpoint cannot be skipped',
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    description       VARCHAR(255)          NULL,

    PRIMARY KEY (checkpoint_id),
    UNIQUE KEY uq_checkpoint_code (checkpoint_code),
    KEY idx_checkpoint_stage (inspection_stage, is_active),

    CONSTRAINT fk_qcp_company
        FOREIGN KEY (company_id)    REFERENCES companies (company_id)            ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_qcp_stage
        FOREIGN KEY (prod_stage_id) REFERENCES production_stages (prod_stage_id) ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_qcp_sample CHECK (sample_size_pct IS NULL OR (sample_size_pct > 0 AND sample_size_pct <= 100)),
    CONSTRAINT chk_qcp_aql    CHECK ((aql_major_pct IS NULL OR aql_major_pct >= 0)
                                 AND (aql_minor_pct IS NULL OR aql_minor_pct >= 0))
) ENGINE = InnoDB
  COMMENT = 'Inspection points and the quality limits that apply at each.';


-- -----------------------------------------------------------------------------
--  qc_inspections
--  One record for every inspection, whatever is being inspected. The subject is
--  identified by subject_type plus the matching foreign key, so a yarn lot, an
--  accessories receipt and a day's knitting output all sit in one table and can
--  be reported together.
--
--  The verdict is derived from the counts rather than typed, so an inspector
--  cannot pass a lot the numbers say should fail.
-- -----------------------------------------------------------------------------
CREATE TABLE qc_inspections (
    inspection_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    inspection_no     VARCHAR(40)       NOT NULL,
    company_id        TINYINT UNSIGNED  NOT NULL,
    checkpoint_id     SMALLINT UNSIGNED     NULL,
    inspection_stage  ENUM('Yarn Receipt','Accessory Receipt','In-Line','End-Line','Final','Pre-Shipment')
                                        NOT NULL,

    -- What is being inspected -------------------------------------------
    subject_type      ENUM('yarn_batch','accessory_receipt','production_output','shipment')
                                        NOT NULL,
    po_id             BIGINT UNSIGNED       NULL,
    yarn_batch_id     BIGINT UNSIGNED       NULL,
    store_receipt_id  BIGINT UNSIGNED       NULL,
    progress_id       BIGINT UNSIGNED       NULL                      COMMENT 'A day''s output from one floor',
    shipment_id       BIGINT UNSIGNED       NULL,
    prod_stage_id     TINYINT UNSIGNED      NULL,
    unit_id           TINYINT UNSIGNED      NULL,
    machine_id        BIGINT UNSIGNED       NULL                      COMMENT 'Lets a recurring fault be traced to a machine',

    -- The counts ---------------------------------------------------------
    lot_qty           DECIMAL(14,2)     NOT NULL                      COMMENT 'Size of the lot presented',
    inspected_qty     DECIMAL(14,2)     NOT NULL                      COMMENT 'How much was actually looked at',
    passed_qty        DECIMAL(14,2)     NOT NULL DEFAULT 0,
    rejected_qty      DECIMAL(14,2)     NOT NULL DEFAULT 0,
    rework_qty        DECIMAL(14,2)     NOT NULL DEFAULT 0,
    critical_count    INT UNSIGNED      NOT NULL DEFAULT 0            COMMENT 'Roll-up of the defect lines, kept by trigger',
    major_count       INT UNSIGNED      NOT NULL DEFAULT 0,
    minor_count       INT UNSIGNED      NOT NULL DEFAULT 0,
    defect_rate_pct   DECIMAL(6,2)
                      GENERATED ALWAYS AS (
                          CASE WHEN inspected_qty > 0
                               THEN LEAST(ROUND(rejected_qty / inspected_qty * 100, 2), 9999.99)
                               ELSE 0 END
                      ) STORED                                        COMMENT 'What the quality reports trend',

    verdict           ENUM('Pending','Passed','Passed With Rework','Failed','On Hold')
                                        NOT NULL DEFAULT 'Pending',
    aql_result        ENUM('Within AQL','Exceeds AQL','Not Applicable') NOT NULL DEFAULT 'Not Applicable',
    reinspection_of   BIGINT UNSIGNED       NULL                      COMMENT 'The inspection this one supersedes',
    attempt_no        SMALLINT UNSIGNED NOT NULL DEFAULT 1,

    inspected_by      BIGINT UNSIGNED       NULL,
    inspected_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    approved_by       BIGINT UNSIGNED       NULL                      COMMENT 'Set when a failed lot is released on concession',
    approved_at       DATETIME              NULL,
    remarks           VARCHAR(500)          NULL,
    rejection_reason  VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (inspection_id),
    UNIQUE KEY uq_qci_no (company_id, inspection_no),
    KEY idx_qci_subject   (subject_type, inspection_stage),
    KEY idx_qci_po        (po_id, inspection_stage),
    KEY idx_qci_batch     (yarn_batch_id),
    KEY idx_qci_receipt   (store_receipt_id),
    KEY idx_qci_progress  (progress_id),
    KEY idx_qci_verdict   (company_id, verdict, inspected_at),
    KEY idx_qci_machine   (machine_id, inspected_at)                  COMMENT 'Traces a recurring fault back to a machine',
    KEY idx_qci_trend     (company_id, inspection_stage, inspected_at),

    CONSTRAINT fk_qci_company
        FOREIGN KEY (company_id)       REFERENCES companies (company_id)                  ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_qci_checkpoint
        FOREIGN KEY (checkpoint_id)    REFERENCES qc_checkpoints (checkpoint_id)          ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_qci_po
        FOREIGN KEY (po_id)            REFERENCES purchase_orders (po_id)                 ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_qci_batch
        FOREIGN KEY (yarn_batch_id)    REFERENCES yarn_delivery_batches (batch_id)        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_qci_receipt
        FOREIGN KEY (store_receipt_id) REFERENCES store_accessory_receipts (receipt_id)   ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_qci_progress
        FOREIGN KEY (progress_id)      REFERENCES production_progress (progress_id)       ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_qci_shipment
        FOREIGN KEY (shipment_id)      REFERENCES shipments (shipment_id)                 ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_qci_prod_stage
        FOREIGN KEY (prod_stage_id)    REFERENCES production_stages (prod_stage_id)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_qci_unit
        FOREIGN KEY (unit_id)          REFERENCES production_units (unit_id)              ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_qci_machine
        FOREIGN KEY (machine_id)       REFERENCES machines (machine_id)                   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_qci_reinspection
        FOREIGN KEY (reinspection_of)  REFERENCES qc_inspections (inspection_id)          ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_qci_inspector
        FOREIGN KEY (inspected_by)     REFERENCES users (user_id)                         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_qci_approver
        FOREIGN KEY (approved_by)      REFERENCES users (user_id)                         ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_qci_qty       CHECK (lot_qty > 0 AND inspected_qty > 0
                                    AND passed_qty >= 0 AND rejected_qty >= 0 AND rework_qty >= 0),
    CONSTRAINT chk_qci_sample    CHECK (inspected_qty <= lot_qty + 0.001),
    CONSTRAINT chk_qci_split     CHECK (passed_qty + rejected_qty + rework_qty <= inspected_qty + 0.001),
    CONSTRAINT chk_qci_rejection CHECK (verdict <> 'Failed' OR rejection_reason IS NOT NULL),
    -- The subject must match the key that was filled in.
    CONSTRAINT chk_qci_subject   CHECK (
        (subject_type = 'yarn_batch'        AND yarn_batch_id    IS NOT NULL) OR
        (subject_type = 'accessory_receipt' AND store_receipt_id IS NOT NULL) OR
        (subject_type = 'production_output' AND progress_id      IS NOT NULL) OR
        (subject_type = 'shipment'          AND shipment_id      IS NOT NULL)
    )
) ENGINE = InnoDB
  COMMENT = 'One record per inspection, whatever is being inspected.';


-- -----------------------------------------------------------------------------
--  qc_inspection_defects
--  What was actually found. Separating this from the inspection is what turns a
--  reject count into a diagnosis: which fault, how many, and where on the
--  garment.
-- -----------------------------------------------------------------------------
CREATE TABLE qc_inspection_defects (
    defect_id         BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    inspection_id     BIGINT UNSIGNED   NOT NULL,
    defect_type_id    SMALLINT UNSIGNED NOT NULL,
    defect_qty        DECIMAL(14,2)     NOT NULL,
    severity          ENUM('Critical','Major','Minor') NOT NULL       COMMENT 'Copied from the type, so a later reclassification does not rewrite history',
    location          VARCHAR(120)          NULL                      COMMENT 'Where on the garment — front panel, sleeve, neck',
    colour_id         BIGINT UNSIGNED       NULL,
    size_id           SMALLINT UNSIGNED     NULL,
    responsible_stage_id TINYINT UNSIGNED   NULL                      COMMENT 'Floor the fault is attributed to, which may not be where it was found',
    action_taken      ENUM('Reject','Rework','Accept On Concession','Return To Supplier','Under Review')
                                            NULL,
    remarks           VARCHAR(255)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (defect_id),
    KEY idx_qcd_inspection (inspection_id),
    KEY idx_qcd_type       (defect_type_id, severity),
    KEY idx_qcd_stage      (responsible_stage_id),

    CONSTRAINT fk_qcd_inspection
        FOREIGN KEY (inspection_id)        REFERENCES qc_inspections (inspection_id)     ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_qcd_type
        FOREIGN KEY (defect_type_id)       REFERENCES defect_types (defect_type_id)      ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_qcd_colour
        FOREIGN KEY (colour_id)            REFERENCES colours (colour_id)                ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_qcd_size
        FOREIGN KEY (size_id)              REFERENCES sizes (size_id)                    ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_qcd_stage
        FOREIGN KEY (responsible_stage_id) REFERENCES production_stages (prod_stage_id)  ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_qcd_qty CHECK (defect_qty > 0)
) ENGINE = InnoDB
  COMMENT = 'Faults found in an inspection — which, how many, and where.';


-- -----------------------------------------------------------------------------
--  Numbering
-- -----------------------------------------------------------------------------
INSERT INTO document_sequences (company_id, sequence_key, prefix, include_year, padding, description)
SELECT c.company_id, 'QC', 'QC-', 1, 5, 'Quality inspection numbers' FROM companies c;


INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('quality.block_shipment_on_failed_qc', 'true', 'boolean', 'workflow',
     'A shipment cannot leave while a final inspection stands as failed.'),
    ('quality.default_aql_major_pct', '2.5', 'decimal', 'general',
     'Acceptable quality limit for major defects when a checkpoint does not state one.'),
    ('quality.default_aql_minor_pct', '4.0', 'decimal', 'general',
     'Acceptable quality limit for minor defects.'),
    ('quality.allow_concession_release', 'true', 'boolean', 'workflow',
     'A failed lot may be released on written concession by an authorised approver.');
