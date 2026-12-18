package ai

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/catwenlabs/pulse/internal/security"
)

const (
	ProviderDisabled         = "disabled"
	ProviderOpenAICompatible = "openai-compatible"
	ProviderOllama           = "ollama"
)

// ProviderSettings is the public, secret-redacted representation of the active
// AI provider configuration exposed over the HTTP API.
type ProviderSettings struct {
	Provider            string     `json:"provider"`
	BaseURL             string     `json:"base_url"`
	Model               string     `json:"model"`
	DisableThinking     bool       `json:"disable_thinking"`
	HasAPIKey           bool       `json:"has_api_key"`
	MasterKeyConfigured bool       `json:"master_key_configured"`
	Source              string     `json:"source"`
	UpdatedAt           *time.Time `json:"updated_at,omitempty"`
}

// ProviderTestResult reports the outcome of testing an AI provider configuration.
type ProviderTestResult struct {
	OK        bool   `json:"ok"`
	Model     string `json:"model,omitempty"`
	LatencyMS int64  `json:"latency_ms"`
	Error     string `json:"error,omitempty"`
}

// ProviderSettingsInput is the write payload accepted by PUT /api/v1/ai/settings.
type ProviderSettingsInput struct {
	Provider        string `json:"provider"`
	BaseURL         string `json:"base_url"`
	Model           string `json:"model"`
	APIKey          string `json:"api_key,omitempty"`
	ClearAPIKey     bool   `json:"clear_api_key,omitempty"`
	DisableThinking bool   `json:"disable_thinking"`
}

// ProviderSettingsRecord is the internal record carrying the decrypted API key
// for constructing an OpenAICompatibleAdapter. It must never be serialized to
// HTTP responses or logs.
type ProviderSettingsRecord struct {
	Provider        string
	BaseURL         string
	Model           string
	APIKey          string
	DisableThinking bool
	HasAPIKey       bool
	Source          string
	UpdatedAt       *time.Time
}

func (record ProviderSettingsRecord) Public() ProviderSettings {
	return ProviderSettings{
		Provider:        record.Provider,
		BaseURL:         record.BaseURL,
		Model:           record.Model,
		DisableThinking: record.DisableThinking,
		HasAPIKey:       record.HasAPIKey || strings.TrimSpace(record.APIKey) != "",
		Source:          record.Source,
		UpdatedAt:       record.UpdatedAt,
	}
}

// SettingsStore persists and loads the singleton AI provider settings row.
type SettingsStore interface {
	GetAISettings(ctx context.Context) (ProviderSettingsRecord, error)
	SaveAISettings(ctx context.Context, record ProviderSettingsRecord) (ProviderSettingsRecord, error)
}

// SettingsManager is the HTTP-facing contract for reading, testing, and
// updating AI provider settings at runtime without restarting Pulse.
type SettingsManager interface {
	GetSettings(ctx context.Context) (ProviderSettings, error)
	UpdateSettings(ctx context.Context, input ProviderSettingsInput) (ProviderSettings, error)
	TestSettings(ctx context.Context, input ProviderSettingsInput) (ProviderTestResult, error)
}

// DynamicProvider wraps an OpenAICompatibleAdapter behind a read-write lock so
// updating AI settings from the Web UI immediately takes effect for summaries,
// digests, and streaming chat without restarting the process.
type DynamicProvider struct {
	mu      sync.RWMutex
	adapter *OpenAICompatibleAdapter
}

func NewDynamicProvider(adapter *OpenAICompatibleAdapter) *DynamicProvider {
	return &DynamicProvider{adapter: adapter}
}

func (provider *DynamicProvider) SetAdapter(adapter *OpenAICompatibleAdapter) {
	provider.mu.Lock()
	defer provider.mu.Unlock()
	provider.adapter = adapter
}

func (provider *DynamicProvider) current() *OpenAICompatibleAdapter {
	provider.mu.RLock()
	defer provider.mu.RUnlock()
	return provider.adapter
}

func (provider *DynamicProvider) Enabled() bool {
	return provider.current() != nil
}

func (provider *DynamicProvider) Metadata() ProviderMetadata {
	adapter := provider.current()
	if adapter == nil {
		return ProviderMetadata{Name: ProviderDisabled}
	}
	return adapter.Metadata()
}

