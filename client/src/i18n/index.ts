import { useSyncExternalStore } from 'react';
import { getActiveLanguage, subscribeLanguage, type LanguageCode } from './core.js';

// React entry point. The language state itself lives in core.ts so non-React pages can share it.
export * from './core.js';

// Re-renders the calling component when the language changes.
export function useLanguage(): LanguageCode {
  return useSyncExternalStore(subscribeLanguage, getActiveLanguage, getActiveLanguage);
}
