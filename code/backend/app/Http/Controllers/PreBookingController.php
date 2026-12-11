<?php

namespace App\Http\Controllers;

use App\Models\PreBooking;
use App\Services\PreBookingService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Capacity promised to a buyer before firm orders exist.
 *
 * A booking says twelve thousand pieces in March. Orders are raised against it
 * over the weeks that follow, and the question every management report asks is
 * how much of that twelve thousand ever materialised.
 *
 * Two quantities are reported side by side throughout: what was declared and
 * what the linked orders actually come to. They are allowed to differ, and the
 * gap between them is the thing worth looking at.
 */
class PreBookingController extends Controller
{
    public function __construct(private readonly PreBookingService $bookings) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'buyer_id' => ['nullable', 'integer'],
            'style_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:30'],
            'open_only' => ['nullable', 'boolean'],
            'from_month' => ['nullable', 'date'],
            'to_month' => ['nullable', 'date'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = PreBooking::query()
            ->with($this->relations())
            ->withSum('orders as linked_qty', 'pre_booking_orders.applied_qty')
            ->withCount('orders')
            ->when($filters['buyer_id'] ?? null, fn ($q, $v) => $q->where('buyer_id', $v))
            ->when($filters['style_id'] ?? null, fn ($q, $v) => $q->where('style_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['open_only'] ?? false, fn ($q) => $q->open())
            ->when(
                $filters['from_month'] ?? null,
                fn ($q, $v) => $q->whereDate('booking_month', '>=', Carbon::parse($v)->startOfMonth())
            )
            ->when(
                $filters['to_month'] ?? null,
                fn ($q, $v) => $q->whereDate('booking_month', '<=', Carbon::parse($v)->startOfMonth())
            )
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('booking_no', 'like', "%{$v}%")
                        ->orWhereHas('buyer', fn ($b) => $b->where('buyer_name', 'like', "%{$v}%"))
                        ->orWhereHas('style', fn ($s) => $s->where('style_no', 'like', "%{$v}%"));
                });
            })
            ->orderByDesc('booking_month')
            ->orderByDesc('booking_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($b) => $this->summary($b))->values()
        );
    }

    /**
     * What the pre-booking screen opens on: how much has been promised, how
     * much of it turned into orders, and how much is still open.
     */
    public function summaryTotals(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'from_month' => ['nullable', 'date'],
            'to_month' => ['nullable', 'date'],
        ]);

        $bookings = PreBooking::query()
            ->withSum('orders as linked_qty', 'pre_booking_orders.applied_qty')
            ->when(
                $filters['from_month'] ?? null,
                fn ($q, $v) => $q->whereDate('booking_month', '>=', Carbon::parse($v)->startOfMonth())
            )
            ->when(
                $filters['to_month'] ?? null,
                fn ($q, $v) => $q->whereDate('booking_month', '<=', Carbon::parse($v)->startOfMonth())
            )
            ->where('status', '<>', 'Cancelled')
            ->get();

        $conversion = ['Open' => 0, 'Part Converted' => 0, 'Converted' => 0, 'Over Converted' => 0, 'No Quantity' => 0];

        foreach ($bookings as $booking) {
            $state = $booking->conversion((float) ($booking->linked_qty ?? 0));

            if (isset($conversion[$state])) {
                $conversion[$state]++;
            }
        }

        $booked = (float) $bookings->sum('booking_qty');
        $linked = (float) $bookings->sum(fn ($b) => (float) ($b->linked_qty ?? 0));

        return ApiResponse::ok([
            'bookings' => $bookings->count(),
            'booked_qty' => round($booked, 2),
            // What orders actually came to, which is the figure the variance
            // report is built on.
            'linked_qty' => round($linked, 2),
            'declared_confirmed_qty' => round((float) $bookings->sum('confirmed_qty'), 2),
            'open_qty' => round(max($booked - $linked, 0), 2),
            'conversion_pct' => $booked > 0 ? round($linked / $booked * 100, 2) : 0,
            'conversion' => $conversion,
        ]);
    }

    public function show(int $id): JsonResponse
    {
        return ApiResponse::ok($this->detail($this->load($id)));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'buyer_id' => ['required', 'integer'],
            'booking_month' => ['required', 'date'],
            'booking_qty' => ['required', 'numeric', 'min:0'],
            'booking_no' => ['nullable', 'string', 'max:40'],
            'style_id' => ['nullable', 'integer'],
            'season_id' => ['nullable', 'integer'],
            'gauge_id' => ['nullable', 'integer'],
            'costing_minutes' => ['nullable', 'numeric', 'min:0', 'max:9999'],
            'inspection_date' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $booking = $this->bookings->create($data);

        return ApiResponse::created($this->detail($this->load($booking->getKey())));
    }

    public function update(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'booking_qty' => ['nullable', 'numeric', 'min:0'],
            'confirmed_qty' => ['nullable', 'numeric', 'min:0'],
            'booking_month' => ['nullable', 'date'],
            'style_id' => ['nullable', 'integer'],
            'season_id' => ['nullable', 'integer'],
            'gauge_id' => ['nullable', 'integer'],
            'costing_minutes' => ['nullable', 'numeric', 'min:0', 'max:9999'],
            'inspection_date' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $booking = PreBooking::query()->findOrFail($id);

        $this->bookings->update($booking, array_filter($data, fn ($v) => $v !== null));

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    /**
     * Say that an order was raised against this booking.
     */
    public function linkOrder(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'po_id' => ['required', 'integer'],
            'applied_qty' => ['nullable', 'numeric', 'gt:0'],
        ]);

        $booking = PreBooking::query()->findOrFail($id);

        $this->bookings->linkOrder($booking, $data['po_id'], $data['applied_qty'] ?? null);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    public function unlinkOrder(int $id, int $poId): JsonResponse
    {
        $booking = PreBooking::query()->findOrFail($id);

        $this->bookings->unlinkOrder($booking, $poId);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    public function cancel(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $booking = PreBooking::query()->findOrFail($id);

        $this->bookings->cancel($booking, $data['reason'] ?? null);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    /** @return array<int, string> */
    private function relations(): array
    {
        return [
            'buyer:buyer_id,buyer_name',
            'style:style_id,style_no,style_name',
            'season:season_id,season_code',
            'gauge:gauge_id,gauge_code',
            'createdBy:user_id,full_name',
        ];
    }

    private function load(int $id): PreBooking
    {
        return PreBooking::query()
            ->with(array_merge($this->relations(), ['orders:po_id,po_number,confirmed_qty,order_date,status_id']))
            ->withSum('orders as linked_qty', 'pre_booking_orders.applied_qty')
            ->withCount('orders')
            ->findOrFail($id);
    }

    private function summary(PreBooking $b): array
    {
        $linked = (float) ($b->linked_qty ?? 0);

        return [
            'id' => $b->booking_id,
            'booking_no' => $b->booking_no,
            'buyer' => $b->buyer?->buyer_name,
            'buyer_id' => $b->buyer_id,
            'style_no' => $b->style?->style_no,
            'style_id' => $b->style_id,
            'season' => $b->season?->season_code,
            // The "GG" column on the client's own sheet.
            'gauge' => $b->gauge?->gauge_code,
            'booking_month' => $b->booking_month?->toDateString(),
            'booking_qty' => (float) $b->booking_qty,
            'costing_minutes' => $b->costing_minutes !== null ? (float) $b->costing_minutes : null,
            // Machine minutes the booking holds: quantity × costing minutes.
            'total_minutes' => (float) $b->total_minutes,
            // What somebody declared, and what actually came — reported apart.
            'declared_confirmed_qty' => (float) $b->confirmed_qty,
            'linked_qty' => $linked,
            'balance_qty' => round((float) $b->booking_qty - $linked, 2),
            // Where the declaration and the orders disagree, this is by how much.
            'reconciliation_gap' => round((float) $b->confirmed_qty - $linked, 2),
            'conversion_pct' => (float) $b->booking_qty > 0
                ? round($linked / (float) $b->booking_qty * 100, 2)
                : 0,
            'conversion' => $b->conversion($linked),
            'order_count' => $b->orders_count ?? null,
            'inspection_date' => $b->inspection_date?->toDateString(),
            'status' => $b->status,
            'sample_status' => $b->sample_status,
            'remarks' => $b->remarks,
            'created_by' => $b->createdBy?->full_name,
        ];
    }

    private function detail(PreBooking $b): array
    {
        return $this->summary($b) + [
            'orders' => $b->orders->map(fn ($order) => [
                'po_id' => $order->po_id,
                'po_number' => $order->po_number,
                'confirmed_qty' => (float) $order->confirmed_qty,
                'applied_qty' => (float) $order->pivot->applied_qty,
                'order_date' => $order->order_date?->toDateString(),
                'linked_at' => $order->pivot->linked_at,
            ])->values(),
        ];
    }
}
