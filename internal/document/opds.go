package document

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	"github.com/catwenlabs/pulse/internal/platform/httpclient"
)

const (
	maxOPDSFeedBytes       int64 = 4 << 20
	maxOPDSOpenSearchBytes int64 = 64 << 10
	maxOPDSBookBytes       int64 = 64 << 20
	opdsFeedTimeout              = 20 * time.Second
	opdsDownloadTimeout          = 2 * time.Minute
)

// ErrOPDSNotConfigured is returned when browsing or importing from OPDS before
// a catalog URL has been configured.
var ErrOPDSNotConfigured = errors.New("OPDS catalog is not configured")

// OPDSFetchError reports a failure communicating with or parsing a remote OPDS
// catalog so the HTTP layer can return a 502 with an actionable message.
type OPDSFetchError struct {
	Message string
}

func (err *OPDSFetchError) Error() string {
	return err.Message
}

// OPDSSettings is the redacted OPDS configuration returned by the HTTP API.
type OPDSSettings struct {
	BaseURL             string     `json:"base_url"`
	Username            string     `json:"username,omitempty"`
	HasPassword         bool       `json:"has_password"`
	MasterKeyConfigured bool       `json:"master_key_configured"`
	UpdatedAt           *time.Time `json:"updated_at,omitempty"`
}

// OPDSSettingsInput carries user edits to the optional OPDS catalog config.
type OPDSSettingsInput struct {
	BaseURL       string `json:"base_url"`
	Username      string `json:"username,omitempty"`
	Password      string `json:"password,omitempty"`
	ClearPassword bool   `json:"clear_password,omitempty"`
}

// OPDSSettingsRecord is the persisted OPDS configuration including decrypted
// credentials for server-side requests. Never serialize directly to HTTP.
type OPDSSettingsRecord struct {
	BaseURL     string
	Username    string
	Password    string
	HasPassword bool
	UpdatedAt   *time.Time
}

// Validate checks OPDS settings input. An empty BaseURL is valid and clears
// the OPDS configuration.
func (input OPDSSettingsInput) Validate() error {
	baseURL := strings.TrimSpace(input.BaseURL)
	if baseURL == "" {
		return nil
	}
	parsed, err := url.Parse(baseURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return &ValidationError{Field: "base_url", Message: "must be an absolute HTTP(S) URL"}
	}
	if parsed.User != nil {
		return &ValidationError{Field: "base_url", Message: "must not contain embedded credentials"}
	}
	return nil
}

// OPDSFeed is one parsed OPDS navigation or acquisition feed page.
type OPDSFeed struct {
	Title       string     `json:"title"`
	URL         string     `json:"url"`
	SearchURL   string     `json:"search_url,omitempty"`
	NextURL     string     `json:"next_url,omitempty"`
	PrevURL     string     `json:"prev_url,omitempty"`
	Subsections []OPDSLink `json:"subsections"`
	Books       []OPDSBook `json:"books"`
}

// OPDSLink is one navigable subsection inside an OPDS catalog.
type OPDSLink struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	Summary string `json:"summary,omitempty"`
}

// OPDSBook is one book entry inside an OPDS acquisition feed.
type OPDSBook struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Author      string `json:"author,omitempty"`
	Summary     string `json:"summary,omitempty"`
	DownloadURL string `json:"download_url,omitempty"`
	Filename    string `json:"filename,omitempty"`
	Format      string `json:"format,omitempty"`
}

// OPDSImportInput identifies one book to download from the configured OPDS
// catalog and import into Pulse Documents.
type OPDSImportInput struct {
	DownloadURL string `json:"download_url"`
	Filename    string `json:"filename,omitempty"`
}

// Validate checks the OPDS import request.
func (input OPDSImportInput) Validate() error {
	raw := strings.TrimSpace(input.DownloadURL)
	if raw == "" {
		return &ValidationError{Field: "download_url", Message: "must not be empty"}
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return &ValidationError{Field: "download_url", Message: "must be an absolute HTTP(S) URL"}
	}
	if parsed.User != nil {
		return &ValidationError{Field: "download_url", Message: "must not contain embedded credentials"}
	}
	return nil
}

type opdsAtomFeed struct {
	Title   string          `xml:"title"`
	Links   []opdsAtomLink  `xml:"link"`
	Entries []opdsAtomEntry `xml:"entry"`
}

