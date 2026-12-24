ALTER TABLE "reservations" ADD COLUMN "deposit_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "deposit_expired_at" timestamp with time zone;