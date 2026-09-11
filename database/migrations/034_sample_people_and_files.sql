-- =============================================================================
--  Linkin AI ERP  ·  Migration 034  ·  Sample People and Files
-- -----------------------------------------------------------------------------
--  WHAT THIS IMPLEMENTS
--
--  Three things the status board asked for once people started using it.
--
--  1. NAMES BECOME PEOPLE
--     Migration 033 kept the merchandiser and the designer as typed names,
--     because that is what the workbook has. Typed names cannot be filtered,
--     counted or held to account — "MOMINUL/ UZZAL", "MOMINUL/UZZAL" and
--     "Mominul" are three different merchandisers as far as a report is
--     concerned. They become users here.
--
--     The typed columns stay. They are what an imported sheet lands in when the
--     person named on it has no login — a contractor, someone who has left, a
--     buyer-side designer — and dropping them would lose that row's owner
--     entirely. The screen offers the list of users; the text is the fallback.
--
--  2. TWO MERCHANDISERS, NOT ONE
--     The sheets say "SHAZAL/MAHFUZ" and "MOMINUL/ UZZAL" — a pair shares the
--     file. One column cannot hold two people, so there is a second.
--
--  3. FILES
--     A sample is a physical thing being judged on how it looks. The comment
--     that matters is usually a photograph of the garment with the buyer's
--     marks on it, or their comment sheet as a PDF. Until now there was
--     nowhere to put either, so they lived in someone's email.
--
--     The architecture puts files in object storage with a checksum and only
--     their metadata here, exactly as source_files (migration 022) already
--     does for ingested buyer files — so this table follows that table's
--     column names rather than inventing its own.
--
--  Depends  : 033
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  sample_rounds — the people, as people
-- -----------------------------------------------------------------------------
ALTER TABLE sample_rounds
    ADD COLUMN merchandiser_2_id BIGINT UNSIGNED NULL
        COMMENT 'The second of a pair — the sheets are owned by two people as often as by one'
        AFTER merchandiser_id,
    ADD COLUMN designer_id BIGINT UNSIGNED NULL
        COMMENT 'The knit designer who developed the style; designer_name is the fallback for someone with no login'
        AFTER merchandiser_name,

    ADD KEY idx_sample_merchandiser_2 (merchandiser_2_id),
    ADD KEY idx_sample_designer (designer_id, status),

    ADD CONSTRAINT fk_sample_merchandiser_2
        FOREIGN KEY (merchandiser_2_id) REFERENCES users (user_id)
        ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT fk_sample_designer
        FOREIGN KEY (designer_id) REFERENCES users (user_id)
        ON DELETE SET NULL ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  sample_attachments
