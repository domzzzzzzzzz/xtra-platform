ALTER TABLE "platform_settings" ADD COLUMN "support_email" text;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "support_phone" text;--> statement-breakpoint
ALTER TABLE "tab_items" ADD COLUMN "voided_by" uuid;--> statement-breakpoint
ALTER TABLE "tab_items" ADD COLUMN "voided_at" timestamp with time zone;