func (provider *DynamicProvider) Generate(ctx context.Context, request GenerateRequest) (GenerateResponse, error) {
	adapter := provider.current()
	if adapter == nil {
		return GenerateResponse{}, ErrUnavailable
	}
	return adapter.Generate(ctx, request)
}

func (provider *DynamicProvider) Stream(
	ctx context.Context,
	request GenerateRequest,
	emit func(string) error,
) (StreamResult, error) {
	adapter := provider.current()
	if adapter == nil {
		return StreamResult{}, ErrUnavailable
	}
	return adapter.Stream(ctx, request, emit)
}

// SettingsService coordinates persisted AI settings, env fallback, and live
// adapter hot-reloading.
type SettingsService struct {
	store               SettingsStore
	provider            *DynamicProvider
	fallback            ProviderSettingsRecord
	headers             map[string]string
	timeout             time.Duration
	masterKeyConfigured bool
}

type SettingsServiceOptions struct {
	Fallback            ProviderSettingsRecord
	Headers             map[string]string
	Timeout             time.Duration
	MasterKeyConfigured bool
}

func NewSettingsService(store SettingsStore, provider *DynamicProvider, options SettingsServiceOptions) *SettingsService {
	fallback := options.Fallback
	if fallback.Provider == "" {
		fallback.Provider = ProviderDisabled
	}
	if fallback.Source == "" {
		if fallback.Provider != ProviderDisabled {
			fallback.Source = "env"
		} else {
			fallback.Source = "default"
		}
	}
	timeout := options.Timeout
	if timeout <= 0 {
		timeout = 2 * time.Minute
	}
	return &SettingsService{
		store:               store,
		provider:            provider,
		fallback:            fallback,
		headers:             options.Headers,
		timeout:             timeout,
		masterKeyConfigured: options.MasterKeyConfigured,
	}
}

// Reload loads the effective settings (DB first, then env fallback) and updates
// the live DynamicProvider.
func (service *SettingsService) Reload(ctx context.Context) (ProviderSettings, error) {
	record, err := service.loadEffective(ctx)
	if err != nil {
		return ProviderSettings{}, err
	}
	adapter, err := service.buildAdapter(record)
	if err != nil {
		return ProviderSettings{}, err
	}
	if service.provider != nil {
		service.provider.SetAdapter(adapter)
	}
	return record.Public(), nil
}

func (service *SettingsService) publicSettings(record ProviderSettingsRecord) ProviderSettings {
	pub := record.Public()
	pub.MasterKeyConfigured = service.masterKeyConfigured
	return pub
}

func (service *SettingsService) GetSettings(ctx context.Context) (ProviderSettings, error) {
	record, err := service.loadEffective(ctx)
	if err != nil {
		return ProviderSettings{}, err
	}
	return service.publicSettings(record), nil
}

func (service *SettingsService) UpdateSettings(ctx context.Context, input ProviderSettingsInput) (ProviderSettings, error) {
	existing, err := service.loadEffective(ctx)
	if err != nil {
		return ProviderSettings{}, err
	}
	normalized, err := validateProviderSettingsInput(input, existing)
	if err != nil {
		return ProviderSettings{}, err
	}
	adapter, err := service.buildAdapter(normalized)
	if err != nil {
		return ProviderSettings{}, &ScopeValidationError{Field: "base_url", Message: err.Error()}
	}
	saved, err := service.store.SaveAISettings(ctx, normalized)
	if err != nil {
		return ProviderSettings{}, err
	}
	if service.provider != nil {
		service.provider.SetAdapter(adapter)
	}
	return service.publicSettings(saved), nil
}

