package embedding

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/catwenlabs/pulse/internal/platform/httpclient"
)

const (
	ProviderDisabled         = "disabled"
	ProviderOpenAICompatible = "openai-compatible"
)

var (
	ErrNotFound    = errors.New("embedding settings not found")
	ErrUnavailable = errors.New("embedding settings are unavailable")
)

// ValidationError reports invalid embedding settings input.
type ValidationError struct {
	Field   string
	Message string
}

func (err *ValidationError) Error() string {
	return err.Field + ": " + err.Message
}

// Settings is the redacted embedding configuration returned by the HTTP API.
type Settings struct {
	Provider            string     `json:"provider"`
	BaseURL             string     `json:"base_url"`
	Model               string     `json:"model"`
	HasAPIKey           bool       `json:"has_api_key"`
	MasterKeyConfigured bool       `json:"master_key_configured"`
	Source              string     `json:"source"`
	UpdatedAt           *time.Time `json:"updated_at,omitempty"`
}

// SettingsInput carries user edits to the optional embedding configuration.
type SettingsInput struct {
	Provider    string `json:"provider"`
	BaseURL     string `json:"base_url,omitempty"`
	Model       string `json:"model,omitempty"`
	APIKey      string `json:"api_key,omitempty"`
	ClearAPIKey bool   `json:"clear_api_key,omitempty"`
}

// SettingsRecord is the persisted embedding configuration including decrypted
// credentials for server-side requests.
type SettingsRecord struct {
	Provider  string
	BaseURL   string
	Model     string
	APIKey    string
	HasAPIKey bool
	Source    string
	UpdatedAt *time.Time
}

// TestResult reports one live embedding probe result.
type TestResult struct {
	OK         bool   `json:"ok"`
	Model      string `json:"model,omitempty"`
	Dimensions int    `json:"dimensions,omitempty"`
	LatencyMS  int64  `json:"latency_ms"`
	Error      string `json:"error,omitempty"`
}

// SettingsStore persists the singleton embedding settings record.
type SettingsStore interface {
	GetEmbeddingSettings(context.Context) (SettingsRecord, error)
	SaveEmbeddingSettings(context.Context, SettingsRecord) (SettingsRecord, error)
}

// SettingsManager exposes runtime embedding configuration to the HTTP layer.
type SettingsManager interface {
	GetSettings(context.Context) (Settings, error)
	UpdateSettings(context.Context, SettingsInput) (Settings, error)
	TestSettings(context.Context, SettingsInput) (TestResult, error)
}

type SettingsServiceOptions struct {
	Fallback            SettingsRecord
	MasterKeyConfigured bool
}

type SettingsService struct {
	store               SettingsStore
	dynamic             *DynamicProvider
	fallback            SettingsRecord
	masterKeyConfigured bool
}

func NewSettingsService(store SettingsStore, dynamic *DynamicProvider, options SettingsServiceOptions) *SettingsService {
	fallback := options.Fallback
	if fallback.Provider == "" {
		fallback.Provider = ProviderDisabled
	}
	if fallback.Provider != ProviderDisabled {
		fallback.Source = "env"
		fallback.HasAPIKey = strings.TrimSpace(fallback.APIKey) != ""
	} else {
		fallback.Source = "default"
	}
	return &SettingsService{
		store:               store,
		dynamic:             dynamic,
		fallback:            fallback,
		masterKeyConfigured: options.MasterKeyConfigured,
	}
}

// Sync loads the effective settings and applies them to the DynamicProvider.
func (service *SettingsService) Sync(ctx context.Context) error {
	record, err := service.effectiveRecord(ctx)
	if err != nil {
		return err
	}
	return service.apply(record)
}

func (service *SettingsService) GetSettings(ctx context.Context) (Settings, error) {
	record, err := service.effectiveRecord(ctx)
	if err != nil {
		return Settings{}, err
	}
	return service.toView(record), nil
}

func (service *SettingsService) UpdateSettings(ctx context.Context, input SettingsInput) (Settings, error) {
	if service.store == nil {
		return Settings{}, ErrUnavailable
	}
	existing, err := service.effectiveRecord(ctx)
	if err != nil {
		return Settings{}, err
	}
	record, err := mergeSettingsInput(existing, input)
	if err != nil {
		return Settings{}, err
	}
	saved, err := service.store.SaveEmbeddingSettings(ctx, record)
	if err != nil {
		return Settings{}, err
	}
	if err := service.apply(saved); err != nil {
		return Settings{}, err
	}
	return service.toView(saved), nil
}

