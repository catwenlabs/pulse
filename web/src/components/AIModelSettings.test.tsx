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

  it('applies SiliconFlow embedding preset, tests connectivity, saves, and disables', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/v1/ai/settings') {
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
      if (url === '/api/v1/ai/embedding-settings' && (!init || !init.method || init.method === 'GET')) {
        return jsonResponse({
          provider: 'disabled',
          base_url: '',
          model: '',
          has_api_key: false,
          master_key_configured: true,
          source: 'default',
        })
      }
      if (url === '/api/v1/ai/embedding-settings/test' && init?.method === 'POST') {
        return jsonResponse({ ok: true, model: 'BAAI/bge-m3', dimensions: 1024, latency_ms: 88 })
      }
      if (url === '/api/v1/ai/embedding-settings' && init?.method === 'PUT') {
        return jsonResponse({
          provider: 'openai-compatible',
          base_url: 'https://api.siliconflow.cn/v1',
          model: 'BAAI/bge-m3',
          has_api_key: true,
          master_key_configured: true,
          source: 'database',
        })
      }
      return jsonResponse({}, 404)
    })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: '硅基流动 (bge-m3)' }))
    fireEvent.change(screen.getByPlaceholderText(/BAAI\/bge-m3/), { target: { value: 'BAAI/bge-m3' } })
    fireEvent.change(screen.getByPlaceholderText(/siliconflow/), { target: { value: 'https://api.siliconflow.cn/v1' } })
    fireEvent.change(screen.getByPlaceholderText('输入 Embedding API Key'), { target: { value: 'sk-embed' } })

    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText(/维度 1024/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存 Embedding 配置' }))
    expect(await screen.findByText('Embedding 配置已保存并立即生效。')).toBeInTheDocument()

    fireEvent.click(await screen.findByLabelText('清除已保存的 Embedding API Key'))
    fireEvent.change(screen.getByLabelText('Embedding 模式'), { target: { value: 'disabled' } })
    expect(screen.getByPlaceholderText(/BAAI\/bge-m3/)).toBeDisabled()
  })
})
