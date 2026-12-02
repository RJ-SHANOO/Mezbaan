ALTER TABLE "outbox" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "broker_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "broker_last_error" text;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "broker_available_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "broker_dead_letter" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "outbox_broker_pending_idx" ON "outbox" USING btree ("broker_dead_letter","broker_available_at");