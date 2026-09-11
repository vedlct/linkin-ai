<?php

namespace App\Exceptions;

use RuntimeException;
use Throwable;

/**
 * A rule the database refused to let us break.
 *
 * The consequential controls — the budget ceiling, the sample gate, workflow
 * legality, immutability — are enforced in the data layer precisely so that no
 * route into the system can walk past them. That makes their refusals a normal
 * part of the API's behaviour rather than a crash: a merchandiser who tries to
 * confirm a bulk order without an approved sample should be told why, not shown
 * a 500.
 *
 * MySQL raises these as SIGNAL SQLSTATE '45000', which PDO surfaces as
 * "SQLSTATE[45000]: <<Unknown error>>: 1644 <the message the trigger wrote>".
 * fromDatabase() recovers the part a person wrote.
 */
class DomainRuleException extends RuntimeException
{
    public function __construct(
        string $message,
        public readonly string $code_ = 'rule_violation',
        public readonly int $status = 422,
        ?Throwable $previous = null,
    ) {
        parent::__construct($message, 0, $previous);
    }

    /**
     * Is this database error one of our own deliberate refusals?
     */
    public static function isDomainRule(Throwable $e): bool
    {
        return str_contains($e->getMessage(), 'SQLSTATE[45000]');
    }

    /**
     * Recover the message the trigger or procedure wrote.
     *
     * SIGNAL caps MESSAGE_TEXT at 128 characters, so these are written to be
     * short and readable; passing one through unchanged is the intent.
     */
    public static function fromDatabase(Throwable $e): self
    {
        $message = $e->getMessage();

        if (preg_match('/SQLSTATE\[45000\].*?:\s*\d+\s+(.*?)(?:\s+\(Connection:|$)/s', $message, $m)) {
            $text = trim($m[1]);
        } else {
            $text = 'The operation was refused by a database rule.';
        }

        return new self($text, 'rule_violation', 422, $e);
    }
}
