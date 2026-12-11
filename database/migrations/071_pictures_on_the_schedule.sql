-- =============================================================================
--  Linkin AI ERP  ·  Migration 071  ·  Pictures On The Schedule
-- -----------------------------------------------------------------------------
--  The client's workbook has pictures pasted on it: a production summary
--  somebody photographed off a whiteboard, a table copied in from an email.
--  Nine of them, a megabyte and a half between them.
--
--  The schedule saves itself every time somebody stops typing, and it saves
--  whole. With the pictures inside it every one of those saves would carry the
--  megabyte and a half back up again, unchanged, to say that a quantity is now
--  4,250.
--
--  So a picture is kept once, here, under the fingerprint of its own contents,
--  and the workbook holds the fingerprint. A picture pasted in tomorrow is sent
--  up the one time it is new. The same picture pasted on three sheets is one
--  row.
--
--  Depends  : 070
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS schedule_workbook_assets (
    asset_hash  CHAR(64)     NOT NULL COMMENT 'SHA-256 of the contents, in hex',
    mime_type   VARCHAR(60)  NOT NULL,
    content     LONGBLOB     NOT NULL,
    created_by  BIGINT UNSIGNED NULL,
    created_at  TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (asset_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Pictures placed on the master schedule, each kept once';

SELECT COUNT(*) AS pictures_kept FROM schedule_workbook_assets;
