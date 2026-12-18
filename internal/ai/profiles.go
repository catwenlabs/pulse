package ai

import (
	"fmt"
	"strings"
	"time"
)

const (
	ProfileGeneral  = "general"
	ProfileTechNews = "tech-news"
	ProfileTechBlog = "tech-blog"
	ProfileRelease  = "release"

	SamplingPrefix         = "prefix"
	SamplingHeadMiddleTail = "head-middle-tail"
)

// SummaryBlockSpec defines one structured section produced by a SummaryProfile.
type SummaryBlockSpec struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Required    bool   `json:"required"`
	Primary     bool   `json:"primary,omitempty"`
}

// SummaryProfile defines how a category of content is sampled, triaged, and
// summarized into structured blocks.
type SummaryProfile struct {
	ID             string             `json:"id"`
	Name           string             `json:"name"`
	Description    string             `json:"description"`
	Sampling       string             `json:"sampling"`
	MaxChars       int                `json:"max_chars"`
	Blocks         []SummaryBlockSpec `json:"blocks"`
	WritingRules   string             `json:"writing_rules"`
	TriageGuidance string             `json:"triage_guidance"`
	IsBuiltin      bool               `json:"is_builtin"`
	Customized     bool               `json:"customized,omitempty"`
	UpdatedAt      *time.Time         `json:"updated_at,omitempty"`
}

var builtinProfiles = []SummaryProfile{
	{
		ID:          ProfileGeneral,
		Name:        "通用摘要",
		Description: "适用于一般文章与综合资讯，输出概览与重点提要。",
		Sampling:    SamplingHeadMiddleTail,
		MaxChars:    12000,
		Blocks: []SummaryBlockSpec{
			{
				ID:          "overview",
				Title:       "AI 速览",
				Description: "用 2-4 句完整中文概括核心内容，保留关键主体、数字、时间或结论。",
				Required:    true,
				Primary:     true,
			},
			{
				ID:          "key_points",
				Title:       "重点提要",
				Description: "提炼 3-5 条互不重复的关键信息或论据；材料很短时可精简。",
				Required:    false,
			},
		},
		WritingRules:   "准确、克制，不编造材料中没有的事实；不要使用空洞套话。",
		TriageGuidance: "关注信息密度高、有实质新进展或实用价值的内容；过滤纯标题党、重复搬运和空泛水文。",
	},
	{
		ID:          ProfileTechNews,
		Name:        "科技快讯",
		Description: "适用于行业新闻、产品发布与动态，聚焦事实变化、前情背景与实质影响。",
		Sampling:    SamplingPrefix,
		MaxChars:    8000,
		Blocks: []SummaryBlockSpec{
			{
				ID:          "summary",
				Title:       "事实摘要",
				Description: "用 2-4 句写清实际发生了什么变化、面向谁、包含关键名称/版本号/数字/可用范围或限制；明确区分“厂商宣称/计划”与“已上线/已实测结果”。",
				Required:    true,
				Primary:     true,
			},
			{
				ID:          "background",
				Title:       "前情背景",
				Description: "用 1-3 句说明理解该新闻所需的前提概念或先前进展；不要重复主摘要，也不要写公司百科简介。",
				Required:    false,
			},
			{
				ID:          "impact",
				Title:       "具体影响",
				Description: "仅在有实质证据时说明对用户、开发者或生态的具体影响或兼容性变化；若只是泛泛预测行业趋势则直接省略。",
				Required:    false,
			},
			{
				ID:          "community",
				Title:       "社区反馈",
				Description: "仅在来源材料包含实质讨论、争议或实测反馈时用 1-2 句概括；没有则省略。",
				Required:    false,
			},
		},
		WritingRules:   "每块使用完整句子、内容紧凑互不重复；严禁使用“标志着重要里程碑”“将重塑行业”等套话；证据不足的可选区块直接省略，不要写“原文未提及”。",
		TriageGuidance: "优先重大发布、范式变化、关键研究结果、重大安全/定价/政策变更；淘汰纯公关稿、无新意的常规更新和营销软文。",
	},
	{
		ID:          ProfileTechBlog,
		Name:        "深度技术文",
		Description: "适用于工程博客与技术长文，提炼问题背景、核心方案与权衡、核心结论。",
		Sampling:    SamplingHeadMiddleTail,
		MaxChars:    20000,
		Blocks: []SummaryBlockSpec{
			{
				ID:          "background",
				Title:       "问题与背景",
				Description: "用 1-2 句说明作者面对的真实瓶颈、约束条件以及为什么现有方案不够用。",
				Required:    true,
			},
			{
				ID:          "solution",
				Title:       "核心方案与权衡",
				Description: "用连贯的技术叙述还原作者的核心洞见与关键机制，保留具体实现细节、对比基线、实测数据、代价、局限性与未解问题。",
				Required:    true,
				Primary:     true,
			},
			{
				ID:          "takeaway",
				Title:       "核心结论",
				Description: "用 1-2 句提炼作者的核心论点、适用边界或可迁移的工程启示，帮助读者判断是否值得精读原文。",
				Required:    true,
			},
		},
		WritingRules:   "三块合起来像资深工程师口述一篇连贯短评（约 300-500 字），不要写成机械的段落提纲；把观点归因给作者，不把个人经验写成绝对真理；材料短时主动精简，不注水。",
		TriageGuidance: "优先有实战数据、架构权衡、根因分析、源码级洞见的工程文章；过滤浅层入门教程和纯概念复述。",
	},
	{
		ID:          ProfileRelease,
		Name:        "版本变更",
		Description: "适用于开源发版与更新日志，突出核心更新、破坏性变更与升级建议。",
		Sampling:    SamplingPrefix,
		MaxChars:    12000,
		Blocks: []SummaryBlockSpec{
			{
				ID:          "highlights",
				Title:       "核心更新",
				Description: "用 2-4 句列出该版本最重要的新特性、性能改进或安全修复，保留准确版本号和关键指标。",
				Required:    true,
				Primary:     true,
			},
			{
				ID:          "breaking_changes",
				Title:       "破坏性变更",
				Description: "仅在存在不兼容变更、废弃接口、最低依赖要求提升或行为变化时说明；若无则省略。",
				Required:    false,
			},
			{
				ID:          "upgrade_notes",
				Title:       "升级建议",
				Description: "仅在材料支持时说明哪些用户应尽快升级、有哪些迁移注意点或已知限制；若无明确依据则省略。",
				Required:    false,
			},
		},
		WritingRules:   "准确保留版本号、配置项和 API 名称；不要把琐碎依赖升级或无关紧要的文档修复写进核心更新；无破坏性变更时直接省略对应区块。",
		TriageGuidance: "优先主版本/次版本更新、重要安全修复和破坏性变更；过滤日常 patch 和自动依赖更新。",
	},
}

