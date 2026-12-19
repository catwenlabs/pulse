package document

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOPDSSettingsInputValidate(t *testing.T) {
	if err := (OPDSSettingsInput{BaseURL: ""}).Validate(); err != nil {
		t.Fatalf("empty base_url should be allowed to clear config, got %v", err)
	}
	if err := (OPDSSettingsInput{BaseURL: "http://calibre-web:8083/opds"}).Validate(); err != nil {
		t.Fatalf("valid OPDS URL failed: %v", err)
	}
	if err := (OPDSSettingsInput{BaseURL: "http://user:pass@calibre-web:8083/opds"}).Validate(); err == nil {
		t.Fatal("expected error for embedded credentials")
	}
	if err := (OPDSSettingsInput{BaseURL: "ftp://calibre-web/opds"}).Validate(); err == nil {
		t.Fatal("expected error for non-http scheme")
	}
}

func TestParseOPDSFeedNavigationBooksAndSameOrigin(t *testing.T) {
	xmlBody := `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Calibre 书库</title>
  <link rel="search" type="application/opensearchdescription+xml" href="/opds/osd"/>
  <link rel="next" type="application/atom+xml" href="/opds/new?offset=20"/>
  <link rel="previous" type="application/atom+xml" href="https://evil.example.com/opds/prev"/>
  <entry>
    <id>nav-new</id>
    <title>最新书籍</title>
    <summary>最近导入的书</summary>
    <link rel="subsection" type="application/atom+xml;profile=opds-catalog;kind=acquisition" href="/opds/new"/>
  </entry>
  <entry>
    <id>urn:book:1</id>
    <title>深入理解系统</title>
    <author><name>张三</name></author>
    <summary>一本好书</summary>
    <link rel="http://opds-spec.org/acquisition" type="application/pdf" href="/opds/download/1/pdf/"/>
    <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/opds/download/1/epub/"/>
  </entry>
  <entry>
    <id>urn:book:2</id>
    <title>仅 PDF 书籍</title>
    <link rel="http://opds-spec.org/acquisition" type="application/pdf" href="/opds/download/2/pdf/"/>
  </entry>
  <entry>
    <id>urn:book:evil</id>
    <title>外站注入</title>
    <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="https://evil.example.com/book.epub"/>
  </entry>
</feed>`

	feed, err := ParseOPDSFeed("http://books.local:8083/opds", "http://books.local:8083/opds", []byte(xmlBody))
	if err != nil {
		t.Fatalf("ParseOPDSFeed() error = %v", err)
	}
	if feed.Title != "Calibre 书库" {
		t.Errorf("Title = %q, want Calibre 书库", feed.Title)
	}
	if feed.NextURL != "http://books.local:8083/opds/new?offset=20" {
		t.Errorf("NextURL = %q", feed.NextURL)
	}
	if feed.PrevURL != "" {
		t.Errorf("PrevURL = %q, want empty (cross-origin link must be dropped)", feed.PrevURL)
	}
	if feed.SearchURL != "opensearch:http://books.local:8083/opds/osd" {
		t.Errorf("SearchURL = %q", feed.SearchURL)
	}
	if len(feed.Subsections) != 1 || feed.Subsections[0].URL != "http://books.local:8083/opds/new" {
		t.Fatalf("Subsections = %+v", feed.Subsections)
	}
	if len(feed.Books) != 2 {
		t.Fatalf("Books len = %d, want 2 (evil cross-origin book dropped): %+v", len(feed.Books), feed.Books)
	}
	if feed.Books[0].Format != "epub" || feed.Books[0].DownloadURL != "http://books.local:8083/opds/download/1/epub/" {
		t.Errorf("Book[0] = %+v, want epub download", feed.Books[0])
	}
	if feed.Books[0].Filename != "深入理解系统.epub" {
		t.Errorf("Book[0].Filename = %q", feed.Books[0].Filename)
	}
	if feed.Books[1].Format != "" || feed.Books[1].DownloadURL != "" {
		t.Errorf("Book[1] = %+v, want unsupported format with empty download", feed.Books[1])
	}
}

func TestFetchOPDSFeedAndDownloadBook(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, ok := r.BasicAuth()
		if !ok || user != "reader" || pass != "secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/opds":
			w.Header().Set("Content-Type", "application/atom+xml")
			_, _ = w.Write([]byte(`<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Root</title>
  <link rel="search" type="application/opensearchdescription+xml" href="/opds/osd"/>
  <entry>
    <id>book-1</id>
    <title>测试书</title>
    <author><name>作者</name></author>
    <link rel="http://opds-spec.org/acquisition" type="text/plain" href="/opds/download/1"/>
  </entry>
</feed>`))
		case "/opds/osd":
			w.Header().Set("Content-Type", "application/opensearchdescription+xml")
			_, _ = w.Write([]byte(`<?xml version="1.0"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <Url type="application/atom+xml" template="/opds/search?query={searchTerms}"/>
</OpenSearchDescription>`))
		case "/opds/search":
			if r.URL.Query().Get("query") != "测试" {
				t.Errorf("search query = %q, want 测试", r.URL.Query().Get("query"))
			}
			w.Header().Set("Content-Type", "application/atom+xml")
			_, _ = w.Write([]byte(`<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>搜索结果</title>
  <entry>
    <id>book-1</id>
    <title>测试书</title>
    <link rel="http://opds-spec.org/acquisition" type="text/plain" href="/opds/download/1"/>
  </entry>
</feed>`))
		case "/opds/download/1":
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.Header().Set("Content-Disposition", `attachment; filename="test-book.txt"`)
			_, _ = w.Write([]byte("第一章内容。\n\n第二段内容。"))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	settings := OPDSSettingsRecord{
		BaseURL:     server.URL + "/opds",
		Username:    "reader",
		Password:    "secret",
		HasPassword: true,
	}

	feed, err := FetchOPDSFeed(context.Background(), settings, "", "测试")
	if err != nil {
		t.Fatalf("FetchOPDSFeed(search) error = %v", err)
	}
	if feed.Title != "搜索结果" || len(feed.Books) != 1 {
		t.Fatalf("search feed = %+v", feed)
	}

	// Cross-origin download must be rejected before making any network request.
	if _, err := DownloadOPDSBook(context.Background(), settings, OPDSImportInput{
		DownloadURL: "http://127.0.0.1:1/evil.epub",
	}); err == nil {
		t.Fatal("expected error for cross-origin download_url")
	}

	req, err := DownloadOPDSBook(context.Background(), settings, OPDSImportInput{
		DownloadURL: feed.Books[0].DownloadURL,
		Filename:    feed.Books[0].Filename,
	})
	if err != nil {
		t.Fatalf("DownloadOPDSBook() error = %v", err)
	}
	if req.Filename != "test-book.txt" {
		t.Errorf("Filename = %q, want test-book.txt", req.Filename)
	}
	if !strings.Contains(string(req.Content), "第一章内容") {
		t.Errorf("Content = %q", string(req.Content))
	}
}
