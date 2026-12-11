USE `linkin_ai_erp`;

ALTER TABLE design_consumption_requests
    ADD COLUMN sheet_details JSON NULL AFTER remarks;

ALTER TABLE design_consumption_items
    ADD COLUMN combo_name VARCHAR(100) NULL AFTER size_id,
    ADD COLUMN yarn_colour_name VARCHAR(120) NULL AFTER combo_name,
    ADD COLUMN yarn_colour_code VARCHAR(80) NULL AFTER yarn_colour_name,
    ADD COLUMN yarn_composition VARCHAR(255) NULL AFTER yarn_colour_code,
    DROP INDEX uq_dci_line,
    ADD UNIQUE KEY uq_dci_line (request_id, material_id, colour_id, size_id, combo_name, yarn_colour_name, yarn_colour_code);

CREATE TABLE design_consumption_breakdowns (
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
        FOREIGN KEY (request_id) REFERENCES design_consumption_requests (request_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB;
