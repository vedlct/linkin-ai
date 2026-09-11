-- =============================================================================
--  Linkin AI ERP  ·  Migration 031  ·  Reference Data for the Rev 4 Modules
-- -----------------------------------------------------------------------------
--  Configuration the system needs to run, as distinct from the demonstration
--  rows in migration 032. This file is included in the production installer.
--
--  It seeds the quality vocabulary, the banks, the buyers whose formats make up
--  the confirmed launch set, and the file templates that read those formats. A
--  template is useless without the buyer it belongs to, so the two are seeded
--  together here rather than split across a reference and a demo file.
--
--  Depends  : 016–030
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  Defect vocabulary
-- -----------------------------------------------------------------------------
INSERT INTO defect_types (defect_code, defect_name, defect_category, severity, description, sort_order) VALUES
    ('YRN-CNT',  'Count variation',          'Yarn',        'Major',    'Yarn count outside the agreed tolerance',            1),
    ('YRN-SHD',  'Shade variation',          'Yarn',        'Critical', 'Lot does not match the approved swatch',             2),
    ('YRN-CNM',  'Contamination',            'Yarn',        'Critical', 'Foreign fibre or matter in the yarn',                3),
    ('YRN-STR',  'Strength below standard',  'Yarn',        'Major',    'Tensile strength under the specification',           4),
    ('KNT-HOL',  'Hole',                     'Knitting',    'Critical', 'Dropped stitch leaving a hole in the panel',         10),
    ('KNT-DRP',  'Dropped stitch',           'Knitting',    'Major',    'Stitch dropped without a hole forming',              11),
    ('KNT-TNS',  'Tension mark',             'Knitting',    'Minor',    'Visible tension line across the fabric',             12),
    ('KNT-OIL',  'Oil stain',                'Knitting',    'Major',    'Machine oil transferred onto the panel',             13),
    ('KNT-MSR',  'Measurement out of spec',  'Measurement', 'Major',    'Panel outside the size tolerance',                   14),
    ('LNK-SEM',  'Open seam',                'Linking',     'Critical', 'Seam not closed or coming apart',                    20),
    ('LNK-UNV',  'Uneven linking',           'Linking',     'Major',    'Linking line wanders or puckers',                    21),
    ('LNK-MIS',  'Mismatched panel',         'Linking',     'Major',    'Panels joined out of alignment',                     22),
    ('FIN-PRS',  'Poor pressing',            'Finishing',   'Minor',    'Creasing or shine left after pressing',              30),
    ('FIN-TRM',  'Loose thread',             'Finishing',   'Minor',    'Threads not trimmed',                                31),
    ('FIN-SPT',  'Spot or stain',            'Finishing',   'Major',    'Mark on the finished garment',                       32),
    ('FIN-SHP',  'Shape distortion',         'Finishing',   'Major',    'Garment out of shape after finishing',               33),
    ('ACC-BTN',  'Button defect',            'Accessory',   'Major',    'Broken, wrong or badly fixed button',                40),
    ('ACC-ZIP',  'Zipper defect',            'Accessory',   'Critical', 'Zipper jams, splits or is the wrong length',         41),
    ('ACC-LBL',  'Wrong or missing label',   'Accessory',   'Critical', 'Care or main label wrong, misplaced or absent',      42),
    ('PCK-CTN',  'Carton damage',            'Packing',     'Major',    'Carton crushed, torn or wet',                        50),
    ('PCK-QTY',  'Pack quantity wrong',      'Packing',     'Critical', 'Carton does not hold the stated quantity',           51),
    ('PCK-BAR',  'Barcode unreadable',       'Packing',     'Major',    'EAN or barcode will not scan',                       52);


-- -----------------------------------------------------------------------------
--  Inspection points
-- -----------------------------------------------------------------------------
INSERT INTO qc_checkpoints (checkpoint_code, checkpoint_name, inspection_stage, prod_stage_id,
                            sample_size_pct, aql_major_pct, aql_minor_pct, is_mandatory, description)
