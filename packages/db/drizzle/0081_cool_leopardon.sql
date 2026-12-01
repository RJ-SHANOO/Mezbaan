CREATE TABLE "branch_stock_transfer_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"branch_stock_transfer_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"requested_quantity" numeric(18, 6) NOT NULL,
	"dispatched_quantity" numeric(18, 6),
	"received_quantity" numeric(18, 6),
	"discrepancy_reason_code" text,
	"transfer_group_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_stock_transfer_items_requested_positive" CHECK ("branch_stock_transfer_items"."requested_quantity" > 0),
	CONSTRAINT "branch_stock_transfer_items_dispatched_non_negative" CHECK ("branch_stock_transfer_items"."dispatched_quantity" IS NULL OR "branch_stock_transfer_items"."dispatched_quantity" >= 0),
	CONSTRAINT "branch_stock_transfer_items_received_non_negative" CHECK ("branch_stock_transfer_items"."received_quantity" IS NULL OR "branch_stock_transfer_items"."received_quantity" >= 0),
	CONSTRAINT "branch_stock_transfer_items_received_not_more_than_dispatched" CHECK ("branch_stock_transfer_items"."received_quantity" IS NULL OR "branch_stock_transfer_items"."dispatched_quantity" IS NULL OR "branch_stock_transfer_items"."received_quantity" <= "branch_stock_transfer_items"."dispatched_quantity")
);
--> statement-breakpoint
ALTER TABLE "branch_stock_transfer_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "branch_stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"from_branch_id" uuid NOT NULL,
	"to_branch_id" uuid NOT NULL,
	"from_storage_location_id" uuid NOT NULL,
	"to_storage_location_id" uuid NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"dispatched_by_user_id" uuid,
	"dispatched_at" timestamp with time zone,
	"received_by_user_id" uuid,
	"received_at" timestamp with time zone,
	"cancelled_by_user_id" uuid,
	"cancelled_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_stock_transfers_different_branches" CHECK ("branch_stock_transfers"."from_branch_id" != "branch_stock_transfers"."to_branch_id")
);
--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "transfer_discrepancy_reason_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "transfer_discrepancy_reason_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branch_stock_transfer_items" ADD CONSTRAINT "branch_stock_transfer_items_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfer_items" ADD CONSTRAINT "branch_stock_transfer_items_branch_stock_transfer_id_branch_stock_transfers_id_fk" FOREIGN KEY ("branch_stock_transfer_id") REFERENCES "public"."branch_stock_transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfer_items" ADD CONSTRAINT "branch_stock_transfer_items_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_from_branch_id_branches_id_fk" FOREIGN KEY ("from_branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_to_branch_id_branches_id_fk" FOREIGN KEY ("to_branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_from_storage_location_id_storage_locations_id_fk" FOREIGN KEY ("from_storage_location_id") REFERENCES "public"."storage_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_to_storage_location_id_storage_locations_id_fk" FOREIGN KEY ("to_storage_location_id") REFERENCES "public"."storage_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_dispatched_by_user_id_users_id_fk" FOREIGN KEY ("dispatched_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_received_by_user_id_users_id_fk" FOREIGN KEY ("received_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock_transfers" ADD CONSTRAINT "branch_stock_transfers_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_discrepancy_reason_codes" ADD CONSTRAINT "transfer_discrepancy_reason_codes_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "branch_stock_transfer_items_transfer_idx" ON "branch_stock_transfer_items" USING btree ("branch_stock_transfer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_discrepancy_reason_codes_restaurant_code_idx" ON "transfer_discrepancy_reason_codes" USING btree ("restaurant_id","code");--> statement-breakpoint
CREATE POLICY "branch_stock_transfer_items_tenant_isolation" ON "branch_stock_transfer_items" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint
CREATE POLICY "branch_stock_transfers_tenant_isolation" ON "branch_stock_transfers" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint
CREATE POLICY "transfer_discrepancy_reason_codes_tenant_isolation" ON "transfer_discrepancy_reason_codes" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');