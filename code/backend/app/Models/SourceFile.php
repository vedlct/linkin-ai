<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;

/**
 * A buyer's file, as it arrived.
 *
 * Kept whole and kept afterwards. When a quantity is disputed six months into
 * production, the argument is settled by three things side by side: the file the
 * buyer sent, what the machine read out of it, and what the merchandiser
 * confirmed. This row holds the first two.
 */
class SourceFile extends BaseModel
{
    use BelongsToCompany;

    protected $table = 'source_files';

    protected $primaryKey = 'file_id';

    public $timestamps = false;

    protected $fillable = [
        'company_id', 'buyer_id', 'template_id', 'file_name', 'storage_path',
        'file_type', 'document_kind', 'file_size_bytes', 'checksum_sha256',
        'received_via', 'uploaded_by', 'parse_status',
        'ocr_status', 'ocr_provider', 'ocr_page_count', 'ocr_text', 'ocr_tables',
        'ocr_started_at', 'ocr_completed_at', 'ocr_error',
        'parsed_at', 'rows_detected', 'rows_parsed', 'rows_failed', 'parse_log', 'error_summary',
    ];

    protected function casts(): array
    {
        return [
            'received_at' => 'datetime',
            'parsed_at' => 'datetime',
            'ocr_started_at' => 'datetime',
            'ocr_completed_at' => 'datetime',
            'parse_log' => 'array',
        ];
    }

    public function buyer()
    {
        return $this->belongsTo(Buyer::class, 'buyer_id', 'buyer_id');
    }

    public function uploader()
    {
        return $this->belongsTo(User::class, 'uploaded_by', 'user_id');
    }

    public function staging()
    {
        return $this->hasMany(PoStaging::class, 'file_id', 'file_id');
    }

    public function latestStaging()
    {
        return $this->hasOne(PoStaging::class, 'file_id', 'file_id')->latestOfMany('staging_id');
    }

    /**
     * The pages the reading service returned, as it returned them.
     *
     * @return array<int, array<string, mixed>>
     */
    public function ocrPages(): array
    {
        if ($this->ocr_tables === null) {
            return [];
        }

        return json_decode($this->ocr_tables, true) ?: [];
    }

    /** A spreadsheet is read directly; only images and PDFs go for reading. */
    public function needsOcr(): bool
    {
        return in_array($this->file_type, ['pdf', 'other'], true);
    }
}
