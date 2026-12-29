-- Prisma sends times as UTC but without saying so. A server set to another
-- zone (a PC in Dhaka, for example) would store them shifted by its offset.
-- Set on the database, not per connection, because Neon's pooler does not pass
-- connection options through. It applies to connections opened from now on.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
END;
$$;
