CREATE TABLE "central_goods_received_note_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"central_goods_received_note_id" uuid NOT NULL,
	"central_purchase_order_allocation_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"delivered_quantity" numeric(18, 6) NOT NULL,
	"rejected_quantity" numeric(18, 6) DEFAULT 0 NOT NULL,
	"rejection_reason_code" text,
	"invoiced_unit_cost_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "central_goods_received_note_items_delivered_positive" CHECK ("central_goods_received_note_items"."delivered_quantity" > 0),
	CONSTRAINT "central_goods_received_note_items_rejected_non_negative" CHECK ("central_goods_received_note_items"."rejected_quantity" >= 0),
	CONSTRAINT "central_goods_received_note_items_rejected_not_more_than_delivered" CHECK ("central_goods_received_note_items"."rejected_quantity" <= "central_goods_received_note_items"."delivered_quantity"),
	CONSTRAINT "central_goods_received_note_items_invoiced_cost_non_negative" CHECK ("central_goods_received_note_items"."invoiced_unit_cost_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "central_goods_received_note_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "central_goods_received_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"central_purchase_order_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"storage_location_id" uuid NOT NULL,
	"received_by_user_id" uuid NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "central_goods_received_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "central_purchase_order_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"central_purchase_order_item_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"received_quantity" numeric(18, 6) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "central_purchase_order_allocations_quantity_positive" CHECK ("central_purchase_order_allocations"."quantity" > 0),
	CONSTRAINT "central_purchase_order_allocations_received_non_negative" CHECK ("central_purchase_order_allocations"."received_quantity" >= 0)
);
--> statement-breakpoint
ALTER TABLE "central_purchase_order_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "central_purchase_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"central_purchase_order_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"unit_cost_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "central_purchase_order_items_unit_cost_non_negative" CHECK ("central_purchase_order_items"."unit_cost_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "central_purchase_order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "central_purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"note" text,
	"created_by_user_id" uuid NOT NULL,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "central_purchase_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "central_goods_received_note_items" ADD CONSTRAINT "central_goods_received_note_items_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_goods_received_note_items" ADD CONSTRAINT "central_goods_received_note_items_central_goods_received_note_id_central_goods_received_notes_id_fk" FOREIGN KEY ("central_goods_received_note_id") REFERENCES "public"."central_goods_received_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_goods_received_note_items" ADD CONSTRAINT "central_goods_received_note_items_central_purchase_order_allocation_id_central_purchase_order_allocations_id_fk" FOREIGN KEY ("central_purchase_order_allocation_id") REFERENCES "public"."central_purchase_order_allocations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_goods_received_note_items" ADD CONSTRAINT "central_goods_received_note_items_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_goods_received_notes" ADD CONSTRAINT "central_goods_received_notes_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_goods_received_notes" ADD CONSTRAINT "central_goods_received_notes_central_purchase_order_id_central_purchase_orders_id_fk" FOREIGN KEY ("central_purchase_order_id") REFERENCES "public"."central_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_goods_received_notes" ADD CONSTRAINT "central_goods_received_notes_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_goods_received_notes" ADD CONSTRAINT "central_goods_received_notes_storage_location_id_storage_locations_id_fk" FOREIGN KEY ("storage_location_id") REFERENCES "public"."storage_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_goods_received_notes" ADD CONSTRAINT "central_goods_received_notes_received_by_user_id_users_id_fk" FOREIGN KEY ("received_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_order_allocations" ADD CONSTRAINT "central_purchase_order_allocations_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_order_allocations" ADD CONSTRAINT "central_purchase_order_allocations_central_purchase_order_item_id_central_purchase_order_items_id_fk" FOREIGN KEY ("central_purchase_order_item_id") REFERENCES "public"."central_purchase_order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_order_allocations" ADD CONSTRAINT "central_purchase_order_allocations_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_order_items" ADD CONSTRAINT "central_purchase_order_items_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_order_items" ADD CONSTRAINT "central_purchase_order_items_central_purchase_order_id_central_purchase_orders_id_fk" FOREIGN KEY ("central_purchase_order_id") REFERENCES "public"."central_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_order_items" ADD CONSTRAINT "central_purchase_order_items_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_order_items" ADD CONSTRAINT "central_purchase_order_items_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_orders" ADD CONSTRAINT "central_purchase_orders_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_orders" ADD CONSTRAINT "central_purchase_orders_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_orders" ADD CONSTRAINT "central_purchase_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "central_purchase_orders" ADD CONSTRAINT "central_purchase_orders_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "central_goods_received_note_items_note_idx" ON "central_goods_received_note_items" USING btree ("central_goods_received_note_id");--> statement-breakpoint
CREATE INDEX "central_goods_received_notes_order_created_idx" ON "central_goods_received_notes" USING btree ("central_purchase_order_id","created_at");--> statement-breakpoint
CREATE INDEX "central_goods_received_notes_branch_created_idx" ON "central_goods_received_notes" USING btree ("branch_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "central_purchase_order_allocations_item_branch_idx" ON "central_purchase_order_allocations" USING btree ("central_purchase_order_item_id","branch_id");--> statement-breakpoint
CREATE INDEX "central_purchase_order_allocations_branch_idx" ON "central_purchase_order_allocations" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX "central_purchase_order_items_order_idx" ON "central_purchase_order_items" USING btree ("central_purchase_order_id");--> statement-breakpoint
CREATE POLICY "central_goods_received_note_items_tenant_isolation" ON "central_goods_received_note_items" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint
CREATE POLICY "central_goods_received_notes_tenant_isolation" ON "central_goods_received_notes" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint
CREATE POLICY "central_purchase_order_allocations_tenant_isolation" ON "central_purchase_order_allocations" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint
CREATE POLICY "central_purchase_order_items_tenant_isolation" ON "central_purchase_order_items" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint
CREATE POLICY "central_purchase_orders_tenant_isolation" ON "central_purchase_orders" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');