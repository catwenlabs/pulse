// Package document holds the imported long-form reading domain. Documents are
// parallel to Entry: they never bind to a Source, never enter the Entry
// pipeline, and never join Stories. A Document is "a long article with
// chapters", not an e-book library.
package document

import (
	"errors"
	"strconv"
	"strings"
	"time"
)

var (
	// ErrNotFound is returned when a Document does not exist.
	ErrNotFound = errors.New("document not found")
	// ErrDuplicate is returned when an import matches an existing document
	// by identifier or by title and author.
	ErrDuplicate = errors.New("document already imported")
	// ErrUnavailable is returned when no document store is wired in.
	ErrUnavailable = errors.New("documents are unavailable")
)

// ValidationError reports an invalid document import payload.
type ValidationError struct {
	Field   string
	Message string
}

func (err *ValidationError) Error() string {
	return err.Field + ": " + err.Message
}

// ID identifies a Document.
type ID string

// Document is one imported long-form reading object.
type Document struct {
	ID         ID        `json:"id"`
	Identifier string    `json:"identifier,omitempty"`
	Title      string    `json:"title"`
	Author     string    `json:"author,omitempty"`
	Chapters   []Chapter `json:"chapters"`
	// Progress is the reading position when reading has started, nil before.
	Progress *Progress `json:"progress,omitempty"`
}

// Chapter is one sanitized reading unit of a Document.
type Chapter struct {
	Index       int    `json:"index"`
	Title       string `json:"title"`
	ContentHTML string `json:"content_html"`
}

// Summary is a Document without chapter bodies, used in list views.
type Summary struct {
	ID            ID         `json:"id"`
	Identifier    string     `json:"identifier,omitempty"`
	Title         string     `json:"title"`
	Author        string     `json:"author,omitempty"`
	ChapterCount  int        `json:"chapter_count"`
	BookmarkCount int        `json:"bookmark_count,omitempty"`
	Progress      *Progress  `json:"progress,omitempty"`
	LastReadAt    *time.Time `json:"last_read_at,omitempty"`
}

// ImportRequest carries one uploaded file before format-specific parsing.
type ImportRequest struct {
	Filename string
	Content  []byte
}

// Progress records where reading stopped: the chapter, the scrolled fraction
// within it (0 <= ScrollRatio <= 1), and an optional character offset within
// the chapter's rendered text for reflow-safe cross-device restoration.
type Progress struct {
	ChapterIndex int     `json:"chapter_index"`
	ScrollRatio  float64 `json:"scroll_ratio"`
	TextOffset   *int    `json:"text_offset,omitempty"`
}

// Validate checks the progress bounds.
func (progress Progress) Validate() error {
	if progress.ChapterIndex < 0 {
		return &ValidationError{Field: "chapter_index", Message: "must not be negative"}
	}
	if progress.ScrollRatio < 0 || progress.ScrollRatio > 1 {
		return &ValidationError{Field: "scroll_ratio", Message: "must be between 0 and 1"}
	}
	if progress.TextOffset != nil && *progress.TextOffset < 0 {
		return &ValidationError{Field: "text_offset", Message: "must not be negative"}
	}
	return nil
}

// MaxNoteHighlightCharacters bounds the highlighted text of one note.
const MaxNoteHighlightCharacters = 10000

// NoteInput carries one highlight written while reading in Pulse.
type NoteInput struct {
	ChapterIndex int    `json:"chapter_index"`
	Highlight    string `json:"highlight"`
	Text         string `json:"note,omitempty"`
	Color        string `json:"highlight_color,omitempty"`
}

// MaxNoteTextCharacters bounds the personal note attached to a highlight.
const MaxNoteTextCharacters = 10000

// NoteTextInput carries the editable part of an existing note: highlights
// are saved instantly while reading and the note or color is edited afterwards.
type NoteTextInput struct {
	Text  string  `json:"note"`
	Color *string `json:"highlight_color,omitempty"`
}

