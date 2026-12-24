import { describe, expect, it } from 'vitest';
import type { LinkedCharacter } from '@marketsync/shared';
import { groupCharacters } from '../src/lib/characterGroups.js';

const character = (name: string, extra: Partial<LinkedCharacter>) =>
  ({ id: name, userId: 'u', region: 'us', namespace: 'n', name, flavor: 'anniversary', ...extra }) as LinkedCharacter;

describe('character groups', () => {
  it('groups by flavor, then by realm, keeping the given order inside a realm', () => {
    const groups = groupCharacters([
      character('b', { realmSlug: 'nightslayer' }),
      character('a', { realmSlug: 'dreamscythe' }),
      character('c', { realmSlug: 'nightslayer' }),
      character('d', { flavor: 'forever', ruleset: 'pvp' }),
    ]);
    expect(groups.map((group) => group.flavor).sort()).toEqual(['anniversary', 'forever']);
    const anniversary = groups.find((group) => group.flavor === 'anniversary')!;
    expect(anniversary.count).toBe(3);
    expect(anniversary.realms.map((realm) => [realm.slug, realm.characters.map((c) => c.name)]))
      .toEqual([['dreamscythe', ['a']], ['nightslayer', ['b', 'c']]]);
  });

  it('keeps characters that have no realm', () => {
    expect(groupCharacters([character('a', {})])[0]!.realms[0]).toMatchObject({ slug: '', label: '—' });
    expect(groupCharacters([])).toEqual([]);
  });
});
