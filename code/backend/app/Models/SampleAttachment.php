<?php

namespace App\Models;

/**
 * A photograph or document attached to a sample round.
 *
 * A sample is a physical thing being judged on how it looks, so the comment
 * that decides it is usually a photograph of the garment with the buyer's marks
 * on it. Before this those pictures lived in somebody's email, which is to say
 * they were lost to everyone else.
 *
 * The file is in the file store; only its whereabouts are here. storage_path is
 * generated, never the uploaded name — a buyer's file is called "IMG_2451.jpg"
 * or "comments (2).pdf", and letting either reach the store invites collisions
 * and paths that were never meant to be paths. The checksum is what makes a
 * file replaced beneath its record detectable rather than silent.
 */
class SampleAttachment extends BaseModel
{
    protected $table = 'sample_attachments';

    protected $primaryKey = 'attachment_id';

    public $timestamps = false;

    protected $fillable = [
        'sample_round_id', 'kind', 'file_name', 'storage_path',
        'mime_type', 'file_size_bytes', 'checksum_sha256', 'caption', 'uploaded_by',
    ];

    protected function casts(): array
    {
        return [
            'file_size_bytes' => 'integer',
            'uploaded_at' => 'datetime',
        ];
    }

    public function round()
    {
        return $this->belongsTo(SampleRound::class, 'sample_round_id', 'sample_round_id');
    }

    public function uploader()
    {
        return $this->belongsTo(User::class, 'uploaded_by', 'user_id');
    }

    /** Photographs can be shown; a PDF has to be opened. */
    public function isImage(): bool
    {
        return str_starts_with((string) $this->mime_type, 'image/');
    }
}
