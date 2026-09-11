<?php

namespace App\Models;

/**
 * One signed-in session.
 *
 * The schema stores only a SHA-256 of each token, so a database disclosure
 * yields nothing that can be replayed — the same reasoning that puts passwords
 * through a one-way hash. The plain token exists only in the response that
 * issues it and in the caller's own storage.
 *
 * The acting company lives here rather than on the user, because a person who
 * holds both companies may be signed in to one on a laptop and the other on a
 * phone without the two interfering.
 */
class UserSession extends BaseModel
{
    protected $table = 'user_sessions';

    protected $primaryKey = 'session_id';

    public $timestamps = false;

    protected $fillable = [
        'user_id', 'active_company_id', 'access_token_hash', 'refresh_token_hash',
        'issued_at', 'expires_at', 'last_seen_at', 'revoked_at', 'ip_address', 'user_agent',
    ];

    protected $hidden = ['access_token_hash', 'refresh_token_hash'];

    protected function casts(): array
    {
        return [
            'issued_at' => 'datetime',
            'expires_at' => 'datetime',
            'last_seen_at' => 'datetime',
            'revoked_at' => 'datetime',
        ];
    }

    public static function hashToken(string $plain): string
    {
        return hash('sha256', $plain);
    }

    public function user()
    {
        return $this->belongsTo(User::class, 'user_id', 'user_id');
    }

    public function company()
    {
        return $this->belongsTo(Company::class, 'active_company_id', 'company_id');
    }

    public function isLive(): bool
    {
        return $this->revoked_at === null
            && $this->expires_at !== null
            && $this->expires_at->isFuture();
    }
}
