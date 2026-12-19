package embedding

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestOpenAICompatibleEmbedsBatch(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embeddings" {
			t.Errorf("path = %q, want /v1/embeddings", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer sk-test" {
			t.Errorf("Authorization = %q, want Bearer sk-test", r.Header.Get("Authorization"))
		}
		var body struct {
			Model string   `json:"model"`
			Input []string `json:"input"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if body.Model != "BAAI/bge-m3" || len(body.Input) != 2 {
			t.Fatalf("request = %+v", body)
		}
		w.Header().Set("Content-Type", "application/json")
		// Return out-of-order indices to verify sorting by index.
		_, _ = w.Write([]byte(`{"data":[{"index":1,"embedding":[0.3,0.4]},{"index":0,"embedding":[0.1,0.2]}]}`))
	}))
	defer server.Close()

	provider, err := NewOpenAICompatible(server.URL+"/v1", "sk-test", "BAAI/bge-m3", server.Client())
	if err != nil {
		t.Fatalf("NewOpenAICompatible() error = %v", err)
	}
	vectors, err := provider.Embed(context.Background(), []string{"first", "second"})
	if err != nil {
		t.Fatalf("Embed() error = %v", err)
	}
	if len(vectors) != 2 || vectors[0][0] != 0.1 || vectors[1][0] != 0.3 {
		t.Fatalf("vectors = %+v", vectors)
	}
}

func TestDynamicProviderHotSwap(t *testing.T) {
	dynamic := NewDynamicProvider(nil)
	if dynamic.Model() != "" {
		t.Fatalf("Model() = %q, want empty when disabled", dynamic.Model())
	}
	if _, err := dynamic.Embed(context.Background(), []string{"hi"}); err != ErrDisabled {
		t.Fatalf("Embed() error = %v, want ErrDisabled", err)
	}
	provider, err := NewOpenAICompatible("https://api.example.com/v1", "key", "bge-m3", nil)
	if err != nil {
		t.Fatalf("NewOpenAICompatible() error = %v", err)
	}
	dynamic.Set(provider)
	if dynamic.Model() != "bge-m3" {
		t.Fatalf("Model() = %q, want bge-m3", dynamic.Model())
	}
}
