-- Consumption workflow update: live MySQL upgrade.
-- Requires migration 099_yarn_consumption_sheets.sql to be installed already.
-- Back up the live database first. Change USE below if its name differs.
-- Run the entire file in phpMyAdmin > SQL or through the mysql client.
-- Contains schema/menu changes only: no demo data or password updates.
-- CREATE/menu inserts can be rerun; an existing handover table is not rebuilt.
-- MySQL DDL commits automatically; this script is not a rollback transaction.
USE `linkin_ai_erp`;

-- A per-dozen figure such as 2.48 / 12 must survive storing a per-piece recipe.
-- Keep the existing nine integer digits and retain eight fractional digits.
ALTER TABLE design_consumption_items MODIFY consumption_per_unit DECIMAL(17,8) NOT NULL;

-- Direct consumption-sheet handovers. PI procurement remains a separate flow.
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
) ENGINE=InnoDB;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT module_id, '/yarn/consumption', 'Consumption Handovers', NULL, 15 FROM modules WHERE module_key = 'yarn'
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), sort_order = VALUES(sort_order), is_active = 1;
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT module_id, '/quality/consumption', 'Consumption QC', NULL, 35 FROM modules WHERE module_key = 'quality'
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), sort_order = VALUES(sort_order), is_active = 1;

-- Record the source migration after the upgrade completes.
INSERT INTO schema_migrations (filename, checksum)
VALUES ('100_consumption_handovers.sql', 'c2564ccf0accf5561128acf99884a3798caea492dfe632117cc05186f0e67465')
ON DUPLICATE KEY UPDATE checksum = VALUES(checksum);

-- Verify the installation.
SHOW COLUMNS FROM design_consumption_items LIKE 'consumption_per_unit';
SHOW TABLES LIKE 'consumption_handovers';
SELECT route, screen_name, is_active
FROM screens WHERE route IN ('/yarn/consumption', '/quality/consumption');