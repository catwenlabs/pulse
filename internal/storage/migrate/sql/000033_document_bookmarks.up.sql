CREATE TABLE document_bookmarks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chapter_index integer NOT NULL,
    scroll_ratio double precision NOT NULL,
    text_offset integer,
    label text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_bookmarks_document_idx ON document_bookmarks (document_id, chapter_index, created_at);
