-- The light green theme becomes the default. A theme somebody chose stays.
ALTER TABLE "site_settings" ALTER COLUMN "preset" SET DEFAULT 'fresh-green';
UPDATE "site_settings" SET "preset" = 'fresh-green' WHERE "version" = 1;
