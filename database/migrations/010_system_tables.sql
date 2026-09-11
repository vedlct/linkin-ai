-- =============================================================================
--  Linkin AI ERP  ·  Migration 010  ·  System & Cross-Cutting Tables
-- -----------------------------------------------------------------------------
--  Facilities every module borrows:
--
--    document_sequences  gap-free, race-safe numbering for PO / order / issue
--                        numbers, so two users saving at once cannot collide
--    attachments         polymorphic file store behind the upload fields
--    notifications       in-app alerts, per user or broadcast to a role
--    form_submissions    ad-hoc operational forms captured as JSON
--    audit_logs          append-only record of every change, anywhere
--    app_settings        runtime configuration without a redeploy
--
--  Depends  : 001_identity_access.sql, 003_purchase_orders.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  document_sequences
--  One row per document type. sp_next_document_no (migration 013) increments
--  last_number under a row lock, so concurrent saves cannot produce a duplicate
--  or leave a hole in the series — something an AUTO_INCREMENT cannot promise
--  once a transaction rolls back.
-- -----------------------------------------------------------------------------
CREATE TABLE document_sequences (
    sequence_key      VARCHAR(40)       NOT NULL                      COMMENT 'PO, YSO, YISS, SREC, SISS, SHIP, PREBOOK …',
    prefix            VARCHAR(12)       NOT NULL DEFAULT ''           COMMENT 'Literal prefix, e.g. PO-',
    include_year      BOOLEAN           NOT NULL DEFAULT 1            COMMENT '1 = embed the 4-digit year in the number',
    padding           TINYINT UNSIGNED  NOT NULL DEFAULT 5            COMMENT 'Zero-padding width of the numeric part',
    current_year      SMALLINT UNSIGNED     NULL                      COMMENT 'Series resets when the year rolls over',
    last_number       BIGINT UNSIGNED   NOT NULL DEFAULT 0,
    description       VARCHAR(160)          NULL,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (sequence_key),
    CONSTRAINT chk_sequence_padding CHECK (padding BETWEEN 1 AND 12)
) ENGINE = InnoDB
  COMMENT = 'Race-safe generators for human-readable document numbers.';


-- -----------------------------------------------------------------------------
--  attachments
--  Backs every file upload field. Polymorphic so a photo can hang off a batch,
--  a test report, an order or a shipment without three more join tables.
--
--  Only metadata lives here; bytes belong on disk or object storage, addressed
--  by storage_path. checksum_sha256 lets a later integrity sweep detect a file
--  that was replaced or corrupted underneath the record.
-- -----------------------------------------------------------------------------
CREATE TABLE attachments (
    attachment_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    entity_type       VARCHAR(60)       NOT NULL                      COMMENT 'Table the file belongs to, e.g. yarn_delivery_batches',
    entity_id         BIGINT UNSIGNED   NOT NULL,
    file_name         VARCHAR(255)      NOT NULL                      COMMENT 'Original name as uploaded',
    storage_path      VARCHAR(500)      NOT NULL                      COMMENT 'Path or object key where the bytes live',
    mime_type         VARCHAR(120)          NULL,
    file_size_bytes   BIGINT UNSIGNED       NULL,
    checksum_sha256   CHAR(64)              NULL,
    attachment_kind   ENUM('document','image','test_report','swatch_photo','invoice','other')
                                        NOT NULL DEFAULT 'document',
    uploaded_by       BIGINT UNSIGNED       NULL,
    uploaded_at       TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at        DATETIME              NULL,

    PRIMARY KEY (attachment_id),
    KEY idx_attachment_entity (entity_type, entity_id, deleted_at),
    KEY idx_attachment_user   (uploaded_by),

    CONSTRAINT fk_attachment_user
        FOREIGN KEY (uploaded_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT chk_attachment_size CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0)
) ENGINE = InnoDB
  COMMENT = 'Uploaded files, attached polymorphically to any record.';