func (service *SettingsService) TestSettings(ctx context.Context, input ProviderSettingsInput) (ProviderTestResult, error) {
	existing, err := service.loadEffective(ctx)
	if err != nil {
		return ProviderTestResult{}, err
	}
	normalized, err := validateProviderSettingsInput(input, existing)
	if err != nil {
		return ProviderTestResult{}, err
	}
	if normalized.Provider == ProviderDisabled {
		return ProviderTestResult{}, &ScopeValidationError{
			Field:   "provider",
			Message: "请先选择 OpenAI 兼容接口或 Ollama 再测试连接",
		}
	}
	adapter, err := NewOpenAICompatible(OpenAICompatibleConfig{
		ProviderName:    normalized.Provider,
		BaseURL:         normalized.BaseURL,
		APIKey:          normalized.APIKey,
		Model:           normalized.Model,
		Headers:         service.headers,
		Timeout:         20 * time.Second,
		DisableThinking: normalized.DisableThinking,
	})
	if err != nil {
		return ProviderTestResult{}, &ScopeValidationError{Field: "base_url", Message: err.Error()}
	}
	testCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	start := time.Now()
	resp, genErr := adapter.Generate(testCtx, GenerateRequest{
		Messages: []Message{
			{Role: "system", Content: "Reply with ok."},
			{Role: "user", Content: "ping"},
		},
		MaxTokens: 16,
	})
	latency := time.Since(start).Milliseconds()
	if genErr != nil {
		return ProviderTestResult{
			OK:        false,
			LatencyMS: latency,
			Error:     security.RedactDiagnosticText(genErr.Error()),
		}, nil
	}
	model := resp.Model
	if model == "" {
		model = normalized.Model
	}
	return ProviderTestResult{
		OK:        true,
		Model:     model,
		LatencyMS: latency,
	}, nil
}

func (service *SettingsService) loadEffective(ctx context.Context) (ProviderSettingsRecord, error) {
	if service.store != nil {
		record, err := service.store.GetAISettings(ctx)
		if err == nil {
			record.Source = "database"
			return record, nil
		}
		if !errors.Is(err, ErrNotFound) {
			return ProviderSettingsRecord{}, err
		}
	}
	return service.fallback, nil
}

func (service *SettingsService) buildAdapter(record ProviderSettingsRecord) (*OpenAICompatibleAdapter, error) {
	if record.Provider == "" || record.Provider == ProviderDisabled {
		return nil, nil
	}
	return NewOpenAICompatible(OpenAICompatibleConfig{
		ProviderName:    record.Provider,
		BaseURL:         record.BaseURL,
		APIKey:          record.APIKey,
		Model:           record.Model,
		Headers:         service.headers,
		Timeout:         service.timeout,
		DisableThinking: record.DisableThinking,
	})
}

func validateProviderSettingsInput(input ProviderSettingsInput, existing ProviderSettingsRecord) (ProviderSettingsRecord, error) {
	provider := strings.ToLower(strings.TrimSpace(input.Provider))
	if provider == "" {
		provider = ProviderDisabled
	}
	switch provider {
	case ProviderDisabled, ProviderOpenAICompatible, ProviderOllama:
	default:
		return ProviderSettingsRecord{}, &ScopeValidationError{
			Field:   "provider",
			Message: fmt.Sprintf("unsupported AI provider %q", input.Provider),
		}
	}

	baseURL := strings.TrimRight(strings.TrimSpace(input.BaseURL), "/")
	model := strings.TrimSpace(input.Model)
	apiKey := strings.TrimSpace(input.APIKey)
	if input.ClearAPIKey {
		apiKey = ""
	} else if apiKey == "" {
		apiKey = existing.APIKey
	}

	if provider != ProviderDisabled {
		if baseURL == "" {
			if provider == ProviderOllama {
				baseURL = "http://127.0.0.1:11434/v1"
			} else {
				return ProviderSettingsRecord{}, &ScopeValidationError{
					Field:   "base_url",
					Message: "Base URL is required when AI provider is enabled",
				}
			}
		}
		parsed, err := url.Parse(baseURL)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
			return ProviderSettingsRecord{}, &ScopeValidationError{
				Field:   "base_url",
				Message: "Base URL must be an absolute HTTP(S) URL",
			}
		}
		if model == "" {
			return ProviderSettingsRecord{}, &ScopeValidationError{
				Field:   "model",
				Message: "Model name is required when AI provider is enabled",
			}
		}
		if provider == ProviderOpenAICompatible && apiKey == "" {
			return ProviderSettingsRecord{}, &ScopeValidationError{
				Field:   "api_key",
				Message: "API key is required for openai-compatible provider",
			}
		}
	}

	return ProviderSettingsRecord{
		Provider:        provider,
		BaseURL:         baseURL,
		Model:           model,
		APIKey:          apiKey,
		DisableThinking: input.DisableThinking,
		HasAPIKey:       apiKey != "",
		Source:          "database",
	}, nil
}
