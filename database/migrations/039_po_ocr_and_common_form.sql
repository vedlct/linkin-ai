-- =============================================================================
--  Linkin AI ERP  ·  Migration 039  ·  PO Reading by OCR, and the Common Form
-- -----------------------------------------------------------------------------
--  WHAT CHANGED SINCE MIGRATION 022
--
--  022 built the ingestion pipeline on one assumption, recorded in its own
--  settings: "Q28 — buyer PDFs are digitally generated; no OCR path is
--  required." That has stopped being true. The client now has an OCR service of
--  their own, and the files that arrive include scans and photographs as well as
--  generated PDFs. A pipeline that can only read a PDF's embedded text refuses
--  exactly the documents a person most needs help with.
--
--  So the pipeline gains a front door: the file goes to OCR, and what comes back
--  is text plus the tables the service recognised, which is what the extractor
--  then reads. Everything after that is unchanged — the file is still kept
--  whole in source_files, the result still lands in po_staging for a person to
--  confirm, and nothing reaches purchase_orders without that confirmation.
--
--  THE COMMON FORM, AND WHY IT IS DATA
--
--  Ten purchase orders from seven buyers were read side by side: BESTSELLER
--  (JACK & JONES, JJXX), CELIO, MGF (Victoria's Secret and Lane Bryant), Global
--  Management Services, Strauss, Beaumanoir (BONOBO) and Kariban. They look
--  nothing alike — German, French and English; one line per size, one row per
--  colour with sizes across the columns, or a store-by-store matrix — but under
--  the layout they say the same twenty-odd things, and every one of them ends in
--  the same place: a quantity, for a colour, in a size, at a price.
--
--  That is the common form. It is held in po_field_definitions rather than
--  written into a screen, for three reasons:
--
--    · every buyer fills in a different subset, and a form built in code would
--      either show a merchandiser thirty empty boxes or hide what one buyer
--      actually sends;
--    · the client asked to be able to add a field themselves — a buyer starts
--      sending an RFID supplier or a floorset date, and waiting for a release to
--      record it means it goes in the remarks box and is never reportable;
--    · the same catalogue is what the extractor reads by. A field's synonyms
--      live beside the field, so teaching the parser that CELIO writes
--      "Purchase Order Nr" is adding a word to a row, not editing PHP.
--
--  WHAT IS DELIBERATELY NOT HERE
--
--  No automatic creation of purchase orders. OCR gets a character wrong now and
--  then — reading these ten, it turned CELIO's "Origin of Fabric" into "Original
--  of Fabric" — and an order is a commitment to make several thousand garments.
--  Every extracted value carries its confidence and the page it came from, and a
--  merchandiser confirms the order into existence.
--
--  Depends  : 022, 023
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  source_files — what the OCR service gave back
--
--  The text is kept, not merely used. When a figure is disputed six months later
--  the argument is settled by three things side by side: the original file, what
--  the machine read out of it, and what the person confirmed. Storing only the
--  third leaves the other two to memory.
-- -----------------------------------------------------------------------------
ALTER TABLE source_files
    ADD COLUMN document_kind ENUM('purchase_order','invoice','packing_list','other')
        NOT NULL DEFAULT 'purchase_order'
        COMMENT 'What the file is. The same pipeline will read more than orders'
        AFTER file_type,

    ADD COLUMN ocr_status ENUM('Not Required','Pending','Running','Completed','Failed')
        NOT NULL DEFAULT 'Not Required'
        COMMENT 'Not Required for spreadsheets, which are read directly'
        AFTER parse_status,
    ADD COLUMN ocr_provider VARCHAR(60) NULL
        COMMENT 'Which service read it, so a change of provider is traceable'
        AFTER ocr_status,
    ADD COLUMN ocr_page_count SMALLINT UNSIGNED NULL AFTER ocr_provider,
    ADD COLUMN ocr_text LONGTEXT NULL
        COMMENT 'Every page the service read, in order'
        AFTER ocr_page_count,
    ADD COLUMN ocr_tables LONGTEXT NULL
        COMMENT 'The tables the service recognised, as JSON. LONGTEXT not JSON: a 27-page order exceeds what is comfortable to validate on every write',
    ADD COLUMN ocr_started_at DATETIME NULL,
    ADD COLUMN ocr_completed_at DATETIME NULL,
    ADD COLUMN ocr_error VARCHAR(500) NULL,

    ADD KEY idx_sf_ocr (company_id, ocr_status, received_at);


-- -----------------------------------------------------------------------------
--  po_field_definitions — the common form
--
--  One row per thing a purchase order can say. is_core marks the twenty-odd that
--  every buyer says in some words or other; the rest are a buyer's own, added by
--  a merchandiser when a buyer starts sending something new.
-- -----------------------------------------------------------------------------
CREATE TABLE po_field_definitions (
    field_id        SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    field_key       VARCHAR(60)       NOT NULL
                    COMMENT 'Stable name used by the extractor and the API. Never shown to a person',
    label           VARCHAR(80)       NOT NULL
                    COMMENT 'What the form calls it',
    section         VARCHAR(40)       NOT NULL
                    COMMENT 'Which part of the form it belongs in: order, style, commercial, delivery, production',
    data_type       ENUM('text','number','date','money','boolean','longtext')
                                      NOT NULL DEFAULT 'text',

    -- NULL means every buyer. A buyer id means this field is that buyer's own,
    -- which is what keeps one buyer's twelve extra boxes off everyone's form.
    buyer_id        BIGINT UNSIGNED       NULL,
    company_id      TINYINT UNSIGNED      NULL
                    COMMENT 'NULL = both companies',

    is_core         BOOLEAN           NOT NULL DEFAULT 0
                    COMMENT '1 for the fields common to every buyer studied',
    is_required     BOOLEAN           NOT NULL DEFAULT 0
                    COMMENT 'Must be filled before the order can be confirmed',
    is_line_field   BOOLEAN           NOT NULL DEFAULT 0
                    COMMENT '1 for the fields that belong to a colour/size line, not to the order',
    is_active       BOOLEAN           NOT NULL DEFAULT 1,
    sort_order      SMALLINT UNSIGNED NOT NULL DEFAULT 100,

    -- What the extractor looks for. The buyers write the same field a dozen
    -- ways — "Order no.", "Purchase Order Nr", "Bestellnr.", "CPO Number" — and
    -- the list of ways lives beside the field rather than inside the parser.
    synonyms        JSON                  NULL
                    COMMENT 'Labels seen in buyer documents, lowercased, without punctuation',
    pattern         VARCHAR(255)          NULL
                    COMMENT 'Optional regular expression for a value with no label at all',

    maps_to_column  VARCHAR(60)           NULL
                    COMMENT 'The purchase_orders column this becomes on confirmation. NULL = kept as an extra',
    options         JSON                  NULL
                    COMMENT 'Allowed values, for a field that is a choice',
    help_text       VARCHAR(255)          NULL,

    created_by      BIGINT UNSIGNED       NULL,
    created_at      TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (field_id),
    UNIQUE KEY uq_po_field (field_key, buyer_id),
    KEY idx_po_field_form (is_active, section, sort_order),
    KEY idx_po_field_buyer (buyer_id, is_active),

    CONSTRAINT fk_pfd_buyer
        FOREIGN KEY (buyer_id)   REFERENCES buyers (buyer_id)      ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pfd_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pfd_user
        FOREIGN KEY (created_by) REFERENCES users (user_id)        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'The purchase order form, held as data so a buyer''s own field can be added without a release.';


-- -----------------------------------------------------------------------------
--  po_staging_values — what was read, and what the person made of it
--
--  One row per field per staged order. Both values are kept: extracted_value is
--  what the machine said and never changes, final_value is what the merchandiser
--  settled on. The difference between them is the only honest measure of how
--  well the reading works, and it is what tells us which synonym to add next.
-- -----------------------------------------------------------------------------
CREATE TABLE po_staging_values (
    value_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    staging_id      BIGINT UNSIGNED   NOT NULL,
    field_key       VARCHAR(60)       NOT NULL
                    COMMENT 'Matches po_field_definitions.field_key. Not a foreign key: a field may be retired while the orders read under it remain',

    extracted_value VARCHAR(1000)         NULL
                    COMMENT 'Exactly as read. Never edited',
    final_value     VARCHAR(1000)         NULL
                    COMMENT 'What the merchandiser confirmed. NULL until they touch it',

    confidence      DECIMAL(5,2)          NULL
                    COMMENT '0-100. Low values are what the review screen puts in front of a person first',
    source_page     SMALLINT UNSIGNED     NULL,
    source_label    VARCHAR(160)          NULL
                    COMMENT 'The words in the document this was read from — "Bestellnr.", "CPO Number"',
    was_corrected   BOOLEAN           NOT NULL DEFAULT 0,

    created_at      TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (value_id),
    UNIQUE KEY uq_staging_field (staging_id, field_key),
    KEY idx_psv_confidence (staging_id, confidence),

    CONSTRAINT fk_psv_staging
        FOREIGN KEY (staging_id) REFERENCES po_staging (staging_id) ON DELETE CASCADE ON UPDATE CASCADE,

    CONSTRAINT chk_psv_confidence CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 100))
) ENGINE = InnoDB
  COMMENT = 'Every field read from a document, with what it was read from and how sure the reading was.';


