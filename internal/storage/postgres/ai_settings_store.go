package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/catwenlabs/pulse/internal/ai"
	"github.com/catwenlabs/pulse/internal/security"
)

type AISettingsStore struct {
	pool   *pgxpool.Pool
	cipher *security.CredentialCipher
}

func NewAISettingsStore(pool *pgxpool.Pool, ciphers ...*security.CredentialCipher) *AISettingsStore {
	store := &AISettingsStore{pool: pool}
	if len(ciphers) > 0 {
		store.cipher = ciphers[0]
	}
	return store
}

type aiCredentialsBlob struct {
	APIKey string `json:"api_key,omitempty"`
}

func (store *AISettingsStore) GetAISettings(ctx context.Context) (ai.ProviderSettingsRecord, error) {
	var record ai.ProviderSettingsRecord
	var rawCredentials json.RawMessage
	err := store.pool.QueryRow(ctx, `
		SELECT provider, base_url, model, disable_thinking, credentials, updated_at
		FROM ai_settings
		WHERE id = 1
	`).Scan(
		&record.Provider,
		&record.BaseURL,
		&record.Model,
		&record.DisableThinking,
		&rawCredentials,
		&record.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return ai.ProviderSettingsRecord{}, ai.ErrNotFound
	}
	if err != nil {
		return ai.ProviderSettingsRecord{}, fmt.Errorf("get AI settings: %w", err)
	}
	if len(rawCredentials) > 0 && string(rawCredentials) != "{}" {
		revealed, revealErr := store.cipher.Reveal(rawCredentials)
		if revealErr != nil {
			return ai.ProviderSettingsRecord{}, fmt.Errorf("decrypt AI settings credentials: %w", revealErr)
		}
		var blob aiCredentialsBlob
		if err := json.Unmarshal(revealed, &blob); err != nil {
			return ai.ProviderSettingsRecord{}, fmt.Errorf("decode AI settings credentials: %w", err)
		}
		record.APIKey = strings.TrimSpace(blob.APIKey)
		record.HasAPIKey = record.APIKey != ""
	}
	record.Source = "database"
	return record, nil
}

func (store *AISettingsStore) SaveAISettings(ctx context.Context, record ai.ProviderSettingsRecord) (ai.ProviderSettingsRecord, error) {
	credsJSON := json.RawMessage(`{}`)
	if strings.TrimSpace(record.APIKey) != "" {
		if store.cipher == nil {
			return ai.ProviderSettingsRecord{}, &ai.ScopeValidationError{
				Field:   "api_key",
				Message: "保存 API Key 需要先在 .env 中配置 PULSE_MASTER_KEY（32 字节 Base64，可用 openssl rand -base64 32 生成）后重启后端",
			}
		}
		raw, err := json.Marshal(aiCredentialsBlob{APIKey: strings.TrimSpace(record.APIKey)})
		if err != nil {
			return ai.ProviderSettingsRecord{}, fmt.Errorf("encode AI settings credentials: %w", err)
		}
		protected, err := store.cipher.Protect(raw)
		if err != nil {
			return ai.ProviderSettingsRecord{}, fmt.Errorf("protect AI settings credentials: %w", err)
		}
		credsJSON = protected
	}

	var saved ai.ProviderSettingsRecord
	err := store.pool.QueryRow(ctx, `
		INSERT INTO ai_settings (id, provider, base_url, model, disable_thinking, credentials, updated_at)
		VALUES (1, $1, $2, $3, $4, $5, now())
		ON CONFLICT (id) DO UPDATE SET
			provider = EXCLUDED.provider,
			base_url = EXCLUDED.base_url,
			model = EXCLUDED.model,
			disable_thinking = EXCLUDED.disable_thinking,
			credentials = EXCLUDED.credentials,
			updated_at = now()
		RETURNING provider, base_url, model, disable_thinking, updated_at
	`, record.Provider, record.BaseURL, record.Model, record.DisableThinking, credsJSON).Scan(
		&saved.Provider,
		&saved.BaseURL,
		&saved.Model,
		&saved.DisableThinking,
		&saved.UpdatedAt,
	)
	if err != nil {
		return ai.ProviderSettingsRecord{}, fmt.Errorf("save AI settings: %w", err)
	}
	saved.APIKey = strings.TrimSpace(record.APIKey)
	saved.HasAPIKey = saved.APIKey != ""
	saved.Source = "database"
	return saved, nil
}
