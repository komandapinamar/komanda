import { sql } from "drizzle-orm";
import type { TenantTransaction } from "@/db/tenant-transaction";
import type { KitchenSample } from "../domain/kitchen-pace";

// Ready is an order event, not a line event. Group before checking publication:
// even an archived second product makes the order unsuitable for attribution.
export async function kitchenSamples(
  transaction: TenantTransaction,
  tenantId: string,
  locationId: string,
): Promise<KitchenSample[]> {
  const result = await transaction.execute<KitchenSample>(sql`
    with samples as (
      select coalesce(item.id, combo.id) as product_id,
             coalesce(events.collected_at, o.approved_at, o.created_at) as entered_at,
             case when o.fulfillment_status in ('ready', 'delivered') then events.ready_at end as ready_at
      from orders o
      join lateral (
        select source_item_id, source_combo_id, count(*) over () as products
        from order_lines
        where tenant_id = o.tenant_id and order_id = o.id
        group by source_item_id, source_combo_id
      ) line on line.products = 1 and num_nonnulls(line.source_item_id, line.source_combo_id) = 1
      left join catalog_items item on item.tenant_id = o.tenant_id
        and item.id = line.source_item_id and item.status = 'active'
      left join catalog_combos combo on combo.tenant_id = o.tenant_id
        and combo.id = line.source_combo_id and combo.status = 'active'
      join catalog_categories category on category.tenant_id = o.tenant_id
        and category.id = coalesce(item.category_id, combo.category_id) and category.status = 'active'
      cross join lateral (
        select
          -- CollectCashService emits approved -> approved when cash reaches the till.
          min(occurred_at) filter (where from_status = 'approved' and to_status = 'approved') as collected_at,
          -- Ignore delivery reversals and use the newest real kitchen completion.
          max(occurred_at) filter (where from_status in ('approved', 'preparing') and to_status = 'ready') as ready_at
        from order_events
        where tenant_id = o.tenant_id and order_id = o.id and event_type = 'order.transitioned'
      ) events
      where o.tenant_id = ${tenantId}::uuid and o.location_id = ${locationId}::uuid
        and o.created_at between now() - interval '2 hours' and now()
        and o.payment_status = 'paid' and o.scheduled_for is null
        and (o.fulfillment_status in ('approved', 'preparing')
          or (o.fulfillment_status in ('ready', 'delivered') and events.ready_at is not null))
        and (combo.id is null or (
          select bool_and(component.status = 'active')
          from combo_items ci
          join catalog_items component on component.tenant_id = ci.tenant_id and component.id = ci.item_id
          where ci.tenant_id = o.tenant_id and ci.combo_id = combo.id
        ))
    )
    select product_id as "productId",
           extract(epoch from (coalesce(ready_at, now()) - entered_at))::float8 as "elapsedSeconds",
           extract(epoch from (now() - ready_at))::float8 as "readySecondsAgo"
    from samples
    order by product_id
  `);
  return result.rows;
}
