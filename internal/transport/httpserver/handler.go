package httpserver

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/catwenlabs/pulse/internal/ai"
	"github.com/catwenlabs/pulse/internal/aichat"
	"github.com/catwenlabs/pulse/internal/document"
	"github.com/catwenlabs/pulse/internal/embedding"
	"github.com/catwenlabs/pulse/internal/entry"
	"github.com/catwenlabs/pulse/internal/events"
	"github.com/catwenlabs/pulse/internal/ingestion"
	"github.com/catwenlabs/pulse/internal/opml"
	"github.com/catwenlabs/pulse/internal/organization"
	pagecursor "github.com/catwenlabs/pulse/internal/pagination"
	"github.com/catwenlabs/pulse/internal/preview"
	"github.com/catwenlabs/pulse/internal/rule"
	"github.com/catwenlabs/pulse/internal/source"
	"github.com/catwenlabs/pulse/internal/story"
)

type Backend interface {
	CreateSource(context.Context, source.Spec) (source.Source, error)
	ListSources(context.Context) ([]source.Source, error)
	GetSource(context.Context, source.ID) (source.Source, error)
	UpdateSource(context.Context, source.ID, string, string) (source.Source, error)
	SetSourceEnabled(context.Context, source.ID, bool) (source.Source, error)
	ArchiveSource(context.Context, source.ID) error
	SetSourceSecret(context.Context, source.ID, string) error
	GetSourceHealth(context.Context, source.ID) (source.Health, error)
	CreateFolder(context.Context, string) (organization.Folder, error)
	ListFolders(context.Context) ([]organization.Folder, error)
	DeleteFolder(context.Context, string) error
	AddSourceToFolder(context.Context, string, source.ID) error
	RemoveSourceFromFolder(context.Context, string, source.ID) error
	ReorderRootSources(context.Context, []source.ID) error
	ReorderFolders(context.Context, []string) error
	ReorderFolderSources(context.Context, string, []source.ID) error
	CreateView(context.Context, organization.View) (organization.View, error)
	UpdateView(context.Context, organization.View) (organization.View, error)
	ListViews(context.Context) ([]organization.View, error)
	DeleteView(context.Context, string) error
	Enqueue(context.Context, ingestion.EnqueueRequest) (ingestion.Acquisition, error)
	ImportDocument(context.Context, document.ImportRequest) (document.Document, error)
	ListDocuments(context.Context, string) ([]document.Summary, error)
	GetDocument(context.Context, document.ID) (document.Document, error)
	DeleteDocument(context.Context, document.ID) error
	SaveDocumentProgress(context.Context, document.ID, document.Progress) error
	GetDocumentAsset(context.Context, document.ID, string) ([]byte, string, error)
	GetDocumentOriginal(context.Context, document.ID) ([]byte, string, error)
	CreateDocumentNote(context.Context, document.ID, document.NoteInput) (document.Note, error)
	UpdateDocumentNote(context.Context, string, document.NoteTextInput) (document.Note, error)
	DeleteDocumentNote(context.Context, string) error
	ListDocumentNotes(context.Context, document.ID) ([]document.Note, error)
	ImportDocumentNotes(context.Context, document.NoteImportFile) (document.NoteImportSummary, error)
	ListUnmatchedDocumentNotes(context.Context) ([]document.Note, error)
	ListAllDocumentNotes(context.Context, string) ([]document.Note, error)
	LinkDocumentNote(context.Context, string, document.ID) error
	CreateDocumentBookmark(context.Context, document.ID, document.BookmarkInput) (document.Bookmark, error)
	ListDocumentBookmarks(context.Context, document.ID) ([]document.Bookmark, error)
	DeleteDocumentBookmark(context.Context, document.ID, string) error
	ListSourceEntries(context.Context, source.ID, entry.Query) ([]story.SourceEntry, error)
	ListSourceEntryPage(context.Context, source.ID, entry.Query) (story.SourceEntryPage, error)
	GetEntry(context.Context, entry.ID) (entry.Entry, error)
	DeleteEntry(context.Context, entry.ID, bool) error
	ListStories(context.Context, story.Query) ([]story.Story, error)
	ListStoryPage(context.Context, story.Query) (story.Page, error)
	GetStory(context.Context, story.ID) (story.Story, error)
	UpdateStory(context.Context, story.ID, story.Patch) (story.Story, error)
	SetStoryRepresentative(context.Context, story.ID, entry.ID) (story.Story, error)
	MarkStoriesRead(context.Context, string, []string) (int64, error)
	MarkDigestRead(context.Context, string) (int64, error)
	MergeStories(context.Context, story.ID, story.ID, story.MergeOptions) (story.Story, error)
	SplitStory(context.Context, story.ID, entry.ID, story.SplitOptions) (story.Story, error)
	AddStoryTag(context.Context, story.ID, string) (entry.Tag, error)
	RemoveStoryTag(context.Context, story.ID, string) error
	Recluster(context.Context) (int, error)
	ImportOPML(context.Context, []opml.Subscription) (opml.ImportResult, error)
	ExportOPML(context.Context) ([]opml.Subscription, error)
	PreviewSource(context.Context, source.Spec) (preview.Result, error)
	CreateRule(context.Context, rule.Rule) (rule.Rule, error)
	ListRules(context.Context) ([]rule.Rule, error)
	GetRule(context.Context, string) (rule.Rule, error)
	UpdateRule(context.Context, rule.Rule) (rule.Rule, error)
	DeleteRule(context.Context, string) error
	PreviewRule(context.Context, string) (rule.PreviewResult, error)
	ReplayRule(context.Context, string, bool) (rule.ReplayResult, error)
}

type aiBackend interface {
	RequestStorySummary(context.Context, string, ...string) (ai.JobReceipt, error)
	GetStorySummary(context.Context, string) (ai.StorySummary, error)
	PreviewDigest(context.Context, ai.DigestScope) (ai.DigestPreview, error)
	RequestDigest(context.Context, ai.DigestScope) (ai.JobReceipt, error)
	ListDigests(context.Context, int) ([]ai.Digest, error)
	GetDigest(context.Context, string) (ai.Digest, error)
}

type aiSettingsBackend interface {
	GetAISettings(context.Context) (ai.ProviderSettings, error)
	UpdateAISettings(context.Context, ai.ProviderSettingsInput) (ai.ProviderSettings, error)
	TestAISettings(context.Context, ai.ProviderSettingsInput) (ai.ProviderTestResult, error)
}

type embeddingSettingsBackend interface {
	GetEmbeddingSettings(context.Context) (embedding.Settings, error)
	UpdateEmbeddingSettings(context.Context, embedding.SettingsInput) (embedding.Settings, error)
	TestEmbeddingSettings(context.Context, embedding.SettingsInput) (embedding.TestResult, error)
}

type aiProfilesBackend interface {
	ListAIProfiles(context.Context) ([]ai.SummaryProfile, error)
	SaveAIProfile(context.Context, string, ai.SummaryProfileInput) (ai.SummaryProfile, error)
	DeleteAIProfile(context.Context, string) error
}

type sourceProfileBackend interface {
	SetSourceSummaryProfile(context.Context, source.ID, string) (source.Source, error)
}

