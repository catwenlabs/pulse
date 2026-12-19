package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/catwenlabs/pulse/internal/document"
	"github.com/catwenlabs/pulse/internal/security"
)

// OPDSSettingsStore persists the optional OPDS catalog configuration with
// encrypted credentials when a password is set.
type OPDSSettingsStore struct {
	pool   *pgxpool.Pool
	cipher *security.CredentialCipher
}

func NewOPDSSettingsStore(pool *pgxpool.Pool, ciphers ...*security.CredentialCipher) *OPDSSettingsStore {
	store := &OPDSSettingsStore{pool: pool}
	if len(ciphers) > 0 {
		store.cipher = ciphers[0]
	}
	return store
}

type opdsCredentialsBlob struct {
	Password string `json:"password,omitempty"`
}

func (store *OPDSSettingsStore) MasterKeyConfigured() bool {
	return store.cipher != nil
}

func (store *OPDSSettingsStore) Get(ctx context.Context) (document.OPDSSettingsRecord, error) {
	var record document.OPDSSettingsRecord
	var rawCredentials json.RawMessage
	err := store.pool.QueryRow(ctx, `
		SELECT base_url, username, credentials, updated_at
		FROM opds_settings
		WHERE id = 1
	`).Scan(&record.BaseURL, &record.Username, &rawCredentials, &record.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return document.OPDSSettingsRecord{}, nil
	}
	if err != nil {
		return document.OPDSSettingsRecord{}, fmt.Errorf("get OPDS settings: %w", err)
	}
	if len(rawCredentials) > 0 && string(rawCredentials) != "{}" {
		if store.cipher == nil {
			return document.OPDSSettingsRecord{}, fmt.Errorf("decrypt OPDS settings credentials: PULSE_MASTER_KEY is not configured")
		}
		revealed, revealErr := store.cipher.Reveal(rawCredentials)
		if revealErr != nil {
			return document.OPDSSettingsRecord{}, fmt.Errorf("decrypt OPDS settings credentials: %w", revealErr)
		}
		var blob opdsCredentialsBlob
		if err := json.Unmarshal(revealed, &blob); err != nil {
			return document.OPDSSettingsRecord{}, fmt.Errorf("decode OPDS settings credentials: %w", err)
		}
		record.Password = blob.Password
		record.HasPassword = record.Password != ""
	}
	return record, nil
}

func (store *OPDSSettingsStore) Save(ctx context.Context, input document.OPDSSettingsInput) (document.OPDSSettingsRecord, error) {
	if err := input.Validate(); err != nil {
		return document.OPDSSettingsRecord{}, err
	}

	existing, err := store.Get(ctx)
	if err != nil {
		return document.OPDSSettingsRecord{}, err
	}

	baseURL := strings.TrimSpace(input.BaseURL)
	username := strings.TrimSpace(input.Username)
	password := existing.Password
	if baseURL == "" || input.ClearPassword {
		username = ""
		if baseURL != "" {
			username = strings.TrimSpace(input.Username)
		}
		password = ""
	} else if input.Password != "" {
		password = input.Password
	}

	credsJSON := json.RawMessage(`{}`)
	if password != "" {
		if store.cipher == nil {
			return document.OPDSSettingsRecord{}, &document.ValidationError{
				Field:   "password",
				Message: "保存 OPDS 密码需要先在 .env 中配置 PULSE_MASTER_KEY（32 字节 Base64）后重启后端",
			}
		}
		raw, marshalErr := json.Marshal(opdsCredentialsBlob{Password: password})
		if marshalErr != nil {
			return document.OPDSSettingsRecord{}, fmt.Errorf("encode OPDS credentials: %w", marshalErr)
		}
		protected, protectErr := store.cipher.Protect(raw)
		if protectErr != nil {
			return document.OPDSSettingsRecord{}, fmt.Errorf("protect OPDS credentials: %w", protectErr)
		}
		credsJSON = protected
	}

	var saved document.OPDSSettingsRecord
	err = store.pool.QueryRow(ctx, `
		INSERT INTO opds_settings (id, base_url, username, credentials, updated_at)
		VALUES (1, $1, $2, $3, now())
		ON CONFLICT (id) DO UPDATE SET
			base_url = EXCLUDED.base_url,
			username = EXCLUDED.username,
			credentials = EXCLUDED.credentials,
			updated_at = now()
		RETURNING base_url, username, updated_at
	`, baseURL, username, credsJSON).Scan(&saved.BaseURL, &saved.Username, &saved.UpdatedAt)
	if err != nil {
		return document.OPDSSettingsRecord{}, fmt.Errorf("save OPDS settings: %w", err)
	}
	saved.Password = password
	saved.HasPassword = password != ""
	return saved, nil
}