-- -----------------------------------------------------------------------------
--  notifications
--  Either user_id or role_id is set: one recipient, or everyone holding a role.
--  chk_notification_target enforces exactly one of the two.
-- -----------------------------------------------------------------------------
CREATE TABLE notifications (
    notification_id   BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    user_id           BIGINT UNSIGNED       NULL,
    role_id           TINYINT UNSIGNED      NULL,
    title             VARCHAR(150)      NOT NULL,
    message           VARCHAR(500)      NOT NULL,
    notification_type ENUM('info','success','warning','danger') NOT NULL DEFAULT 'info',
    category          VARCHAR(40)           NULL                      COMMENT 'workflow | inventory | quality | shipment …',
    entity_type       VARCHAR(60)           NULL                      COMMENT 'Record the alert refers to',
    entity_id         BIGINT UNSIGNED       NULL,
    link_url          VARCHAR(255)          NULL                      COMMENT 'In-app route opened when the alert is clicked',
    is_read           BOOLEAN           NOT NULL DEFAULT 0,
    read_at           DATETIME              NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at        DATETIME              NULL                      COMMENT 'Optional auto-dismiss point',

    PRIMARY KEY (notification_id),
    KEY idx_notification_user (user_id, is_read, created_at),
    KEY idx_notification_role (role_id, is_read, created_at),
    KEY idx_notification_entity (entity_type, entity_id),

    -- Fully RESTRICT. MySQL forbids a CHECK constraint on a column that carries
    -- any referential action, and chk_notification_target — which guarantees an
    -- alert has exactly one addressee — is worth more than a cascade that would
    -- almost never fire: users are soft-deleted (users.deleted_at) and the six
    -- roles are system rows that are never removed.
    CONSTRAINT fk_notification_user
        FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_notification_role
        FOREIGN KEY (role_id) REFERENCES roles (role_id) ON DELETE RESTRICT ON UPDATE RESTRICT,

    CONSTRAINT chk_notification_target
        CHECK ((user_id IS NOT NULL AND role_id IS NULL) OR (user_id IS NULL AND role_id IS NOT NULL))
) ENGINE = InnoDB
  COMMENT = 'In-app notifications addressed to a user or a whole role.';


