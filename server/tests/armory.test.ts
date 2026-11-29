import { beforeEach, describe, expect, it } from 'vitest';
import {
  ArmoryNotFoundError,
  ArmoryUpstreamError,
  clearForeverArmoryCache,
  fetchForeverArmorySheet,
  foreverCharacterSlug,
  isValidArmoryNamePart,
} from '../src/armory/forever.js';

const oauth = {
  clientId: 'id',
  clientSecret: 'secret',
  oauthBaseUrl: 'https://oauth.test',
  apiBaseUrl: 'https://api.test',
};

const profileFixture = {
  name: { en_US: 'Blauto' },
  surname: 'Theblind',
  level: 60,
  character_class: { name: { en_US: 'Rogue' } },
  race: { name: { en_US: 'Gnome' } },
  gender: { type: 'MALE', name: { en_US: 'Male' } },
  faction: { type: 'ALLIANCE', name: { en_US: 'Alliance' } },
  ruleset: { id: 2, name: { en_US: 'Normal' } },
  average_item_level: 120,
  achievement_points: 900,
  last_login_timestamp: 1700000000000,
  guild: { name: { en_US: 'Guild' }, slug: 'guild', faction: { type: 'ALLIANCE', name: { en_US: 'Alliance' } } },
};

const statisticsFixture = {
  health: 5000,
  power: 100,
  power_type: { type: 'ENERGY', name: { en_US: 'Energy' } },
  strength: { base: 10, effective: 12 },
  agility: { base: 500, effective: 540 },
  spirit: { base: 20, effective: 22 },
  ranged_attack_power: 71,
  ranged_crit: { value: 8.25 },
  defense: { base: 85, effective: 90 },
  fire_resistance: 0,
  melee_crit: { rating_bonus: 1, value: 12.5, rating_normalized: 1 },
};

const equipmentFixture = {
  equipped_items: [
    {
      item: { id: 123 },
      name: { en_US: 'Dagger' },
      quality: { type: 'EPIC', name: { en_US: 'Epic' } },
      slot: { type: 'MAINHAND', name: { en_US: 'Main Hand' } },
      item_subclass: { name: { en_US: 'Dagger' } },
      binding: { type: 'ON_EQUIP', name: 'Binds when equipped' },
      media: { id: 9 },
      weapon: { damage: { min_value: 1, max_value: 2 }, attack_speed: { value: 1800 }, dps: { value: 7.5 } },
      level: { display_string: 'Item Level 22', value: 22 },
      stats: [
        { type: { name: 'Agility' }, value: 6, display: { display_string: '+6 Agility' } },
        { type: { name: 'Stamina' }, value: 2 },
      ],
      enchantments: [{ display_string: 'Enchanted: +2 Damage' }],
      durability: { display_string: 'Durability 32 / 35', value: 35 },
      requirements: { level: { value: 15 } },
      spells: [{ description: { en_US: 'Equip: Increases your chance to hit by 1%.' } }],
      description: 'A well-balanced blade.',
    },
    {
      item: { id: 123 },
      name: { en_US: 'Dagger' },
      slot: { type: 'OFFHAND', name: { en_US: 'Off Hand' } },
      media: { key: { href: 'https://api.test/data/wow/media/item/9?namespace=static-1.60.1_70399-forever-eu' } },
    },
  ],
};

const avatarUrl = 'https://render.worldofwarcraft.com/forever-eu/character/20/3889172-avatar.jpg';
const renderUrl = 'https://render.worldofwarcraft.com/forever-eu/character/20/3889172-main-raw.png';
const iconUrl = 'https://render.worldofwarcraft.com/us/icons/56/inv_weapon_shortblade_01.jpg';

const professionsFixture = {
  primaries: [
    {
      profession: { name: { en_US: 'Engineering' } },
      skill_points: 300,
      max_skill_points: 300,
      specialization: { name: { en_US: 'Gnomish Engineer' } },
    },
  ],
};

const specializationsFixture = {
  specialization_groups: [
    {
      is_active: true,
      specializations: [{ specialization_name: 'Assassination', spent_points: 31 }],
    },
  ],
};

