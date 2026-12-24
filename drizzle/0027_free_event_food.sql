ALTER TABLE "food_events" ADD COLUMN "free" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "food_events" ADD COLUMN "limits" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "food_items" ADD COLUMN "kind" text DEFAULT 'food' NOT NULL;