-- -----------------------------------------------------------------------------
--  purchase_order_extras — the buyer's own fields, on the live order
--
--  A field with no maps_to_column has nowhere to go in purchase_orders, and
--  widening that table for every buyer's floorset date would be the wrong trade.
--  These are reportable, filterable and exportable all the same.
-- -----------------------------------------------------------------------------
CREATE TABLE purchase_order_extras (
    extra_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    po_id           BIGINT UNSIGNED   NOT NULL,
    field_key       VARCHAR(60)       NOT NULL,
    field_value     VARCHAR(1000)         NULL,
    source_file_id  BIGINT UNSIGNED       NULL
                    COMMENT 'The document it came from, where it was not typed by hand',
    created_by      BIGINT UNSIGNED       NULL,
    created_at      TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (extra_id),
    UNIQUE KEY uq_po_extra (po_id, field_key),
    KEY idx_poe_field (field_key),

    CONSTRAINT fk_poe_po
        FOREIGN KEY (po_id)          REFERENCES purchase_orders (po_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_poe_file
        FOREIGN KEY (source_file_id) REFERENCES source_files (file_id)  ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_poe_user
        FOREIGN KEY (created_by)     REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Buyer-specific fields carried onto a live order without widening purchase_orders.';


-- -----------------------------------------------------------------------------
--  po_staging_lines — what the studied documents put on a line
-- -----------------------------------------------------------------------------
ALTER TABLE po_staging_lines
    ADD COLUMN line_ref VARCHAR(40) NULL
        COMMENT 'The buyer''s own line number — MGF writes 10, 20, 30; Strauss writes Pos. 1'
        AFTER source_row_no,
    ADD COLUMN colour_code VARCHAR(40) NULL
        COMMENT 'BESTSELLER writes 18-0107 TCX, GMS writes 330'
        AFTER colour_text,
    ADD COLUMN destination VARCHAR(120) NULL
        COMMENT 'Where this line goes: a country for BESTSELLER, a store for GMS'
        AFTER country_code,
    ADD COLUMN pack_qty DECIMAL(10,2) NULL
        COMMENT 'Pieces per pack or per carton',
    ADD COLUMN box_count DECIMAL(10,2) NULL,
    ADD COLUMN line_amount DECIMAL(16,2) NULL
        COMMENT 'Quantity at the line price, as the document states it — kept to check our own arithmetic against theirs',
    ADD COLUMN confidence DECIMAL(5,2) NULL,
    ADD COLUMN source_page SMALLINT UNSIGNED NULL;


-- -----------------------------------------------------------------------------
--  po_staging — how the reading went
-- -----------------------------------------------------------------------------
ALTER TABLE po_staging
    ADD COLUMN fields_extracted SMALLINT UNSIGNED NOT NULL DEFAULT 0
        COMMENT 'How many of the form''s fields the document answered'
        AFTER match_confidence,
    ADD COLUMN fields_required_missing SMALLINT UNSIGNED NOT NULL DEFAULT 0
        COMMENT 'Required fields still empty. Non-zero blocks confirmation',
    ADD COLUMN detected_buyer_text VARCHAR(160) NULL
        COMMENT 'The words the buyer was recognised from, when no buyer matched';


-- -----------------------------------------------------------------------------
--  THE COMMON FORM
--
--  Read out of the ten documents. Every field below appears in at least two of
--  the seven buyers' orders; the synonyms are the exact words those documents
--  use, so the extractor recognises them without a per-buyer parser.
-- -----------------------------------------------------------------------------

-- ---- Section: order -------------------------------------------------------
INSERT INTO po_field_definitions
    (field_key, label, section, data_type, is_core, is_required, sort_order, maps_to_column, synonyms, help_text) VALUES

('po_number', 'PO Number', 'order', 'text', 1, 1, 10, 'po_number',
 JSON_ARRAY('order no', 'order number', 'purchase order nr', 'purchase order no', 'purchase order number',
            'po number', 'po no', 'bestellnr', 'cpo number', 'order id', 'purchase order n'),
 'The buyer''s own number for this order. Every document has one.'),

('customer_po_number', 'Customer PO Number', 'order', 'text', 1, 0, 20, NULL,
 JSON_ARRAY('customer po number', 'cust po', 'reference po', 'cpo order no', 'kunden-nr', 'customer order no'),
 'Where the buyer is a sourcing office, the number their own customer used.'),

('order_date', 'Order Date', 'order', 'date', 1, 1, 30, 'order_date',
 JSON_ARRAY('order date', 'creation date', 'initial order date', 'po-date', 'po date', 'created on',
            'bestelldatum', 'date of order', 'revised order date'),
 NULL),

('brand', 'Brand', 'order', 'text', 1, 0, 40, NULL,
 JSON_ARRAY('brand', 'collection', 'label'),
 'CELIO, JJXX, BONOBO. The buyer may run several.'),

('season', 'Season', 'order', 'text', 1, 0, 50, NULL,
 JSON_ARRAY('season', 'season code', 'collection'),
 'SUMMER 2027, HO26, PE27.'),

('order_type', 'Order Type', 'order', 'text', 0, 0, 60, NULL,
 JSON_ARRAY('order type', 'order stat type', 'order stat. type', 'buy strategy'),
 NULL),

('buyer_contact', 'Buyer Contact', 'order', 'text', 0, 0, 70, NULL,
 JSON_ARRAY('buyer', 'ihr ansprechpartner', 'contact', 'created by', 'purchaser'),
 'The person at the buyer who raised it.'),

-- ---- Section: style -------------------------------------------------------
('style_no', 'Style Number', 'style', 'text', 1, 1, 110, NULL,
 JSON_ARRAY('style', 'style no', 'style number', 'article', 'article no', 'artikelnr', 'art no',
            'customer style number', 'customer style no', 'cpo style number', 'no'),
 'The buyer''s style reference, which is what the order is matched to.'),

('style_name', 'Style Name', 'style', 'text', 1, 0, 120, NULL,
 JSON_ARRAY('name', 'style name', 'description', 'bezeichnung', 'article name', 'product description',
            'style description', 'customer description'),
 NULL),

('product_category', 'Product Category', 'style', 'text', 0, 0, 130, NULL,
 JSON_ARRAY('category', 'class of goods', 'product group', 'class'),
 NULL),

('gender', 'Gender', 'style', 'text', 0, 0, 140, NULL,
 JSON_ARRAY('gender'), NULL),

('gauge', 'Gauge', 'style', 'text', 0, 0, 150, NULL,
 JSON_ARRAY('gauge', 'gg'),
 'A knit order carries it; a woven one does not.'),

('composition', 'Composition', 'style', 'longtext', 1, 0, 160, NULL,
 JSON_ARRAY('composition', 'extended composition', 'shell', 'fabric composition', 'material'),
 NULL),

('hs_code', 'HS / HTS Code', 'style', 'text', 0, 0, 170, NULL,
 JSON_ARRAY('hs code', 'hts', 'hts code', 'customs code'),
 NULL),

-- ---- Section: commercial --------------------------------------------------
('order_qty', 'Order Quantity', 'commercial', 'number', 1, 1, 210, 'order_qty',
 JSON_ARRAY('quantity', 'order quantity', 'order qty', 'total quantity', 'pieces ordered',
            'menge', 'total items', 'purchase order total', 'ordered'),
 'The whole order. The colour and size lines must add up to it.'),

('unit_price', 'Unit Price', 'commercial', 'money', 1, 1, 220, 'unit_price',
 JSON_ARRAY('unit price', 'price per item', 'price/pc', 'einzelpreis', 'factory unit cost',
            'unit purchase', 'fob', 'price'),
 NULL),

('currency', 'Currency', 'commercial', 'text', 1, 0, 230, 'currency_code',
 JSON_ARRAY('currency', 'währung', 'wahrung'),
 NULL),

('order_value', 'Order Value', 'commercial', 'money', 1, 0, 240, NULL,
 JSON_ARRAY('total amount', 'total value', 'order value', 'purchase amount', 'first cost',
            'factory cost', 'total dutiable cost'),
 NULL),

('retail_price', 'Retail Price', 'commercial', 'money', 0, 0, 250, NULL,
 JSON_ARRAY('retail price', 'unit retail', 'rrp'),
 'What the buyer sells it for. Occasionally useful, never ours.'),

('payment_terms', 'Payment Terms', 'commercial', 'text', 1, 0, 260, NULL,
 JSON_ARRAY('payment terms', 'terms of payment', 'settlement conditions', 'zahlungsbedingungen'),
 NULL),

-- ---- Section: delivery ----------------------------------------------------
('delivery_date', 'Delivery Date', 'delivery', 'date', 1, 1, 310, 'delivery_date',
 JSON_ARRAY('delivery date', 'cargo closing date', 'ccd', 'initial delivery date to forwarder',
            'time of delivery to forwarder', 'mast ownership date', 'ship date', 'gac',
            'factory gac date', 'liefertermin', 'ex factory date'),
 'The date the goods must be ready. The one date the whole plan hangs on.'),

('cancel_date', 'Cancel Date', 'delivery', 'date', 0, 0, 320, NULL,
 JSON_ARRAY('cancel date', 'cancellation date', 'delayed delivery date to forwarder'),
 NULL),

('incoterm', 'Incoterm', 'delivery', 'text', 1, 0, 330, NULL,
 JSON_ARRAY('incoterm', 'incoterms', 'terms of delivery', 'delivery terms', 'inco', 'fob point'),
 'FOB, FCA, DDP, DAP.'),

('port_of_loading', 'Port of Loading', 'delivery', 'text', 0, 0, 340, NULL,
 JSON_ARRAY('port of loading', 'port', 'loading port'),
 NULL),

('transport_mode', 'Mode of Transport', 'delivery', 'text', 1, 0, 350, NULL,
 JSON_ARRAY('mode of transp', 'mode of transport', 'transportation', 'shipping mode', 'trans mode',
            'ship mode', 'versandart'),
 'Sea or air, which is the difference between six weeks and six days.'),

('destination', 'Destination', 'delivery', 'text', 0, 0, 360, NULL,
 JSON_ARRAY('destination', 'deliver to', 'delivery address', 'ship to', 'warehouse of delivery',
            'distrib. center', 'delivery addr'),
 NULL),

('country_of_origin', 'Country of Origin', 'delivery', 'text', 1, 0, 370, NULL,
 JSON_ARRAY('country of origin', 'origin', 'made in'),
 NULL),

-- ---- Section: production --------------------------------------------------
('factory', 'Factory / Production Site', 'production', 'text', 1, 0, 410, NULL,
 JSON_ARRAY('production site', 'subsupplier', 'factory', 'factory name', 'produktionsstätte'),
 'Which of the two units makes it — Best Wool or Dynamic Sweater.'),

('packing_instruction', 'Packing Instruction', 'production', 'longtext', 1, 0, 420, NULL,
 JSON_ARRAY('packing instruction', 'packing', 'packaging', 'poly bag status', 'pack mode',
            'storage condition', 'verpackung'),
 NULL),

('remarks', 'Remarks', 'production', 'longtext', 1, 0, 430, 'remarks',
 JSON_ARRAY('remarks', 'comments', 'comment', 'notes', 'note', 'p.o. notes', 'info', 'bemerkung',
            'item notes', 'note/comment to vendor'),
 NULL),

-- ---- Line fields ----------------------------------------------------------
('line_colour', 'Colour', 'line', 'text', 1, 1, 510, NULL,
 JSON_ARRAY('color', 'colour', 'color/descr', 'colour name', 'color + variant name', 'farbe',
            'color description'),
 NULL),

('line_colour_code', 'Colour Code', 'line', 'text', 0, 0, 520, NULL,
 JSON_ARRAY('color code', 'colour code', 'colorway', 'colour reference', 'supplier colour reference'),
 NULL),

('line_size', 'Size', 'line', 'text', 1, 1, 530, NULL,
 JSON_ARRAY('size', 'größe', 'grosse', 'size code', 'taille'),
 NULL),

('line_quantity', 'Quantity', 'line', 'number', 1, 1, 540, NULL,
 JSON_ARRAY('quantity', 'qty', 'order qty', 'pieces ordered', 'menge', 'sku qty', 'anzahl',
            'total items', 'quantity ordered'),
 NULL),

('line_unit_price', 'Line Price', 'line', 'money', 1, 0, 550, NULL,
 JSON_ARRAY('unit price', 'price/pc', 'einzelpreis', 'factory unit cost', 'price', 'unit purchase'),
 NULL),

('line_barcode', 'Barcode / EAN', 'line', 'text', 1, 0, 560, NULL,
 JSON_ARRAY('product barcode', 'barcode', 'ean', 'ean13', 'ean-no', 'upc'),
 NULL),

('line_sku', 'SKU / Article', 'line', 'text', 1, 0, 570, NULL,
 JSON_ARRAY('sku', 'article', 'article no', 'artikelnr', 'cust short sku', 'customer long sku',
            'prepack sku', 'item no'),
 NULL),

('line_destination', 'Line Destination', 'line', 'text', 0, 0, 580, NULL,
 JSON_ARRAY('country', 'store', 'destination', 'ship to', 'warehouse'),
 'BESTSELLER splits a line by country, GMS by store.'),

('line_pack_qty', 'Pieces per Pack', 'line', 'number', 0, 0, 590, NULL,
 JSON_ARRAY('unit pack', 'qty per pack', 'master pack', 'quantity / box', 'karton', 'pack',
            'number of items per package'),
 NULL),

('line_box_count', 'Boxes', 'line', 'number', 0, 0, 600, NULL,
 JSON_ARRAY('box ordered', 'boxes', 'number of package', 'box', 'box barcode ordered'),
 NULL),

('line_amount', 'Line Amount', 'line', 'money', 0, 0, 610, NULL,
 JSON_ARRAY('total amount', 'amount', 'total', 'purchase amount', 'total line cost'),
 NULL);

-- A value with no label beside it.
--
-- Beaumanoir writes "Order No.6224198" with nothing between the two, and CELIO
-- "PURCHASE ORDER N° 60129278" on a line of its own. Both are recognisable by
-- their shape, and the extractor treats a shape as a hunch: it fills the field
-- only where no label was found, and says so with a low confidence.
--
-- Written without a single backslash, and deliberately. A MySQL string literal
-- eats them — '\b' is stored as a backspace and '\s' as an s — so a pattern
-- written the natural way arrives at PHP silently mangled and matches nothing.
-- \s becomes [ ], \d becomes [0-9], and the delimiter is ~ so that a / inside
-- the pattern needs no escape either.
UPDATE po_field_definitions
   SET pattern = '~(?:order|purchase[ ]+order|bestell)[ ]*(?:no|nr|number|n)?[ ]*[.:#°]*[ ]*([A-Z]{0,4}[0-9][A-Z0-9/-]{3,23})~iu'
 WHERE field_key = 'po_number';

-- Beaumanoir writes "Created on 13/08/2026" with no colon between the label and
-- the date, which is the one shape the label reading cannot see. The pattern
-- catches it, and the several other buyers who write a date the same way.
UPDATE po_field_definitions
   SET pattern = '~(?:created on|order date|initial order date|po-date|dated|bestelldatum)[ ]*[:.]?[ ]*([0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{4}-[0-9]{2}-[0-9]{2})~iu'
 WHERE field_key = 'order_date';

UPDATE po_field_definitions SET is_line_field = 1 WHERE section = 'line';


-- -----------------------------------------------------------------------------
--  Settings
-- -----------------------------------------------------------------------------
UPDATE app_settings
   SET setting_value = 'ocr',
       description   = 'Buyer PDFs are read through the OCR service. Migration 039 replaced the digital-only assumption of Q28.'
 WHERE setting_key = 'ingestion.pdf_mode';

INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('ocr.enabled', 'true', 'boolean', 'general',
     'Whether uploaded documents are sent for reading. Off means a person types the order in.'),
    ('ocr.endpoint', 'https://blens.ai:9760', 'string', 'general',
     'The reading service. Configured, not compiled — it moves.'),
    ('ocr.timeout_seconds', '300', 'integer', 'general',
     'A 27-page order took 67 seconds to read. This is the ceiling, not the expectation.'),
    ('ocr.max_file_mb', '25', 'integer', 'general',
     'Larger than any of the ten studied orders by a wide margin.'),
    ('ingestion.min_confidence_auto', '85', 'integer', 'workflow',
     'Below this a staged field is put in front of the merchandiser highlighted. Nothing is ever confirmed automatically.')
ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value);


-- -----------------------------------------------------------------------------
--  sp_confirm_staged_po — the only path from a read document into a live order
--
--  Migration 026 wrote this. It is replaced rather than left alone because the
--  form now has fields of its own and three of its refusals were missing:
--
--    · an order with no usable lines. The old version inserted whichever lines
--      had a matched colour and size and said nothing about the rest, so a
--      document whose colours were all new to us became an order for nothing.
--    · a required field left empty. Which fields are required is data now, and
--      a rule that lives in data can be checked here rather than trusted to
--      whichever screen happens to be calling.
--    · the buyer's own fields being dropped on the floor. They are why the
--      merchandiser remembers to order the RFID tags.
--
--  Still the only path in, and still refusing rather than guessing.
-- -----------------------------------------------------------------------------
DELIMITER $$

DROP PROCEDURE IF EXISTS sp_confirm_staged_po$$
CREATE PROCEDURE sp_confirm_staged_po(
    IN  p_staging_id BIGINT UNSIGNED,
    IN  p_user_id    BIGINT UNSIGNED,
    OUT p_po_id      BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_company_id  TINYINT UNSIGNED;
    DECLARE v_review      VARCHAR(20);
    DECLARE v_po_number   VARCHAR(40);
    DECLARE v_buyer_id    BIGINT UNSIGNED;
    DECLARE v_style_id    BIGINT UNSIGNED;
    DECLARE v_season_id   SMALLINT UNSIGNED;
    DECLARE v_order_type  VARCHAR(10);
    DECLARE v_status_id   TINYINT UNSIGNED;
    DECLARE v_currency    CHAR(3);
    DECLARE v_price       DECIMAL(12,4);
    DECLARE v_order_date  DATE;
    DECLARE v_delivery    DATE;
    DECLARE v_generated   VARCHAR(60);
    DECLARE v_lines       INT;
    DECLARE v_usable      INT;
    DECLARE v_missing     VARCHAR(500);
    -- SIGNAL takes a literal or a variable for MESSAGE_TEXT, never an
    -- expression, so a message with a value in it is built first.
    DECLARE v_message     VARCHAR(600);

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT company_id, review_status, po_number, buyer_id, style_id, season_id,
           order_type, mapped_status_id, currency_code, unit_price, order_date, delivery_date
      INTO v_company_id, v_review, v_po_number, v_buyer_id, v_style_id, v_season_id,
           v_order_type, v_status_id, v_currency, v_price, v_order_date, v_delivery
      FROM po_staging WHERE staging_id = p_staging_id FOR UPDATE;

    IF v_company_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Staged row not found.';
    END IF;

    IF v_review = 'Confirmed' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This row has already been confirmed.';
    END IF;

    IF v_buyer_id IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'The buyer could not be resolved. Fix the row before confirming.';
    END IF;

    -- A required field with nothing in it. The person's answer counts where they
    -- gave one, the machine's where they did not.
    SELECT GROUP_CONCAT(d.label ORDER BY d.sort_order SEPARATOR ', ')
      INTO v_missing
      FROM po_field_definitions d
      LEFT JOIN po_staging_values v
             ON v.staging_id = p_staging_id
            AND v.field_key  = d.field_key
     WHERE d.is_active     = 1
       AND d.is_required   = 1
       AND d.is_line_field = 0
       AND (d.buyer_id IS NULL OR d.buyer_id = v_buyer_id)
       AND (v.value_id IS NULL
            OR TRIM(COALESCE(v.final_value, v.extracted_value, '')) = '');

    IF v_missing IS NOT NULL THEN
        SET v_message = CONCAT('Still to fill in: ', v_missing, '.');
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
    END IF;

    -- An order is a commitment to knit particular garments. Without a line whose
    -- colour and size we recognise there is nothing to knit, and the old version
    -- of this procedure would have written the order anyway and left it empty.
    SELECT COUNT(*),
           SUM(colour_id IS NOT NULL AND size_id IS NOT NULL)
      INTO v_lines, v_usable
      FROM po_staging_lines WHERE staging_id = p_staging_id;

    IF COALESCE(v_lines, 0) = 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'This document has no colour and size lines. Add them before confirming.';
    END IF;

    IF COALESCE(v_usable, 0) = 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'None of the lines have a colour and size we recognise. Match them on the review screen first.';
    END IF;

    IF v_po_number IS NULL OR TRIM(v_po_number) = '' THEN
        CALL sp_next_document_no_company(v_company_id, 'PO', v_generated);
        SET v_po_number = v_generated;
    END IF;

    IF v_status_id IS NULL THEN
        SELECT status_id INTO v_status_id FROM po_statuses WHERE status_code = 'CREATED';
    END IF;

    INSERT INTO purchase_orders
           (company_id, po_number, buyer_id, style_id, season_id, status_id, order_type,
            currency_code, unit_price, order_date, delivery_date, created_by)
    VALUES (v_company_id, v_po_number, v_buyer_id, v_style_id, v_season_id, v_status_id,
            COALESCE(v_order_type, 'BULK'), v_currency, v_price, v_order_date, v_delivery, p_user_id);

    SET p_po_id = LAST_INSERT_ID();

    INSERT INTO po_items (po_id, colour_id, size_id, order_qty, confirmed_qty)
    SELECT p_po_id, l.colour_id, l.size_id, COALESCE(l.quantity, 0), COALESCE(l.quantity, 0)
      FROM po_staging_lines l
     WHERE l.staging_id = p_staging_id
       AND l.colour_id IS NOT NULL
       AND l.size_id IS NOT NULL;

    -- The fields with a column of their own were written above. These are the
    -- rest: the buyer's own, carried across so they survive the confirmation.
    INSERT INTO purchase_order_extras (po_id, field_key, field_value, source_file_id, created_by)
    SELECT p_po_id,
           v.field_key,
           LEFT(COALESCE(v.final_value, v.extracted_value), 1000),
           (SELECT file_id FROM po_staging WHERE staging_id = p_staging_id),
           p_user_id
      FROM po_staging_values v
      JOIN po_field_definitions d
        ON d.field_key = v.field_key
       AND (d.buyer_id IS NULL OR d.buyer_id = v_buyer_id)
     WHERE v.staging_id      = p_staging_id
       AND d.is_line_field   = 0
       AND d.maps_to_column IS NULL
       AND TRIM(COALESCE(v.final_value, v.extracted_value, '')) <> ''
    ON DUPLICATE KEY UPDATE field_value = VALUES(field_value);

    UPDATE po_staging
       SET review_status   = 'Confirmed',
           confirmed_po_id = p_po_id,
           reviewed_by     = p_user_id,
           reviewed_at     = NOW()
     WHERE staging_id = p_staging_id;

    COMMIT;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  vw_po_review_queue — what is waiting to be confirmed, worst first
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_po_review_queue AS
SELECT
    s.staging_id,
    s.company_id,
    s.file_id,
    f.file_name,
    f.document_kind,
    f.ocr_status,
    f.ocr_page_count,
    s.po_number,
    s.buyer_id,
    b.buyer_name,
    s.detected_buyer_text,
    s.style_id,
    st.style_no,
    s.order_qty,
    s.unit_price,
    s.currency_code,
    s.order_date,
    s.delivery_date,
    s.review_status,
    s.match_confidence,
    s.fields_extracted,
    s.fields_required_missing,
    (SELECT COUNT(*) FROM po_staging_lines l WHERE l.staging_id = s.staging_id) AS line_count,
    (SELECT COALESCE(SUM(l.quantity), 0) FROM po_staging_lines l WHERE l.staging_id = s.staging_id) AS line_qty_total,
    s.confirmed_po_id,
    s.reviewed_by,
    s.reviewed_at,
    s.created_at
  FROM po_staging s
  JOIN source_files f ON f.file_id = s.file_id
  LEFT JOIN buyers b  ON b.buyer_id = s.buyer_id
  LEFT JOIN styles st ON st.style_id = s.style_id;
