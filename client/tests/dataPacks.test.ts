import { describe, expect, it } from 'vitest';
import { DATA_PACKS } from '../src/lib/dataPacks.js';

describe('data pack list', () => {
  it('has unique pack pages and lists realms alphabetically within a game version', () => {
    expect(new Set(DATA_PACKS.map((pack) => pack.slug)).size).toBe(DATA_PACKS.length);
    for (const flavor of new Set(DATA_PACKS.map((pack) => pack.flavor))) {
      const realms = DATA_PACKS.filter((pack) => pack.flavor === flavor).map((pack) => pack.realm.toLowerCase());
      expect(realms).toEqual([...realms].sort());
    }
  });
});
