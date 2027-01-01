// Ein gesperrtes oder auslaufendes Teil ist freigegeben und trotzdem nicht zu verwenden. Das muss überall auffallen, wo man es auswählt.
import type { PartRow } from '@plm/contracts';
import { Badge } from '@plm/ui';
import { useSession } from '../../session.tsx';

export function UsageMark({ usage }: { usage: PartRow['usage'] }) {
  const { t } = useSession();
  return usage === 'active' ? null : <Badge tone={usage === 'blocked' ? 'bad' : 'warn'}>{t(`usage.${usage}`)}</Badge>;
}
