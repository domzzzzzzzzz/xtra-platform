ALTER TABLE "reservation_guests" ADD COLUMN "rsvp" text;--> statement-breakpoint
ALTER TABLE "reservation_guests" ADD COLUMN "rsvp_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservation_guests" ADD COLUMN "rsvp_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservation_guests" ADD COLUMN "rsvp_chat" jsonb;--> statement-breakpoint
ALTER TABLE "reservation_guests" ADD COLUMN "invite_token" text;--> statement-breakpoint
ALTER TABLE "reservation_guests" ADD COLUMN "table_id" uuid;--> statement-breakpoint
ALTER TABLE "reservation_guests" ADD COLUMN "plus_of" uuid;--> statement-breakpoint
ALTER TABLE "reservation_guests" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "extra_tables" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "hosting" jsonb;--> statement-breakpoint
ALTER TABLE "tab_items" ADD COLUMN "table_id" uuid;--> statement-breakpoint
ALTER TABLE "reservation_guests" ADD CONSTRAINT "reservation_guests_plus_of_reservation_guests_id_fk" FOREIGN KEY ("plus_of") REFERENCES "public"."reservation_guests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reservation_guests_invite_uq" ON "reservation_guests" USING btree ("invite_token");--> statement-breakpoint
CREATE INDEX "reservation_guests_res_idx" ON "reservation_guests" USING btree ("reservation_id");