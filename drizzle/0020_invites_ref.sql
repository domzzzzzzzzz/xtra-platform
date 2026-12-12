ALTER TABLE "messages" ADD COLUMN "ref" text;--> statement-breakpoint
CREATE INDEX "messages_ref_idx" ON "messages" USING btree ("ref");