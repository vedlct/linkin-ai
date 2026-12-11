-- =============================================================================
--  Linkin AI ERP  ·  Migration 079  ·  Asking To Take An Order Off
-- -----------------------------------------------------------------------------
--  A merchandiser deleting a row on My PO is asking for that order to come off
--  the master schedule. Like any other change from them it waits for the GM:
--  sent, it is a request of its own kind, and the GM's yes takes the order off
--  the schedule the way deleting its row on the sheet does — archived, never
--  erased.
--
--  Until it is sent the deletion is theirs alone, kept with their other drafts
--  as the column __remove.
--
--  Depends  : 078
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

ALTER TABLE schedule_change_requests
    MODIFY kind ENUM('cell','new_row','remove_row') NOT NULL DEFAULT 'cell'
        COMMENT 'One cell of an order already on the sheet, a whole order new to it, or an order to take off it';

SELECT COUNT(*) AS change_requests FROM schedule_change_requests;
