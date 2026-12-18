import { createFileRoute } from '@tanstack/react-router'

import { AppContent } from '../App'

export const Route = createFileRoute('/ai-profiles')({
  component: () => <AppContent view="ai-profiles" sourceID="" />,
})
