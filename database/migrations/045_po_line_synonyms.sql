-- =============================================================================
--  Linkin AI ERP  ·  Migration 045  ·  Words More Buyers Use For A Quantity
-- -----------------------------------------------------------------------------
--  WHAT WAS ALREADY HERE
--
--  Migration 039 made the purchase-order form data: every field a buyer can
--  answer, with the words that buyer heads the column with. Growing that
--  vocabulary is how the reader learns a new buyer, and it is meant to be done
--  here rather than in PHP.
--
--  WHAT THIS ADDS, AND WHY
--
--  MGF's VPO report states the order once and then breaks it down. The
--  breakdown's quantity column is headed "Cust Ord Qty (Assigned)", which
--  matched nothing: labels are matched whole or by containing a synonym of at
--  least four letters, and "qty" is three. So the breakdown was read under the
--  headings of the summary above it — its colour came from "Customer Long SKU"
--  and read "LINE# 002", and its quantity came from "ShipPack / Bundle" and
--  read 3. The order was 1,771 pieces; it was read as 1,783.
--
--  "ord qty" is long enough to match by containment, and covers the family:
--  Cust Ord Qty, Customer Ord Qty, Ord Qty Assigned.
--
--  The others are the same class of miss, seen in the ten orders on file.
--
--  Depends  : 039
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  A quantity, as more buyers head it
-- -----------------------------------------------------------------------------
UPDATE po_field_definitions
SET synonyms = JSON_ARRAY(
        'quantity', 'qty', 'order qty', 'ord qty', 'order quantity',
        'pieces ordered', 'menge', 'sku qty', 'anzahl', 'total items',
        'quantity ordered', 'cust ord qty', 'assigned qty', 'total qty',
        'ordered qty', 'qty ordered'
    )
WHERE field_key = 'line_quantity';


-- -----------------------------------------------------------------------------
--  A size, as more buyers head it
--
--  BESTSELLER heads the column "Size/Length"; Beaumanoir "Quantities by size".
--  Both already match by containing "size", and are listed so the vocabulary
--  reads as a record of what has actually been seen.
-- -----------------------------------------------------------------------------
UPDATE po_field_definitions
SET synonyms = JSON_ARRAY(
        'size', 'größe', 'grosse', 'size code', 'taille', 'size/length',
        'size desc', 'size description', 'size name', 'dimension'
    )
WHERE field_key = 'line_size';


-- -----------------------------------------------------------------------------
--  A colour, as more buyers head it
-- -----------------------------------------------------------------------------
UPDATE po_field_definitions
SET synonyms = JSON_ARRAY(
        'color', 'colour', 'color/descr', 'colour name', 'color + variant name',
        'farbe', 'color description', 'customer color', 'colour description',
        'color name', 'variant name'
    )
WHERE field_key = 'line_colour';
