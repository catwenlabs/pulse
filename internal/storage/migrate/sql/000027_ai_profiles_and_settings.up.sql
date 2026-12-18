ALTER TABLE sources
    ADD COLUMN IF NOT EXISTS summary_profile text NOT NULL DEFAULT 'general';

ALTER TABLE story_ai_summaries
    ADD COLUMN IF NOT EXISTS profile text NOT NULL DEFAULT 'general',
    ADD COLUMN IF NOT EXISTS blocks jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE ai_digest_stories
    ADD COLUMN IF NOT EXISTS profile text NOT NULL DEFAULT 'general';

CREATE TABLE IF NOT EXISTS ai_settings (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    provider text NOT NULL DEFAULT 'disabled'
        CHECK (provider IN ('disabled', 'openai-compatible', 'ollama')),
    base_url text NOT NULL DEFAULT '',
    model text NOT NULL DEFAULT '',
    disable_thinking boolean NOT NULL DEFAULT false,
    credentials jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);