SELECT x.code, x.name, x.stage, ps.prod_stage_id, x.sample, x.major, x.minor, x.mandatory, x.descr
  FROM (
      SELECT 'QCP-YRN'  AS code, 'Yarn receipt inspection'      AS name, 'Yarn Receipt'      AS stage, NULL        AS pstage, 10.00 AS sample, 2.50 AS major, 4.00 AS minor, 1 AS mandatory, 'Every incoming yarn lot before it enters stock'        AS descr UNION ALL
      SELECT 'QCP-ACC',       'Accessories receipt inspection',      'Accessory Receipt',      NULL,          5.00,        2.50,       4.00,       1,             'Trims and packaging on arrival'                              UNION ALL
      SELECT 'QCP-KNT',       'Knitting in-line inspection',         'In-Line',                'Knitting',   10.00,        2.50,       4.00,       1,             'Panels sampled while the floor is running'                   UNION ALL
      SELECT 'QCP-LNK',       'Linking end-line inspection',         'End-Line',               'Linking',    15.00,        2.50,       4.00,       1,             'Garments as they leave linking'                              UNION ALL
      SELECT 'QCP-FIN',       'Finishing end-line inspection',       'End-Line',               'Finishing', 100.00,        1.50,       2.50,       1,             'Every garment after finishing'                               UNION ALL
      SELECT 'QCP-FNL',       'Final random inspection',             'Final',                  'Packing',    12.50,        1.50,       2.50,       1,             'Statistical check on the packed lot'                         UNION ALL
      SELECT 'QCP-SHP',       'Pre-shipment inspection',             'Pre-Shipment',           NULL,         12.50,        1.00,       2.50,       1,             'Last check before the consignment leaves'
  ) x
  LEFT JOIN production_stages ps ON ps.stage_code = x.pstage;


-- -----------------------------------------------------------------------------
--  Banks
-- -----------------------------------------------------------------------------
INSERT INTO banks (bank_code, bank_name, branch_name, swift_code, address) VALUES
    ('BRAC',  'BRAC Bank PLC',                     'Gulshan Branch',   'BRAKBDDH', 'Gulshan, Dhaka'),
    ('CITY',  'The City Bank PLC',                 'Gulshan Branch',   'CIBLBDDH', 'Gulshan, Dhaka'),
    ('EBL',   'Eastern Bank PLC',                  'Banani Branch',    'EBLDBDDH', 'Banani, Dhaka'),
    ('DBBL',  'Dutch-Bangla Bank PLC',             'Uttara Branch',    'DBBLBDDH', 'Uttara, Dhaka'),
    ('IBBL',  'Islami Bank Bangladesh PLC',        'Head Office',      'IBBLBDDH', 'Motijheel, Dhaka'),
    ('SCB',   'Standard Chartered Bank Bangladesh','Gulshan Branch',   'SCBLBDDX', 'Gulshan, Dhaka'),
    ('HSBC',  'HSBC Bangladesh',                   'Anchor Tower',     'HSBCBDDH', 'Tejgaon, Dhaka');


-- -----------------------------------------------------------------------------
--  Buyers whose formats make up the launch set
--  Shared by both companies (company_id NULL), since either may take an order
--  from any of them.
-- -----------------------------------------------------------------------------
INSERT INTO buyers (company_id, buyer_code, buyer_name, country, default_currency, payment_terms)
SELECT NULL, x.code, x.name, x.country, x.ccy, x.terms
  FROM (
      SELECT 'BST-JJ'  AS code, 'JACK & JONES (Bestseller)'      AS name, 'Denmark'        AS country, 'EUR' AS ccy, 'TT 60 days'  AS terms UNION ALL
      SELECT 'MGF-LB',       'MGF Sourcing (Lane Bryant)',           'United States', 'USD', 'LC at sight' UNION ALL
      SELECT 'MGF-VS',       'MGF Sourcing / MII Brand Import',      'United States', 'USD', 'LC at sight' UNION ALL
      SELECT 'STR-OP',       'Strauss Operations',                   'Germany',       'EUR', 'TT 45 days'  UNION ALL
      SELECT 'KRB-FR',       'Kariban',                              'France',        'EUR', 'TT 45 days'
  ) x
 WHERE NOT EXISTS (SELECT 1 FROM buyers b WHERE b.buyer_code = x.code);


