package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"slices"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/catwenlabs/pulse/internal/ai"
	"github.com/catwenlabs/pulse/internal/aichat"
	"github.com/catwenlabs/pulse/internal/config"
	"github.com/catwenlabs/pulse/internal/drivers/feed"
	filedriver "github.com/catwenlabs/pulse/internal/drivers/file"
	htmldriver "github.com/catwenlabs/pulse/internal/drivers/html"
	jsonapidriver "github.com/catwenlabs/pulse/internal/drivers/jsonapi"
	"github.com/catwenlabs/pulse/internal/drivers/push"
	"github.com/catwenlabs/pulse/internal/effect"
	"github.com/catwenlabs/pulse/internal/embedding"
	"github.com/catwenlabs/pulse/internal/events"
	"github.com/catwenlabs/pulse/internal/ingestion"
	"github.com/catwenlabs/pulse/internal/platform/httpclient"
	"github.com/catwenlabs/pulse/internal/preview"
	"github.com/catwenlabs/pulse/internal/scheduler"
	"github.com/catwenlabs/pulse/internal/security"
	"github.com/catwenlabs/pulse/internal/source"
	"github.com/catwenlabs/pulse/internal/storage/migrate"
	postgresstore "github.com/catwenlabs/pulse/internal/storage/postgres"
	"github.com/catwenlabs/pulse/internal/story"
	"github.com/catwenlabs/pulse/internal/transport/httpserver"
	"github.com/catwenlabs/pulse/internal/worker"
)

