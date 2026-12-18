import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createQueryClient } from '../query'
import { SummaryProfilesSettings } from './SummaryProfilesSettings'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const sampleProfiles = [
  {
    id: 'general',
    name: '通用摘要',
    description: '适用于一般文章',
    sampling: 'head-middle-tail',
    max_chars: 12000,
    blocks: [
      { id: 'overview', title: 'AI 速览', description: '概括核心内容', required: true, primary: true },
    ],
    writing_rules: '准确克制',
    triage_guidance: '优先高信息密度',
    is_builtin: true,
    customized: true,
  },
  {
    id: 'tech-news',
    name: '科技快讯',
    description: '适用于行业新闻',
    sampling: 'prefix',
    max_chars: 8000,
    blocks: [
      { id: 'summary', title: '事实摘要', description: '发生了什么', required: true, primary: true },
      { id: 'impact', title: '具体影响', description: '对谁有影响', required: false, primary: false },
    ],
    writing_rules: '不写套话',
    triage_guidance: '优先重大发布',
    is_builtin: true,
    customized: false,
  },
]

function renderProfiles() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <SummaryProfilesSettings />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SummaryProfilesSettings', () => {
  it('edits blocks, creates a custom profile, and resets a customized built-in profile', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/v1/ai/profiles' && (!init || !init.method || init.method === 'GET')) {
        return jsonResponse(sampleProfiles)
      }
      if (url === '/api/v1/ai/profiles/paper' && init?.method === 'PUT') {
        const payload = JSON.parse(String(init.body))
        return jsonResponse({ id: 'paper', ...payload, is_builtin: false })
      }
      if (url === '/api/v1/ai/profiles/general' && init?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      return jsonResponse({}, 404)
    })

    renderProfiles()

    // Reset customized built-in profile.
    fireEvent.click(await screen.findByRole('button', { name: '恢复内置默认' }))
    expect(await screen.findByText(/恢复为默认配置/)).toBeInTheDocument()

    // Switch to another profile then create a custom one.
    fireEvent.click(screen.getByRole('button', { name: /科技快讯/ }))
    fireEvent.click(screen.getByRole('button', { name: '新建模板' }))

    fireEvent.change(screen.getByPlaceholderText('例如：paper / finance / podcast'), { target: { value: 'paper' } })
    fireEvent.change(screen.getByPlaceholderText('例如：论文速读'), { target: { value: '论文速读' } })
    fireEvent.click(screen.getByRole('button', { name: '添加区块' }))
    fireEvent.click(screen.getByRole('button', { name: '保存模板' }))

    expect(await screen.findByText(/模板「论文速读」已保存并立即生效/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai/profiles/paper', expect.objectContaining({ method: 'PUT' }))
  })
})