const pvpFixture = {
  honorable_kills: 42,
  pvp_rank: 3,
  pvp_map_statistics: [
    { world_map: { name: { en_US: 'Warsong Gulch' } }, match_statistics: { played: 5, won: 3, lost: 2 } },
  ],
};

type Route = { status: number; body?: unknown; location?: string };

function mockFetch(routes: Record<string, Route>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith('https://oauth.test/oauth/token')) {
      return new Response(JSON.stringify({ access_token: 'app-token', expires_in: 3600 }), { status: 200 });
    }
    expect(init?.redirect).toBe('manual');
    const path = new URL(url).pathname;
    const route = routes[path];
    if (!route) return new Response('nope', { status: 500 });
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer app-token' });
    return new Response(route.body === undefined ? null : JSON.stringify(route.body), {
      status: route.status,
      headers: route.location ? { location: route.location } : undefined,
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const base = '/profile/wow/character/blauto-theblind';

describe('Forever armory sheet', () => {
  beforeEach(() => clearForeverArmoryCache());

  it('builds the realmless slug and validates name parts', () => {
    expect(foreverCharacterSlug('Anduin', 'Wrynn')).toBe('anduin-wrynn');
    expect(isValidArmoryNamePart('Pröudmoore')).toBe(true);
    expect(isValidArmoryNamePart('a')).toBe(false);
    expect(isValidArmoryNamePart('bad/name')).toBe(false);
    expect(isValidArmoryNamePart('x?y=1')).toBe(false);
  });

  it('returns normalized sections and per-section status', async () => {
    const { fetchImpl, calls } = mockFetch({
      [base]: { status: 200, body: profileFixture },
      [`${base}/statistics`]: { status: 200, body: statisticsFixture },
      [`${base}/equipment`]: { status: 200, body: equipmentFixture },
      [`${base}/professions`]: { status: 200, body: professionsFixture },
      [`${base}/specializations`]: { status: 200, body: specializationsFixture },
      [`${base}/pvp-summary`]: { status: 200, body: pvpFixture },
      [`${base}/character-media`]: {
        status: 200,
        body: {
          assets: [
            { key: 'main-sd-raw', value: renderUrl.replace('main-raw', 'main-sd-raw') },
            { key: 'main-raw', value: renderUrl },
            { key: 'avatar', value: avatarUrl },
          ],
        },
      },
      '/data/wow/media/item/9': { status: 200, body: { assets: [{ key: 'icon', value: iconUrl }] } },
    });

    const sheet = await fetchForeverArmorySheet({
      oauth: { ...oauth, fetchImpl },
      region: 'eu',
      name: 'Blauto',
      surname: 'Theblind',
    });

    expect(calls).toContain(`https://api.test${base}/character-media?namespace=profile-forever-eu&locale=en_US`);
    expect(calls.filter((url) => url.includes('/data/wow/media/'))).toEqual([
      'https://api.test/data/wow/media/item/9?namespace=static-forever-eu&locale=en_US',
    ]);
    expect(sheet.slug).toBe('blauto-theblind');
    expect(sheet.identity).toMatchObject({ name: 'Blauto', surname: 'Theblind', level: 60, className: 'Rogue' });
    expect(sheet.guild).toEqual({ name: 'Guild', slug: 'guild', faction: 'Alliance' });
    expect(sheet.powerType).toBe('Energy');
    expect(sheet.stats).toMatchObject({
      health: 5000, strength: 12, agility: 540, meleeCrit: 12.5,
      spirit: 22, rangedAttackPower: 71, rangedCrit: 8.25, defense: 90, fireResistance: 0, arcaneResistance: null,
    });
    expect(sheet.media).toEqual({ avatarUrl, renderUrl });
    expect(sheet.equipment[0]).toMatchObject({
      slot: 'Main Hand', slotType: 'MAINHAND', name: 'Dagger', quality: 'Epic', dps: 7.5, iconUrl,
      tooltip: { subclass: 'Dagger', lines: [
        { text: 'Item Level 22', kind: 'normal' },
        { text: 'Binds when equipped', kind: 'normal' },
        { text: '1–2 Damage', kind: 'normal' },
        { text: 'Speed 1.80', kind: 'normal' },
        { text: '7.5 DPS', kind: 'normal' },
        { text: '+6 Agility', kind: 'normal' },
        { text: '+2 Stamina', kind: 'normal' },
        { text: 'Enchanted: +2 Damage', kind: 'effect' },
        { text: 'Durability 32 / 35', kind: 'normal' },
        { text: 'Requires Level 15', kind: 'restriction' },
        { text: 'Equip: Increases your chance to hit by 1%.', kind: 'effect' },
        { text: 'A well-balanced blade.', kind: 'flavor' },
      ] },
    });
    expect(sheet.equipment[1]).toMatchObject({ slot: 'Off Hand', slotType: 'OFFHAND', mediaId: 9, iconUrl, tooltip: { subclass: null, lines: [] } });
    expect(sheet.professions.primaries[0]).toMatchObject({
      name: 'Engineering',
      skillPoints: 300,
      specialization: 'Gnomish Engineer',
    });
    expect(sheet.talents.groups[0]).toMatchObject({ isActive: true });
    expect(sheet.pvp?.battlegrounds[0]).toMatchObject({ name: 'Warsong Gulch', played: 5 });
    expect(sheet.sections).toEqual({
      profile: 'ok',
      media: 'ok',
      statistics: 'ok',
      equipment: 'ok',
      professions: 'ok',
      specializations: 'ok',
      pvp: 'ok',
    });
  });

  it('keeps the rest of the sheet when one section fails', async () => {
    const { fetchImpl } = mockFetch({
      [base]: { status: 200, body: profileFixture },
      [`${base}/statistics`]: { status: 500 },
      [`${base}/professions`]: { status: 404 },
      [`${base}/character-media`]: { status: 404 },
    });

    const sheet = await fetchForeverArmorySheet({
      oauth: { ...oauth, fetchImpl },
      region: 'us',
      name: 'Blauto',
      surname: 'Theblind',
    });

    expect(sheet.identity.name).toBe('Blauto');
    expect(sheet.stats).toEqual({});
    expect(sheet.professions).toEqual({ primaries: [], secondaries: [] });
    expect(sheet.media).toEqual({ avatarUrl: null, renderUrl: null });
    expect(sheet.sections.statistics).toBe('error');
    expect(sheet.sections.professions).toBe('not_found');
    expect(sheet.sections.media).toBe('not_found');
  });

  it('keeps valid armor details when some equipment and tooltip entries are malformed', async () => {
    const { fetchImpl } = mockFetch({
      [base]: { status: 200, body: profileFixture },
      [`${base}/equipment`]: { status: 200, body: { equipped_items: [
        null,
        'malformed equipment',
        {
          name: 'Mail Vest', slot: { name: 'Chest' }, item_subclass: { name: 'Mail' }, is_subclass_hidden: true,
          armor: { display: { display_string: { en_US: '38 Armor' } }, value: 38 },
          stats: [null, { value: 'not a number', type: { name: 'Stamina' } }],
          enchantments: [false, { display_string: 'Enchanted: +1 Health' }, { display_string: 'Enchanted: +1 Health' }],
          requirements: { playable_classes: { display_string: 'Classes: Hunter, Warrior' } },
        },
      ] } },
    });

    const sheet = await fetchForeverArmorySheet({ oauth: { ...oauth, fetchImpl }, region: 'us', name: 'Blauto', surname: 'Theblind' });

    expect(sheet.equipment).toHaveLength(1);
    expect(sheet.equipment[0]?.tooltip).toEqual({ subclass: null, lines: [
      { text: '38 Armor', kind: 'normal' },
      { text: 'Enchanted: +1 Health', kind: 'effect' },
      { text: 'Classes: Hunter, Warrior', kind: 'restriction' },
    ] });
  });

  it('keeps equipped items through missing icon responses and only accepts Blizzard images', async () => {
    const sdRenderUrl = renderUrl.replace('main-raw', 'main-sd-raw');
    const { fetchImpl, calls } = mockFetch({
      [base]: { status: 200, body: profileFixture },
      [`${base}/character-media`]: {
        status: 200,
        body: {
          assets: [
            { key: 'main-raw', value: 'http://render.worldofwarcraft.com/character.png' },
            { key: 'main-sd-raw', value: sdRenderUrl },
            { key: 'avatar', value: 'https://render.worldofwarcraft.com.example.com/avatar.jpg' },
          ],
        },
      },
      [`${base}/equipment`]: {
        status: 200,
        body: {
          equipped_items: [
            { item: { id: 21853 }, name: 'Netherweave Boots', slot: { name: 'Feet' } },
            { name: 'Uncataloged item', item: { id: 123 }, media: { id: 10 } },
            { name: 'Malformed icon', item: { id: 124 }, media: { id: 11 } },
            {
              name: 'Untrusted equipment link',
              item: { id: 125 },
              media: { key: { href: 'https://example.com/data/wow/media/item/12' } },
            },
          ],
        },
      },
      '/data/wow/media/item/21853': { status: 404 },
      '/data/wow/media/item/10': { status: 500 },
      '/data/wow/media/item/11': { status: 200, body: { assets: [{ key: 'icon', value: 'https://example.com/icon.jpg' }] } },
      '/data/wow/media/item/125': { status: 404 },
    });

    const sheet = await fetchForeverArmorySheet({
      oauth: { ...oauth, fetchImpl },
      region: 'eu',
      name: 'Blauto',
      surname: 'Theblind',
    });

    expect(calls).toContain('https://api.test/data/wow/media/item/21853?namespace=static-forever-eu&locale=en_US');
    expect(calls).toContain('https://api.test/data/wow/media/item/125?namespace=static-forever-eu&locale=en_US');
    expect(calls).not.toContain('https://api.test/data/wow/media/item/12?namespace=static-forever-eu&locale=en_US');
    expect(calls.every((url) => new URL(url).hostname.endsWith('.test'))).toBe(true);
    expect(sheet.media).toEqual({ avatarUrl: null, renderUrl: sdRenderUrl });
    expect(sheet.sections.equipment).toBe('ok');
    expect(sheet.equipment).toMatchObject([
      { itemId: 21853, name: 'Netherweave Boots', iconUrl: 'https://render.worldofwarcraft.com/us/icons/56/inv_boots_cloth_05.jpg' },
      { itemId: 123, name: 'Uncataloged item', iconUrl: null },
      { itemId: 124, name: 'Malformed icon', iconUrl: null },
      { itemId: 125, name: 'Untrusted equipment link', mediaId: null, iconUrl: null },
    ]);
  });

  it('reports a missing profile as not found', async () => {
    const { fetchImpl } = mockFetch({ [base]: { status: 404 } });
    await expect(
      fetchForeverArmorySheet({ oauth: { ...oauth, fetchImpl }, region: 'us', name: 'Blauto', surname: 'Theblind' }),
    ).rejects.toBeInstanceOf(ArmoryNotFoundError);
  });

  it('reports a failing profile as an upstream error', async () => {
    const { fetchImpl } = mockFetch({ [base]: { status: 503 } });
    await expect(
      fetchForeverArmorySheet({ oauth: { ...oauth, fetchImpl }, region: 'us', name: 'Blauto', surname: 'Theblind' }),
    ).rejects.toBeInstanceOf(ArmoryUpstreamError);
  });

  it('rejects an Armory redirect without requesting its destination', async () => {
    const redirectTo = 'https://redirect.test/unexpected';
    const { fetchImpl, calls } = mockFetch({ [base]: { status: 302, location: redirectTo } });
    await expect(
      fetchForeverArmorySheet({ oauth: { ...oauth, fetchImpl }, region: 'us', name: 'Blauto', surname: 'Theblind' }),
    ).rejects.toBeInstanceOf(ArmoryUpstreamError);
    expect(calls).not.toContain(redirectTo);
  });

  it('serves repeat requests from cache within the TTL', async () => {
    const { fetchImpl, calls } = mockFetch({ [base]: { status: 200, body: profileFixture } });
    let clock = 0;
    const now = () => clock;
    const args = { oauth: { ...oauth, fetchImpl }, region: 'us' as const, name: 'Blauto', surname: 'Theblind', now };

    await fetchForeverArmorySheet(args);
    const afterFirst = calls.length;
    await fetchForeverArmorySheet(args);
    expect(calls.length).toBe(afterFirst);

    clock = 11 * 60 * 1000;
    await fetchForeverArmorySheet(args);
    expect(calls.length).toBeGreaterThan(afterFirst);
  });
});
