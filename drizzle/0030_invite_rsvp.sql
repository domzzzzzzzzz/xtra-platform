ALTER TABLE "events" ADD COLUMN "rsvp" jsonb;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "ticket_design" jsonb;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "invite_token" text;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "rsvp" text;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "rsvp_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "rsvp_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "plus_max" integer;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "plus_one" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_orders_invite_uq" ON "ticket_orders" USING btree ("invite_token");