func (service *SettingsService) TestSettings(ctx context.Context, input SettingsInput) (TestResult, error) {
	existing, err := service.effectiveRecord(ctx)
	if err != nil {
		return TestResult{}, err
	}
	record, err := mergeSettingsInput(existing, input)
	if err != nil {
		return TestResult{}, err
	}
	if record.Provider == ProviderDisabled {
		return TestResult{}, &ValidationError{
			Field:   "provider",
			Message: "请先选择 OpenAI 兼容接口再测试连接",
		}
	}
	provider, err := buildProvider(record)
	if err != nil {
		return TestResult{}, err
	}
	started := time.Now()
	vectors, err := provider.Embed(ctx, []string{"Pulse embedding connection test"})
	latency := time.Since(started).Milliseconds()
	if err != nil {
		return TestResult{
			OK:        false,
			Model:     record.Model,
			LatencyMS: latency,
			Error:     err.Error(),
		}, nil
	}
	dims := 0
	if len(vectors) > 0 {
		dims = len(vectors[0])
	}
	return TestResult{
		OK:         true,
		Model:      record.Model,
		Dimensions: dims,
		LatencyMS:  latency,
	}, nil
}

func (service *SettingsService) effectiveRecord(ctx context.Context) (SettingsRecord, error) {
	if service.store != nil {
		record, err := service.store.GetEmbeddingSettings(ctx)
		if err == nil {
			return record, nil
		}
		if !errors.Is(err, ErrNotFound) {
			return SettingsRecord{}, err
		}
	}
	return service.fallback, nil
}

func (service *SettingsService) apply(record SettingsRecord) error {
	if service.dynamic == nil {
		return nil
	}
	if record.Provider == ProviderDisabled {
		service.dynamic.Set(nil)
		return nil
	}
	provider, err := buildProvider(record)
	if err != nil {
		return err
	}
	service.dynamic.Set(provider)
	return nil
}

func (service *SettingsService) toView(record SettingsRecord) Settings {
	source := record.Source
	if source == "" {
		source = "default"
	}
	return Settings{
		Provider:            record.Provider,
		BaseURL:             record.BaseURL,
		Model:               record.Model,
		HasAPIKey:           record.HasAPIKey || strings.TrimSpace(record.APIKey) != "",
		MasterKeyConfigured: service.masterKeyConfigured,
		Source:              source,
		UpdatedAt:           record.UpdatedAt,
	}
}

func mergeSettingsInput(existing SettingsRecord, input SettingsInput) (SettingsRecord, error) {
	provider := strings.ToLower(strings.TrimSpace(input.Provider))
	if provider == "" {
		provider = ProviderDisabled
	}
	switch provider {
	case ProviderDisabled, ProviderOpenAICompatible:
	default:
		return SettingsRecord{}, &ValidationError{
			Field:   "provider",
			Message: fmt.Sprintf("unsupported embedding provider %q", provider),
		}
	}

	if provider == ProviderDisabled {
		return SettingsRecord{
			Provider: ProviderDisabled,
			Source:   "database",
		}, nil
	}

	baseURL := strings.TrimSpace(input.BaseURL)
	parsed, err := url.Parse(baseURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return SettingsRecord{}, &ValidationError{
			Field:   "base_url",
			Message: "Base URL must be an absolute HTTP(S) URL",
		}
	}
	if parsed.User != nil {
		return SettingsRecord{}, &ValidationError{
			Field:   "base_url",
			Message: "Base URL must not contain embedded credentials",
		}
	}
	model := strings.TrimSpace(input.Model)
	if model == "" {
		return SettingsRecord{}, &ValidationError{
			Field:   "model",
			Message: "Embedding model is required",
		}
	}

	apiKey := existing.APIKey
	if input.ClearAPIKey {
		apiKey = ""
	} else if trimmed := strings.TrimSpace(input.APIKey); trimmed != "" {
		apiKey = trimmed
	}

	return SettingsRecord{
		Provider:  provider,
		BaseURL:   strings.TrimRight(parsed.String(), "/"),
		Model:     model,
		APIKey:    apiKey,
		HasAPIKey: apiKey != "",
		Source:    "database",
	}, nil
}

func buildProvider(record SettingsRecord) (Provider, error) {
	client, err := httpclient.NewForAI(record.BaseURL, 60*time.Second)
	if err != nil {
		return nil, &ValidationError{Field: "base_url", Message: err.Error()}
	}
	return NewOpenAICompatible(record.BaseURL, record.APIKey, record.Model, client)
}
