-- =============================================================================
--  Linkin AI ERP  ·  Migration 042  ·  Design, Before Anything Is Knitted
-- -----------------------------------------------------------------------------
--  WHAT WAS MISSING
--
--  Migration 037 modelled sampling as five phases beginning at Development, and
--  Development was described as "the buyer's idea worked into a design". That
--  folded two different pieces of work into one: the design itself — the sketch,
--  the artwork, the stitch worked out on paper and on the machine as a swatch —
--  and the first made-up garment that comes out of it.
--
--  They are not the same conversation and they do not fail the same way. A
--  design goes back and forth as drawings and knit-downs, costs nothing but
--  time, and settles when the buyer likes the look of it. A development sample
--  is a garment: yarn is dyed for it, a machine is set up, and sending it back
--  costs a fortnight. Counted together, "development round 4" hid whether four
--  garments had been made or one garment after three drawings.
--
--  So Design becomes a phase of its own, and the first one. A style now begins
--  where the work begins.
--
--  WHAT DOES NOT CHANGE
--
--  Development is still the designer team's, and still where the first garment
--  is made. Everything after it is unchanged. sequence_order 5 puts Design ahead
--  of Development's 10 without renumbering anything, which is what leaving gaps
--  in a sequence is for.
--
--  Depends  : 037
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  The phase
-- -----------------------------------------------------------------------------
INSERT INTO sample_phases (phase_code, phase_name, sequence_order, made_by, description)
VALUES ('DESIGN', 'Design', 5, 'Designer',
        'The design itself — sketch, artwork and knit-down — before any garment is made. Runs with the designer team until the buyer likes the look of it.')
ON DUPLICATE KEY UPDATE
    phase_name     = VALUES(phase_name),
    sequence_order = VALUES(sequence_order),
    made_by        = VALUES(made_by),
    description    = VALUES(description);


-- -----------------------------------------------------------------------------
--  What a design phase produces
--
--  Not garments. A drawing the buyer comments on, and a swatch off the machine
--  that proves the stitch and the handle before anybody dyes yarn for a sample.
-- -----------------------------------------------------------------------------
SET @design_phase = (SELECT phase_id FROM sample_phases WHERE phase_code = 'DESIGN');

INSERT INTO sample_types (type_code, type_name, phase_id, description, sort_order) VALUES
    ('DESIGN',    'Design / Artwork',  @design_phase,
     'Sketch, CAD or artwork put to the buyer before anything is knitted',  4),
    ('KNIT_DOWN', 'Knit Down / Swatch', @design_phase,
     'A swatch off the machine proving the stitch, gauge and handle',       6)
ON DUPLICATE KEY UPDATE
    type_name   = VALUES(type_name),
    phase_id    = VALUES(phase_id),
    description = VALUES(description),
    sort_order  = VALUES(sort_order);


-- -----------------------------------------------------------------------------
--  Development is now the garment, and says so
--
--  Its old description claimed the buyer's idea being worked into a design,
--  which is the phase above. Left as it was, two phases would describe the same
--  work and a merchandiser would have to guess which one they were in.
-- -----------------------------------------------------------------------------
UPDATE sample_phases
   SET description = 'The first made-up garment, knitted from the settled design. Runs with the designer team until the buyer approves it.'
 WHERE phase_code = 'DEVELOPMENT';