// Validate checks the note text and highlight color bounds. Empty text is
// valid: it clears the note.
func (input NoteTextInput) Validate() error {
	if len([]rune(strings.TrimSpace(input.Text))) > MaxNoteTextCharacters {
		return &ValidationError{Field: "note", Message: "must not exceed " + strconv.Itoa(MaxNoteTextCharacters) + " characters"}
	}
	if input.Color != nil && len([]rune(strings.TrimSpace(*input.Color))) > 32 {
		return &ValidationError{Field: "highlight_color", Message: "must not exceed 32 characters"}
	}
	return nil
}

// Validate checks the note bounds.
func (input NoteInput) Validate() error {
	if input.ChapterIndex < 0 {
		return &ValidationError{Field: "chapter_index", Message: "must not be negative"}
	}
	highlight := strings.TrimSpace(input.Highlight)
	if highlight == "" {
		return &ValidationError{Field: "highlight", Message: "must not be empty"}
	}
	if len([]rune(highlight)) > MaxNoteHighlightCharacters {
		return &ValidationError{Field: "highlight", Message: "must not exceed " + strconv.Itoa(MaxNoteHighlightCharacters) + " characters"}
	}
	return nil
}

// Note is one highlight (with optional personal note). Notes created in
// Pulse carry their document; imported notes carry the book identity from
// the import file until they are matched or manually linked to a document.
type Note struct {
	ID            string     `json:"id"`
	DocumentID    ID         `json:"document_id,omitempty"`
	BookIdentifier string    `json:"book_identifier,omitempty"`
	BookTitle     string     `json:"book_title,omitempty"`
	BookAuthor    string     `json:"book_author,omitempty"`
	ChapterIndex  int        `json:"chapter_index"`
	Location      string     `json:"location,omitempty"`
	Highlight     string     `json:"highlight"`
	Text          string     `json:"note,omitempty"`
	Color         string     `json:"highlight_color,omitempty"`
	Source        string     `json:"source,omitempty"`
	HighlightedAt *time.Time `json:"highlighted_at,omitempty"`
}

// NoteSourcePulse marks notes written while reading in Pulse; imported
// notes carry their own marker. The distinction is display-only.
const NoteSourcePulse = "pulse"

// NoteImportSummary reports one batch note import.
type NoteImportSummary struct {
	Imported  int `json:"imported"`
	Unmatched int `json:"unmatched"`
}

// MaxBookmarkLabelCharacters bounds the optional label of one bookmark.
const MaxBookmarkLabelCharacters = 200

// BookmarkInput carries one saved reading position within a Document.
type BookmarkInput struct {
	ChapterIndex int     `json:"chapter_index"`
	ScrollRatio  float64 `json:"scroll_ratio"`
	TextOffset   *int    `json:"text_offset,omitempty"`
	Label        string  `json:"label,omitempty"`
}

// Validate checks the bookmark bounds.
func (input BookmarkInput) Validate() error {
	if input.ChapterIndex < 0 {
		return &ValidationError{Field: "chapter_index", Message: "must not be negative"}
	}
	if input.ScrollRatio < 0 || input.ScrollRatio > 1 {
		return &ValidationError{Field: "scroll_ratio", Message: "must be between 0 and 1"}
	}
	if input.TextOffset != nil && *input.TextOffset < 0 {
		return &ValidationError{Field: "text_offset", Message: "must not be negative"}
	}
	if len([]rune(strings.TrimSpace(input.Label))) > MaxBookmarkLabelCharacters {
		return &ValidationError{Field: "label", Message: "must not exceed " + strconv.Itoa(MaxBookmarkLabelCharacters) + " characters"}
	}
	return nil
}

// Bookmark is a saved reading position within a Document.
type Bookmark struct {
	ID           string    `json:"id"`
	DocumentID   ID        `json:"document_id"`
	ChapterIndex int       `json:"chapter_index"`
	ScrollRatio  float64   `json:"scroll_ratio"`
	TextOffset   *int      `json:"text_offset,omitempty"`
	Label        string    `json:"label,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
}
