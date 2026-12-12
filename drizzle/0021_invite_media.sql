ALTER TABLE "events" ADD COLUMN "qr_delivery" text DEFAULT 'link' NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "invite_media" text;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "invite_media_kind" text;