-- =============================================================================
--  Linkin AI ERP  ·  Migration 085  ·  Reading Buyer POs More Closely
-- -----------------------------------------------------------------------------
--  The ten buyer POs in the PO folder were read again through the reading
--  service as it answers today, and each wrong or missing value traced back:
--
--    PO NUMBER   KARIBAN's "TOTAL Order 3000" was read as order number 3000.
--                The shape now needs "No", "Nr", "Number" or a mark after
--                "Order" — "Order No. 6224198", "Bestellnr.: 1632539".
--    STYLE       GMS writes the article under a heading row, "ARTICLE  NAME"
--                over "144510978 PACO polo button"; BEAUMANOIR writes its
--                product code beside the supplier reference, "9140067
--                SUMPULL3H". Lane Bryant names the style only after "Style
--                Description". All three are now found by their shape.
--    YARN        A composition with no label — MGF prints it inside the
--                commercial invoice description, "80% POLYESTER, 11% ACRYLIC,
--                5% WOOL, 4% ELASTANE" — is found by its percentages.
--    DELIVERY    BEAUMANOIR's "Time of delivery to Forwarder Warehouse
--                10/12/2026" has no colon, so no label reading saw it.
--    QUANTITY    Strauss's "Gesamtmenge" (total quantity) is one word; a label
--                is now matched on whole words, so it is named outright.
--
--  Patterns are a last resort: they never displace a value read beside its label.
--
--  Depends  : 039
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

UPDATE po_field_definitions
   SET pattern = '~(?:order|purchase[ ]+order|bestell)[ ]*(?:(?:no|nr|number|n)[ ]*[.:#°]*|[.:#°]+)[ ]*([A-Z]{0,4}[0-9][A-Z0-9/-]{3,23})~iu'
 WHERE field_key = 'po_number' AND buyer_id IS NULL AND company_id IS NULL;

UPDATE po_field_definitions
   SET pattern = '~(?|^ARTICLE[ \\t]+NAME[ \\t]*\\R[ \\t]*([0-9]{6,12})\\b|^[0-9]{7}[ \\t]+([A-Z]{3,}[A-Z0-9]*[0-9][A-Z0-9]*)[ \\t]*$)~mu'
 WHERE field_key = 'style_no' AND buyer_id IS NULL AND company_id IS NULL;

UPDATE po_field_definitions
   SET pattern = '~(?|^ARTICLE[ \\t]+NAME[ \\t]*\\R[ \\t]*[0-9]{6,12}[ \\t]+([^\\r\\n]{3,80})|Style Description[ \\t]+([A-Z][A-Z0-9 /&''-]{5,80}?)[ \\t]+[0-9]{6,})~mu'
 WHERE field_key = 'style_name' AND buyer_id IS NULL AND company_id IS NULL;

UPDATE po_field_definitions
   SET pattern = '~((?:[0-9]{1,3}[ ]?%[ ]?[A-Za-z][A-Za-z -]{2,30}?[ ]*[,/][ ]*){1,5}[0-9]{1,3}[ ]?%[ ]?[A-Za-z][A-Za-z-]{2,30})~u'
 WHERE field_key = 'composition' AND buyer_id IS NULL AND company_id IS NULL;

UPDATE po_field_definitions
   SET pattern = '~(?:time of delivery to forwarder(?:[ ]+warehouse)?|delivery date|liefertermin|ex[- ]?factory date|ship date)[ ]*[:.]?[ ]*([0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{4}-[0-9]{2}-[0-9]{2})~iu'
 WHERE field_key = 'delivery_date' AND buyer_id IS NULL AND company_id IS NULL;

UPDATE po_field_definitions
   SET synonyms = JSON_ARRAY_APPEND(synonyms, '$', 'gesamtmenge')
 WHERE field_key = 'order_qty' AND buyer_id IS NULL AND company_id IS NULL
   AND NOT JSON_CONTAINS(synonyms, '"gesamtmenge"');

SELECT field_key, pattern
FROM po_field_definitions
WHERE field_key IN ('po_number', 'style_no', 'style_name', 'composition', 'delivery_date')
  AND buyer_id IS NULL AND company_id IS NULL;
