-- Live upgrade for an installation already at migration 097 or later.
-- Back up the target database first. Change USE if its name differs.
-- Run the entire file. MySQL DDL commits automatically.
USE `linkin_ai_erp`;

-- 098: Record which uploaded buyer PO files and styles fed each order.
CREATE TABLE IF NOT EXISTS po_buyer_document_sources (
    company_id TINYINT UNSIGNED NOT NULL,
    source_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    po_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (company_id, source_key),
    CONSTRAINT fk_buyer_doc_source_po
        FOREIGN KEY (po_id) REFERENCES purchase_orders (po_id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- 099: Add the drawing-sheet header, combo fields and saved PO breakdowns.
SET @po_rollout_sql = IF(
    EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = 'design_consumption_requests'
        AND column_name = 'sheet_details'),
    'DO 0',
    'ALTER TABLE design_consumption_requests ADD COLUMN sheet_details JSON NULL AFTER remarks'
);
PREPARE po_rollout_stmt FROM @po_rollout_sql;
EXECUTE po_rollout_stmt;
DEALLOCATE PREPARE po_rollout_stmt;

SELECT GROUP_CONCAT(field_definition ORDER BY position_no SEPARATOR ', ')
INTO @po_rollout_columns
FROM (
    SELECT 1 AS position_no, 'combo_name' AS field_name, 'ADD COLUMN combo_name VARCHAR(100) NULL AFTER size_id' AS field_definition
    UNION ALL SELECT 2, 'yarn_colour_name', 'ADD COLUMN yarn_colour_name VARCHAR(120) NULL AFTER combo_name'
    UNION ALL SELECT 3, 'yarn_colour_code', 'ADD COLUMN yarn_colour_code VARCHAR(80) NULL AFTER yarn_colour_name'
    UNION ALL SELECT 4, 'yarn_composition', 'ADD COLUMN yarn_composition VARCHAR(255) NULL AFTER yarn_colour_code'
) AS required_fields
WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns AS c
    WHERE c.table_schema = DATABASE() AND c.table_name = 'design_consumption_items'
      AND c.column_name = required_fields.field_name);

SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index), MIN(non_unique)
INTO @po_rollout_index_columns, @po_rollout_index_non_unique
FROM information_schema.statistics
WHERE table_schema = DATABASE() AND table_name = 'design_consumption_items' AND index_name = 'uq_dci_line';

SET @po_rollout_index = IF(
    @po_rollout_index_columns = 'request_id,material_id,colour_id,size_id,combo_name,yarn_colour_name,yarn_colour_code'
      AND @po_rollout_index_non_unique = 0,
    NULL,
    CONCAT(IF(@po_rollout_index_columns IS NULL, '', 'DROP INDEX uq_dci_line, '),
      'ADD UNIQUE KEY uq_dci_line (request_id, material_id, colour_id, size_id, combo_name, yarn_colour_name, yarn_colour_code)')
);

-- 100: Keep the original nine integer digits and increase weight precision.
SET @po_rollout_weight = IF(
    EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = 'design_consumption_items'
        AND column_name = 'consumption_per_unit' AND numeric_precision = 17
        AND numeric_scale = 8 AND is_nullable = 'NO'),
    NULL,
    'MODIFY COLUMN consumption_per_unit DECIMAL(17,8) NOT NULL'
);

SET @po_rollout_alter = CONCAT_WS(', ', @po_rollout_columns, @po_rollout_index, @po_rollout_weight);
SET @po_rollout_sql = IF(@po_rollout_alter = '', 'DO 0', CONCAT('ALTER TABLE design_consumption_items ', @po_rollout_alter));
PREPARE po_rollout_stmt FROM @po_rollout_sql;
EXECUTE po_rollout_stmt;
DEALLOCATE PREPARE po_rollout_stmt;

CREATE TABLE IF NOT EXISTS design_consumption_breakdowns (
    breakdown_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    request_id BIGINT UNSIGNED NOT NULL,
    po_number VARCHAR(40) NOT NULL DEFAULT '',
    calculation_date DATE NULL,
    quantities JSON NOT NULL,
    suppliers JSON NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (breakdown_id),
    UNIQUE KEY uq_dcb_request_po (request_id, po_number),
    CONSTRAINT fk_dcb_request
        FOREIGN KEY (request_id) REFERENCES design_consumption_requests (request_id)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS consumption_handovers (
    handover_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    company_id BIGINT UNSIGNED NOT NULL,
    request_id BIGINT UNSIGNED NOT NULL,
    po_number VARCHAR(40) NOT NULL,
    sent_by BIGINT UNSIGNED NOT NULL,
    sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    snapshot JSON NOT NULL,
    stage ENUM('Sent to Yarn','With QC','QC Complete','Shared final') NOT NULL DEFAULT 'Sent to Yarn',
    receipt JSON NULL,
    received_by BIGINT UNSIGNED NULL,
    received_at TIMESTAMP NULL,
    qc_result JSON NULL,
    inspected_by BIGINT UNSIGNED NULL,
    inspected_at TIMESTAMP NULL,
    shared_by BIGINT UNSIGNED NULL,
    shared_at TIMESTAMP NULL,
    UNIQUE KEY uq_consumption_handover (request_id, po_number),
    KEY ix_consumption_company_stage (company_id, stage),
    FOREIGN KEY (request_id) REFERENCES design_consumption_requests(request_id),
    FOREIGN KEY (sent_by) REFERENCES users(user_id),
    FOREIGN KEY (received_by) REFERENCES users(user_id),
    FOREIGN KEY (inspected_by) REFERENCES users(user_id),
    FOREIGN KEY (shared_by) REFERENCES users(user_id)
) ENGINE = InnoDB;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT module_id, '/yarn/consumption', 'Consumption Handovers', NULL, 15
FROM modules WHERE module_key = 'yarn'
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), sort_order = VALUES(sort_order), is_active = 1;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT module_id, '/quality/consumption', 'Consumption QC', NULL, 35
FROM modules WHERE module_key = 'quality'
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), sort_order = VALUES(sort_order), is_active = 1;

-- Record the original migration checksums and retain existing applied timestamps.
INSERT INTO schema_migrations (filename, checksum) VALUES
    ('098_buyer_po_batch_sources.sql', '09101974520752620fe7ee23fcf71d4eb87c7b7ab483f7853e5070cee07388d7'),
    ('099_yarn_consumption_sheets.sql', 'fa53e7817b47dbe637ef8e52492317f760002d2583729262416ff84cbd243fa7'),
    ('100_consumption_handovers.sql', 'c2564ccf0accf5561128acf99884a3798caea492dfe632117cc05186f0e67465')
ON DUPLICATE KEY UPDATE checksum = VALUES(checksum);

SELECT filename, checksum FROM schema_migrations
WHERE filename IN ('098_buyer_po_batch_sources.sql', '099_yarn_consumption_sheets.sql', '100_consumption_handovers.sql')
ORDER BY filename;

SELECT table_name FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_name IN ('po_buyer_document_sources', 'design_consumption_breakdowns', 'consumption_handovers', 'audit_logs')
ORDER BY table_name;

SHOW COLUMNS FROM design_consumption_items LIKE 'consumption_per_unit';
