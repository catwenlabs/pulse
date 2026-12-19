package embedding

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

const maxResponseBytes = 32 << 20

// OpenAICompatible calls any standard OpenAI-compatible POST /embeddings
// endpoint (SiliconFlow, Zhipu, OpenAI, DashScope, etc.).
type OpenAICompatible struct {
	baseURL string
	apiKey  string
	model   string
	client  *http.Client
}

func NewOpenAICompatible(baseURL, apiKey, model string, client *http.Client) (*OpenAICompatible, error) {
	parsed, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return nil, fmt.Errorf("embedding base URL must be an absolute HTTP(S) URL")
	}
	if parsed.User != nil {
		return nil, fmt.Errorf("embedding base URL must not contain embedded credentials")
	}
	model = strings.TrimSpace(model)
	if model == "" {
		return nil, fmt.Errorf("embedding model is required")
	}
	if client == nil {
		client = &http.Client{Timeout: 60 * time.Second}
	}
	return &OpenAICompatible{
		baseURL: strings.TrimRight(parsed.String(), "/"),
		apiKey:  strings.TrimSpace(apiKey),
		model:   model,
		client:  client,
	}, nil
}

func (provider *OpenAICompatible) Model() string {
	return provider.model
}

func (provider *OpenAICompatible) Embed(ctx context.Context, texts []string) ([][]float32, error) {
	if len(texts) == 0 {
		return nil, nil
	}
	body, err := json.Marshal(struct {
		Model string   `json:"model"`
		Input []string `json:"input"`
	}{Model: provider.model, Input: texts})
	if err != nil {
		return nil, fmt.Errorf("encode embedding request: %w", err)
	}
	endpoint := provider.baseURL + "/embeddings"
	if strings.HasSuffix(provider.baseURL, "/embeddings") {
		endpoint = provider.baseURL
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("create embedding request: %w", err)
	}
	request.Header.Set("Content-Type", "application/json")
	if provider.apiKey != "" {
		request.Header.Set("Authorization", "Bearer "+provider.apiKey)
	}
	response, err := provider.client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("request embedding: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		snippet, _ := io.ReadAll(io.LimitReader(response.Body, 512))
		detail := strings.TrimSpace(string(snippet))
		if detail != "" {
			return nil, fmt.Errorf("request embedding: HTTP %d: %s", response.StatusCode, detail)
		}
		return nil, fmt.Errorf("request embedding: HTTP %d", response.StatusCode)
	}
	var result struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, maxResponseBytes)).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode embedding response: %w", err)
	}
	if len(result.Data) != len(texts) {
		return nil, fmt.Errorf(
			"decode embedding response: got %d vectors for %d inputs",
			len(result.Data),
			len(texts),
		)
	}
	sort.Slice(result.Data, func(i, j int) bool {
		return result.Data[i].Index < result.Data[j].Index
	})
	vectors := make([][]float32, len(result.Data))
	dimensions := 0
	for i, item := range result.Data {
		if dimensions == 0 {
			dimensions = len(item.Embedding)
		}
		if len(item.Embedding) == 0 || len(item.Embedding) != dimensions {
			return nil, fmt.Errorf("decode embedding response: inconsistent vector dimensions")
		}
		vectors[i] = item.Embedding
	}
	return vectors, nil
}
