ALTER TYPE "public"."payment_purpose" ADD VALUE 'food';--> statement-breakpoint
CREATE TABLE "food_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"food_event_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"guest_name" text NOT NULL,
	"token" text NOT NULL,
	"request_key" text,
	"pay" text NOT NULL,
	"table_no" text,
	"total" integer NOT NULL,
	"paid_at" timestamp with time zone,
	"extra_paid" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "food_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"event_id" uuid,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"photo_url" text,
	"open" boolean DEFAULT false NOT NULL,
	"pay_stand" boolean DEFAULT true NOT NULL,
	"pay_online" boolean DEFAULT false NOT NULL,
	"to_table" boolean DEFAULT false NOT NULL,
	"fee_bps" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "food_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"category" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"price" integer NOT NULL,
	"photo_url" text,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stock" integer,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "food_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"checkout_id" uuid NOT NULL,
	"food_event_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"code" text NOT NULL,
	"status" text NOT NULL,
	"items" jsonb NOT NULL,
	"subtotal" integer NOT NULL,
	"fee" integer DEFAULT 0 NOT NULL,
	"total" integer NOT NULL,
	"paid_at" timestamp with time zone,
	"ready_at" timestamp with time zone,
	"ready_told_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"reason" text,
	"expired" boolean DEFAULT false NOT NULL,
	"refunded_at" timestamp with time zone,
	"refund_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "food_vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"food_event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"about" text DEFAULT '' NOT NULL,
	"photo_url" text,
	"status" text DEFAULT 'open' NOT NULL,
	"token" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "food_checkouts" ADD CONSTRAINT "food_checkouts_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_checkouts" ADD CONSTRAINT "food_checkouts_food_event_id_food_events_id_fk" FOREIGN KEY ("food_event_id") REFERENCES "public"."food_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_checkouts" ADD CONSTRAINT "food_checkouts_guest_id_guests_id_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."guests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_events" ADD CONSTRAINT "food_events_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_events" ADD CONSTRAINT "food_events_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_items" ADD CONSTRAINT "food_items_vendor_id_food_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."food_vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_orders" ADD CONSTRAINT "food_orders_checkout_id_food_checkouts_id_fk" FOREIGN KEY ("checkout_id") REFERENCES "public"."food_checkouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_orders" ADD CONSTRAINT "food_orders_food_event_id_food_events_id_fk" FOREIGN KEY ("food_event_id") REFERENCES "public"."food_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_orders" ADD CONSTRAINT "food_orders_vendor_id_food_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."food_vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "food_vendors" ADD CONSTRAINT "food_vendors_food_event_id_food_events_id_fk" FOREIGN KEY ("food_event_id") REFERENCES "public"."food_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "food_checkouts_token_uq" ON "food_checkouts" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "food_checkouts_key_uq" ON "food_checkouts" USING btree ("guest_id","request_key");--> statement-breakpoint
CREATE INDEX "food_checkouts_event_idx" ON "food_checkouts" USING btree ("food_event_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "food_events_slug_uq" ON "food_events" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "food_events_venue_idx" ON "food_events" USING btree ("venue_id","starts_at");--> statement-breakpoint
CREATE INDEX "food_items_vendor_idx" ON "food_items" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "food_orders_vendor_idx" ON "food_orders" USING btree ("vendor_id","status");--> statement-breakpoint
CREATE INDEX "food_orders_event_idx" ON "food_orders" USING btree ("food_event_id","created_at");--> statement-breakpoint
CREATE INDEX "food_orders_checkout_idx" ON "food_orders" USING btree ("checkout_id");--> statement-breakpoint
CREATE UNIQUE INDEX "food_vendors_token_uq" ON "food_vendors" USING btree ("token");--> statement-breakpoint
CREATE INDEX "food_vendors_event_idx" ON "food_vendors" USING btree ("food_event_id");