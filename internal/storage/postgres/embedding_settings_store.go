package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/catwenlabs/pulse/internal/embedding"
	"github.com/catwenlabs/pulse/internal/security"
)

type EmbeddingSettingsStore struct {
	pool   *pgxpool.Pool
	cipher *security.CredentialCipher
}

func NewEmbeddingSettingsStore(pool *pgxpool.Pool, ciphers ...*security.CredentialCipher) *EmbeddingSettingsStore {
	store := &EmbeddingSettingsStore{pool: pool}
	if len(ciphers) > 0 {
		store.cipher = ciphers[0]
	}
	return store
}

type embeddingCredentialsBlob struct {
	APIKey string `json:"api_key,omitempty"`
}

func (store *EmbeddingSettingsStore) GetEmbeddingSettings(ctx context.Context) (embedding.SettingsRecord, error) {
	var record embedding.SettingsRecord
	var rawCredentials json.RawMessage
	err := store.pool.QueryRow(ctx, `
		SELECT provider, base_url, model, credentials, updated_at
		FROM embedding_settings
		WHERE id = 1
	`).Scan(&record.Provider, &record.BaseURL, &record.Model, &rawCredentials, &record.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return embedding.SettingsRecord{}, embedding.ErrNotFound
	}
	if err != nil {
		return embedding.SettingsRecord{}, fmt.Errorf("get embedding settings: %w", err)
	}
	if len(rawCredentials) > 0 && string(rawCredentials) != "{}" {
		if store.cipher == nil {
			return embedding.SettingsRecord{}, fmt.Errorf("decrypt embedding settings credentials: PULSE_MASTER_KEY is not configured")
		}
		revealed, revealErr := store.cipher.Reveal(rawCredentials)
		if revealErr != nil {
			return embedding.SettingsRecord{}, fmt.Errorf("decrypt embedding settings credentials: %w", revealErr)
		}
		var blob embeddingCredentialsBlob
		if err := json.Unmarshal(revealed, &blob); err != nil {
			return embedding.SettingsRecord{}, fmt.Errorf("decode embedding settings credentials: %w", err)
		}
		record.APIKey = strings.TrimSpace(blob.APIKey)
		record.HasAPIKey = record.APIKey != ""
	}
	record.Source = "database"
	return record, nil
}

func (store *EmbeddingSettingsStore) SaveEmbeddingSettings(ctx context.Context, record embedding.SettingsRecord) (embedding.SettingsRecord, error) {
	credsJSON := json.RawMessage(`{}`)
	if strings.TrimSpace(record.APIKey) != "" {
		if store.cipher == nil {
			return embedding.SettingsRecord{}, &embedding.ValidationError{
				Field:   "api_key",
				Message: "保存 API Key 需要先在 .env 中配置 PULSE_MASTER_KEY（32 字节 Base64，可用 openssl rand -base64 32 生成）后重启后端",
			}
		}
		raw, err := json.Marshal(embeddingCredentialsBlob{APIKey: strings.TrimSpace(record.APIKey)})
		if err != nil {
			return embedding.SettingsRecord{}, fmt.Errorf("encode embedding settings credentials: %w", err)
		}
		protected, err := store.cipher.Protect(raw)
		if err != nil {
			return embedding.SettingsRecord{}, fmt.Errorf("protect embedding settings credentials: %w", err)
		}
		credsJSON = protected
	}

	var saved embedding.SettingsRecord
	err := store.pool.QueryRow(ctx, `
		INSERT INTO embedding_settings (id, provider, base_url, model, credentials, updated_at)
		VALUES (1, $1, $2, $3, $4, now())
		ON CONFLICT (id) DO UPDATE SET
			provider = EXCLUDED.provider,
			base_url = EXCLUDED.base_url,
			model = EXCLUDED.model,
			credentials = EXCLUDED.credentials,
			updated_at = now()
		RETURNING provider, base_url, model, updated_at
	`, record.Provider, record.BaseURL, record.Model, credsJSON).Scan(
		&saved.Provider,
		&saved.BaseURL,
		&saved.Model,
		&saved.UpdatedAt,
	)
	if err != nil {
		return embedding.SettingsRecord{}, fmt.Errorf("save embedding settings: %w", err)
	}
	saved.APIKey = strings.TrimSpace(record.APIKey)
	saved.HasAPIKey = saved.APIKey != ""
	saved.Source = "database"
	return saved, nil
}