type opdsAtomLink struct {
	Rel   string `xml:"rel,attr"`
	Href  string `xml:"href,attr"`
	Type  string `xml:"type,attr"`
	Title string `xml:"title,attr"`
}

type opdsAtomEntry struct {
	ID      string           `xml:"id"`
	Title   string           `xml:"title"`
	Authors []opdsAtomAuthor `xml:"author"`
	Summary opdsAtomText     `xml:"summary"`
	Content opdsAtomText     `xml:"content"`
	Links   []opdsAtomLink   `xml:"link"`
}

type opdsAtomAuthor struct {
	Name string `xml:"name"`
}

type opdsAtomText struct {
	Body string `xml:",chardata"`
}

type openSearchDescription struct {
	URLs []openSearchURL `xml:"Url"`
}

type openSearchURL struct {
	Type     string `xml:"type,attr"`
	Template string `xml:"template,attr"`
}

// ParseOPDSFeed parses an OPDS 1.2 Atom XML feed and resolves all links
// relative to feedURL while discarding links outside originURL's scheme+host.
func ParseOPDSFeed(originURL string, feedURL string, body []byte) (OPDSFeed, error) {
	origin, err := url.Parse(strings.TrimSpace(originURL))
	if err != nil || origin.Host == "" {
		return OPDSFeed{}, fmt.Errorf("invalid OPDS origin URL")
	}
	base, err := url.Parse(strings.TrimSpace(feedURL))
	if err != nil || base.Host == "" {
		base = origin
	}

	var parsed opdsAtomFeed
	if err := xml.Unmarshal(body, &parsed); err != nil {
		return OPDSFeed{}, &OPDSFetchError{Message: fmt.Sprintf("parse OPDS feed XML: %v", err)}
	}

	result := OPDSFeed{
		Title:       strings.TrimSpace(parsed.Title),
		URL:         base.String(),
		Subsections: []OPDSLink{},
		Books:       []OPDSBook{},
	}

	var openSearchDescURL string
	for _, link := range parsed.Links {
		resolved, ok := resolveSameOrigin(origin, base, link.Href)
		if !ok {
			continue
		}
		rel := strings.ToLower(strings.TrimSpace(link.Rel))
		mediaType := strings.ToLower(strings.TrimSpace(link.Type))
		switch {
		case rel == "next":
			if result.NextURL == "" {
				result.NextURL = resolved
			}
		case rel == "previous" || rel == "prev":
			if result.PrevURL == "" {
				result.PrevURL = resolved
			}
		case rel == "search":
			if strings.Contains(resolved, "{searchTerms}") {
				result.SearchURL = resolved
			} else if strings.Contains(mediaType, "opensearchdescription") && openSearchDescURL == "" {
				openSearchDescURL = resolved
			}
		}
	}
	if result.SearchURL == "" && openSearchDescURL != "" {
		// Carried temporarily so FetchOPDSFeed can resolve the OpenSearch template.
		result.SearchURL = "opensearch:" + openSearchDescURL
	}

	for _, entry := range parsed.Entries {
		title := strings.TrimSpace(entry.Title)
		if title == "" {
			continue
		}
		summary := cleanOPDSText(entry.Summary.Body)
		if summary == "" {
			summary = cleanOPDSText(entry.Content.Body)
		}

		// Classify entry as book (acquisition) or navigation subsection.
		var (
			bestDownload string
			bestFormat   string
			bestPriority int
			hasAnyAcq    bool
			navHref      string
		)

		for _, link := range entry.Links {
			resolved, ok := resolveSameOrigin(origin, base, link.Href)
			if !ok {
				continue
			}
			rel := strings.ToLower(strings.TrimSpace(link.Rel))
			mediaType := strings.ToLower(strings.TrimSpace(link.Type))

			if strings.HasPrefix(rel, "http://opds-spec.org/acquisition") {
				hasAnyAcq = true
				format, priority := supportedOPDSFormat(mediaType, resolved)
				if priority > bestPriority {
					bestDownload = resolved
					bestFormat = format
					bestPriority = priority
				}
				continue
			}

			if navHref == "" && isNavigationLink(rel, mediaType) {
				navHref = resolved
			}
		}

		if hasAnyAcq {
			var authorNames []string
			for _, author := range entry.Authors {
				if name := strings.TrimSpace(author.Name); name != "" {
					authorNames = append(authorNames, name)
				}
			}
			book := OPDSBook{
				ID:          strings.TrimSpace(entry.ID),
				Title:       title,
				Author:      strings.Join(authorNames, ", "),
				Summary:     summary,
				DownloadURL: bestDownload,
				Format:      bestFormat,
			}
			if bestFormat != "" {
				book.Filename = sanitizeOPDSFilename(title, bestFormat)
			}
			result.Books = append(result.Books, book)
			continue
		}

		if navHref != "" {
			result.Subsections = append(result.Subsections, OPDSLink{
				Title:   title,
				URL:     navHref,
				Summary: summary,
			})
		}
	}

	return result, nil
}

