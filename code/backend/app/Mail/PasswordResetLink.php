<?php

namespace App\Mail;

use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

/**
 * The way back into an account.
 *
 * Carries the only copy of the token that exists — the database holds its hash
 * — so this message is worth as much as the password it replaces, and it says
 * so.
 *
 * With MAIL_MAILER=log, which is the development default, this lands in the
 * application log rather than an inbox. That is deliberate: a demonstration
 * should not be able to send mail to a real address by accident, and turning it
 * on in production is a configuration change rather than a code change.
 */
class PasswordResetLink extends Mailable
{
    use Queueable, SerializesModels;

    public function __construct(
        public readonly User $user,
        public readonly string $url,
        public readonly int $minutes,
    ) {}

    public function envelope(): Envelope
    {
        return new Envelope(subject: 'Reset your KnitOps password');
    }

    public function content(): Content
    {
        return new Content(markdown: 'mail.password-reset');
    }
}
