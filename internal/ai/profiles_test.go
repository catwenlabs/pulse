package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
)

func TestSelectPromptContentHeadMiddleTail(t *testing.T) {
	body := strings.Repeat("A", 200) + strings.Repeat("B", 200) + strings.Repeat("C", 200)
	got := SelectPromptContent(body, 260, SamplingHeadMiddleTail)
	if !strings.Contains(got, "[开头节选]") || !strings.Contains(got, "[中段节选]") || !strings.Contains(got, "[结尾节选]") {
		t.Fatalf("expected head-middle-tail markers, got %q", got)
	}
	if !strings.Contains(got, "AAA") || !strings.Contains(got, "BBB") || !strings.Contains(got, "CCC") {
		t.Fatalf("expected opening, middle, and closing content preserved, got %q", got)
	}
}

func TestProfileStorySummaryBlocksAndOptionalOmission(t *testing.T) {
	snapshot := StorySnapshot{
		StoryID: "story-1",
		Title:   "Go 1.25 发布",
		Profile: ProfileRelease,
		Entries: []StoryEntrySnapshot{
			{Label: "E1", EntryID: "e1", SourceTitle: "Go Blog", Title: "Go 1.25", Content: "Go 1.25 brings faster GC."},
		},
	}
	req := storySummaryRequest(snapshot)
	if !strings.Contains(req.Messages[1].Content, "版本变更") || !strings.Contains(req.Messages[1].Content, "breaking_changes") {
		t.Fatalf("expected release profile instructions in prompt")
	}

	raw := `{"blocks":[{"id":"highlights","title":"核心更新","content":"Go 1.25 优化了 GC 延迟。"}],"source_notes":[]}`
	parsed, err := parseStorySummary(raw, snapshot)
	if err != nil {
		t.Fatalf("parseStorySummary() error = %v", err)
	}
	if parsed.Profile != ProfileRelease {
		t.Fatalf("Profile = %q, want %q", parsed.Profile, ProfileRelease)
	}
	if len(parsed.Blocks) != 1 || parsed.Blocks[0].ID != "highlights" || !parsed.Blocks[0].Primary {
		t.Fatalf("Blocks = %#v, want single primary highlights block", parsed.Blocks)
	}
	if parsed.Overview != "Go 1.25 优化了 GC 延迟。" {
		t.Fatalf("Overview = %q, want primary block content", parsed.Overview)
	}
}

type scriptedProvider struct {
	responses []string
	calls     atomic.Int32
}

func (p *scriptedProvider) Metadata() ProviderMetadata {
	return ProviderMetadata{Name: "openai-compatible", Model: "test-model"}
}

func (p *scriptedProvider) Generate(_ context.Context, _ GenerateRequest) (GenerateResponse, error) {
	idx := int(p.calls.Add(1)) - 1
	if idx >= len(p.responses) {
		return GenerateResponse{}, fmt.Errorf("unexpected extra call %d", idx)
	}
	return GenerateResponse{Content: p.responses[idx], Model: "test-model"}, nil
}

func TestGenerateWithRepairRecoversFromInvalidJSON(t *testing.T) {
	provider := &scriptedProvider{
		responses: []string{
			`{"overview":""}`,
			`{"overview":"修复后的摘要","key_points":["要点一"],"source_notes":[]}`,
		},
	}
	snapshot := StorySnapshot{
		StoryID: "story-1",
		Title:   "测试",
		Profile: ProfileGeneral,
		Entries: []StoryEntrySnapshot{{Label: "E1", EntryID: "e1", Title: "测试"}},
	}
	got, err := generateWithRepair(context.Background(), provider, storySummaryRequest(snapshot), func(content string) (GeneratedStorySummary, error) {
		return parseStorySummary(content, snapshot)
	})
	if err != nil {
		t.Fatalf("generateWithRepair() error = %v", err)
	}
	if got.Overview != "修复后的摘要" || provider.calls.Load() != 2 {
		t.Fatalf("got = %#v, calls = %d", got, provider.calls.Load())
	}
}

func TestRunMapReduceDigestCondensesLargeBacklog(t *testing.T) {
	items := make([]DigestStorySnapshot, 0, 150)
	for i := 0; i < 150; i++ {
		profile := ProfileTechNews
		if i%2 == 0 {
			profile = ProfileTechBlog
		}
		items = append(items, DigestStorySnapshot{
			Label:       fmt.Sprintf("S%d", i+1),
			StoryID:     fmt.Sprintf("story-%d", i+1),
			SourceID:    fmt.Sprintf("src-%d", i%5),
			Profile:     profile,
			Title:       fmt.Sprintf("Item %d", i+1),
			SourceTitle: "Source",
			EntryCount:  1,
			SourceCount: 1 + (i % 3),
		})
	}

	var calls atomic.Int32
	provider := funcProvider(func(_ context.Context, req GenerateRequest) (GenerateResponse, error) {
		calls.Add(1)
		user := req.Messages[len(req.Messages)-1].Content
		if strings.Contains(user, "待筛选 Story") {
			// Map batch: pick first two labels mentioned in the prompt.
			var picks []map[string]any
			for _, line := range strings.Split(user, "\n") {
				if strings.HasPrefix(line, "[S") {
					end := strings.IndexByte(line, ']')
					if end > 1 {
						picks = append(picks, map[string]any{
							"label":  line[1:end],
							"score":  8.5,
							"reason": "重要进展",
						})
						if len(picks) == 2 {
							break
						}
					}
				}
			}
			body, _ := json.Marshal(map[string]any{"picks": picks})
			return GenerateResponse{Content: string(body), Model: "test"}, nil
		}
		// Reduce pass: pick S1 and S81.
		return GenerateResponse{
			Content: `{"overview":"从 150 条中浓缩出核心重点","themes":[{"title":"核心主题","summary":"重点汇总","story_labels":["S1","S81"]}],"priorities":[{"rank":1,"title":"重点一","reason":"多源关注","story_labels":["S1"]},{"rank":2,"title":"重点二","reason":"工程深度","story_labels":["S81"]}],"omitted_labels":[]}`,
			Model:   "test",
		}, nil
	})

	result, err := runMapReduceDigest(context.Background(), provider, items, 4096)
	if err != nil {
		t.Fatalf("runMapReduceDigest() error = %v", err)
	}
	// 150 items with batch size 80 => 2 map calls + 1 reduce call = 3 calls.
	if calls.Load() != 3 {
		t.Fatalf("provider calls = %d, want 3", calls.Load())
	}
	if len(result.Priorities) != 2 {
		t.Fatalf("priorities count = %d, want 2", len(result.Priorities))
	}
}

type funcProvider func(context.Context, GenerateRequest) (GenerateResponse, error)

func (f funcProvider) Metadata() ProviderMetadata {
	return ProviderMetadata{Name: "openai-compatible", Model: "test"}
}

func (f funcProvider) Generate(ctx context.Context, req GenerateRequest) (GenerateResponse, error) {
	return f(ctx, req)
}
