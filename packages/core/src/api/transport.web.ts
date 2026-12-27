import type { Transport } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import type { CellConfig } from '../types/cell';
import type { TransportCallbacks } from './transport';

export function createRemoteTransport(cell: CellConfig | null, _callbacks?: TransportCallbacks): Transport {
  const baseUrl =
    cell?.apiBaseUrl ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://127.0.0.1:5273');

  return createConnectTransport({
    baseUrl,
    useBinaryFormat: true,
    fetch: (input, init) =>
      globalThis.fetch(input, {
        ...init,
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
      }),
  });
}

export const createConvergeTransport = createRemoteTransport;