--
--  The file itself is not in the database — only where it was put, what it was
--  called when it arrived and who put it there. A photograph of a garment is
--  measured in megabytes and a row is measured in bytes; keeping the two apart
--  is what stops a backup of the schema taking an hour.
--
--  The stored name is not the uploaded name. A buyer's file is called
--  "IMG_2451.jpg" or "comments (2).pdf", and letting either reach the disk
--  invites both collisions and paths that were never meant to be paths.
-- -----------------------------------------------------------------------------
CREATE TABLE sample_attachments (
    attachment_id   BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    sample_round_id BIGINT UNSIGNED   NOT NULL,
    kind            ENUM('Sample Photo','Buyer Comment','Tech Pack','Other')
                                      NOT NULL DEFAULT 'Other'
                                      COMMENT 'What the file is, so a screen can show the photographs first',
    file_name       VARCHAR(255)      NOT NULL  COMMENT 'The name it arrived with, shown to people',
    storage_path    VARCHAR(500)      NOT NULL  COMMENT 'Where it actually sits in the file store',
    mime_type       VARCHAR(120)          NULL,
    file_size_bytes BIGINT UNSIGNED   NOT NULL DEFAULT 0,
    checksum_sha256 CHAR(64)              NULL
                                      COMMENT 'So a file replaced beneath its record is detectable by an integrity sweep',
    caption         VARCHAR(255)          NULL,
    uploaded_by     BIGINT UNSIGNED       NULL,
    uploaded_at     TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (attachment_id),
    UNIQUE KEY uq_sample_attachment_path (storage_path),
    KEY idx_sample_attachment_checksum (checksum_sha256),
    KEY idx_sample_attachment_round (sample_round_id, kind),

    CONSTRAINT fk_sa_attachment_round
        FOREIGN KEY (sample_round_id) REFERENCES sample_rounds (sample_round_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_sa_attachment_user
        FOREIGN KEY (uploaded_by) REFERENCES users (user_id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Photographs and documents attached to a sample round.';


-- -----------------------------------------------------------------------------
--  vw_sample_status_report — the people resolved, the rounds counted, the
--  files counted.
--
--  total_rounds_for_style is what tells a reader that a sample on its fourth
--  attempt is not going well. The sheet cannot show it, because a spreadsheet
--  row does not know about its siblings.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_sample_status_report AS
SELECT
    sr.sample_round_id,
    sr.company_id,
    c.company_code,
    sr.buyer_id,
    b.buyer_name,
    sr.brand,
    COALESCE(sr.brand, b.buyer_name)                        AS report_group,
    sr.merchandiser_id,
    sr.merchandiser_2_id,

    -- A pair reads as a pair, exactly as the sheet writes it.
    COALESCE(
        NULLIF(CONCAT_WS(' / ', u1.full_name, u2.full_name), ''),
        sr.merchandiser_name
    )                                                       AS merchandiser,
    sr.designer_id,
    COALESCE(ud.full_name, sr.designer_name)                AS designer,
    sr.style_id,
    st.style_no,
    st.style_name,
    sr.sample_type_id,
    stp.type_name                                           AS sample_type,
    sr.sample_name,
    sr.round_number,
    (SELECT COUNT(*) FROM sample_rounds x
      WHERE x.company_id = sr.company_id
        AND x.buyer_id   = sr.buyer_id
        AND x.style_id   = sr.style_id)                     AS total_rounds_for_style,
    sr.sample_qty                                           AS qty_required,
    sr.yarn_position,
    sr.yarn_in_house,
    sr.trims_position,
    sr.trims_in_house,
    sr.required_by_date                                     AS required_ex_factory_date,
    sr.tp_sending_date,
    sr.received_date                                        AS receiving_date,
    sr.submitted_date,
    sr.priority,
    sr.priority_note,
    sr.merchandiser_comment,
    sr.remarks,
    sr.status,
    sa.decision,
    sa.decision_date,
    sr.is_final,
    (SELECT COUNT(*) FROM sample_attachments f
      WHERE f.sample_round_id = sr.sample_round_id)         AS attachment_count,

    -- The sheet writes both dates and leaves the arithmetic to whoever reads it.
    CASE
        WHEN sr.received_date IS NULL OR sr.required_by_date IS NULL THEN NULL
        ELSE DATEDIFF(sr.received_date, sr.required_by_date)
    END                                                     AS delay_days,

    -- Still owed, and the date has passed.
    CASE
        WHEN sr.received_date IS NOT NULL                                   THEN 0
        WHEN sr.status IN ('Approved','Cancelled')                          THEN 0
        WHEN sr.required_by_date IS NULL                                    THEN 0
        WHEN sr.required_by_date < CURDATE()                                THEN 1
        ELSE 0
    END                                                     AS is_overdue
FROM sample_rounds sr
JOIN companies              c   ON c.company_id      = sr.company_id
JOIN buyers                 b   ON b.buyer_id        = sr.buyer_id
JOIN styles                 st  ON st.style_id       = sr.style_id
LEFT JOIN users             u1  ON u1.user_id        = sr.merchandiser_id
LEFT JOIN users             u2  ON u2.user_id        = sr.merchandiser_2_id
LEFT JOIN users             ud  ON ud.user_id        = sr.designer_id
LEFT JOIN sample_types      stp ON stp.sample_type_id = sr.sample_type_id
LEFT JOIN sample_approvals  sa  ON sa.sample_round_id = sr.sample_round_id;
