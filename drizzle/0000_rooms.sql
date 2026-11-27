CREATE TABLE rooms (
  code TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  snapshot TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX rooms_by_expiry ON rooms(expires);