func main() {
	if err := run(); err != nil {
		slog.Error("pulse stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load(os.LookupEnv)
	if err != nil {
		return fmt.Errorf("load configuration: %w", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return runContext(ctx, cfg)
}

func runContext(ctx context.Context, cfg config.Config, ready ...chan<- struct{}) error {
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("open PostgreSQL: %w", err)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		return fmt.Errorf("ping PostgreSQL: %w", err)
	}
	if err := migrate.Run(ctx, pool); err != nil {
		return fmt.Errorf("migrate PostgreSQL: %w", err)
	}
	changeHub := events.NewLibraryChangeHub()

	credentialCipher, err := security.NewCredentialCipher(cfg.MasterKey)
	if err != nil {
		return fmt.Errorf("configure source credential encryption: %w", err)
	}
	sourceStore := postgresstore.NewSourceStore(pool, credentialCipher)
	acquisitionStore := postgresstore.NewAcquisitionStore(pool)
	entryStore := postgresstore.NewEntryStore(pool, changeHub.PublishSource)
	storyStore := postgresstore.NewStoryStore(pool)
	opmlStore := postgresstore.NewOPMLStore(pool)
	organizationStore := postgresstore.NewOrganizationStore(pool)
	ruleStore := postgresstore.NewRuleStore(pool)
	documentStore := postgresstore.NewDocumentStore(pool)
	opdsSettingsStore := postgresstore.NewOPDSSettingsStore(pool, credentialCipher)
	safeHTTPClient := httpclient.New()
	registry, err := ingestion.NewRegistry(
		feed.New(safeHTTPClient),
		jsonapidriver.New(safeHTTPClient),
		htmldriver.New(safeHTTPClient),
		push.New(source.KindWebhook),
		push.NewManual(safeHTTPClient),
		filedriver.New(cfg.ImportRoots),
	)
	if err != nil {
		return fmt.Errorf("create driver registry: %w", err)
	}
	embeddingSettingsStore := postgresstore.NewEmbeddingSettingsStore(pool, credentialCipher)
	embeddingProvider := embedding.NewDynamicProvider(nil)
	embeddingSettingsService := embedding.NewSettingsService(embeddingSettingsStore, embeddingProvider, embedding.SettingsServiceOptions{
		Fallback: embedding.SettingsRecord{
			Provider:  cfg.EmbeddingProvider,
			BaseURL:   cfg.EmbeddingBaseURL,
			Model:     cfg.EmbeddingModel,
			APIKey:    cfg.EmbeddingAPIKey,
			HasAPIKey: cfg.EmbeddingAPIKey != "",
		},
		MasterKeyConfigured: credentialCipher != nil,
	})
	if err := embeddingSettingsService.Sync(ctx); err != nil {
		return fmt.Errorf("configure embedding provider: %w", err)
	}
	storyProcessor := story.NewProcessor(storyStore, embeddingProvider, changeHub.PublishSource)
	aiStore := postgresstore.NewAIStore(pool, postgresstore.AIStoreOptions{
		MaxActiveJobs: cfg.AIMaxActiveJobs,
	})
	aiSettingsStore := postgresstore.NewAISettingsStore(pool, credentialCipher)
	aiProfileStore := postgresstore.NewAIProfileStore(pool)
	aiProfileService := ai.NewProfileService(aiProfileStore)
	aiProvider := ai.NewDynamicProvider(nil)
	aiSettingsService := ai.NewSettingsService(aiSettingsStore, aiProvider, ai.SettingsServiceOptions{
		Fallback: ai.ProviderSettingsRecord{
			Provider:        cfg.AIProvider,
			BaseURL:         cfg.AIBaseURL,
			Model:           cfg.AIModel,
			APIKey:          cfg.AIAPIKey,
			DisableThinking: true,
			HasAPIKey:       cfg.AIAPIKey != "",
		},
		Headers:             cfg.AIHeaders,
		Timeout:             cfg.AITimeout,
		MasterKeyConfigured: credentialCipher != nil,
	})
	if _, err := aiSettingsService.Reload(ctx); err != nil {
		return fmt.Errorf("configure AI Provider: %w", err)
	}
	aiService := ai.NewService(aiStore, aiProvider, ai.ServiceOptions{
		MaxDigestStories: cfg.AIMaxDigestStories,
		Profiles:         aiProfileService,
	})
	chatStore := postgresstore.NewAIChatStore(pool)
	aiChatService := aichat.NewService(chatStore, chatStreamingProvider{provider: aiProvider}, aichat.ServiceOptions{
		MaxConcurrent: cfg.AIChatMaxConcurrent,
		Memory: aichat.MemoryOptions{
			MaxInputTokens:     cfg.AIChatMaxInputTokens,
			ProviderInputLimit: cfg.AIChatProviderInputLimit,
		},
		Publish: func(topic string) {
			changeHub.Publish(events.LibraryChange{SourceID: topic})
		},
	})
	backend := httpserver.NewBackendWithEventsAndAI(
		sourceStore,
		acquisitionStore,
		entryStore,
		opmlStore,
		preview.New(registry),
		organizationStore,
		storyStore,
		storyProcessor,
		changeHub.PublishSource,
		aiService,
		ruleStore,
	)
	backend = httpserver.WithAISettings(backend, aiSettingsService)
	backend = httpserver.WithEmbeddingSettings(backend, embeddingSettingsService)
	backend = httpserver.WithAIProfiles(backend, aiProfileService)
	backend = httpserver.WithAIChat(backend, aiChatService)
	backend = httpserver.WithDocuments(backend, documentStore)
	backend = httpserver.WithOPDS(backend, opdsSettingsStore)

	if slices.Contains(cfg.Roles, config.RoleWorker) {
		go func() {
			if err := storyProcessor.Run(ctx); err != nil {
				slog.Error("Story worker stopped", "error", err)
			}
		}()
		processor := ingestion.NewProcessor(acquisitionStore, sourceStore, entryStore, registry)
		owner, err := os.Hostname()
		if err != nil || owner == "" {
			owner = "pulse-worker"
		}
		runner := worker.New(processor, owner)
		go func() {
			if err := runner.Run(ctx); err != nil {
				slog.Error("worker stopped", "error", err)
			}
		}()
		if aiStore != nil && aiProvider != nil {
			lease := cfg.AITimeout + 3*time.Minute
			if lease < 5*time.Minute {
				lease = 5 * time.Minute
			}
			aiProcessor := ai.NewProcessor(aiStore, aiProvider, ai.ProcessorOptions{
				Lease:           lease,
				MaxDigestTokens: cfg.AIMaxDigestOutputTokens,
				Profiles:        aiProfileService,
			})
			aiRunner := worker.New(aiProcessor, owner+"-ai")
			go func() {
				if err := aiRunner.Run(ctx); err != nil {
					slog.Error("AI worker stopped", "error", err)
				}
			}()
		}
	}
	if slices.Contains(cfg.Roles, config.RoleScheduler) {
		runner := scheduler.New(sourceStore, acquisitionStore)
		go func() {
			if err := runner.Run(ctx); err != nil {
				slog.Error("scheduler stopped", "error", err)
			}
		}()
	}
	if slices.Contains(cfg.Roles, config.RoleEffect) {
		effectStore := postgresstore.NewEffectStore(pool)
		processor := effect.NewProcessor(effectStore, safeHTTPClient)
		owner, err := os.Hostname()
		if err != nil || owner == "" {
			owner = "pulse-effect-worker"
		}
		runner := worker.New(processor, owner+"-effects")
		go func() {
			if err := runner.Run(ctx); err != nil {
				slog.Error("effect worker stopped", "error", err)
			}
		}()
	}

	if !slices.Contains(cfg.Roles, config.RoleWeb) {
		signalReady(ready)
		<-ctx.Done()
		return nil
	}

	server := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           httpserver.NewHandlerWithWebAndEvents(backend, os.DirFS(cfg.WebDir), changeHub),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errs := make(chan error, 1)
	go func() {
		errs <- server.ListenAndServe()
	}()
	signalReady(ready)

	select {
	case err := <-errs:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return fmt.Errorf("serve HTTP: %w", err)
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			return fmt.Errorf("shutdown HTTP server: %w", err)
		}
		return nil
	}
}

func signalReady(ready []chan<- struct{}) {
	if len(ready) > 0 && ready[0] != nil {
		close(ready[0])
	}
}

// chatStreamingProvider adapts the shared OpenAI-compatible Provider to the
// aichat streaming seam. It reuses the same adapter instance as background
// StorySummary and Digest jobs; streaming is a separate execution path that
// leaves the non-streaming Generate behavior untouched.
type chatStreamingProvider struct {
	provider *ai.DynamicProvider
}

func (p chatStreamingProvider) Metadata() aichat.ProviderMetadata {
	meta := p.provider.Metadata()
	return aichat.ProviderMetadata{Name: meta.Name, Model: meta.Model}
}

func (p chatStreamingProvider) Stream(
	ctx context.Context,
	request aichat.StreamRequest,
	emit func(string) error,
) (aichat.StreamResult, error) {
	if !p.provider.Enabled() {
		return aichat.StreamResult{}, aichat.ErrUnavailable
	}
	messages := make([]ai.Message, 0, len(request.Messages))
	for _, message := range request.Messages {
		messages = append(messages, ai.Message{Role: string(message.Role), Content: message.Content})
	}
	result, err := p.provider.Stream(ctx, ai.GenerateRequest{Messages: messages}, emit)
	if err != nil {
		return aichat.StreamResult{}, err
	}
	return aichat.StreamResult{
		Model:            result.Model,
		FinishReason:     result.FinishReason,
		PromptTokens:     result.PromptTokens,
		CompletionTokens: result.CompletionTokens,
	}, nil
}
