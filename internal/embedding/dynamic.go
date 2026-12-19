package embedding

import (
	"context"
	"errors"
	"sync"
)

// ErrDisabled is returned when Embed is called while no embedding provider is
// configured.
var ErrDisabled = errors.New("embedding provider is disabled")

// DynamicProvider wraps a swappable Provider so runtime settings changes take
// effect immediately without restarting Pulse.
type DynamicProvider struct {
	mu       sync.RWMutex
	provider Provider
}

func NewDynamicProvider(initial Provider) *DynamicProvider {
	return &DynamicProvider{provider: initial}
}

func (dynamic *DynamicProvider) Set(next Provider) {
	dynamic.mu.Lock()
	defer dynamic.mu.Unlock()
	dynamic.provider = next
}

func (dynamic *DynamicProvider) Model() string {
	dynamic.mu.RLock()
	provider := dynamic.provider
	dynamic.mu.RUnlock()
	if provider == nil {
		return ""
	}
	return provider.Model()
}

func (dynamic *DynamicProvider) Embed(ctx context.Context, texts []string) ([][]float32, error) {
	dynamic.mu.RLock()
	provider := dynamic.provider
	dynamic.mu.RUnlock()
	if provider == nil {
		return nil, ErrDisabled
	}
	return provider.Embed(ctx, texts)
}
