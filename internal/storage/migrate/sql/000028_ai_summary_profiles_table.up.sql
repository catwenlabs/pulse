CREATE TABLE IF NOT EXISTS ai_summary_profiles (
    id text PRIMARY KEY,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    sampling text NOT NULL DEFAULT 'head-middle-tail'
        CHECK (sampling IN ('prefix', 'head-middle-tail')),
    max_chars integer NOT NULL DEFAULT 12000
        CHECK (max_chars BETWEEN 1000 AND 100000),
    blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
    writing_rules text NOT NULL DEFAULT '',
    triage_guidance text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
);