-- -----------------------------------------------------------------------------
--  form_definitions / form_submissions
--  The operational forms the frontend renders from a registry. Definitions are
--  versioned so a submission can always be read back against the schema that
--  was in force when it was captured.
-- -----------------------------------------------------------------------------
CREATE TABLE form_definitions (
    form_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    form_key          VARCHAR(80)       NOT NULL,
    form_name         VARCHAR(150)      NOT NULL,
    module_id         TINYINT UNSIGNED      NULL,
    version           SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    schema_json       JSON              NOT NULL                      COMMENT 'Field definitions rendered by the form engine',
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (form_id),
    UNIQUE KEY uq_form_key_version (form_key, version),
    KEY idx_form_module (module_id),

    CONSTRAINT fk_form_module
        FOREIGN KEY (module_id) REFERENCES modules (module_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Versioned definitions of the dynamic operational forms.';


CREATE TABLE form_submissions (
    submission_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    form_id           BIGINT UNSIGNED       NULL,
    form_key          VARCHAR(80)       NOT NULL                      COMMENT 'Denormalised so a submission survives a deleted definition',
    related_po_id     BIGINT UNSIGNED       NULL,
    entity_type       VARCHAR(60)           NULL,
    entity_id         BIGINT UNSIGNED       NULL,
    payload_json      JSON              NOT NULL,
    status            ENUM('draft','submitted','approved','rejected') NOT NULL DEFAULT 'submitted',
    submitted_by      BIGINT UNSIGNED       NULL,
    submitted_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_by       BIGINT UNSIGNED       NULL,
    reviewed_at       DATETIME              NULL,
    review_remarks    VARCHAR(500)          NULL,

    PRIMARY KEY (submission_id),
    KEY idx_submission_key    (form_key, submitted_at),
    KEY idx_submission_po     (related_po_id),
    KEY idx_submission_status (status),
    KEY idx_submission_entity (entity_type, entity_id),

    CONSTRAINT fk_submission_form
        FOREIGN KEY (form_id)       REFERENCES form_definitions (form_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_submission_po
        FOREIGN KEY (related_po_id) REFERENCES purchase_orders (po_id)    ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_submission_user
        FOREIGN KEY (submitted_by)  REFERENCES users (user_id)            ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_submission_reviewer
        FOREIGN KEY (reviewed_by)   REFERENCES users (user_id)            ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Captured operational form entries.';


-- -----------------------------------------------------------------------------
--  audit_logs
--  The system-wide record. Every create, update, delete and status change is
--  written here with a before/after snapshot, so any figure on any screen can
--  be traced to the person and moment that produced it.
--
--  Append-only: trg_audit_no_update / trg_audit_no_delete (migration 012)
--  reject any attempt to alter history. Growth is managed by archiving old
--  partitions, not by deleting rows — see the README retention note.
-- -----------------------------------------------------------------------------
CREATE TABLE audit_logs (
    log_id            BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    entity_type       VARCHAR(60)       NOT NULL                      COMMENT 'Table that changed, e.g. purchase_orders',
    entity_id         BIGINT UNSIGNED   NOT NULL,
    action            ENUM('create','update','delete','status_change','login','logout','export')
                                        NOT NULL,
    changed_by        BIGINT UNSIGNED       NULL,
    changed_at        DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                                                      COMMENT 'Millisecond precision keeps same-second changes ordered',
    old_values        JSON                  NULL,
    new_values        JSON                  NULL,
    changed_columns   JSON                  NULL                      COMMENT 'Array of column names that actually differed',
    ip_address        VARCHAR(45)           NULL,
    user_agent        VARCHAR(255)          NULL,
    request_id        CHAR(36)              NULL                      COMMENT 'Correlates every row written by one API request',

    PRIMARY KEY (log_id),
    KEY idx_audit_entity (entity_type, entity_id, changed_at),
    KEY idx_audit_time   (changed_at),
    KEY idx_audit_user   (changed_by, changed_at),
    KEY idx_audit_action (action, changed_at),
    KEY idx_audit_request (request_id),

    CONSTRAINT fk_audit_user
        FOREIGN KEY (changed_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Append-only system-wide change log.';


-- -----------------------------------------------------------------------------
--  app_settings
--  Runtime configuration. Typed via value_type so the application can coerce
--  safely instead of guessing at a string.
-- -----------------------------------------------------------------------------
CREATE TABLE app_settings (
    setting_key       VARCHAR(80)       NOT NULL,
    setting_value     VARCHAR(500)          NULL,
    value_type        ENUM('string','integer','decimal','boolean','json') NOT NULL DEFAULT 'string',
    setting_group     VARCHAR(40)           NULL                      COMMENT 'general | workflow | inventory | notification',
    description       VARCHAR(255)          NULL,
    is_editable       BOOLEAN           NOT NULL DEFAULT 1            COMMENT '0 for values only a developer should change',
    updated_by        BIGINT UNSIGNED       NULL,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (setting_key),
    KEY idx_settings_group (setting_group),

    CONSTRAINT fk_settings_user
        FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Runtime application configuration.';


-- -----------------------------------------------------------------------------
--  schema_migrations
--  Records which migration files have been applied, so an upgrade can tell what
--  is already in place instead of relying on someone's memory.
-- -----------------------------------------------------------------------------
CREATE TABLE schema_migrations (
    migration_id      SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    filename          VARCHAR(120)      NOT NULL,
    applied_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    checksum          CHAR(64)              NULL                      COMMENT 'SHA-256 of the file, to detect edits after the fact',

    PRIMARY KEY (migration_id),
    UNIQUE KEY uq_migration_file (filename)
) ENGINE = InnoDB
  COMMENT = 'Applied migration ledger.';
