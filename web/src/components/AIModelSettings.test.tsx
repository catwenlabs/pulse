import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createQueryClient } from '../query'
import { AIModelSettings } from './AIModelSettings'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderSettings() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <AIModelSettings />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AIModelSettings', () => {
  it('applies Zhipu preset, tests connectivity, and saves settings', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/v1/ai/settings' && (!init || !init.method || init.method === 'GET')) {
        return jsonResponse({
          provider: 'disabled',
          base_url: '',
          model: '',
          disable_thinking: false,
          has_api_key: false,
          master_key_configured: true,
          source: 'default',
        })
      }
      if (url === '/api/v1/ai/settings/test' && init?.method === 'POST') {
        return jsonResponse({ ok: true, model: 'glm-4-flash', latency_ms: 120 })
      }
      if (url === '/api/v1/ai/settings' && init?.method === 'PUT') {
        return jsonResponse({
          provider: 'openai-compatible',
          base_url: 'https://open.bigmodel.cn/api/coding/paas/v4',
          model: 'glm-4-flash',
          disable_thinking: false,
          has_api_key: true,
          master_key_configured: true,
          source: 'database',
        })
      }
      return jsonResponse({}, 404)
    })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: '智谱 GLM' }))
    expect(screen.getByDisplayValue('https://open.bigmodel.cn/api/coding/paas/v4')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('输入模型 API Key'), { target: { value: 'test-key' } })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText(/连接测试成功/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存模型配置' }))
    expect(await screen.findByText('AI 模型配置已保存并立即生效。')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai/settings', expect.objectContaining({ method: 'PUT' }))
  })
})