-- -----------------------------------------------------------------------------
--  The seven launch file formats
--
--  field_mapping names our field on the left and the buyer's column or region on
--  the right, so a format change is edited here rather than in code. The locale
--  columns matter: Strauss writes ten point five as "10,5", and Kariban writes
--  its statuses in French.
-- -----------------------------------------------------------------------------
INSERT INTO buyer_templates (buyer_id, template_code, template_name, file_format, order_type,
                             header_row, data_start_row, sheet_name,
                             decimal_separator, thousand_separator, date_format, language_code,
                             field_mapping, validation_rules, notes)
SELECT b.buyer_id, x.code, x.name, x.fmt, x.otype, x.hrow, x.drow, x.sheet,
       x.dsep, x.tsep, x.dfmt, x.lang, x.mapping, x.rules, x.notes
  FROM (
      SELECT 'BST-JJ' AS buyer, 'BESTSELLER_MAIN' AS code, 'JACK & JONES — Main purchase order' AS name,
             'excel' AS fmt, 'BULK' AS otype, 1 AS hrow, 2 AS drow, 'PO' AS sheet,
             '.' AS dsep, ',' AS tsep, 'd-m-Y' AS dfmt, 'en' AS lang,
             JSON_OBJECT('po_number','PO No','style_no','Style','colour','Colour','size','Size',
                         'quantity','Qty','unit_price','Price','delivery_date','Delivery',
                         'country','Country','ean','EAN','box_no','Box','qty_per_box','Qty/Box') AS mapping,
             JSON_OBJECT('required', JSON_ARRAY('po_number','style_no','quantity'),
                         'numeric',  JSON_ARRAY('quantity','unit_price')) AS rules,
             'Country-wise distribution and box-level packing with a per-size EAN.' AS notes
      UNION ALL
      SELECT 'BST-JJ', 'BESTSELLER_SMS', 'JACK & JONES — Sample purchase order (SMS)',
             'excel', 'SAMPLE', 1, 2, 'SMS', '.', ',', 'd-m-Y', 'en',
             JSON_OBJECT('po_number','SMS No','style_no','Style','colour','Colour',
                         'size','Size','quantity','Qty','delivery_date','Required By'),
             JSON_OBJECT('required', JSON_ARRAY('po_number','style_no')),
             'The only buyer that issues a document for a sample round.'
      UNION ALL
      SELECT 'MGF-LB', 'MGF_CPO', 'MGF Sourcing — Customer purchase order',
             'excel', 'BULK', 3, 4, 'CPO', '.', ',', 'm/d/Y', 'en',
             JSON_OBJECT('po_number','CPO Number','style_no','Vendor Style','colour','Color',
                         'size','Size','quantity','Units','unit_price','FOB Cost',
                         'markup','Markup','customer','Customer','ship_to','Ship To',
                         'vendor','Vendor','factory','Factory','bill_to','Bill To','prepack','Prepack SKU'),
             JSON_OBJECT('required', JSON_ARRAY('po_number','style_no','quantity'),
                         'numeric',  JSON_ARRAY('quantity','unit_price','markup')),
             'Five parties on one order, prepack SKUs, FOB cost plus markup.'
      UNION ALL
      SELECT 'MGF-LB', 'MGF_VPO', 'MGF Sourcing — Vendor purchase order',
             'excel', 'BULK', 3, 4, 'VPO', '.', ',', 'm/d/Y', 'en',
             JSON_OBJECT('po_number','VPO Number','style_no','Vendor Style','colour','Color',
                         'size','Size','quantity','Units','unit_price','FOB Cost'),
             JSON_OBJECT('required', JSON_ARRAY('po_number','quantity')),
             'Vendor-facing counterpart of the CPO.'
      UNION ALL
      SELECT 'MGF-VS', 'VS_PINK_PO', 'Victoria''s Secret / PINK — purchase order',
             'pdf', 'BULK', NULL, NULL, NULL, '.', ',', 'm/d/Y', 'en',
             JSON_OBJECT('po_number','PO #','ref_department','Dept #','ref_contract','Contract #',
                         'style_no','Style','colour','Color','size','Size','quantity','Qty',
                         'price_fob','FOB','price_markup','Markup','price_landed','Landed',
                         'ship_to','Ship To'),
             JSON_OBJECT('required', JSON_ARRAY('po_number','style_no','quantity'),
                         'external_refs', JSON_ARRAY('PO #','Dept #','Contract #')),
             'Three external reference numbers on one order; three price components per line; ship-to per line.'
      UNION ALL
      SELECT 'STR-OP', 'STRAUSS_BESTELLUNG', 'Strauss Operations — Bestellung',
             'excel', 'BULK', 1, 2, 'Bestellung', ',', '.', 'd.m.Y', 'de',
             JSON_OBJECT('po_number','Bestellnummer','style_no','Artikel','colour','Farbe',
                         'size','Groesse','quantity','Menge','unit_price','Preis',
                         'delivery_date','Liefertermin'),
             JSON_OBJECT('required', JSON_ARRAY('po_number','quantity'),
                         'numeric',  JSON_ARRAY('quantity','unit_price')),
             'Comma decimal separator: 10,5 means ten point five. One line per size.'
      UNION ALL
      SELECT 'KRB-FR', 'KARIBAN_ORDER', 'Kariban — Excel order',
             'excel', 'BULK', 2, 3, 'Commande', ',', ' ', 'd/m/Y', 'fr',
             JSON_OBJECT('po_number','N° Commande','style_no','Référence','colour','Coloris',
                         'size','Taille','quantity','Quantité','box_count','Cartons',
                         'packs_per_bundle','Colis','status','Statut'),
             JSON_OBJECT('required', JSON_ARRAY('po_number','style_no','quantity')),
             'Style/colour/size grid with box, pack and bundle counts. Statuses in French.'
  ) x
  JOIN buyers b ON b.buyer_code = x.buyer;


