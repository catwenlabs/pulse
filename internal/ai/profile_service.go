package ai

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
)

// SummaryProfileInput is the write payload for PUT /api/v1/ai/profiles/{id}.
type SummaryProfileInput struct {
	Name           string             `json:"name"`
	Description    string             `json:"description"`
	Sampling       string             `json:"sampling"`
	MaxChars       int                `json:"max_chars"`
	Blocks         []SummaryBlockSpec `json:"blocks"`
	WritingRules   string             `json:"writing_rules"`
	TriageGuidance string             `json:"triage_guidance"`
}

// ProfileStore persists customized and user-created SummaryProfiles.
type ProfileStore interface {
	ListAIProfiles(ctx context.Context) ([]SummaryProfile, error)
	GetAIProfile(ctx context.Context, id string) (SummaryProfile, error)
	UpsertAIProfile(ctx context.Context, profile SummaryProfile) (SummaryProfile, error)
	DeleteAIProfile(ctx context.Context, id string, resetSources bool) error
}

// ProfileManager is the HTTP and runtime contract for managing SummaryProfiles.
type ProfileManager interface {
	ListProfiles(ctx context.Context) ([]SummaryProfile, error)
	ResolveProfile(ctx context.Context, id string) (SummaryProfile, error)
	SaveProfile(ctx context.Context, id string, input SummaryProfileInput) (SummaryProfile, error)
	DeleteProfile(ctx context.Context, id string) error
}

// ProfileService merges built-in profiles with PostgreSQL overrides and custom
// user-created profiles.
type ProfileService struct {
	store ProfileStore
}

func NewProfileService(store ProfileStore) *ProfileService {
	return &ProfileService{store: store}
}

func (service *ProfileService) ListProfiles(ctx context.Context) ([]SummaryProfile, error) {
	builtins := BuiltinProfiles()
	if service == nil || service.store == nil {
		return builtins, nil
	}
	stored, err := service.store.ListAIProfiles(ctx)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]SummaryProfile, len(stored))
	for _, item := range stored {
		byID[item.ID] = item
	}

	result := make([]SummaryProfile, 0, len(builtins)+len(stored))
	builtinSet := make(map[string]struct{}, len(builtins))
	for _, b := range builtins {
		builtinSet[b.ID] = struct{}{}
		if override, ok := byID[b.ID]; ok {
			override.IsBuiltin = true
			override.Customized = true
			result = append(result, override)
		} else {
			result = append(result, b)
		}
	}

	var custom []SummaryProfile
	for _, item := range stored {
		if _, ok := builtinSet[item.ID]; ok {
			continue
		}
		item.IsBuiltin = false
		item.Customized = false
		custom = append(custom, item)
	}
	sort.Slice(custom, func(i, j int) bool {
		return custom[i].ID < custom[j].ID
	})
	return append(result, custom...), nil
}

func (service *ProfileService) ResolveProfile(ctx context.Context, raw string) (SummaryProfile, error) {
	id := strings.ToLower(strings.TrimSpace(raw))
	if id == "" {
		id = ProfileGeneral
	}
	if service != nil && service.store != nil {
		stored, err := service.store.GetAIProfile(ctx, id)
		if err == nil {
			stored.IsBuiltin = IsBuiltinProfileID(id)
			stored.Customized = stored.IsBuiltin
			return stored, nil
		}
		if !errors.Is(err, ErrNotFound) {
			return SummaryProfile{}, err
		}
	}
	return ResolveProfile(id)
}

func (service *ProfileService) SaveProfile(ctx context.Context, rawID string, input SummaryProfileInput) (SummaryProfile, error) {
	if service == nil || service.store == nil {
		return SummaryProfile{}, ErrUnavailable
	}
	validated, err := validateSummaryProfileInput(rawID, input)
	if err != nil {
		return SummaryProfile{}, err
	}
	saved, err := service.store.UpsertAIProfile(ctx, validated)
	if err != nil {
		return SummaryProfile{}, err
	}
	saved.IsBuiltin = IsBuiltinProfileID(saved.ID)
	saved.Customized = saved.IsBuiltin
	return saved, nil
}

func (service *ProfileService) DeleteProfile(ctx context.Context, rawID string) error {
	if service == nil || service.store == nil {
		return ErrUnavailable
	}
	id, err := validateProfileSlug(rawID)
	if err != nil {
		return err
	}
	// Built-in profiles only delete their DB override (reverting to default) and
	// keep sources pointing to them intact. Custom profiles reset sources back
	// to "general".
	resetSources := !IsBuiltinProfileID(id)
	return service.store.DeleteAIProfile(ctx, id, resetSources)
}