type opdsBackend interface {
	GetOPDSSettings(context.Context) (document.OPDSSettings, error)
	UpdateOPDSSettings(context.Context, document.OPDSSettingsInput) (document.OPDSSettings, error)
	BrowseOPDSFeed(context.Context, string, string) (document.OPDSFeed, error)
	ImportOPDSBook(context.Context, document.OPDSImportInput) (document.Document, error)
}

func NewHandler(backends ...Backend) http.Handler {
	var backend Backend
	if len(backends) > 0 {
		backend = backends[0]
	}
	return newHandler(backend, nil, nil)
}

func NewHandlerWithWeb(backend Backend, web fs.FS) http.Handler {
	return newHandler(backend, web, nil)
}

func NewHandlerWithWebAndEvents(backend Backend, web fs.FS, hub *events.LibraryChangeHub) http.Handler {
	return newHandler(backend, web, hub)
}

func newHandler(backend Backend, web fs.FS, hub *events.LibraryChangeHub) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	if backend == nil {
		registerWeb(mux, web)
		return withGzip(mux)
	}
	if hub != nil {
		mux.HandleFunc("GET /api/v1/events", streamLibraryChanges(hub))
	}
	mux.HandleFunc("POST /api/v1/sources", createSource(backend))
	mux.HandleFunc("POST /api/v1/documents", importDocument(backend))
	mux.HandleFunc("GET /api/v1/documents", listDocuments(backend))
	mux.HandleFunc("GET /api/v1/documents/{id}", getDocument(backend))
	mux.HandleFunc("DELETE /api/v1/documents/{id}", deleteDocument(backend))
	mux.HandleFunc("PUT /api/v1/documents/{id}/progress", saveDocumentProgress(backend))
	mux.HandleFunc("POST /api/v1/documents/{id}/bookmarks", createDocumentBookmark(backend))
	mux.HandleFunc("GET /api/v1/documents/{id}/bookmarks", listDocumentBookmarks(backend))
	mux.HandleFunc("DELETE /api/v1/documents/{id}/bookmarks/{bookmarkId}", deleteDocumentBookmark(backend))
	mux.HandleFunc("GET /api/v1/documents/{id}/asset/{path...}", getDocumentAsset(backend))
	mux.HandleFunc("GET /api/v1/documents/{id}/original", getDocumentOriginal(backend))
	mux.HandleFunc("POST /api/v1/documents/{id}/notes", createDocumentNote(backend))
	mux.HandleFunc("PUT /api/v1/notes/{id}", updateDocumentNote(backend))
	mux.HandleFunc("DELETE /api/v1/notes/{id}", deleteDocumentNote(backend))
	mux.HandleFunc("GET /api/v1/documents/{id}/notes", listDocumentNotes(backend))
	mux.HandleFunc("POST /api/v1/documents/notes/import", importDocumentNotes(backend))
	mux.HandleFunc("GET /api/v1/documents/notes/unmatched", listUnmatchedDocumentNotes(backend))
	mux.HandleFunc("GET /api/v1/notes", listAllDocumentNotes(backend))
	mux.HandleFunc("PUT /api/v1/documents/notes/{id}/link", linkDocumentNote(backend))
	mux.HandleFunc("GET /api/v1/documents/opds/settings", getOPDSSettings(backend))
	mux.HandleFunc("PUT /api/v1/documents/opds/settings", updateOPDSSettings(backend))
	mux.HandleFunc("GET /api/v1/documents/opds/feed", browseOPDSFeed(backend))
	mux.HandleFunc("POST /api/v1/documents/opds/import", importOPDSBook(backend))
	mux.HandleFunc("POST /api/v1/sources/preview", previewSource(backend))
	mux.HandleFunc("GET /api/v1/sources", listSources(backend))
	mux.HandleFunc("PUT /api/v1/sources/order", reorderRootSources(backend))
	mux.HandleFunc("GET /api/v1/sources/{id}", getSource(backend))
	mux.HandleFunc("PATCH /api/v1/sources/{id}", updateSource(backend))
	mux.HandleFunc("DELETE /api/v1/sources/{id}", archiveSource(backend))
	mux.HandleFunc("POST /api/v1/sources/{id}/runs", runSource(backend))
	mux.HandleFunc("POST /api/v1/sources/{id}/entries", createManualEntry(backend))
	mux.HandleFunc("GET /api/v1/sources/{id}/entries", listSourceEntries(backend))
	mux.HandleFunc("POST /api/v1/sources/{id}/secret", rotateSourceSecret(backend))
	mux.HandleFunc("GET /api/v1/sources/{id}/health", getSourceHealth(backend))
	mux.HandleFunc("POST /api/v1/webhooks/{id}", receiveWebhook(backend))
	mux.HandleFunc("GET /api/v1/entries/{id}", getEntry(backend))
	mux.HandleFunc("DELETE /api/v1/entries/{id}", deleteEntry(backend))
	mux.HandleFunc("GET /api/v1/entries/{id}/export.md", exportEntryMarkdown(backend))
	mux.HandleFunc("GET /api/v1/stories", listStories(backend))
	mux.HandleFunc("PATCH /api/v1/stories", markStoriesRead(backend))
	mux.HandleFunc("GET /api/v1/stories/{id}", getStory(backend))
	mux.HandleFunc("POST /api/v1/stories/{id}/ai-summary", requestStorySummary(backend))
	mux.HandleFunc("GET /api/v1/ai/profiles", listAIProfiles(backend))
	mux.HandleFunc("PUT /api/v1/ai/profiles/{id}", saveAIProfile(backend))
	mux.HandleFunc("DELETE /api/v1/ai/profiles/{id}", deleteAIProfile(backend))
	mux.HandleFunc("GET /api/v1/ai/settings", getAISettings(backend))
	mux.HandleFunc("PUT /api/v1/ai/settings", updateAISettings(backend))
	mux.HandleFunc("POST /api/v1/ai/settings/test", testAISettings(backend))
	mux.HandleFunc("GET /api/v1/ai/embedding-settings", getEmbeddingSettings(backend))
	mux.HandleFunc("PUT /api/v1/ai/embedding-settings", updateEmbeddingSettings(backend))
	mux.HandleFunc("POST /api/v1/ai/embedding-settings/test", testEmbeddingSettings(backend))
	mux.HandleFunc("PATCH /api/v1/stories/{id}", updateStory(backend))
	mux.HandleFunc("PUT /api/v1/stories/{id}/representative", setStoryRepresentative(backend))
	mux.HandleFunc("POST /api/v1/stories/{id}/merge", mergeStory(backend))
	mux.HandleFunc("POST /api/v1/stories/{id}/split", splitStory(backend))
	mux.HandleFunc("POST /api/v1/stories/{id}/tags", addStoryTag(backend))
	mux.HandleFunc("DELETE /api/v1/stories/{id}/tags/{tagID}", removeStoryTag(backend))
	mux.HandleFunc("POST /api/v1/stories/recluster", reclusterStories(backend))
	mux.HandleFunc("GET /api/v1/digests", listDigests(backend))
	mux.HandleFunc("GET /api/v1/digests/preview", previewDigest(backend))
	mux.HandleFunc("POST /api/v1/digests", createDigest(backend))
	mux.HandleFunc("GET /api/v1/digests/{id}", getDigest(backend))
	mux.HandleFunc("POST /api/v1/digests/{id}/mark-read", markDigestRead(backend))
	mux.HandleFunc("POST /api/v1/opml/import", importOPML(backend))
	mux.HandleFunc("GET /api/v1/opml/export", exportOPML(backend))
	mux.HandleFunc("GET /api/v1/folders", listFolders(backend))
	mux.HandleFunc("POST /api/v1/folders", createFolder(backend))
	mux.HandleFunc("PUT /api/v1/folders/order", reorderFolders(backend))
	mux.HandleFunc("DELETE /api/v1/folders/{id}", deleteFolder(backend))
	mux.HandleFunc("PUT /api/v1/folders/{id}/sources/order", reorderFolderSources(backend))
	mux.HandleFunc("PUT /api/v1/folders/{id}/sources/{sourceID}", addSourceToFolder(backend))
	mux.HandleFunc("DELETE /api/v1/folders/{id}/sources/{sourceID}", removeSourceFromFolder(backend))
	mux.HandleFunc("GET /api/v1/views", listViews(backend))
	mux.HandleFunc("POST /api/v1/views", createView(backend))
	mux.HandleFunc("PUT /api/v1/views/{id}", updateView(backend))
	mux.HandleFunc("DELETE /api/v1/views/{id}", deleteView(backend))
	mux.HandleFunc("GET /api/v1/rules", listRules(backend))
	mux.HandleFunc("POST /api/v1/rules", createRule(backend))
	mux.HandleFunc("GET /api/v1/rules/{id}", getRule(backend))
	mux.HandleFunc("PUT /api/v1/rules/{id}", updateRule(backend))
	mux.HandleFunc("DELETE /api/v1/rules/{id}", deleteRule(backend))
	mux.HandleFunc("POST /api/v1/rules/{id}/preview", previewRule(backend))
	mux.HandleFunc("POST /api/v1/rules/{id}/replay", replayRule(backend))
	mux.HandleFunc("GET /api/v1/export/config", exportConfig(backend))
	registerAIChatRoutes(mux, backend)
	registerWeb(mux, web)
	return withGzip(mux)
}

