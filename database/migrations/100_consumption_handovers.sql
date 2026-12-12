USE `linkin_ai_erp`;

-- A per-dozen figure such as 2.48 / 12 must survive storing a per-piece recipe.
-- Keep the existing nine integer digits and retain eight fractional digits.
ALTER TABLE design_consumption_items MODIFY consumption_per_unit DECIMAL(17,8) NOT NULL;

-- Direct consumption-sheet handovers. PI procurement remains a separate flow.
CREATE TABLE consumption_handovers (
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
SELECT module_id, '/yarn/consumption', 'Consumption Handovers', NULL, 15 FROM modules WHERE module_key = 'yarn';
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT module_id, '/quality/consumption', 'Consumption QC', NULL, 35 FROM modules WHERE module_key = 'quality';
