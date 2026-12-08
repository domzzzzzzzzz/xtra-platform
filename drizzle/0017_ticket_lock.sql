ALTER TABLE "reservation_guests" ADD COLUMN "link_token" text DEFAULT replace(gen_random_uuid()::text, '-', '') NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "link_token" text DEFAULT replace(gen_random_uuid()::text, '-', '') NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "reservation_guests_link_uq" ON "reservation_guests" USING btree ("link_token");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_link_uq" ON "tickets" USING btree ("link_token");