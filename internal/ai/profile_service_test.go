package ai

import (
	"context"
	"testing"
)

type memoryProfileStore struct {
	items        map[string]SummaryProfile
	resetSources []string
}

func (m *memoryProfileStore) ListAIProfiles(_ context.Context) ([]SummaryProfile, error) {
	out := make([]SummaryProfile, 0, len(m.items))
	for _, item := range m.items {
		out = append(out, item)
	}
	return out, nil
}

func (m *memoryProfileStore) GetAIProfile(_ context.Context, id string) (SummaryProfile, error) {
	item, ok := m.items[id]
	if !ok {
		return SummaryProfile{}, ErrNotFound
	}
	return item, nil
}

func (m *memoryProfileStore) UpsertAIProfile(_ context.Context, profile SummaryProfile) (SummaryProfile, error) {
	if m.items == nil {
		m.items = make(map[string]SummaryProfile)
	}
	m.items[profile.ID] = profile
	return profile, nil
}

func (m *memoryProfileStore) DeleteAIProfile(_ context.Context, id string, resetSources bool) error {
	delete(m.items, id)
	if resetSources {
		m.resetSources = append(m.resetSources, id)
	}
	return nil
}

func TestProfileServiceCRUDAndBuiltinOverride(t *testing.T) {
	store := &memoryProfileStore{}
	service := NewProfileService(store)

	// Create a custom profile ("paper").
	saved, err := service.SaveProfile(context.Background(), "paper", SummaryProfileInput{
		Name:        "论文速读",
		Description: "用于 arXiv 论文",
		Sampling:    SamplingHeadMiddleTail,
		MaxChars:    24000,
		Blocks: []SummaryBlockSpec{
			{ID: "problem", Title: "研究问题", Description: "核心问题", Required: true},
			{ID: "method", Title: "方法创新", Description: "关键方法", Required: true, Primary: true},
		},
		WritingRules: "保留基线对比。",
	})
	if err != nil {
		t.Fatalf("SaveProfile(paper) error = %v", err)
	}
	if saved.IsBuiltin || saved.ID != "paper" {
		t.Fatalf("unexpected saved custom profile: %#v", saved)
	}

	// Override built-in tech-news.
	override, err := service.SaveProfile(context.Background(), ProfileTechNews, SummaryProfileInput{
		Name:     "我的科技快讯",
		Sampling: SamplingPrefix,
		MaxChars: 6000,
		Blocks: []SummaryBlockSpec{
			{ID: "facts", Title: "核心事实", Description: "三句话说清", Required: true, Primary: true},
		},
	})
	if err != nil {
		t.Fatalf("SaveProfile(tech-news) error = %v", err)
	}
	if !override.IsBuiltin || !override.Customized {
		t.Fatalf("expected built-in customized flags, got %#v", override)
	}

	list, err := service.ListProfiles(context.Background())
	if err != nil {
		t.Fatalf("ListProfiles() error = %v", err)
	}
	if len(list) != 5 {
		t.Fatalf("ListProfiles() len = %d, want 5", len(list))
	}

	// Resetting built-in override should NOT reset sources.
	if err := service.DeleteProfile(context.Background(), ProfileTechNews); err != nil {
		t.Fatalf("DeleteProfile(tech-news) error = %v", err)
	}
	if len(store.resetSources) != 0 {
		t.Fatalf("expected built-in reset not to reset sources, got %v", store.resetSources)
	}

	// Deleting custom profile resets referencing sources.
	if err := service.DeleteProfile(context.Background(), "paper"); err != nil {
		t.Fatalf("DeleteProfile(paper) error = %v", err)
	}
	if len(store.resetSources) != 1 || store.resetSources[0] != "paper" {
		t.Fatalf("expected custom delete to reset sources for paper, got %v", store.resetSources)
	}
}