func listStories(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		limit, cursor, ok := pagination(w, request)
		if !ok {
			return
		}
		page, err := backend.ListStoryPage(request.Context(), story.Query{
			Limit:    limit,
			Cursor:   cursor,
			Search:   request.URL.Query().Get("q"),
			State:    request.URL.Query().Get("state"),
			Tag:      request.URL.Query().Get("tag"),
			SourceID: request.URL.Query().Get("source_id"),
		})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		page.Stories = nonNilSlice(page.Stories)
		writeJSON(w, http.StatusOK, page)
	}
}

func getStory(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		storyID := story.ID(request.PathValue("id"))
		item, err := backend.GetStory(request.Context(), storyID)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		if service, ok := backend.(aiBackend); ok {
			summary, summaryErr := service.GetStorySummary(request.Context(), string(storyID))
			if summaryErr == nil {
				writeJSON(w, http.StatusOK, struct {
					story.Story
					AISummary ai.StorySummary `json:"ai_summary"`
				}{Story: item, AISummary: summary})
				return
			}
			if !errors.Is(summaryErr, ai.ErrUnavailable) {
				writeDomainError(w, summaryErr)
				return
			}
		}
		writeJSON(w, http.StatusOK, item)
	}
}

func listAIProfiles(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if service, ok := backend.(aiProfilesBackend); ok {
			profiles, err := service.ListAIProfiles(request.Context())
			if err != nil {
				writeDomainError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, nonNilSlice(profiles))
			return
		}
		writeJSON(w, http.StatusOK, ai.BuiltinProfiles())
	}
}

func saveAIProfile(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiProfilesBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		var body ai.SummaryProfileInput
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		saved, err := service.SaveAIProfile(request.Context(), request.PathValue("id"), body)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, saved)
	}
}

func deleteAIProfile(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiProfilesBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		if err := service.DeleteAIProfile(request.Context(), request.PathValue("id")); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func getEmbeddingSettings(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		settingsBackend, ok := backend.(embeddingSettingsBackend)
		if !ok {
			writeDomainError(w, embedding.ErrUnavailable)
			return
		}
		settings, err := settingsBackend.GetEmbeddingSettings(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, settings)
	}
}

func updateEmbeddingSettings(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		settingsBackend, ok := backend.(embeddingSettingsBackend)
		if !ok {
			writeDomainError(w, embedding.ErrUnavailable)
			return
		}
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var input embedding.SettingsInput
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		saved, err := settingsBackend.UpdateEmbeddingSettings(request.Context(), input)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, saved)
	}
}

func testEmbeddingSettings(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		settingsBackend, ok := backend.(embeddingSettingsBackend)
		if !ok {
			writeDomainError(w, embedding.ErrUnavailable)
			return
		}
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var input embedding.SettingsInput
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		result, err := settingsBackend.TestEmbeddingSettings(request.Context(), input)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func getAISettings(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiSettingsBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		settings, err := service.GetAISettings(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, settings)
	}
}

func updateAISettings(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiSettingsBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		var body ai.ProviderSettingsInput
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		settings, err := service.UpdateAISettings(request.Context(), body)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, settings)
	}
}

func testAISettings(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiSettingsBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		var body ai.ProviderSettingsInput
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		result, err := service.TestAISettings(request.Context(), body)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func requestStorySummary(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		var body struct {
			Profile string `json:"profile"`
		}
		if request.ContentLength != 0 {
			if err := decodeJSONBody(w, request, &body); err != nil {
				writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
				return
			}
		}
		var (
			job ai.JobReceipt
			err error
		)
		if strings.TrimSpace(body.Profile) != "" {
			job, err = service.RequestStorySummary(request.Context(), request.PathValue("id"), body.Profile)
		} else {
			job, err = service.RequestStorySummary(request.Context(), request.PathValue("id"))
		}
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusAccepted, job)
	}
}

func listDigests(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		limit := 50
		if value := strings.TrimSpace(request.URL.Query().Get("limit")); value != "" {
			parsed, err := strconv.Atoi(value)
			if err != nil || parsed < 1 || parsed > 200 {
				writeProblem(w, http.StatusBadRequest, "invalid_request", "limit must be between 1 and 200", "limit")
				return
			}
			limit = parsed
		}
		items, err := service.ListDigests(request.Context(), limit)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, nonNilSlice(items))
	}
}

func previewDigest(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		scope, err := digestScopeFromQuery(request)
		if err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		preview, err := service.PreviewDigest(request.Context(), scope)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, preview)
	}
}

func createDigest(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		var body ai.DigestScope
		if request.ContentLength != 0 {
			if err := decodeJSONBody(w, request, &body); err != nil {
				writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
				return
			}
		}
		job, err := service.RequestDigest(request.Context(), body)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusAccepted, job)
	}
}

