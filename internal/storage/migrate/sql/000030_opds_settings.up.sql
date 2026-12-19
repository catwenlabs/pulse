CREATE TABLE IF NOT EXISTS opds_settings (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    base_url text NOT NULL DEFAULT '',
    username text NOT NULL DEFAULT '',
    credentials jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);
