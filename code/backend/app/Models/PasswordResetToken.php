<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * A one-time way back into an account.
 *
 * Only the SHA-256 of the token is kept. The link in the message is the sole
 * copy that ever exists, so a stolen database yields nothing anybody can use —
 * the same arrangement as user_sessions, and for the same reason.
 *
 * No company scope: a person signing in has not chosen a company yet, and being
 * locked out is not a thing that happens inside one.
 */
class PasswordResetToken extends Model
{
    protected $table = 'password_reset_tokens';

    protected $primaryKey = 'token_id';

    public const UPDATED_AT = null;

    protected $fillable = [
        'user_id',
        'token_hash',
        'expires_at',
        'used_at',
        'requested_ip',
    ];

    protected $casts = [
        'expires_at' => 'datetime',
        'used_at' => 'datetime',
    ];

    public function user()
    {
        return $this->belongsTo(User::class, 'user_id', 'user_id');
    }
}
