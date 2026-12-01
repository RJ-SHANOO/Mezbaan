CREATE TABLE "tax_authority_invoice_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"authority" text NOT NULL,
	"attempt_number" integer NOT NULL,
	"status" text NOT NULL,
	"authority_invoice_number" text,
	"authority_qr_payload" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tax_authority_invoice_submissions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tax_authority_registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"authority" text NOT NULL,
	"pos_id" text NOT NULL,
	"api_token" text NOT NULL,
	"environment" text DEFAULT 'sandbox' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"registered_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tax_authority_registrations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "province_code" text;--> statement-breakpoint
ALTER TABLE "tax_authority_invoice_submissions" ADD CONSTRAINT "tax_authority_invoice_submissions_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_authority_invoice_submissions" ADD CONSTRAINT "tax_authority_invoice_submissions_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_authority_invoice_submissions" ADD CONSTRAINT "tax_authority_invoice_submissions_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_authority_registrations" ADD CONSTRAINT "tax_authority_registrations_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_authority_registrations" ADD CONSTRAINT "tax_authority_registrations_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tax_authority_invoice_submissions_invoice_attempt_idx" ON "tax_authority_invoice_submissions" USING btree ("invoice_id","attempt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_authority_registrations_branch_idx" ON "tax_authority_registrations" USING btree ("branch_id");--> statement-breakpoint
CREATE POLICY "tax_authority_invoice_submissions_tenant_isolation" ON "tax_authority_invoice_submissions" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');--> statement-breakpoint
CREATE POLICY "tax_authority_registrations_tenant_isolation" ON "tax_authority_registrations" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');