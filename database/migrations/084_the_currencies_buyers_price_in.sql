-- =============================================================================
--  Linkin AI ERP  ·  Migration 084  ·  The Currencies Buyers Price In
-- -----------------------------------------------------------------------------
--  BESTSELLER prices its sample orders in Danish kroner. A buyer PO read with
--  DKK on it could not be saved — the currency had no row — and the reading
--  failed outright. The Scandinavian and Swiss currencies the buyers use are
--  added; the reader now also keeps only a currency the books hold.
--
--  Depends  : 014
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

INSERT IGNORE INTO currencies (currency_code, currency_name, symbol, is_base_currency) VALUES
  ('DKK', 'Danish Krone',    'kr',  0),
  ('SEK', 'Swedish Krona',   'kr',  0),
  ('NOK', 'Norwegian Krone', 'kr',  0),
  ('CHF', 'Swiss Franc',     'CHF', 0);

SELECT currency_code, currency_name FROM currencies ORDER BY currency_code;
