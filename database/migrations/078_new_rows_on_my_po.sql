-- =============================================================================
--  Linkin AI ERP  ·  Migration 078  ·  New Rows On My PO
-- -----------------------------------------------------------------------------
--  On My PO a merchandiser adds an order the way they would on the sheet: a
--  new row under their others, typed in. Until they send it, it is not an
--  order — only what they typed — so it is kept as a draft with no order
--  behind it: `po_id` is empty, `new_row` names the row among their new ones,
--  and `schedule_month` says which month sheet it is on.
--
--  Sending it raises the order, on its month of the master schedule, waiting
--  for the GM like any order somebody else raises.
--
--  Depends  : 077
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

ALTER TABLE my_po_drafts
    DROP FOREIGN KEY fk_my_po_drafts_po;

ALTER TABLE my_po_drafts
    MODIFY po_id BIGINT UNSIGNED NULL COMMENT 'The order typed on; empty for a new row that is not an order yet',
    ADD COLUMN new_row VARCHAR(40) NULL COMMENT 'Which new row, for a row not yet an order: 2026-10:1' AFTER po_id,
    ADD COLUMN schedule_month DATE NULL COMMENT 'The month sheet a new row is on' AFTER new_row,
    DROP INDEX uq_my_po_drafts_cell,
    ADD UNIQUE KEY uq_my_po_drafts_cell (user_id, po_id, new_row, column_key),
    ADD CONSTRAINT fk_my_po_drafts_po FOREIGN KEY (po_id) REFERENCES purchase_orders (po_id) ON DELETE CASCADE;

SELECT COUNT(*) AS drafts FROM my_po_drafts;
