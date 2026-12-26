ALTER TABLE "tabs" ADD COLUMN "discount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tabs" ADD COLUMN "discount_percent" integer;--> statement-breakpoint
ALTER TABLE "tabs" ADD COLUMN "discount_amount" integer;--> statement-breakpoint
ALTER TABLE "tabs" ADD COLUMN "discount_reason" text;--> statement-breakpoint
ALTER TABLE "tabs" ADD COLUMN "discount_by" uuid;--> statement-breakpoint
ALTER TABLE "tabs" ADD COLUMN "discount_at" timestamp with time zone;