func digestScopeFromQuery(request *http.Request) (ai.DigestScope, error) {
	var scope ai.DigestScope
	if value := strings.TrimSpace(request.URL.Query().Get("start_at")); value != "" {
		parsed, err := time.Parse(time.RFC3339, value)
		if err != nil {
			return ai.DigestScope{}, fmt.Errorf("start_at must be RFC3339")
		}
		scope.StartAt = &parsed
	}
	if value := strings.TrimSpace(request.URL.Query().Get("end_at")); value != "" {
		parsed, err := time.Parse(time.RFC3339, value)
		if err != nil {
			return ai.DigestScope{}, fmt.Errorf("end_at must be RFC3339")
		}
		scope.EndAt = &parsed
	}
	if value := strings.TrimSpace(request.URL.Query().Get("max_stories")); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil {
			return ai.DigestScope{}, fmt.Errorf("max_stories must be an integer")
		}
		scope.MaxStories = parsed
	}
	if value := strings.TrimSpace(request.URL.Query().Get("order")); value != "" {
		scope.Order = ai.DigestOrder(value)
	}
	return scope, nil
}

func getDigest(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		service, ok := backend.(aiBackend)
		if !ok {
			writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", ai.ErrUnavailable.Error(), "")
			return
		}
		item, err := service.GetDigest(request.Context(), request.PathValue("id"))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, item)
	}
}

func updateStory(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			Read         *bool   `json:"read"`
			Starred      *bool   `json:"starred"`
			Hidden       *bool   `json:"hidden"`
			Later        *bool   `json:"later"`
			DisplayTitle *string `json:"display_title"`
			Note         *string `json:"note"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		updated, err := backend.UpdateStory(
			request.Context(),
			story.ID(request.PathValue("id")),
			story.Patch{
				Read: body.Read, Starred: body.Starred,
				Hidden: body.Hidden, Later: body.Later,
				DisplayTitle: body.DisplayTitle, Note: body.Note,
			},
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, updated)
	}
}

func setStoryRepresentative(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			EntryID string `json:"entry_id"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if strings.TrimSpace(body.EntryID) == "" {
			writeProblem(w, http.StatusBadRequest, "invalid_request", "entry_id is required", "entry_id")
			return
		}
		item, err := backend.SetStoryRepresentative(
			request.Context(), story.ID(request.PathValue("id")), entry.ID(body.EntryID),
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, item)
	}
}

func addStoryTag(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			Name string `json:"name"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		tag, err := backend.AddStoryTag(request.Context(), story.ID(request.PathValue("id")), body.Name)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, tag)
	}
}

func removeStoryTag(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.RemoveStoryTag(
			request.Context(),
			story.ID(request.PathValue("id")),
			request.PathValue("tagID"),
		); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func mergeStory(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			Into         string  `json:"into"`
			DisplayTitle *string `json:"display_title"`
			Note         *string `json:"note"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if body.Into == "" {
			writeProblem(w, http.StatusBadRequest, "invalid_request", "into is required", "into")
			return
		}
		merged, err := backend.MergeStories(
			request.Context(),
			story.ID(request.PathValue("id")),
			story.ID(body.Into),
			story.MergeOptions{DisplayTitle: body.DisplayTitle, Note: body.Note},
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, merged)
	}
}

func splitStory(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			EntryID          string `json:"entry_id"`
			CopyDisplayTitle bool   `json:"copy_display_title"`
			MoveDisplayTitle bool   `json:"move_display_title"`
			CopyNote         bool   `json:"copy_note"`
			MoveNote         bool   `json:"move_note"`
			CopyTags         bool   `json:"copy_tags"`
			MoveTags         bool   `json:"move_tags"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if body.EntryID == "" {
			writeProblem(w, http.StatusBadRequest, "invalid_request", "entry_id is required", "entry_id")
			return
		}
		split, err := backend.SplitStory(
			request.Context(),
			story.ID(request.PathValue("id")),
			entry.ID(body.EntryID),
			story.SplitOptions{
				CopyDisplayTitle: body.CopyDisplayTitle,
				MoveDisplayTitle: body.MoveDisplayTitle,
				CopyNote:         body.CopyNote,
				MoveNote:         body.MoveNote,
				CopyTags:         body.CopyTags,
				MoveTags:         body.MoveTags,
			},
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, split)
	}
}

func reclusterStories(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		processed, err := backend.Recluster(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int{"processed": processed})
	}
}

// maxMarkReadStoryIDs bounds how many Story IDs a single mark-read request may
// carry. It is a request-size guard at the HTTP boundary; the storage layer marks
// any number of Stories read in one query, so the cap only needs to be large
// enough to cover realistic digest sizes while rejecting abusive payloads.
const maxMarkReadStoryIDs = 1000

func markStoriesRead(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			Read     bool      `json:"read"`
			StoryIDs *[]string `json:"story_ids"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if !body.Read {
			writeProblem(w, http.StatusBadRequest, "invalid_request", "read must be true", "read")
			return
		}
		var storyIDs []string
		if body.StoryIDs != nil {
			if len(*body.StoryIDs) == 0 {
				writeProblem(w, http.StatusBadRequest, "invalid_request", "story_ids must not be empty", "story_ids")
				return
			}
			if len(*body.StoryIDs) > maxMarkReadStoryIDs {
				writeProblem(w, http.StatusBadRequest, "invalid_request", fmt.Sprintf("story_ids must contain at most %d items", maxMarkReadStoryIDs), "story_ids")
				return
			}
			storyIDs = *body.StoryIDs
		}
		count, err := backend.MarkStoriesRead(
			request.Context(),
			request.URL.Query().Get("source_id"),
			storyIDs,
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int64{"updated_count": count})
	}
}

func markDigestRead(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		count, err := backend.MarkDigestRead(request.Context(), request.PathValue("id"))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int64{"updated_count": count})
	}
}

func pagination(w http.ResponseWriter, request *http.Request) (int, string, bool) {
	limit := 50
	if value := request.URL.Query().Get("limit"); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil || parsed < 1 || parsed > 200 {
			writeProblem(w, http.StatusBadRequest, "invalid_request", "limit must be between 1 and 200", "limit")
			return 0, "", false
		}
		limit = parsed
	}
	if request.URL.Query().Get("offset") != "" {
		writeProblem(w, http.StatusBadRequest, "invalid_request", "offset pagination is no longer supported; use cursor", "offset")
		return 0, "", false
	}
	return limit, request.URL.Query().Get("cursor"), true
}

func exportConfig(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		sources, err := backend.ListSources(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		rules, err := backend.ListRules(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		views, err := backend.ListViews(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		w.Header().Set("Content-Disposition", `attachment; filename="pulse-config.json"`)
		writeJSON(w, http.StatusOK, map[string]any{
			"version": 1,
			"sources": nonNilSlice(sources),
			"rules":   nonNilSlice(rules),
			"views":   nonNilSlice(views),
		})
	}
}

func exportEntryMarkdown(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		item, err := backend.GetEntry(request.Context(), entry.ID(request.PathValue("id")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		title := item.SourceTitle
		if title == "" {
			title = "Untitled"
		}
		body := item.ContentHTML
		if body == "" {
			body = item.Summary
		}
		var metadata strings.Builder
		metadata.WriteString("# ")
		metadata.WriteString(title)
		metadata.WriteString("\n\n")
		if item.Author != "" {
			metadata.WriteString("Author: ")
			metadata.WriteString(item.Author)
			metadata.WriteString("\n\n")
		}
		if item.CanonicalURL != "" {
			metadata.WriteString("Source: ")
			metadata.WriteString(item.CanonicalURL)
			metadata.WriteString("\n\n")
		}
		metadata.WriteString(htmlText(body))
		metadata.WriteString("\n")
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.Header().Set(
			"Content-Disposition",
			fmt.Sprintf(`attachment; filename="%s.md"`, item.ID),
		)
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, metadata.String())
	}
}

func htmlText(value string) string {
	var result strings.Builder
	inTag := false
	space := false
	for _, character := range value {
		switch character {
		case '<':
			inTag = true
			space = true
		case '>':
			inTag = false
		default:
			if inTag {
				continue
			}
			if unicode.IsSpace(character) {
				space = true
				continue
			}
			if space && result.Len() > 0 {
				result.WriteByte(' ')
			}
			space = false
			result.WriteRune(character)
		}
	}
	return strings.TrimSpace(result.String())
}

func listRules(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		items, err := backend.ListRules(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, nonNilSlice(items))
	}
}

func createRule(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var definition rule.Rule
		if err := decodeJSONBody(w, request, &definition); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		created, err := backend.CreateRule(request.Context(), definition)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, created)
	}
}

