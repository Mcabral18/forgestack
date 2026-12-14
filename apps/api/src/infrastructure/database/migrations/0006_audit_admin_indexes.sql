DROP INDEX "app"."audit_logs_actor_id_created_at_idx";--> statement-breakpoint
DROP INDEX "app"."audit_logs_created_at_idx";--> statement-breakpoint
CREATE INDEX "audit_logs_actor_id_created_at_id_idx" ON "app"."audit_logs" USING btree ("actor_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_logs_resource_created_at_id_idx" ON "app"."audit_logs" USING btree ("resource_type","resource_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_logs_created_at_id_idx" ON "app"."audit_logs" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);