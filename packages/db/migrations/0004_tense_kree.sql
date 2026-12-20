ALTER TYPE "public"."economics_field" ADD VALUE 'reachable_customers_month';--> statement-breakpoint
ALTER TYPE "public"."economics_field" ADD VALUE 'purchases_per_customer_month';--> statement-breakpoint
ALTER TABLE "validation_answers" ADD COLUMN "numbers_seen_at" timestamp with time zone;