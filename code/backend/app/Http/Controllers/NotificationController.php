<?php

namespace App\Http\Controllers;

use App\Models\Notification;
use App\Models\NotificationRule;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * What the system has to tell you.
 *
 * Every alert is written by a database trigger at the moment the thing it
 * reports actually happened — an invoice submitted, a budget passing its
 * ceiling, a lot failing inspection — so an alert and the fact behind it cannot
 * disagree. Two of the twelve rules are about time passing rather than an event
 * and are raised by a daily sweep instead.
 *
 * Nothing here creates an alert. If a screen wants to tell somebody something,
 * the right place for that is the trigger on the record that changed, so it
 * fires for an import and a second client too.
 */
class NotificationController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'unread_only' => ['nullable', 'boolean'],
            'category' => ['nullable', 'string', 'max:40'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $rows = $this->mine()
            ->when($filters['unread_only'] ?? false, fn ($q) => $q->unread())
            ->when($filters['category'] ?? null, fn ($q, $v) => $q->where('category', $v))
            ->orderByDesc('notification_id')
            ->limit($filters['limit'] ?? 50)
            ->get();

        return ApiResponse::ok($rows->map(fn (Notification $alert) => [
            'id' => $alert->notification_id,
            'title' => $alert->title,
            'message' => $alert->message,
            'type' => $alert->notification_type,
            'category' => $alert->category,
            'entity_type' => $alert->entity_type,
            'entity_id' => $alert->entity_id,
            // Where clicking it should go. Null where the alert is its own
            // whole story.
            'link_url' => $alert->link_url,
            'is_read' => (bool) $alert->is_read,
            'read_at' => $alert->read_at?->toIso8601String(),
            'created_at' => $alert->created_at?->toIso8601String(),
            // Addressed to a role rather than to this person: somebody else may
            // answer it first, and the screen can say so.
            'to_role' => $alert->role_id !== null,
        ])->values());
    }

    /**
     * The number on the bell.
     *
     * Its own endpoint because it is polled and the list is not — a badge that
     * costs fifty rows to draw gets drawn less often than it should.
     */
    public function unreadCount(): JsonResponse
    {
        $unread = $this->mine()->unread()->get(['notification_type', 'category']);

        return ApiResponse::ok([
            'unread' => $unread->count(),
            // What is actually wrong, as opposed to what merely happened.
            'urgent' => $unread->whereIn('notification_type', ['danger', 'warning'])->count(),
            // Cast to an object so an empty tally serialises as {} rather than
            // [] — the client reads it as a map either way, and a JSON array
            // where a map is expected is a lie that only shows itself when
            // there is nothing to report.
            'by_category' => (object) $unread->groupBy('category')->map->count()->all(),
        ]);
    }

    /**
     * Mark one read.
     *
     * Scoped through the same question that decides what may be seen, so an
     * alert addressed to somebody else cannot be dismissed by guessing its id.
     */
    public function markRead(int $id): JsonResponse
    {
        $alert = $this->mine()->whereKey($id)->first();

        if (! $alert) {
            return ApiResponse::error('not_found', 'No such notification.', 404);
        }

        if (! $alert->is_read) {
            $alert->forceFill(['is_read' => 1, 'read_at' => now()])->save();
        }

        return ApiResponse::ok(['id' => $alert->notification_id, 'is_read' => true]);
    }

    public function markAllRead(): JsonResponse
    {
        $ids = $this->mine()->unread()->pluck('notification_id');

        if ($ids->isNotEmpty()) {
            Notification::query()
                ->whereIn('notification_id', $ids)
                ->update(['is_read' => 1, 'read_at' => now()]);
        }

        return ApiResponse::ok(['marked' => $ids->count()]);
    }

    // ------------------------------------------------------------ the rules

    /**
     * When alerts are raised, and who is told.
     *
     * Read by anybody: knowing why your inbox looks the way it does is not a
     * privilege. Changing it is, and the route sits behind the admin module.
     */
    public function rules(): JsonResponse
    {
        $rules = NotificationRule::query()
            ->with('notifyRole:role_id,role_code,role_name')
            ->orderBy('event_key')
            ->get();

        return ApiResponse::ok($rules->map(fn (NotificationRule $rule) => [
            'id' => $rule->rule_id,
            // The trigger's handle on the rule, and therefore not editable.
            'event_key' => $rule->event_key,
            'event_name' => $rule->event_name,
            'notify_role_id' => $rule->notify_role_id,
            'notify_role' => $rule->notifyRole?->role_name,
            'notify_creator' => (bool) $rule->notify_creator,
            'notification_type' => $rule->notification_type,
            'threshold_value' => $rule->threshold_value === null
                ? null
                : (float) $rule->threshold_value,
            'is_active' => (bool) $rule->is_active,
            'description' => $rule->description,
            'company_id' => $rule->company_id,
        ])->values());
    }

    public function updateRule(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'notify_role_id' => ['nullable', 'integer'],
            'notify_creator' => ['nullable', 'boolean'],
            'notification_type' => ['nullable', 'in:info,success,warning,danger'],
            'threshold_value' => ['nullable', 'numeric', 'min:0'],
            'is_active' => ['nullable', 'boolean'],
            'event_name' => ['nullable', 'string', 'max:150'],
            'description' => ['nullable', 'string', 'max:255'],
        ]);

        $rule = NotificationRule::query()->findOrFail($id);

        $rule->forceFill(array_filter(
            $input,
            fn ($value) => $value !== null
        ))->save();

        return $this->rules();
    }

    /**
     * The alerts addressed to this person or to their role.
     *
     * One question rather than two: an alert may belong to a role across both
     * companies, so who may see it and which company it belongs to are decided
     * together in the model's scope.
     */
    private function mine()
    {
        return Notification::query()->for(
            ActingContext::userId(),
            $this->actingRoleId(),
            ActingContext::companyId(),
        );
    }

    private function actingRoleId(): ?int
    {
        $roleId = DB::table('users')
            ->where('user_id', ActingContext::userId())
            ->value('role_id');

        return $roleId === null ? null : (int) $roleId;
    }
}
