<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Collection;

/**
 * One thing a purchase order can say.
 *
 * The form a merchandiser fills in is built from these rows rather than written
 * into a screen, which is what lets the client add a field themselves when a
 * buyer starts sending something new. The same rows tell the extractor what to
 * look for: the words a buyer uses for a field live on the field.
 *
 * buyer_id decides who sees it. NULL is everyone's; a buyer id is that buyer's
 * own, which keeps one buyer's twelve extra boxes off everyone else's form.
 */
class PoFieldDefinition extends BaseModel
{
    protected $table = 'po_field_definitions';

    protected $primaryKey = 'field_id';

    protected $fillable = [
        'field_key', 'label', 'section', 'data_type', 'buyer_id', 'company_id',
        'is_core', 'is_required', 'is_line_field', 'is_active', 'sort_order',
        'synonyms', 'pattern', 'maps_to_column', 'options', 'help_text', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'is_core' => 'boolean',
            'is_required' => 'boolean',
            'is_line_field' => 'boolean',
            'is_active' => 'boolean',
            'synonyms' => 'array',
            'options' => 'array',
        ];
    }

    /**
     * The form for one buyer: everybody's fields, plus that buyer's own.
     *
     * Ordered as the form reads, so a caller can group by section and print
     * them without sorting again.
     *
     * @return Collection<int, self>
     */
    public static function formFor(?int $buyerId = null)
    {
        return static::query()
            ->where('is_active', 1)
            ->where(fn ($q) => $q->whereNull('buyer_id')->when($buyerId, fn ($q) => $q->orWhere('buyer_id', $buyerId)))
            ->orderBy('sort_order')
            ->orderBy('field_id')
            ->get();
    }

    /**
     * The labels this field is written as in buyer documents.
     *
     * Lowercased and stripped of punctuation on the way out, because that is the
     * shape the extractor compares against and doing it here means a person
     * adding a synonym can type it however reads naturally.
     *
     * @return array<int, string>
     */
    public function synonymList(): array
    {
        $words = $this->synonyms ?? [];

        // The label itself is always a synonym. It would be strange for a field
        // called "Order Quantity" not to match a document that says exactly that.
        $words[] = $this->label;

        $flattened = [];

        foreach ($words as $word) {
            $flat = mb_strtolower(trim((string) $word));
            $flat = preg_replace('/[.:#°*]+/u', '', $flat) ?? $flat;
            $flat = trim(preg_replace('/\s+/u', ' ', $flat) ?? $flat);

            if ($flat !== '') {
                $flattened[$flat] = true;
            }
        }

        return array_keys($flattened);
    }

    /** Does this field become a column on the live order, or an extra beside it? */
    public function isMapped(): bool
    {
        return $this->maps_to_column !== null;
    }
}
