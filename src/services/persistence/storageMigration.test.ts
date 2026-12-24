import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readWithLegacyMigration,
  removeStorageValue,
  STORAGE_KEYS,
  StorageLike,
  writeStorageValue,
} from './storageMigration';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

test('migra automaticamente dados salvos da chave legada para neo_mei_* sem perda', () => {
  const legacyPayload = JSON.stringify({ companies: [{ id: 'emp-1', tradeName: 'Studio Teste' }] });
  const storage = createMemoryStorage({
    mei_pro_2027_demo_store_v2: legacyPayload,
    mei_pro_2027_demo_onboarding_completed_v1: 'true',
  });

  const migratedStore = readWithLegacyMigration(STORAGE_KEYS.DEMO_STORE, storage);
  const migratedOnboarding = readWithLegacyMigration(STORAGE_KEYS.ONBOARDING_COMPLETED, storage);

  assert.equal(migratedStore, legacyPayload);
  assert.equal(migratedOnboarding, 'true');
  assert.equal(storage.getItem(STORAGE_KEYS.DEMO_STORE), legacyPayload);
  assert.equal(storage.getItem(STORAGE_KEYS.ONBOARDING_COMPLETED), 'true');
});

test('prioriza dados ja existentes na chave neo_mei_* sem sobrescrever com legado', () => {
  const storage = createMemoryStorage({
    [STORAGE_KEYS.SIDEBAR_COLLAPSED]: 'false',
    mei_pro_2027_sidebar_collapsed_v1: 'true',
  });

  assert.equal(readWithLegacyMigration(STORAGE_KEYS.SIDEBAR_COLLAPSED, storage), 'false');
});

test('writeStorageValue e removeStorageValue gravam e removem chaves atuais e legadas', () => {
  const storage = createMemoryStorage({
    mei_pro_2027_hide_financial_values_v1: 'true',
  });

  writeStorageValue(STORAGE_KEYS.HIDE_FINANCIAL_VALUES, 'true', storage);
  assert.equal(storage.getItem(STORAGE_KEYS.HIDE_FINANCIAL_VALUES), 'true');

  removeStorageValue(STORAGE_KEYS.HIDE_FINANCIAL_VALUES, storage);
  assert.equal(storage.getItem(STORAGE_KEYS.HIDE_FINANCIAL_VALUES), null);
  assert.equal(storage.getItem('mei_pro_2027_hide_financial_values_v1'), null);
});