-- -----------------------------------------------------------------------------
--  Buyer status wording, translated to our workflow statuses
-- -----------------------------------------------------------------------------
INSERT INTO buyer_status_maps (buyer_id, template_id, raw_status_text, language_code, status_id, notes)
SELECT b.buyer_id, t.template_id, x.raw, x.lang, s.status_id, x.notes
  FROM (
      SELECT 'KRB-FR' AS buyer, 'KARIBAN_ORDER' AS tmpl, 'En attente'   AS raw, 'fr' AS lang, 'CREATED'             AS status, 'Awaiting'      AS notes UNION ALL
      SELECT 'KRB-FR', 'KARIBAN_ORDER', 'En cours',      'fr', 'KNITTING_IN_PROGRESS', 'In progress'   UNION ALL
      SELECT 'KRB-FR', 'KARIBAN_ORDER', 'Terminé',       'fr', 'READY_TO_SHIP',        'Completed'     UNION ALL
      SELECT 'KRB-FR', 'KARIBAN_ORDER', 'Expédié',       'fr', 'COMPLETED',            'Shipped'       UNION ALL
      SELECT 'KRB-FR', 'KARIBAN_ORDER', 'Annulé',        'fr', 'DRAFT',                'Cancelled — held for review' UNION ALL
      SELECT 'STR-OP', 'STRAUSS_BESTELLUNG', 'Offen',    'de', 'CREATED',              'Open'          UNION ALL
      SELECT 'STR-OP', 'STRAUSS_BESTELLUNG', 'In Arbeit','de', 'KNITTING_IN_PROGRESS', 'In progress'   UNION ALL
      SELECT 'STR-OP', 'STRAUSS_BESTELLUNG', 'Geliefert','de', 'COMPLETED',            'Delivered'     UNION ALL
      SELECT 'BST-JJ', 'BESTSELLER_MAIN',    'Confirmed','en', 'CREATED',              'Confirmed'     UNION ALL
      SELECT 'BST-JJ', 'BESTSELLER_MAIN',    'In Production','en','KNITTING_IN_PROGRESS','In production' UNION ALL
      SELECT 'BST-JJ', 'BESTSELLER_MAIN',    'Shipped',  'en', 'COMPLETED',            'Shipped'
  ) x
  JOIN buyers          b ON b.buyer_code    = x.buyer
  JOIN buyer_templates t ON t.template_code = x.tmpl AND t.buyer_id = b.buyer_id
  JOIN po_statuses     s ON s.status_code   = x.status;
