import { createFileRoute } from '@tanstack/react-router'

import { AppContent } from '../App'

export const Route = createFileRoute('/ai-model')({
  component: () => <AppContent view="ai-model" sourceID="" />,
})