// BuiltinProfiles returns a copy of the built-in SummaryProfile catalog.
func BuiltinProfiles() []SummaryProfile {
	out := make([]SummaryProfile, len(builtinProfiles))
	for i, profile := range builtinProfiles {
		copied := profile
		copied.IsBuiltin = true
		copied.Blocks = append([]SummaryBlockSpec(nil), profile.Blocks...)
		out[i] = copied
	}
	return out
}

// IsBuiltinProfileID reports whether id is one of the built-in profiles.
func IsBuiltinProfileID(id string) bool {
	normalized := strings.ToLower(strings.TrimSpace(id))
	for _, profile := range builtinProfiles {
		if profile.ID == normalized {
			return true
		}
	}
	return false
}

// ResolveProfile normalizes a profile ID (empty defaults to "general") and
// returns the matching built-in SummaryProfile.
func ResolveProfile(raw string) (SummaryProfile, error) {
	id := strings.ToLower(strings.TrimSpace(raw))
	if id == "" {
		id = ProfileGeneral
	}
	for _, profile := range builtinProfiles {
		if profile.ID == id {
			copied := profile
			copied.IsBuiltin = true
			copied.Blocks = append([]SummaryBlockSpec(nil), profile.Blocks...)
			return copied, nil
		}
	}
	return SummaryProfile{}, &ScopeValidationError{
		Field:   "profile",
		Message: fmt.Sprintf("unsupported summary profile %q", raw),
	}
}

// SelectPromptContent bounds long text according to the profile's sampling
// strategy. "head-middle-tail" preserves the opening (40%), middle (30%), and
// closing (30%) so benchmarks and conclusions at the end of long technical
// articles are not lost.
func SelectPromptContent(text string, maxChars int, sampling string) string {
	trimmed := strings.TrimSpace(text)
	if maxChars <= 0 || trimmed == "" {
		return trimmed
	}
	runes := []rune(trimmed)
	if len(runes) <= maxChars {
		return trimmed
	}
	if sampling != SamplingHeadMiddleTail || maxChars < 200 {
		return strings.TrimSpace(string(runes[:maxChars])) + "…"
	}

	const (
		openMarker  = "[开头节选]\n"
		midMarker   = "\n\n[中段节选]\n"
		closeMarker = "\n\n[结尾节选]\n"
	)
	markerRunes := len([]rune(openMarker)) + len([]rune(midMarker)) + len([]rune(closeMarker))
	available := maxChars - markerRunes
	if available < 90 {
		return strings.TrimSpace(string(runes[:maxChars])) + "…"
	}
	openSize := int(float64(available) * 0.4)
	midSize := int(float64(available) * 0.3)
	closeSize := available - openSize - midSize

	midpoint := len(runes) / 2
	midStart := midpoint - midSize/2
	if midStart < openSize {
		midStart = openSize
	}
	midEnd := midStart + midSize
	if midEnd > len(runes)-closeSize {
		midEnd = len(runes) - closeSize
		midStart = midEnd - midSize
		if midStart < openSize {
			midStart = openSize
		}
	}

	opening := strings.TrimRight(string(runes[:openSize]), " \t\r\n")
	middle := strings.TrimSpace(string(runes[midStart:midEnd]))
	closing := strings.TrimLeft(string(runes[len(runes)-closeSize:]), " \t\r\n")
	return openMarker + opening + midMarker + middle + closeMarker + closing
}
