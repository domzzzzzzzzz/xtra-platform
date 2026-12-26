CREATE TABLE "event_addons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"price" integer DEFAULT 0 NOT NULL,
	"stock" integer,
	"max_per_order" integer DEFAULT 10 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ticket_order_addons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"addon_id" uuid,
	"name" text NOT NULL,
	"unit_price" integer NOT NULL,
	"qty" integer NOT NULL,
	"given_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "event_zones" ADD COLUMN "phases" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "door_sales" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "finish_reminder" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "addons_total" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "sold_by" uuid;--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD COLUMN "pay_method" text;--> statement-breakpoint
ALTER TABLE "event_addons" ADD CONSTRAINT "event_addons_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_order_addons" ADD CONSTRAINT "ticket_order_addons_order_id_ticket_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."ticket_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_order_addons" ADD CONSTRAINT "ticket_order_addons_addon_id_event_addons_id_fk" FOREIGN KEY ("addon_id") REFERENCES "public"."event_addons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_addons_event_idx" ON "event_addons" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "ticket_order_addons_order_idx" ON "ticket_order_addons" USING btree ("order_id");--> statement-breakpoint
ALTER TABLE "ticket_orders" ADD CONSTRAINT "ticket_orders_sold_by_users_id_fk" FOREIGN KEY ("sold_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;