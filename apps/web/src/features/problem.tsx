import { Button, Empty, Loading } from '@plm/ui';
import type { ClientError } from '../client/error.ts';
import { useSession } from '../session.tsx';

/** Laden, Fehler und fehlendes Recht sehen überall gleich aus. */
export function Waiting({ error, retry }: { error: ClientError | null; retry: () => unknown }) {
  const { t, label } = useSession();
  if (!error) return <Loading>{t('loading')}</Loading>;
  return <Empty title={t(error.problem.code === 'forbidden' ? 'error.forbidden' : 'error.title')}><p>{label(error.problem.message)}</p>{error.problem.code !== 'forbidden' && <Button onClick={() => void retry()}>{t('retry')}</Button>}</Empty>;
}