// FetchOPDSFeed retrieves and parses one OPDS catalog page or search result
// using the pinned-origin HTTP client.
func FetchOPDSFeed(ctx context.Context, settings OPDSSettingsRecord, targetURL string, search string) (OPDSFeed, error) {
	baseURL := strings.TrimSpace(settings.BaseURL)
	if baseURL == "" {
		return OPDSFeed{}, ErrOPDSNotConfigured
	}
	client, origin, err := httpclient.NewForOPDS(baseURL, opdsFeedTimeout)
	if err != nil {
		return OPDSFeed{}, &ValidationError{Field: "base_url", Message: err.Error()}
	}

	fetchURL := baseURL
	if trimmed := strings.TrimSpace(targetURL); trimmed != "" {
		resolved, ok := resolveSameOrigin(origin, origin, trimmed)
		if !ok {
			return OPDSFeed{}, &ValidationError{Field: "url", Message: "must belong to the configured OPDS origin"}
		}
		fetchURL = resolved
	}

	body, finalURL, err := opdsGet(ctx, client, settings, fetchURL, maxOPDSFeedBytes)
	if err != nil {
		return OPDSFeed{}, err
	}
	feed, err := ParseOPDSFeed(origin.String(), finalURL, body)
	if err != nil {
		return OPDSFeed{}, err
	}

	// Resolve OpenSearch descriptor if advertised so search works on Calibre-Web.
	if strings.HasPrefix(feed.SearchURL, "opensearch:") {
		osdURL := strings.TrimPrefix(feed.SearchURL, "opensearch:")
		feed.SearchURL = ""
		if template, ok := fetchOpenSearchTemplate(ctx, client, settings, origin, osdURL); ok {
			feed.SearchURL = template
		}
	}

	query := strings.TrimSpace(search)
	if query == "" {
		return feed, nil
	}

	// If the server advertises an OPDS search template, execute server-side search.
	if feed.SearchURL != "" && strings.Contains(feed.SearchURL, "{searchTerms}") {
		searchTarget := strings.ReplaceAll(feed.SearchURL, "{searchTerms}", url.QueryEscape(query))
		resolved, ok := resolveSameOrigin(origin, origin, searchTarget)
		if ok {
			searchBody, searchFinalURL, searchErr := opdsGet(ctx, client, settings, resolved, maxOPDSFeedBytes)
			if searchErr != nil {
				return OPDSFeed{}, searchErr
			}
			searchFeed, parseErr := ParseOPDSFeed(origin.String(), searchFinalURL, searchBody)
			if parseErr != nil {
				return OPDSFeed{}, parseErr
			}
			if strings.HasPrefix(searchFeed.SearchURL, "opensearch:") {
				searchFeed.SearchURL = feed.SearchURL
			} else if searchFeed.SearchURL == "" {
				searchFeed.SearchURL = feed.SearchURL
			}
			return searchFeed, nil
		}
	}

	// Fallback: filter current page entries client-side when server has no OpenSearch.
	needle := strings.ToLower(query)
	filteredBooks := make([]OPDSBook, 0, len(feed.Books))
	for _, book := range feed.Books {
		if strings.Contains(strings.ToLower(book.Title+" "+book.Author+" "+book.Summary), needle) {
			filteredBooks = append(filteredBooks, book)
		}
	}
	filteredSubs := make([]OPDSLink, 0, len(feed.Subsections))
	for _, sub := range feed.Subsections {
		if strings.Contains(strings.ToLower(sub.Title+" "+sub.Summary), needle) {
			filteredSubs = append(filteredSubs, sub)
		}
	}
	feed.Books = filteredBooks
	feed.Subsections = filteredSubs
	return feed, nil
}

