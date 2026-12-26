import { Badge } from '@/components/ui/badge'
import { DOCUMENT_STATUS_LABELS } from '@/lib/format'

export function DocumentStatusBadge({ status }: { status: string }): React.JSX.Element {
  return <Badge variant={status === 'confirmed' ? 'muted' : 'warning'}>{DOCUMENT_STATUS_LABELS[status] ?? status}</Badge>
}
