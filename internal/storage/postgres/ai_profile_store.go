package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/catwenlabs/pulse/internal/ai"
)

type AIProfileStore struct {
	pool *pgxpool.Pool
}

func NewAIProfileStore(pool *pgxpool.Pool) *AIProfileStore {
	return &AIProfileStore{pool: pool}
}

func (store *AIProfileStore) ListAIProfiles(ctx context.Context) ([]ai.SummaryProfile, error) {
	rows, err := store.pool.Query(ctx, `
		SELECT id, name, description, sampling, max_chars, blocks, writing_rules, triage_guidance, updated_at
		FROM ai_summary_profiles
		ORDER BY id ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("list AI summary profiles: %w", err)
	}
	defer rows.Close()
	var items []ai.SummaryProfile
	for rows.Next() {
		var item ai.SummaryProfile
		var blocksJSON []byte
		if err := rows.Scan(
			&item.ID, &item.Name, &item.Description, &item.Sampling, &item.MaxChars,
			&blocksJSON, &item.WritingRules, &item.TriageGuidance, &item.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan AI summary profile: %w", err)
		}
		if err := json.Unmarshal(blocksJSON, &item.Blocks); err != nil {
			return nil, fmt.Errorf("decode AI summary profile %s blocks: %w", item.ID, err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read AI summary profiles: %w", err)
	}
	return items, nil
}

func (store *AIProfileStore) GetAIProfile(ctx context.Context, id string) (ai.SummaryProfile, error) {
	var item ai.SummaryProfile
	var blocksJSON []byte
	err := store.pool.QueryRow(ctx, `
		SELECT id, name, description, sampling, max_chars, blocks, writing_rules, triage_guidance, updated_at
		FROM ai_summary_profiles
		WHERE id = $1
	`, id).Scan(
		&item.ID, &item.Name, &item.Description, &item.Sampling, &item.MaxChars,
		&blocksJSON, &item.WritingRules, &item.TriageGuidance, &item.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return ai.SummaryProfile{}, ai.ErrNotFound
	}
	if err != nil {
		return ai.SummaryProfile{}, fmt.Errorf("get AI summary profile %s: %w", id, err)
	}
	if err := json.Unmarshal(blocksJSON, &item.Blocks); err != nil {
		return ai.SummaryProfile{}, fmt.Errorf("decode AI summary profile %s blocks: %w", id, err)
	}
	return item, nil
}

func (store *AIProfileStore) UpsertAIProfile(ctx context.Context, profile ai.SummaryProfile) (ai.SummaryProfile, error) {
	blocksJSON, err := json.Marshal(profile.Blocks)
	if err != nil {
		return ai.SummaryProfile{}, fmt.Errorf("encode AI summary profile blocks: %w", err)
	}
	var saved ai.SummaryProfile
	var savedBlocks []byte
	err = store.pool.QueryRow(ctx, `
		INSERT INTO ai_summary_profiles (
			id, name, description, sampling, max_chars, blocks, writing_rules, triage_guidance, updated_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			description = EXCLUDED.description,
			sampling = EXCLUDED.sampling,
			max_chars = EXCLUDED.max_chars,
			blocks = EXCLUDED.blocks,
			writing_rules = EXCLUDED.writing_rules,
			triage_guidance = EXCLUDED.triage_guidance,
			updated_at = now()
		RETURNING id, name, description, sampling, max_chars, blocks, writing_rules, triage_guidance, updated_at
	`, profile.ID, profile.Name, profile.Description, profile.Sampling, profile.MaxChars,
		blocksJSON, profile.WritingRules, profile.TriageGuidance).Scan(
		&saved.ID, &saved.Name, &saved.Description, &saved.Sampling, &saved.MaxChars,
		&savedBlocks, &saved.WritingRules, &saved.TriageGuidance, &saved.UpdatedAt,
	)
	if err != nil {
		return ai.SummaryProfile{}, fmt.Errorf("save AI summary profile %s: %w", profile.ID, err)
	}
	if err := json.Unmarshal(savedBlocks, &saved.Blocks); err != nil {
		return ai.SummaryProfile{}, fmt.Errorf("decode saved AI summary profile blocks: %w", err)
	}
	return saved, nil
}

func (store *AIProfileStore) DeleteAIProfile(ctx context.Context, id string, resetSources bool) error {
	tx, err := store.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin delete AI summary profile: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if resetSources {
		if _, err := tx.Exec(ctx, `
			UPDATE sources SET summary_profile = 'general', updated_at = now()
			WHERE summary_profile = $1
		`, id); err != nil {
			return fmt.Errorf("reset sources using profile %s: %w", id, err)
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM ai_summary_profiles WHERE id = $1`, id); err != nil {
		return fmt.Errorf("delete AI summary profile %s: %w", id, err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit delete AI summary profile: %w", err)
	}
	return nil
}