func getRule(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		item, err := backend.GetRule(request.Context(), request.PathValue("id"))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, item)
	}
}

func updateRule(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var definition rule.Rule
		if err := decodeJSONBody(w, request, &definition); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		definition.ID = request.PathValue("id")
		updated, err := backend.UpdateRule(request.Context(), definition)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, updated)
	}
}

func deleteRule(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.DeleteRule(request.Context(), request.PathValue("id")); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func previewRule(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		result, err := backend.PreviewRule(request.Context(), request.PathValue("id"))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func replayRule(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			EffectsEnabled bool `json:"effects_enabled"`
		}
		if request.ContentLength != 0 {
			if err := decodeJSONBody(w, request, &body); err != nil {
				writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
				return
			}
		}
		result, err := backend.ReplayRule(
			request.Context(), request.PathValue("id"), body.EffectsEnabled,
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func decodeJSONBody(w http.ResponseWriter, request *http.Request, target any) error {
	request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
	decoder := json.NewDecoder(request.Body)
	decoder.DisallowUnknownFields()
	return decoder.Decode(target)
}

func listFolders(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		items, err := backend.ListFolders(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, nonNilSlice(items))
	}
}

func createFolder(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			Name string `json:"name"`
		}
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		item, err := backend.CreateFolder(request.Context(), body.Name)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, item)
	}
}

