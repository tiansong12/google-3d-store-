import type { StoreBundle } from '../types/store';

export async function fetchServerStores(): Promise<StoreBundle[]> {
  try {
    const resp = await fetch('/api/stores', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { stores?: StoreBundle[] };
    return Array.isArray(data.stores) ? data.stores : [];
  } catch {
    return [];
  }
}

export async function syncStoreToServer(bundle: StoreBundle): Promise<boolean> {
  try {
    const resp = await fetch(`/api/stores/${encodeURIComponent(bundle.meta.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ store: bundle }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function syncMultipleStoresToServer(bundles: StoreBundle[]): Promise<number> {
  let okCount = 0;
  for (const b of bundles) {
    const ok = await syncStoreToServer(b);
    if (ok) okCount += 1;
  }
  return okCount;
}

export async function deleteStoreFromServer(storeId: string): Promise<boolean> {
  try {
    const resp = await fetch(`/api/stores/${encodeURIComponent(storeId)}`, {
      method: 'DELETE',
    });
    return resp.ok;
  } catch {
    return false;
  }
}
