package ai

import (
	"context"
	"testing"
)

type memorySettingsStore struct {
	record ProviderSettingsRecord
	saved  bool
}

func (m *memorySettingsStore) GetAISettings(_ context.Context) (ProviderSettingsRecord, error) {
	if !m.saved {
		return ProviderSettingsRecord{}, ErrNotFound
	}
	return m.record, nil
}

func (m *memorySettingsStore) SaveAISettings(_ context.Context, record ProviderSettingsRecord) (ProviderSettingsRecord, error) {
	m.record = record
	m.saved = true
	return record, nil
}

func TestSettingsServiceHotReloadAndKeyPreservation(t *testing.T) {
	store := &memorySettingsStore{}
	dynamic := NewDynamicProvider(nil)
	service := NewSettingsService(store, dynamic, SettingsServiceOptions{
		Fallback: ProviderSettingsRecord{Provider: ProviderDisabled, Source: "default"},
	})

	if _, err := service.Reload(context.Background()); err != nil {
		t.Fatalf("Reload() error = %v", err)
	}
	if dynamic.Enabled() {
		t.Fatal("expected provider disabled initially")
	}

	// Configure Zhipu GLM OpenAI-compatible model via settings service.
	updated, err := service.UpdateSettings(context.Background(), ProviderSettingsInput{
		Provider:        ProviderOpenAICompatible,
		BaseURL:         "https://open.bigmodel.cn/api/paas/v4",
		Model:           "glm-4-flash",
		APIKey:          "zhipu-secret-key",
		DisableThinking: false,
	})
	if err != nil {
		t.Fatalf("UpdateSettings() error = %v", err)
	}
	if !dynamic.Enabled() || dynamic.Metadata().Model != "glm-4-flash" {
		t.Fatalf("expected dynamic provider hot-reloaded, meta=%#v", dynamic.Metadata())
	}
	if !updated.HasAPIKey || updated.Source != "database" {
		t.Fatalf("unexpected public settings: %#v", updated)
	}

	// Update model without resending API key => preserves existing API key.
	updated, err = service.UpdateSettings(context.Background(), ProviderSettingsInput{
		Provider: ProviderOpenAICompatible,
		BaseURL:  "https://open.bigmodel.cn/api/paas/v4",
		Model:    "glm-4.5-air",
	})
	if err != nil {
		t.Fatalf("UpdateSettings() model-only error = %v", err)
	}
	if !updated.HasAPIKey || dynamic.Metadata().Model != "glm-4.5-air" {
		t.Fatalf("expected key preserved and model updated, got %#v / %#v", updated, dynamic.Metadata())
	}

	// Disable provider.
	updated, err = service.UpdateSettings(context.Background(), ProviderSettingsInput{
		Provider:    ProviderDisabled,
		ClearAPIKey: true,
	})
	if err != nil {
		t.Fatalf("UpdateSettings(disabled) error = %v", err)
	}
	if dynamic.Enabled() || updated.HasAPIKey {
		t.Fatalf("expected provider disabled and key cleared, got %#v", updated)
	}
}
