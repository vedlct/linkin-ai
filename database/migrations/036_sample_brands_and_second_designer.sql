-- =============================================================================
--  Linkin AI ERP  ·  Migration 036  ·  Buyer Brands, and a Second Designer
-- -----------------------------------------------------------------------------
--  WHAT THIS IMPLEMENTS
--
--  1. BRAND BECOMES A THING, NOT A SPELLING
--     The status workbook's 1,843 rows hold 53 distinct brand labels, and some
--     of those are the same brand twice:
--
--         VEROMODA / VEROMOIDA
--         LLOYDS MENS / LLYODS MENS / LLYODS
--         CONTEMPO-BEACH RIOT / CONTEMPO-BEAH RIOT
--         E. TUCCI / EMIDIO-TUCCI
--         LLOYDS LADIES / LLYODS LADIES
--
--     A typed brand cannot be filtered or counted, and the status board is cut
--     by brand — so a misspelling silently becomes a second sheet. buyer_brands
--     gives each one an identity under its buyer; sample_rounds.brand keeps the
--     typed text for rows that arrived from a spreadsheet naming something the
--     list does not have yet.
--
--     Brands belong to a buyer, not to the world: "WOMAN" under El Corte Inglés
--     and "WOMAN" under someone else would be different products with the same
--     word on them.
--
--  2. A SECOND DESIGNER
--     The workbook writes designers in pairs as often as it writes merchandisers
--     that way — "SHOHAG/NOBIN", "JAHIR/ MONIR". Migration 034 gave the
--     merchandiser a second column and left the designer with one. This is that
--     asymmetry corrected. Three-person teams ("SHOHAG/ALMAS/SHADEK", "HALIM AND
--     TEAM") still fall back to designer_name, which is what it is for.
--
--  Depends  : 033, 034
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  buyer_brands
-- -----------------------------------------------------------------------------
CREATE TABLE buyer_brands (
    brand_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    buyer_id     BIGINT UNSIGNED   NOT NULL,
    brand_code   VARCHAR(40)       NOT NULL  COMMENT 'Short handle, unique within the buyer',
    brand_name   VARCHAR(80)       NOT NULL  COMMENT 'As it should read on the status sheet',
    description  VARCHAR(200)          NULL,
    is_active    BOOLEAN           NOT NULL DEFAULT 1,
    sort_order   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    created_at   TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (brand_id),
    UNIQUE KEY uq_brand_code (buyer_id, brand_code),
    KEY idx_brand_active (buyer_id, is_active, sort_order),

    CONSTRAINT fk_brand_buyer
        FOREIGN KEY (buyer_id) REFERENCES buyers (buyer_id)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Brands a buyer orders under. The status board is cut along these.';


-- -----------------------------------------------------------------------------
--  sample_rounds — the brand as a reference, the designer as a pair
-- -----------------------------------------------------------------------------
ALTER TABLE sample_rounds
    ADD COLUMN brand_id BIGINT UNSIGNED NULL
        COMMENT 'The brand chosen from the buyer''s list; brand holds the typed text when there is none'
        AFTER brand,
    ADD COLUMN designer_2_id BIGINT UNSIGNED NULL
        COMMENT 'The other half of a designer pair — "SHOHAG/NOBIN"'
        AFTER designer_id,

    ADD KEY idx_sample_brand_id (brand_id),
    ADD KEY idx_sample_designer_2 (designer_2_id),

    ADD CONSTRAINT fk_sample_brand
        FOREIGN KEY (brand_id) REFERENCES buyer_brands (brand_id)
        ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT fk_sample_designer_2
        FOREIGN KEY (designer_2_id) REFERENCES users (user_id)
        ON DELETE SET NULL ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  vw_sample_status_report — the brand and both designers resolved
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_sample_status_report AS
SELECT
    sr.sample_round_id,
    sr.company_id,
    c.company_code,
    sr.buyer_id,
    b.buyer_name,
    sr.brand_id,

    -- The chosen brand first, the typed one only where nothing was chosen.
    COALESCE(br.brand_name, sr.brand)                       AS brand,
    COALESCE(br.brand_name, sr.brand, b.buyer_name)         AS report_group,
    sr.merchandiser_id,
    sr.merchandiser_2_id,

    -- A pair reads as a pair, exactly as the sheet writes it.
    COALESCE(
        NULLIF(CONCAT_WS(' / ', u1.full_name, u2.full_name), ''),
        sr.merchandiser_name
    )                                                       AS merchandiser,
    sr.designer_id,
    sr.designer_2_id,
    COALESCE(
        NULLIF(CONCAT_WS(' / ', ud.full_name, ud2.full_name), ''),
        sr.designer_name
    )                                                       AS designer,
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
LEFT JOIN buyer_brands      br  ON br.brand_id       = sr.brand_id
LEFT JOIN users             u1  ON u1.user_id        = sr.merchandiser_id
LEFT JOIN users             u2  ON u2.user_id        = sr.merchandiser_2_id
LEFT JOIN users             ud  ON ud.user_id        = sr.designer_id
LEFT JOIN users             ud2 ON ud2.user_id       = sr.designer_2_id
LEFT JOIN sample_types      stp ON stp.sample_type_id = sr.sample_type_id
LEFT JOIN sample_approvals  sa  ON sa.sample_round_id = sr.sample_round_id;
