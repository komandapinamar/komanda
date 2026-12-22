-- Existing email accounts keep their identifiers. Never derive a username
-- from the local part of an email, which can belong to several people.
ALTER TABLE users
  ADD COLUMN username text,
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN normalized_email DROP NOT NULL,
  ADD CONSTRAINT users_identifier_check CHECK (
    (email IS NULL) = (normalized_email IS NULL)
    AND (email IS NOT NULL OR username IS NOT NULL)
  ),
  ADD CONSTRAINT users_username_check CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$');
--> statement-breakpoint
CREATE UNIQUE INDEX users_username_uidx ON users (username);