func deleteFolder(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.DeleteFolder(request.Context(), request.PathValue("id")); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func addSourceToFolder(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.AddSourceToFolder(request.Context(), request.PathValue("id"), source.ID(request.PathValue("sourceID"))); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func removeSourceFromFolder(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.RemoveSourceFromFolder(request.Context(), request.PathValue("id"), source.ID(request.PathValue("sourceID"))); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func reorderRootSources(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			SourceIDs []source.ID `json:"source_ids"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := backend.ReorderRootSources(request.Context(), body.SourceIDs); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func reorderFolders(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			FolderIDs []string `json:"folder_ids"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := backend.ReorderFolders(request.Context(), body.FolderIDs); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func reorderFolderSources(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			SourceIDs []source.ID `json:"source_ids"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := backend.ReorderFolderSources(request.Context(), request.PathValue("id"), body.SourceIDs); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func listViews(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		items, err := backend.ListViews(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, nonNilSlice(items))
	}
}

func createView(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var input organization.View
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		item, err := backend.CreateView(request.Context(), input)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, item)
	}
}

func updateView(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var input organization.View
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		input.ID = request.PathValue("id")
		item, err := backend.UpdateView(request.Context(), input)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, item)
	}
}

func deleteView(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.DeleteView(request.Context(), request.PathValue("id")); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func getSourceHealth(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		health, err := backend.GetSourceHealth(
			request.Context(), source.ID(request.PathValue("id")),
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, health)
	}
}

func receiveWebhook(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		src, err := backend.GetSource(request.Context(), source.ID(request.PathValue("id")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		if src.Kind != source.KindWebhook {
			writeProblem(w, http.StatusNotFound, "webhook_not_found", "webhook source not found", "")
			return
		}
		if !src.Enabled {
			writeProblem(w, http.StatusConflict, "source_paused", "source is paused", "")
			return
		}
		provided := request.Header.Get("X-Pulse-Webhook-Secret")
		if !webhookSecretMatches(provided, src.SecretRef) {
			writeProblem(w, http.StatusUnauthorized, "invalid_webhook_secret", "invalid webhook secret", "")
			return
		}
		payload, err := readJSONPayload(w, request)
		if err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		key := request.Header.Get("Idempotency-Key")
		if strings.TrimSpace(key) == "" {
			digest := sha256.Sum256(payload)
			key = hex.EncodeToString(digest[:])
		}
		acquisition, err := backend.Enqueue(request.Context(), ingestion.EnqueueRequest{
			SourceID: src.ID, Trigger: ingestion.TriggerWebhook, Payload: payload,
			IdempotencyKey: key, Priority: 100,
		})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusAccepted, acquisition)
	}
}

func createManualEntry(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		src, err := backend.GetSource(request.Context(), source.ID(request.PathValue("id")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		if src.Kind != source.KindManual {
			writeProblem(w, http.StatusUnprocessableEntity, "wrong_source_kind", "source is not manual", "")
			return
		}
		if !src.Enabled {
			writeProblem(w, http.StatusConflict, "source_paused", "source is paused", "")
			return
		}
		payload, err := readJSONPayload(w, request)
		if err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := validateManualEntryURL(payload); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "url")
			return
		}
		key := request.Header.Get("Idempotency-Key")
		if strings.TrimSpace(key) == "" {
			digest := sha256.Sum256(payload)
			key = hex.EncodeToString(digest[:])
		}
		acquisition, err := backend.Enqueue(request.Context(), ingestion.EnqueueRequest{
			SourceID: src.ID, Trigger: ingestion.TriggerManual, Payload: payload,
			IdempotencyKey: key, Priority: 100,
		})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusAccepted, acquisition)
	}
}

func validateManualEntryURL(payload []byte) error {
	var value struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(payload, &value); err != nil {
		return fmt.Errorf("decode manual entry: %w", err)
	}
	if strings.TrimSpace(value.URL) == "" {
		return nil
	}
	parsed, err := url.ParseRequestURI(value.URL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") ||
		parsed.Host == "" || parsed.User != nil {
		return fmt.Errorf("url must be an HTTP or HTTPS page without embedded credentials")
	}
	return nil
}

// maxDocumentUploadBytes bounds one imported document file. Epub books can
// reach tens of megabytes, far above the JSON payload budget.
const maxDocumentUploadBytes int64 = 64 << 20

func importDocument(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, maxDocumentUploadBytes)
		file, header, err := request.FormFile("file")
		if err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", "multipart field 'file' is required", "file")
			return
		}
		defer file.Close()
		content, err := io.ReadAll(file)
		if err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", fmt.Sprintf("read file: %v", err), "file")
			return
		}
		imported, err := backend.ImportDocument(request.Context(), document.ImportRequest{
			Filename: header.Filename,
			Content:  content,
		})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, imported)
	}
}

func listDocuments(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		summaries, err := backend.ListDocuments(request.Context(), strings.TrimSpace(request.URL.Query().Get("search")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, summaries)
	}
}

func getDocument(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		fetched, err := backend.GetDocument(request.Context(), document.ID(request.PathValue("id")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, fetched)
	}
}

func deleteDocument(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.DeleteDocument(request.Context(), document.ID(request.PathValue("id"))); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func getOPDSSettings(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		opds, ok := backend.(opdsBackend)
		if !ok {
			writeDomainError(w, document.ErrUnavailable)
			return
		}
		settings, err := opds.GetOPDSSettings(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, settings)
	}
}

func updateOPDSSettings(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		opds, ok := backend.(opdsBackend)
		if !ok {
			writeDomainError(w, document.ErrUnavailable)
			return
		}
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var input document.OPDSSettingsInput
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := input.Validate(); err != nil {
			writeDomainError(w, err)
			return
		}
		saved, err := opds.UpdateOPDSSettings(request.Context(), input)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, saved)
	}
}

func browseOPDSFeed(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		opds, ok := backend.(opdsBackend)
		if !ok {
			writeDomainError(w, document.ErrUnavailable)
			return
		}
		feedURL := strings.TrimSpace(request.URL.Query().Get("url"))
		search := strings.TrimSpace(request.URL.Query().Get("search"))
		feed, err := opds.BrowseOPDSFeed(request.Context(), feedURL, search)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, feed)
	}
}

func importOPDSBook(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		opds, ok := backend.(opdsBackend)
		if !ok {
			writeDomainError(w, document.ErrUnavailable)
			return
		}
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var input document.OPDSImportInput
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := input.Validate(); err != nil {
			writeDomainError(w, err)
			return
		}
		imported, err := opds.ImportOPDSBook(request.Context(), input)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, imported)
	}
}

func saveDocumentProgress(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var progress document.Progress
		if err := json.NewDecoder(request.Body).Decode(&progress); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := progress.Validate(); err != nil {
			writeDomainError(w, err)
			return
		}
		if err := backend.SaveDocumentProgress(
			request.Context(), document.ID(request.PathValue("id")), progress,
		); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func createDocumentBookmark(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var input document.BookmarkInput
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := input.Validate(); err != nil {
			writeDomainError(w, err)
			return
		}
		created, err := backend.CreateDocumentBookmark(
			request.Context(), document.ID(request.PathValue("id")), input,
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, created)
	}
}

func listDocumentBookmarks(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		bookmarks, err := backend.ListDocumentBookmarks(request.Context(), document.ID(request.PathValue("id")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, bookmarks)
	}
}

func deleteDocumentBookmark(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.DeleteDocumentBookmark(
			request.Context(),
			document.ID(request.PathValue("id")),
			request.PathValue("bookmarkId"),
		); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func getDocumentAsset(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		content, contentType, err := backend.GetDocumentAsset(
			request.Context(),
			document.ID(request.PathValue("id")),
			request.PathValue("path"),
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Cache-Control", "private, max-age=86400")
		if _, err := w.Write(content); err != nil {
			slog.Warn("write document asset", "error", err)
		}
	}
}

func getDocumentOriginal(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		content, filename, err := backend.GetDocumentOriginal(
			request.Context(),
			document.ID(request.PathValue("id")),
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		w.Header().Set("Content-Type", originalContentType(filename))
		w.Header().Set("Content-Disposition",
			"attachment; filename*=UTF-8''"+url.PathEscape(filename))
		if _, err := w.Write(content); err != nil {
			slog.Warn("write document original", "error", err)
		}
	}
}

// originalContentType picks a download type from the stored filename's
// extension; unknown types fall back to a generic binary stream.
func originalContentType(filename string) string {
	switch strings.ToLower(path.Ext(filename)) {
	case ".epub":
		return "application/epub+zip"
	case ".txt":
		return "text/plain; charset=utf-8"
	case ".md", ".markdown":
		return "text/markdown; charset=utf-8"
	default:
		return "application/octet-stream"
	}
}

func createDocumentNote(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var input document.NoteInput
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := input.Validate(); err != nil {
			writeDomainError(w, err)
			return
		}
		created, err := backend.CreateDocumentNote(
			request.Context(), document.ID(request.PathValue("id")), input,
		)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, created)
	}
}

// deleteDocumentNote removes one highlight, clearing its mark in the reader.
func deleteDocumentNote(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.DeleteDocumentNote(request.Context(), request.PathValue("id")); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func listDocumentNotes(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		notes, err := backend.ListDocumentNotes(request.Context(), document.ID(request.PathValue("id")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, notes)
	}
}

// updateDocumentNote rewrites the personal note of an existing highlight.
// Highlights are saved instantly while reading; the note text is filled in
// afterwards through this endpoint.
func updateDocumentNote(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var input document.NoteTextInput
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if err := input.Validate(); err != nil {
			writeDomainError(w, err)
			return
		}
		updated, err := backend.UpdateDocumentNote(request.Context(), request.PathValue("id"), input)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, updated)
	}
}

// importDocumentNotes accepts the neutral note-import contract, validates it,
// and delegates the batch write; the summary reports matched and unmatched
// counts for the UI.
func importDocumentNotes(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		data, err := io.ReadAll(request.Body)
		if err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		file, err := document.ParseNoteImport(data)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		summary, err := backend.ImportDocumentNotes(request.Context(), file)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, summary)
	}
}

// listAllDocumentNotes serves the grouped notes hub: every note across
// books, optionally filtered by a search term.
func listAllDocumentNotes(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		notes, err := backend.ListAllDocumentNotes(request.Context(), strings.TrimSpace(request.URL.Query().Get("search")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, notes)
	}
}

func listUnmatchedDocumentNotes(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		notes, err := backend.ListUnmatchedDocumentNotes(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, notes)
	}
}

func linkDocumentNote(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		var body struct {
			DocumentID string `json:"document_id"`
		}
		if err := decodeJSONBody(w, request, &body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		if strings.TrimSpace(body.DocumentID) == "" {
			writeProblem(w, http.StatusBadRequest, "invalid_request", "document_id must not be empty", "document_id")
			return
		}
		if err := backend.LinkDocumentNote(request.Context(), request.PathValue("id"), document.ID(body.DocumentID)); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func rotateSourceSecret(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		id := source.ID(request.PathValue("id"))
		if _, err := backend.GetSource(request.Context(), id); err != nil {
			writeDomainError(w, err)
			return
		}
		secret, err := randomKey()
		if err != nil {
			writeDomainError(w, err)
			return
		}
		digest := sha256.Sum256([]byte(secret))
		stored := "sha256:" + hex.EncodeToString(digest[:])
		if err := backend.SetSourceSecret(request.Context(), id, stored); err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"secret": secret})
	}
}

func webhookSecretMatches(provided, stored string) bool {
	if provided == "" || stored == "" {
		return false
	}
	if strings.HasPrefix(stored, "sha256:") {
		digest := sha256.Sum256([]byte(provided))
		actual := "sha256:" + hex.EncodeToString(digest[:])
		return subtle.ConstantTimeCompare([]byte(actual), []byte(stored)) == 1
	}
	return subtle.ConstantTimeCompare([]byte(provided), []byte(stored)) == 1
}

func readJSONPayload(w http.ResponseWriter, request *http.Request) (json.RawMessage, error) {
	request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
	payload, err := io.ReadAll(request.Body)
	if err != nil {
		return nil, fmt.Errorf("read JSON payload: %w", err)
	}
	if len(payload) == 0 || !json.Valid(payload) {
		return nil, fmt.Errorf("body must be valid JSON")
	}
	var object map[string]any
	if err := json.Unmarshal(payload, &object); err != nil || object == nil {
		return nil, fmt.Errorf("body must be a JSON object")
	}
	return json.RawMessage(payload), nil
}

func previewSource(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var body struct {
			Name      string          `json:"name"`
			Kind      source.Kind     `json:"kind"`
			Locator   string          `json:"locator"`
			Config    json.RawMessage `json:"config"`
			SecretRef string          `json:"secret_ref"`
		}
		decoder := json.NewDecoder(request.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		result, err := backend.PreviewSource(request.Context(), source.Spec{
			Name: body.Name, Kind: body.Kind, Locator: body.Locator,
			Config: body.Config, SecretRef: body.SecretRef,
		})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func updateSource(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		var body struct {
			Enabled        *bool   `json:"enabled"`
			Name           *string `json:"name"`
			Locator        *string `json:"locator"`
			SummaryProfile *string `json:"summary_profile"`
		}
		decoder := json.NewDecoder(request.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		id := source.ID(request.PathValue("id"))
		var (
			updated source.Source
			err     error
		)
		switch {
		case body.Name != nil && body.Locator != nil && body.Enabled == nil:
			updated, err = backend.UpdateSource(request.Context(), id, *body.Name, *body.Locator)
			if err == nil && body.SummaryProfile != nil {
				if profileService, ok := backend.(sourceProfileBackend); ok {
					updated, err = profileService.SetSourceSummaryProfile(request.Context(), id, *body.SummaryProfile)
				}
			}
		case body.Enabled != nil && body.Name == nil && body.Locator == nil && body.SummaryProfile == nil:
			updated, err = backend.SetSourceEnabled(request.Context(), id, *body.Enabled)
		case body.SummaryProfile != nil && body.Name == nil && body.Locator == nil && body.Enabled == nil:
			profileService, ok := backend.(sourceProfileBackend)
			if !ok {
				writeProblem(w, http.StatusBadRequest, "invalid_request", "summary_profile updates are not supported", "summary_profile")
				return
			}
			updated, err = profileService.SetSourceSummaryProfile(request.Context(), id, *body.SummaryProfile)
		default:
			writeProblem(w, http.StatusBadRequest, "invalid_request", "provide enabled, summary_profile, or both name and locator", "")
			return
		}
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, updated)
	}
}

func archiveSource(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		if err := backend.ArchiveSource(
			request.Context(),
			source.ID(request.PathValue("id")),
		); err != nil {
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func registerWeb(mux *http.ServeMux, web fs.FS) {
	if web == nil {
		return
	}
	files := http.FileServerFS(web)
	mux.HandleFunc("GET /", func(w http.ResponseWriter, request *http.Request) {
		if strings.HasPrefix(request.URL.Path, "/api/") {
			http.NotFound(w, request)
			return
		}
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
		w.Header().Set("X-Frame-Options", "DENY")
		name := strings.TrimPrefix(path.Clean(request.URL.Path), "/")
		if name == "." {
			name = "index.html"
		}
		if info, err := fs.Stat(web, name); err == nil && !info.IsDir() {
			files.ServeHTTP(w, request)
			return
		}
		index, err := fs.ReadFile(web, "index.html")
		if err != nil {
			http.NotFound(w, request)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(index)
	})
}

func importOPML(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, 8<<20)
		subscriptions, err := opml.Import(request.Body)
		if err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_opml", err.Error(), "")
			return
		}
		result, err := backend.ImportOPML(request.Context(), subscriptions)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func exportOPML(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		subscriptions, err := backend.ExportOPML(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		data, err := opml.Export("Pulse subscriptions", subscriptions)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		w.Header().Set("Content-Type", "text/x-opml; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="pulse-subscriptions.opml"`)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(data)
	}
}

func createSource(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		request.Body = http.MaxBytesReader(w, request.Body, 1<<20)
		decoder := json.NewDecoder(request.Body)
		decoder.DisallowUnknownFields()

		var body struct {
			Name           string          `json:"name"`
			Kind           source.Kind     `json:"kind"`
			Locator        string          `json:"locator"`
			Config         json.RawMessage `json:"config"`
			SecretRef      string          `json:"secret_ref"`
			SummaryProfile string          `json:"summary_profile"`
		}
		if err := decoder.Decode(&body); err != nil {
			writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "")
			return
		}
		created, err := backend.CreateSource(request.Context(), source.Spec{
			Name:           body.Name,
			Kind:           body.Kind,
			Locator:        body.Locator,
			Config:         body.Config,
			SecretRef:      body.SecretRef,
			SummaryProfile: body.SummaryProfile,
		})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, created)
	}
}

