import { useCallback, useEffect, useState } from 'react';
import { useNavigationType, useSearchParams } from 'react-router-dom';
import { t } from '../../i18n/locale.js';

export const MARKET_DATASET_MODES = Object.freeze(['real', 'synthetic', 'all']);
export const DEFAULT_MARKET_DATASET_MODE = 'real';
const STORAGE_KEY = 'learnloop.market.datasetType';

export function normalizeMarketDatasetMode(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return MARKET_DATASET_MODES.includes(normalized) ? normalized : DEFAULT_MARKET_DATASET_MODE;
}

export function getMarketDatasetOptions() {
  return Object.freeze([
    Object.freeze({ value: 'real', label: t('Thực tế'), description: t('Chỉ dữ liệu thực tế đã xác minh') }),
    Object.freeze({ value: 'synthetic', label: t('Minh họa'), description: t('Chỉ dữ liệu minh họa phục vụ trình diễn') }),
    Object.freeze({ value: 'all', label: t('Tất cả'), description: t('Hiển thị cả dữ liệu thực tế và minh họa kèm nhãn riêng') }),
  ]);
}

function readStoredMode() {
  try {
    const raw = globalThis.sessionStorage?.getItem(STORAGE_KEY);
    return raw ? normalizeMarketDatasetMode(raw) : DEFAULT_MARKET_DATASET_MODE;
  } catch {
    return DEFAULT_MARKET_DATASET_MODE;
  }
}

function writeStoredMode(mode) {
  try {
    globalThis.sessionStorage?.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage unavailability in restricted contexts.
  }
}

export function resolveMarketDatasetMode({ urlParam = null, storedMode = null, navigationType = 'PUSH' } = {}) {
  if (urlParam !== null && urlParam !== undefined) {
    return { mode: normalizeMarketDatasetMode(urlParam), shouldSyncUrl: false };
  }
  if (navigationType === 'POP') {
    return { mode: DEFAULT_MARKET_DATASET_MODE, shouldSyncUrl: false };
  }
  const restored = storedMode ? normalizeMarketDatasetMode(storedMode) : DEFAULT_MARKET_DATASET_MODE;
  return { mode: restored, shouldSyncUrl: restored !== DEFAULT_MARKET_DATASET_MODE };
}

/**
 * Shared Market Intelligence dataset mode state.
 * Precedence:
 *   1. Valid URL query `?datasetType=` (always wins on load, reload, push, replace, and Back/Forward).
 *   2. On browser Back/Forward (`POP`) to a bare URL without `?datasetType=`, honors the bare URL as default `'real'`.
 *   3. On fresh/link navigation without `?datasetType=`, restores the user's active session selection, or defaults to `'real'`.
 */
export function useMarketDatasetMode() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigationType = useNavigationType();
  const urlParam = searchParams.get('datasetType');
  const [mode, setModeState] = useState(() => (
    resolveMarketDatasetMode({ urlParam, storedMode: readStoredMode(), navigationType }).mode
  ));

  useEffect(() => {
    const resolved = resolveMarketDatasetMode({
      urlParam,
      storedMode: readStoredMode(),
      navigationType,
    });
    setModeState(resolved.mode);
    if (urlParam !== null || navigationType === 'POP') {
      writeStoredMode(resolved.mode);
    } else if (resolved.shouldSyncUrl) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('datasetType', resolved.mode);
        return next;
      }, { replace: true });
    }
  }, [urlParam, navigationType, setSearchParams]);

  const setDatasetMode = useCallback((nextValue) => {
    const next = normalizeMarketDatasetMode(nextValue);
    setModeState(next);
    writeStoredMode(next);
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      params.set('datasetType', next);
      return params;
    });
  }, [setSearchParams]);

  return [mode, setDatasetMode];
}
