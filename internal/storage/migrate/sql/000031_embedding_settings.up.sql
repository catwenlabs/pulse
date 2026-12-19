CREATE TABLE IF NOT EXISTS embedding_settings (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    provider text NOT NULL DEFAULT 'disabled'
        CHECK (provider IN ('disabled', 'openai-compatible')),
    base_url text NOT NULL DEFAULT '',
    model text NOT NULL DEFAULT '',
    credentials jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS entries_content_hash_idx
    ON entries (content_hash)
    WHERE content_hash <> '';
