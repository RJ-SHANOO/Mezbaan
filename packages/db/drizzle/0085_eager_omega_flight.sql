CREATE TABLE "kafka_consumed_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"consumed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kafka_consumed_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "kafka_consumed_events" ADD CONSTRAINT "kafka_consumed_events_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kafka_consumed_events_restaurant_consumed_at_idx" ON "kafka_consumed_events" USING btree ("restaurant_id","consumed_at");--> statement-breakpoint
CREATE POLICY "kafka_consumed_events_tenant_isolation" ON "kafka_consumed_events" AS PERMISSIVE FOR ALL TO public USING (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true') WITH CHECK (restaurant_id::text = current_setting('app.restaurant_id', true) OR current_setting('app.is_super_admin', true) = 'true');