func validateProfileSlug(raw string) (string, error) {
	id := strings.ToLower(strings.TrimSpace(raw))
	if id == "" {
		return "", &ScopeValidationError{Field: "id", Message: "模板 ID 不能为空"}
	}
	if len(id) > 48 {
		return "", &ScopeValidationError{Field: "id", Message: "模板 ID 不能超过 48 个字符"}
	}
	for i, r := range id {
		isAlphaNum := (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9')
		isSep := r == '-' || r == '_'
		if i == 0 && !isAlphaNum {
			return "", &ScopeValidationError{Field: "id", Message: "模板 ID 必须以小写字母或数字开头"}
		}
		if !isAlphaNum && !isSep {
			return "", &ScopeValidationError{Field: "id", Message: "模板 ID 只能包含小写字母、数字、连字符和下划线"}
		}
	}
	return id, nil
}

func validateSummaryProfileInput(rawID string, input SummaryProfileInput) (SummaryProfile, error) {
	id, err := validateProfileSlug(rawID)
	if err != nil {
		return SummaryProfile{}, err
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return SummaryProfile{}, &ScopeValidationError{Field: "name", Message: "模板名称不能为空"}
	}
	if len([]rune(name)) > 40 {
		return SummaryProfile{}, &ScopeValidationError{Field: "name", Message: "模板名称不能超过 40 个字符"}
	}
	sampling := strings.TrimSpace(input.Sampling)
	if sampling == "" {
		sampling = SamplingHeadMiddleTail
	}
	if sampling != SamplingPrefix && sampling != SamplingHeadMiddleTail {
		return SummaryProfile{}, &ScopeValidationError{Field: "sampling", Message: fmt.Sprintf("不支持的采样策略 %q", input.Sampling)}
	}
	maxChars := input.MaxChars
	if maxChars == 0 {
		maxChars = 12000
	}
	if maxChars < 1000 || maxChars > 100000 {
		return SummaryProfile{}, &ScopeValidationError{Field: "max_chars", Message: "最大读取字符数必须在 1000 到 100000 之间"}
	}
	if len(input.Blocks) == 0 {
		return SummaryProfile{}, &ScopeValidationError{Field: "blocks", Message: "至少需要配置 1 个输出区块"}
	}
	if len(input.Blocks) > 12 {
		return SummaryProfile{}, &ScopeValidationError{Field: "blocks", Message: "输出区块最多支持 12 个"}
	}
	seen := make(map[string]struct{}, len(input.Blocks))
	blocks := make([]SummaryBlockSpec, 0, len(input.Blocks))
	hasPrimary := false
	for _, block := range input.Blocks {
		blockID, err := validateProfileSlug(block.ID)
		if err != nil {
			return SummaryProfile{}, &ScopeValidationError{Field: "blocks", Message: fmt.Sprintf("区块 ID %q 格式无效（仅支持小写字母、数字、连字符和下划线）", block.ID)}
		}
		if _, dup := seen[blockID]; dup {
			return SummaryProfile{}, &ScopeValidationError{Field: "blocks", Message: fmt.Sprintf("区块 ID %q 重复", blockID)}
		}
		seen[blockID] = struct{}{}
		title := strings.TrimSpace(block.Title)
		if title == "" {
			return SummaryProfile{}, &ScopeValidationError{Field: "blocks", Message: fmt.Sprintf("区块 %q 缺少标题", blockID)}
		}
		desc := strings.TrimSpace(block.Description)
		if desc == "" {
			return SummaryProfile{}, &ScopeValidationError{Field: "blocks", Message: fmt.Sprintf("区块 %q 缺少输出说明", title)}
		}
		primary := block.Primary && !hasPrimary
		if primary {
			hasPrimary = true
		}
		blocks = append(blocks, SummaryBlockSpec{
			ID:          blockID,
			Title:       title,
			Description: desc,
			Required:    block.Required,
			Primary:     primary,
		})
	}
	if !hasPrimary {
		blocks[0].Primary = true
	}

	return SummaryProfile{
		ID:             id,
		Name:           name,
		Description:    strings.TrimSpace(input.Description),
		Sampling:       sampling,
		MaxChars:       maxChars,
		Blocks:         blocks,
		WritingRules:   strings.TrimSpace(input.WritingRules),
		TriageGuidance: strings.TrimSpace(input.TriageGuidance),
		IsBuiltin:      IsBuiltinProfileID(id),
	}, nil
}
