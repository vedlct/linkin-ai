-- One source file/style can feed only one new order per company. Keep the
-- checksum-derived key even when the OCR file is later removed from the queue.
USE `linkin_ai_erp`;

CREATE TABLE IF NOT EXISTS po_buyer_document_sources (
    company_id TINYINT UNSIGNED NOT NULL,
    source_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    po_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (company_id, source_key),
    CONSTRAINT fk_buyer_doc_source_po
        FOREIGN KEY (po_id) REFERENCES purchase_orders (po_id) ON DELETE CASCADE
) ENGINE = InnoDB;