// DownloadOPDSBook fetches one book file from the configured OPDS catalog and
// returns an ImportRequest ready for DocumentStore.Import.
func DownloadOPDSBook(ctx context.Context, settings OPDSSettingsRecord, input OPDSImportInput) (ImportRequest, error) {
	if err := input.Validate(); err != nil {
		return ImportRequest{}, err
	}
	baseURL := strings.TrimSpace(settings.BaseURL)
	if baseURL == "" {
		return ImportRequest{}, ErrOPDSNotConfigured
	}
	client, origin, err := httpclient.NewForOPDS(baseURL, opdsDownloadTimeout)
	if err != nil {
		return ImportRequest{}, &ValidationError{Field: "base_url", Message: err.Error()}
	}
	resolved, ok := resolveSameOrigin(origin, origin, input.DownloadURL)
	if !ok {
		return ImportRequest{}, &ValidationError{Field: "download_url", Message: "must belong to the configured OPDS origin"}
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, resolved, nil)
	if err != nil {
		return ImportRequest{}, fmt.Errorf("build OPDS download request: %w", err)
	}
	applyOPDSAuth(request, settings)

	response, err := client.Do(request)
	if err != nil {
		return ImportRequest{}, &OPDSFetchError{Message: fmt.Sprintf("download OPDS book: %v", err)}
	}
	defer response.Body.Close()

	if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
		return ImportRequest{}, &OPDSFetchError{Message: fmt.Sprintf("OPDS authentication failed (HTTP %d)", response.StatusCode)}
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return ImportRequest{}, &OPDSFetchError{Message: fmt.Sprintf("OPDS server returned HTTP %d", response.StatusCode)}
	}
	content, err := readBounded(response.Body, maxOPDSBookBytes)
	if err != nil {
		return ImportRequest{}, &OPDSFetchError{Message: fmt.Sprintf("read OPDS book: %v", err)}
	}

	filename := pickOPDSFilename(input.Filename, response.Header.Get("Content-Disposition"), response.Header.Get("Content-Type"), response.Request.URL.Path)
	return ImportRequest{
		Filename: filename,
		Content:  content,
	}, nil
}

func fetchOpenSearchTemplate(
	ctx context.Context,
	client *http.Client,
	settings OPDSSettingsRecord,
	origin *url.URL,
	osdURL string,
) (string, bool) {
	body, finalURL, err := opdsGet(ctx, client, settings, osdURL, maxOPDSOpenSearchBytes)
	if err != nil {
		return "", false
	}
	base, err := url.Parse(finalURL)
	if err != nil {
		base = origin
	}
	var desc openSearchDescription
	if err := xml.Unmarshal(body, &desc); err != nil {
		return "", false
	}
	for _, candidate := range desc.URLs {
		if !strings.Contains(candidate.Template, "{searchTerms}") {
			continue
		}
		mediaType := strings.ToLower(strings.TrimSpace(candidate.Type))
		if mediaType != "" && !strings.Contains(mediaType, "atom") && !strings.Contains(mediaType, "xml") {
			continue
		}
		// Resolve the template path without mangling {searchTerms}.
		placeholder := "PULSE_OPDS_SEARCH_TERMS"
		resolved, ok := resolveSameOrigin(origin, base, strings.ReplaceAll(candidate.Template, "{searchTerms}", placeholder))
		if ok {
			return strings.ReplaceAll(resolved, placeholder, "{searchTerms}"), true
		}
	}
	return "", false
}

func opdsGet(
	ctx context.Context,
	client *http.Client,
	settings OPDSSettingsRecord,
	targetURL string,
	maxBytes int64,
) ([]byte, string, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, "", fmt.Errorf("build OPDS request: %w", err)
	}
	request.Header.Set("Accept", "application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1")
	applyOPDSAuth(request, settings)

	response, err := client.Do(request)
	if err != nil {
		return nil, "", &OPDSFetchError{Message: fmt.Sprintf("fetch OPDS catalog: %v", err)}
	}
	defer response.Body.Close()

	if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
		return nil, "", &OPDSFetchError{Message: fmt.Sprintf("OPDS authentication failed (HTTP %d)", response.StatusCode)}
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, "", &OPDSFetchError{Message: fmt.Sprintf("OPDS server returned HTTP %d", response.StatusCode)}
	}
	body, err := readBounded(response.Body, maxBytes)
	if err != nil {
		return nil, "", &OPDSFetchError{Message: fmt.Sprintf("read OPDS response: %v", err)}
	}
	finalURL := targetURL
	if response.Request != nil && response.Request.URL != nil {
		finalURL = response.Request.URL.String()
	}
	return body, finalURL, nil
}