func listSources(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		sources, err := backend.ListSources(request.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, nonNilSlice(sources))
	}
}

func getSource(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		got, err := backend.GetSource(request.Context(), source.ID(request.PathValue("id")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, got)
	}
}

func runSource(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		sourceID := source.ID(request.PathValue("id"))
		if _, err := backend.GetSource(request.Context(), sourceID); err != nil {
			writeDomainError(w, err)
			return
		}
		idempotencyKey := request.Header.Get("Idempotency-Key")
		if idempotencyKey == "" {
			var err error
			idempotencyKey, err = randomKey()
			if err != nil {
				writeDomainError(w, err)
				return
			}
		}
		acquisition, err := backend.Enqueue(request.Context(), ingestion.EnqueueRequest{
			SourceID:       sourceID,
			Trigger:        ingestion.TriggerManual,
			IdempotencyKey: idempotencyKey,
			Priority:       100,
		})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusAccepted, acquisition)
	}
}

func listSourceEntries(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		limit, cursor, ok := pagination(w, request)
		if !ok {
			return
		}
		page, err := backend.ListSourceEntryPage(request.Context(), source.ID(request.PathValue("id")), entry.Query{
			Limit: limit, Cursor: cursor,
			Search: request.URL.Query().Get("q"),
			State:  request.URL.Query().Get("state"),
			Tag:    request.URL.Query().Get("tag"),
		})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		page.Entries = nonNilSlice(page.Entries)
		writeJSON(w, http.StatusOK, page)
	}
}

func getEntry(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		item, err := backend.GetEntry(request.Context(), entry.ID(request.PathValue("id")))
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, item)
	}
}

