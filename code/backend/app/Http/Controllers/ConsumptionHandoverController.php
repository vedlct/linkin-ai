<?php

namespace App\Http\Controllers;

use App\Services\ConsumptionHandover;
use App\Support\ApiResponse;
use Illuminate\Http\Request;

class ConsumptionHandoverController extends Controller
{
    public function __construct(private readonly ConsumptionHandover $flow) {}

    public function index(Request $request)
    {
        return ApiResponse::ok($this->flow->listing($request->boolean('shared_inventory')));
    }

    public function send(Request $request, int $id)
    {
        $input = $request->validate(['po_number' => ['required', 'string', 'max:40']]);

        return ApiResponse::created($this->flow->send($id, $input['po_number']));
    }

    public function receive(Request $request, int $id)
    {
        $input = $request->validate([
            'remarks' => ['nullable', 'string', 'max:500'],
            'rows' => ['required', 'array', 'min:1', 'max:300'],
            'rows.*.source_item_id' => ['nullable', 'integer'],
            'rows.*.category' => ['required', 'in:Yarn,Accessory'],
            'rows.*.name' => ['required', 'string', 'max:150'],
            'rows.*.unit' => ['required', 'in:KG,LBS,GM,PCS,SET,MTR,DOZ,ROLL'],
            'rows.*.received' => ['required', 'numeric', 'min:0.00001', 'max:999999999'],
            'rows.*.lot_no' => ['nullable', 'string', 'max:100'],
            'inventory' => ['sometimes', 'array:version,columns,rows', 'min:1'],
        ] + $this->inventoryRules('inventory.'));

        return ApiResponse::ok($this->flow->receive($id, $input));
    }

    public function inspect(Request $request, int $id)
    {
        $input = $request->validate([
            'status' => ['required', 'in:Pass,Fail,Conditional'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'rows' => ['required', 'array', 'min:1', 'max:300'],
            'rows.*.index' => ['required', 'integer', 'min:0', 'distinct'],
            'rows.*.accepted' => ['required', 'numeric', 'min:0', 'max:999999999'],
            'rows.*.rejected' => ['required', 'numeric', 'min:0', 'max:999999999'],
        ]);

        return ApiResponse::ok($this->flow->inspect($id, $input));
    }

    public function share(Request $request, int $id)
    {
        $input = $request->validate([
            'inventory_version' => ['sometimes', 'integer', 'min:0'],
            'inventory' => ['sometimes', 'array:version,columns,rows', 'min:1'],
        ] + $this->inventoryRules('inventory.'));

        return ApiResponse::ok($this->flow->share($id, isset($input['inventory_version']) ? (int) $input['inventory_version'] : null, $input['inventory'] ?? null));
    }

    public function saveInventory(Request $request, int $id)
    {
        return ApiResponse::ok($this->flow->saveInventory($id, $request->validate($this->inventoryRules())));
    }

    private function inventoryRules(string $prefix = ''): array
    {
        $presence = $prefix === '' ? 'required' : 'required_with:inventory';

        return [
            $prefix.'version' => [$presence, 'integer', 'min:0'],
            $prefix.'columns' => [$presence, 'array', 'list', 'min:1', 'max:100'],
            $prefix.'columns.*' => ['array:date,kind,reference'],
            $prefix.'columns.*.date' => ['required', 'date_format:Y-m-d'],
            $prefix.'columns.*.kind' => ['required', 'in:receipt,replacement,return'],
            $prefix.'columns.*.reference' => ['nullable', 'string', 'max:100'],
            $prefix.'rows' => [$presence, 'array', 'list', 'min:1', 'max:300'],
            $prefix.'rows.*' => ['array:source_item_id,supplier,remarks,quantities'],
            $prefix.'rows.*.source_item_id' => ['required', 'integer', 'distinct'],
            $prefix.'rows.*.supplier' => ['nullable', 'string', 'max:255'],
            $prefix.'rows.*.remarks' => ['nullable', 'string', 'max:500'],
            $prefix.'rows.*.quantities' => ['required', 'array', 'list', 'max:100'],
            $prefix.'rows.*.quantities.*' => ['nullable', 'numeric', 'between:-999999999,999999999'],
        ];
    }
}