func applyOPDSAuth(request *http.Request, settings OPDSSettingsRecord) {
	if settings.Username != "" || settings.Password != "" {
		request.SetBasicAuth(settings.Username, settings.Password)
	}
}

func readBounded(reader io.Reader, limit int64) ([]byte, error) {
	limited := io.LimitReader(reader, limit+1)
	data, err := io.ReadAll(limited)
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("response exceeds %d byte limit", limit)
	}
	return data, nil
}

func resolveSameOrigin(origin *url.URL, base *url.URL, rawHref string) (string, bool) {
	href := strings.TrimSpace(rawHref)
	if href == "" {
		return "", false
	}
	ref, err := url.Parse(href)
	if err != nil {
		return "", false
	}
	resolved := base.ResolveReference(ref)
	if resolved.User != nil {
		return "", false
	}
	if resolved.Scheme != origin.Scheme || !strings.EqualFold(resolved.Host, origin.Host) {
		return "", false
	}
	return resolved.String(), true
}

func isNavigationLink(rel string, mediaType string) bool {
	if strings.Contains(mediaType, "application/atom+xml") {
		return true
	}
	return rel == "subsection" || rel == "start" || rel == "http://opds-spec.org/sort/new" || rel == "http://opds-spec.org/sort/popular"
}

func supportedOPDSFormat(mediaType string, href string) (string, int) {
	cleanType := strings.Split(mediaType, ";")[0]
	switch strings.TrimSpace(cleanType) {
	case "application/epub+zip":
		return "epub", 3
	case "text/markdown", "text/x-markdown":
		return "md", 2
	case "text/plain":
		return "txt", 1
	}
	lowerPath := strings.ToLower(href)
	switch {
	case strings.HasSuffix(lowerPath, ".epub"):
		return "epub", 3
	case strings.HasSuffix(lowerPath, ".md"), strings.HasSuffix(lowerPath, ".markdown"):
		return "md", 2
	case strings.HasSuffix(lowerPath, ".txt"):
		return "txt", 1
	default:
		return "", 0
	}
}

func pickOPDSFilename(hint string, contentDisposition string, contentType string, urlPath string) string {
	candidates := []string{}
	if contentDisposition != "" {
		if _, params, err := mime.ParseMediaType(contentDisposition); err == nil {
			if name := strings.TrimSpace(params["filename"]); name != "" {
				candidates = append(candidates, name)
			}
		}
	}
	if trimmed := strings.TrimSpace(hint); trimmed != "" {
		candidates = append(candidates, trimmed)
	}
	if base := strings.TrimSpace(path.Base(urlPath)); base != "" && base != "/" && base != "." {
		candidates = append(candidates, base)
	}

	for _, candidate := range candidates {
		lower := strings.ToLower(candidate)
		if strings.HasSuffix(lower, ".epub") || strings.HasSuffix(lower, ".txt") || strings.HasSuffix(lower, ".md") || strings.HasSuffix(lower, ".markdown") {
			return path.Base(candidate)
		}
	}

	format, _ := supportedOPDSFormat(strings.ToLower(contentType), urlPath)
	if format == "" {
		format = "epub"
	}
	if len(candidates) > 0 {
		return sanitizeOPDSFilename(candidates[0], format)
	}
	return "book." + format
}

func sanitizeOPDSFilename(title string, ext string) string {
	clean := strings.TrimSpace(title)
	clean = strings.NewReplacer("/", "-", "\\", "-", "\n", " ", "\r", " ").Replace(clean)
	if clean == "" {
		clean = "book"
	}
	suffix := "." + strings.TrimPrefix(ext, ".")
	if strings.HasSuffix(strings.ToLower(clean), strings.ToLower(suffix)) {
		return clean
	}
	return clean + suffix
}

func cleanOPDSText(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	return strings.Join(strings.Fields(trimmed), " ")
}
