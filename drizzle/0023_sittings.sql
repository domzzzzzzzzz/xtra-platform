CREATE TABLE "set_menus" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"price" integer NOT NULL,
	"slot_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "sitting" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "menus" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "seated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "time_slots" ADD COLUMN "name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "time_slots" ADD COLUMN "from_date" date;--> statement-breakpoint
ALTER TABLE "time_slots" ADD COLUMN "to_date" date;--> statement-breakpoint
ALTER TABLE "time_slots" ADD COLUMN "min_per_person" integer;--> statement-breakpoint
ALTER TABLE "time_slots" ADD COLUMN "deposit_per_person" integer;--> statement-breakpoint
ALTER TABLE "time_slots" ADD COLUMN "menu_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "set_menus" ADD CONSTRAINT "set_menus_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "set_menus_venue_idx" ON "set_menus" USING btree ("venue_id");