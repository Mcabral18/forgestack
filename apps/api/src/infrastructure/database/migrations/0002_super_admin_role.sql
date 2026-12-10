ALTER TABLE "app"."users" DROP CONSTRAINT "users_role_check";--> statement-breakpoint
ALTER TABLE "app"."users" ADD CONSTRAINT "users_role_check" CHECK (role in ('user', 'admin', 'super_admin'));