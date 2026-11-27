CREATE TABLE "branch_qr_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"qr_order_actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "branch_qr_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branch_qr_settings" ADD CONSTRAINT "branch_qr_settings_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_qr_settings" ADD CONSTRAINT "branch_qr_settings_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_qr_settings" ADD CONSTRAINT "branch_qr_settings_qr_order_actor_user_id_users_id_fk" FOREIGN KEY ("qr_order_actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "branch_qr_settings_branch_idx" ON "branch_qr_settings" USING btree ("branch_id");--> statement-breakpoint
CREATE POLICY "branch_qr_settings_tenant_isolation" ON "branch_qr_settings" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');