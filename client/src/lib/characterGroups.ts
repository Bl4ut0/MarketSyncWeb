import { FLAVOR_IDS, FLAVORS, type FlavorId, type LinkedCharacter } from '@marketsync/shared';

export interface RealmGroup {
  slug: string;
  label: string;
  characters: LinkedCharacter[];
}

export interface FlavorGroup {
  flavor: FlavorId;
  count: number;
  realms: RealmGroup[];
}

function realmLabel(flavor: FlavorId, slug: string): string {
  const known = FLAVORS[flavor]?.knownPartitions.find((partition) => partition.slug === slug);
  if (known) return known.label;
  return slug.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/** Characters by game flavor, then by realm (ruleset on Forever). */
export function groupCharacters(characters: LinkedCharacter[]): FlavorGroup[] {
  const flavors = new Map<FlavorId, Map<string, LinkedCharacter[]>>();
  for (const character of characters) {
    const slug = character.ruleset ?? character.realmSlug ?? '';
    const realms = flavors.get(character.flavor) ?? new Map<string, LinkedCharacter[]>();
    realms.set(slug, [...(realms.get(slug) ?? []), character]);
    flavors.set(character.flavor, realms);
  }
  const order = (flavor: FlavorId) => FLAVOR_IDS.indexOf(flavor);
  return [...flavors]
    .sort(([a], [b]) => order(a) - order(b))
    .map(([flavor, realms]) => {
      const groups = [...realms]
        .map(([slug, list]) => ({ slug, label: slug ? realmLabel(flavor, slug) : '—', characters: list }))
        .sort((a, b) => a.label.localeCompare(b.label));
      return { flavor, count: groups.reduce((sum, group) => sum + group.characters.length, 0), realms: groups };
    });
}
