-- =============================================================================
--  Linkin AI ERP  ·  Migration 077  ·  My PO Drafts
-- -----------------------------------------------------------------------------
--  On My PO a merchandiser works on their own orders the way they would on
--  their own copy of the sheet: they type, and what they typed stays theirs
--  until they choose to send it. Picking rows and pressing Send turns those
--  rows' edits into changes waiting for the GM, exactly as a change made on
--  the order form waits.
--
--  What they have typed and not yet sent is kept here, one row per cell, so it
--  is still there tomorrow. Sending it empties it.
--
--  Depends  : 076
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS my_po_drafts (
    draft_id    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id     BIGINT UNSIGNED NOT NULL,
    po_id       BIGINT UNSIGNED NOT NULL,
    column_key  VARCHAR(40)     NOT NULL COMMENT 'The sheet column, as the schedule names it',
    value       TEXT            NULL     COMMENT 'What they typed, as the sheet sends it: a date as 2026-10-02',
    updated_at  TIMESTAMP       NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (draft_id),
    UNIQUE KEY uq_my_po_drafts_cell (user_id, po_id, column_key),
    KEY ix_my_po_drafts_po (po_id),
    CONSTRAINT fk_my_po_drafts_po FOREIGN KEY (po_id) REFERENCES purchase_orders (po_id) ON DELETE CASCADE,
    CONSTRAINT fk_my_po_drafts_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='What a merchandiser has typed on My PO and not yet sent to the GM';

SELECT COUNT(*) AS drafts FROM my_po_drafts;