func deleteEntry(backend Backend) http.HandlerFunc {
	return func(w http.ResponseWriter, request *http.Request) {
		confirmed := request.URL.Query().Get("confirm") == "true"
		if err := backend.DeleteEntry(request.Context(), entry.ID(request.PathValue("id")), confirmed); err != nil {
			var confirmation *entry.DeletionConfirmationError
			if errors.As(err, &confirmation) {
				writeJSON(w, http.StatusConflict, map[string]any{
					"code":          "confirmation_required",
					"detail":        confirmation.Error(),
					"story_id":      confirmation.StoryID,
					"display_title": confirmation.DisplayTitle,
					"note":          confirmation.Note,
					"entry_count":   confirmation.EntryCount,
				})
				return
			}
			writeDomainError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func writeDomainError(w http.ResponseWriter, err error) {
	var validationErr *source.ValidationError
	var orderValidationErr *organization.OrderValidationError
	var limitErr *ai.ScopeLimitError
	var scopeValidationErr *ai.ScopeValidationError
	var queueLimitErr *ai.QueueLimitError
	var chatValidationErr *aichat.ValidationError
	var documentValidationErr *document.ValidationError
	var embeddingValidationErr *embedding.ValidationError
	var opdsFetchErr *document.OPDSFetchError
	var duplicateToolErr *aichat.DuplicateToolError
	var selectionSizeErr *aichat.SelectionSizeError
	var chatBudgetErr *aichat.MemoryBudgetError
	switch {
	case errors.As(err, &validationErr):
		writeProblem(w, http.StatusUnprocessableEntity, "validation_error", validationErr.Message, validationErr.Field)
	case errors.As(err, &orderValidationErr):
		writeProblem(w, http.StatusUnprocessableEntity, "validation_error", orderValidationErr.Message, orderValidationErr.Field)
	case errors.Is(err, source.ErrDuplicate):
		writeProblem(w, http.StatusConflict, "source_exists", err.Error(), "")
	case errors.Is(err, source.ErrNotFound):
		writeProblem(w, http.StatusNotFound, "source_not_found", err.Error(), "")
	case errors.Is(err, entry.ErrNotFound):
		writeProblem(w, http.StatusNotFound, "entry_not_found", err.Error(), "")
	case errors.Is(err, document.ErrUnavailable):
		writeProblem(w, http.StatusServiceUnavailable, "documents_unavailable", err.Error(), "")
	case errors.Is(err, document.ErrNotFound):
		writeProblem(w, http.StatusNotFound, "document_not_found", err.Error(), "")
	case errors.Is(err, document.ErrDuplicate):
		writeProblem(w, http.StatusConflict, "document_exists", err.Error(), "")
	case errors.Is(err, document.ErrOPDSNotConfigured):
		writeProblem(w, http.StatusUnprocessableEntity, "opds_not_configured", err.Error(), "base_url")
	case errors.As(err, &opdsFetchErr):
		writeProblem(w, http.StatusBadGateway, "opds_fetch_failed", opdsFetchErr.Message, "")
	case errors.Is(err, story.ErrSelfMerge):
		writeProblem(w, http.StatusBadRequest, "invalid_request", err.Error(), "into")
	case errors.Is(err, story.ErrMetadataConflict):
		writeProblem(w, http.StatusConflict, "story_metadata_conflict", err.Error(), "display_title")
	case errors.Is(err, pagecursor.ErrInvalidCursor):
		writeProblem(w, http.StatusBadRequest, "invalid_cursor", err.Error(), "cursor")
	case errors.Is(err, story.ErrReclusterUnavailable):
		writeProblem(w, http.StatusServiceUnavailable, "recluster_unavailable", err.Error(), "")
	case errors.Is(err, ai.ErrUnavailable), errors.Is(err, aichat.ErrUnavailable), errors.Is(err, embedding.ErrUnavailable):
		writeProblem(w, http.StatusServiceUnavailable, "ai_unavailable", err.Error(), "")
	case errors.Is(err, ai.ErrNoStories):
		writeProblem(w, http.StatusUnprocessableEntity, "ai_no_stories", err.Error(), "")
	case errors.Is(err, ai.ErrNotFound):
		writeProblem(w, http.StatusNotFound, "ai_not_found", err.Error(), "")
	case errors.As(err, &limitErr):
		writeProblem(w, http.StatusUnprocessableEntity, "ai_scope_too_large", err.Error(), "max_stories")
	case errors.As(err, &scopeValidationErr):
		writeProblem(w, http.StatusUnprocessableEntity, "validation_error", scopeValidationErr.Message, scopeValidationErr.Field)
	case errors.As(err, &queueLimitErr):
		writeProblem(w, http.StatusTooManyRequests, "ai_queue_full", err.Error(), "")
	case errors.Is(err, ingestion.ErrFetch):
		writeProblem(w, http.StatusBadGateway, "source_fetch_failed", err.Error(), "")
	case errors.Is(err, ingestion.ErrParse):
		writeProblem(w, http.StatusUnprocessableEntity, "source_parse_failed", err.Error(), "")
	case errors.As(err, &chatValidationErr):
		writeProblem(w, http.StatusUnprocessableEntity, "validation_error", chatValidationErr.Message, chatValidationErr.Field)
	case errors.As(err, &documentValidationErr):
		writeProblem(w, http.StatusUnprocessableEntity, "validation_error", documentValidationErr.Message, documentValidationErr.Field)
	case errors.As(err, &embeddingValidationErr):
		writeProblem(w, http.StatusUnprocessableEntity, "validation_error", embeddingValidationErr.Message, embeddingValidationErr.Field)
	case errors.As(err, &duplicateToolErr):
		writeProblem(w, http.StatusConflict, "ai_tool_exists", duplicateToolErr.Error(), "name")
	case errors.As(err, &selectionSizeErr):
		writeProblem(w, http.StatusRequestEntityTooLarge, "selection_too_large", selectionSizeErr.Error(), "selection")
	case errors.As(err, &chatBudgetErr):
		writeProblem(w, http.StatusUnprocessableEntity, "ai_memory_budget", chatBudgetErr.Error(), "selection")
	case errors.Is(err, aichat.ErrToolNotFound):
		writeProblem(w, http.StatusNotFound, "ai_tool_not_found", err.Error(), "")
	case errors.Is(err, aichat.ErrConversationNotFound):
		writeProblem(w, http.StatusNotFound, "ai_conversation_not_found", err.Error(), "")
	case errors.Is(err, aichat.ErrActiveGeneration):
		writeProblem(w, http.StatusConflict, "ai_generation_active", err.Error(), "")
	case errors.Is(err, aichat.ErrNoPendingMessage):
		writeProblem(w, http.StatusUnprocessableEntity, "ai_no_pending_message", err.Error(), "")
	case errors.Is(err, aichat.ErrNotRetryable):
		writeProblem(w, http.StatusUnprocessableEntity, "ai_not_retryable", err.Error(), "")
	case errors.Is(err, aichat.ErrSelectionRequired):
		writeProblem(w, http.StatusBadRequest, "validation_error", err.Error(), "selection")
	case errors.Is(err, aichat.ErrInvalidCursor):
		writeProblem(w, http.StatusBadRequest, "invalid_cursor", err.Error(), "cursor")
	default:
		slog.Error("unhandled domain error", "error", err)
		writeProblem(w, http.StatusInternalServerError, "internal_error", "internal server error", "")
	}
}

func writeProblem(w http.ResponseWriter, status int, code, detail, field string) {
	writeJSON(w, status, map[string]string{
		"code":   code,
		"detail": detail,
		"field":  field,
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func nonNilSlice[T any](items []T) []T {
	if items == nil {
		return []T{}
	}
	return items
}

func randomKey() (string, error) {
	var bytes [16]byte
	if _, err := rand.Read(bytes[:]); err != nil {
		return "", fmt.Errorf("generate idempotency key: %w", err)
	}
	return hex.EncodeToString(bytes[:]), nil
}
