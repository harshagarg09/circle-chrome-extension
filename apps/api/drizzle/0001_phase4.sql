CREATE TABLE "shared_examples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"install_id" text,
	"action" text NOT NULL,
	"domain" text NOT NULL,
	"payload" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_tokens" ADD COLUMN "account_email" text;--> statement-breakpoint
ALTER TABLE "shared_examples" ADD CONSTRAINT "shared_examples_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shared_examples_created_idx" ON "shared_examples" USING btree ("created_at");