-- Hand edit: the assignee foreign key nulls only "assignee_id" when the member leaves
-- (ON DELETE SET NULL with a column list, PostgreSQL 15+). drizzle-kit cannot express it.
CREATE TABLE "app"."tasks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'todo' NOT NULL,
	"priority" smallint DEFAULT 1 NOT NULL,
	"assignee_id" uuid,
	"created_by" uuid,
	"due_date" date,
	"version" integer DEFAULT 1 NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', title || ' ' || description)) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_title_length_check" CHECK (char_length(title) between 1 and 200),
	CONSTRAINT "tasks_description_length_check" CHECK (char_length(description) <= 5000),
	CONSTRAINT "tasks_status_check" CHECK (status in ('todo', 'in_progress', 'done', 'cancelled')),
	CONSTRAINT "tasks_priority_check" CHECK (priority between 0 and 3),
	CONSTRAINT "tasks_version_check" CHECK (version >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD CONSTRAINT "tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD CONSTRAINT "tasks_assignee_member_fk" FOREIGN KEY ("project_id","assignee_id") REFERENCES "app"."project_members"("project_id","user_id") ON DELETE SET NULL ("assignee_id") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_project_id_status_created_at_id_idx" ON "app"."tasks" USING btree ("project_id","status","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "tasks_project_id_created_at_id_idx" ON "app"."tasks" USING btree ("project_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "tasks_assignee_id_status_due_date_idx" ON "app"."tasks" USING btree ("assignee_id","status","due_date") WHERE assignee_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "tasks_search_idx" ON "app"."tasks" USING gin ("search");