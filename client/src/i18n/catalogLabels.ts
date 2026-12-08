import type { AhCategoryId, AhCategoryNode } from '@marketsync/shared';
import { getActiveLanguage, t, type LanguageCode, type MessageKey } from './core.js';

const CATEGORY_KEY_BY_ID: Record<AhCategoryId, MessageKey> = {
  weapons: 'AH_CAT_WEAPONS',
  armor: 'AH_CAT_ARMOR',
  containers: 'AH_CAT_CONTAINERS',
  consumables: 'AH_CAT_CONSUMABLES',
  'trade-goods': 'AH_CAT_TRADE_GOODS',
  projectile: 'AH_CAT_PROJECTILE',
  quiver: 'AH_CAT_QUIVER',
  recipes: 'AH_CAT_RECIPES',
  gems: 'AH_CAT_GEMS',
  miscellaneous: 'AH_CAT_MISCELLANEOUS',
  'quest-items': 'AH_CAT_QUEST_ITEMS',
  glyphs: 'AH_CAT_GLYPHS',
  'battle-pets': 'AH_CAT_BATTLE_PETS',
  'item-enhancement': 'AH_CAT_ITEM_ENHANCEMENT',
  'profession-equipment': 'AH_CAT_PROFESSION_EQUIPMENT',
  reagent: 'AH_CAT_REAGENT',
  housing: 'AH_CAT_HOUSING',
  'wow-token': 'AH_CAT_WOW_TOKEN',
};

const SUBCATEGORY_KEY_BY_ID: Record<string, MessageKey> = {
  'one-handed': 'AH_SUB_ONE_HANDED',
  'two-handed': 'AH_SUB_TWO_HANDED',
  ranged: 'AH_SUB_RANGED',
  'misc-armor': 'AH_CAT_MISCELLANEOUS',
  cloth: 'AH_SUB_CLOTH',
  leather: 'AH_SUB_LEATHER',
  mail: 'AH_SUB_MAIL',
  plate: 'AH_SUB_PLATE',
  shields: 'AH_SUB_SHIELDS',
  potions: 'AH_SUB_POTIONS',
  'food-drink': 'AH_SUB_FOOD_DRINK',
  scrolls: 'AH_SUB_SCROLLS',
  herbs: 'AH_SUB_HERBS',
  mining: 'AH_SUB_MINING',
  enchanting: 'AH_SUB_ENCHANTING',
  elemental: 'AH_SUB_ELEMENTAL',
  parts: 'AH_SUB_PARTS',
};

// Blizzard item class IDs (as the catalog and snapshots carry them) mapped to the category keys.
const ITEM_CLASS_KEY_BY_ID: Record<number, MessageKey> = {
  0: 'AH_CAT_CONSUMABLES',
  1: 'AH_CAT_CONTAINERS',
  2: 'AH_CAT_WEAPONS',
  3: 'AH_CAT_GEMS',
  4: 'AH_CAT_ARMOR',
  5: 'AH_CAT_REAGENT',
  6: 'AH_CAT_PROJECTILE',
  7: 'AH_CAT_TRADE_GOODS',
  8: 'AH_CAT_ITEM_ENHANCEMENT',
  9: 'AH_CAT_RECIPES',
  10: 'AH_CAT_MONEY',
  11: 'AH_CAT_QUIVER',
  12: 'AH_CAT_QUEST',
  13: 'AH_CAT_KEY',
  14: 'AH_CAT_PERMANENT',
  15: 'AH_CAT_MISCELLANEOUS',
  16: 'AH_CAT_GLYPHS',
  17: 'AH_CAT_BATTLE_PETS',
  18: 'AH_CAT_WOW_TOKEN',
  19: 'AH_CAT_PROFESSION',
};

// 'classId:subclassId' pairs whose names have keys of their own.
const ITEM_SUBCLASS_KEY_BY_ID: Record<string, MessageKey> = {
  '0:5': 'AH_SUB_FOOD_DRINK',
  '6:2': 'AH_SUB_ARROW',
  '6:3': 'AH_SUB_BULLET',
};

/** Category name for a Blizzard item class ID, in the active language. */
export function localizeItemClassId(classId: number, fallbackLabel: string): string {
  const key = ITEM_CLASS_KEY_BY_ID[classId];
  return key ? t(key) : fallbackLabel;
}

/** Subcategory name for a Blizzard item class and subclass ID pair, in the active language. */
export function localizeItemSubclassId(classId: number, subclassId: number, fallbackLabel: string): string {
  const key = ITEM_SUBCLASS_KEY_BY_ID[`${classId}:${subclassId}`];
  return key ? t(key) : fallbackLabel;
}

export function localizeCategoryId(categoryId: string, fallbackLabel?: string): string {
  if (categoryId === 'unclassified') return t('UNCLASSIFIED');
  const key = CATEGORY_KEY_BY_ID[categoryId as AhCategoryId];
  return key ? t(key) : fallbackLabel ?? categoryId;
}

export function localizeSubcategoryNode(
  sub: { id: string; label: string; children?: readonly { id: string; label: string }[] },
  parentCategoryId?: string,
): string {
  if (parentCategoryId === 'consumables' && sub.id === 'potions' && sub.label.includes('Phials')) {
    return t('AH_SUB_POTIONS_PHIALS');
  }
  if (parentCategoryId === 'trade-goods' && sub.id === 'parts' && sub.label.includes('Reagents')) {
    return t('AH_SUB_PARTS_REAGENTS');
  }
  const key = SUBCATEGORY_KEY_BY_ID[sub.id];
  return key ? t(key) : sub.label;
}

export function localizeCategoryNode(node: AhCategoryNode): {
  id: AhCategoryId;
  label: string;
  subCategories?: Array<{ id: string; label: string; children?: Array<{ id: string; label: string }> }>;
} {
  return {
    id: node.id,
    label: localizeCategoryId(node.id, node.label),
    subCategories: node.subCategories?.map((sub) => ({
      id: sub.id,
      label: localizeSubcategoryNode(sub, node.id),
      children: sub.children?.map((child) => ({ id: child.id, label: localizeCatalogLabel(child.label) })),
    })),
  };
}

type LocaleLabelMap = Partial<Record<LanguageCode, string>>;

/**
 * Localized Blizzard item class / subclass names displayed in the Category column,
 * Item Detail / Analytics subtitles, and sector treemap headers when snapshots or
 * catalogs carry English Blizzard `className` / `subclassName` values.
 */
const SUBCLASS_TRANSLATIONS: Record<string, LocaleLabelMap> = {
  Other: {
    deDE: 'Sonstiges', frFR: 'Autre', esES: 'Otros', esMX: 'Otros', itIT: 'Altro', ptBR: 'Outro',
    ruRU: 'Другое', koKR: '기타', zhCN: '其他', zhTW: '其他', jaJP: 'その他', plPL: 'Inne', trTR: 'Diğer',
  },
  Cooking: {
    deDE: 'Kochkunst', frFR: 'Cuisine', esES: 'Cocina', esMX: 'Cocina', itIT: 'Cucina', ptBR: 'Culinária',
    ruRU: 'Кулинария', koKR: '요리', zhCN: '烹饪', zhTW: '烹飪', jaJP: '料理', plPL: 'Gotowanie', trTR: 'Aşçılık',
  },
  Cloth: {
    deDE: 'Stoff', frFR: 'Tissu', esES: 'Tela', esMX: 'Tela', itIT: 'Stoffa', ptBR: 'Tecido',
    ruRU: 'Ткань', koKR: '천', zhCN: '布甲', zhTW: '布甲', jaJP: '布', plPL: 'Materiał', trTR: 'Kumaş',
  },
  Leather: {
    deDE: 'Leder', frFR: 'Cuir', esES: 'Cuero', esMX: 'Cuero', itIT: 'Cuoio', ptBR: 'Couro',
    ruRU: 'Кожа', koKR: '가죽', zhCN: '皮甲', zhTW: '皮甲', jaJP: '革', plPL: 'Skóra', trTR: 'Deri',
  },
  Mail: {
    deDE: 'Kette', frFR: 'Mailles', esES: 'Malla', esMX: 'Malla', itIT: 'Maglia', ptBR: 'Malha',
    ruRU: 'Кольчуга', koKR: '사슬', zhCN: '锁甲', zhTW: '鎖甲', jaJP: '鎖', plPL: 'Kolczuga', trTR: 'Zincir',
  },
  Plate: {
    deDE: 'Platte', frFR: 'Plaques', esES: 'Placas', esMX: 'Placas', itIT: 'Piastre', ptBR: 'Placas',
    ruRU: 'Латы', koKR: '판금', zhCN: '板甲', zhTW: '鎧甲', jaJP: 'プレート', plPL: 'Płyta', trTR: 'Plaka',
  },
  'Metal & Stone': {
    deDE: 'Metall & Stein', frFR: 'Métal et pierre', esES: 'Metal y piedra', esMX: 'Metal y piedra',
    itIT: 'Metallo e pietra', ptBR: 'Metal e Pedra', ruRU: 'Металл и камень', koKR: '광물',
    zhCN: '金属与矿石', zhTW: '金屬與石頭', jaJP: '金属と石', plPL: 'Metal i kamień', trTR: 'Metal ve Taş',
  },
  Herb: {
    deDE: 'Kräuter', frFR: 'Herbe', esES: 'Hierba', esMX: 'Hierba', itIT: 'Erba', ptBR: 'Planta',
    ruRU: 'Трава', koKR: '약초', zhCN: '草药', zhTW: '草藥', jaJP: '薬草', plPL: 'Zioła', trTR: 'Bitki',
  },
  Elemental: {
    deDE: 'Elementar', frFR: 'Élémentaire', esES: 'Elemental', esMX: 'Elemental', itIT: 'Elementale', ptBR: 'Elemental',
    ruRU: 'Стихии', koKR: '원소', zhCN: '元素', zhTW: '元素', jaJP: '精霊', plPL: 'Żywioły', trTR: 'Element',
  },
  Enchanting: {
    deDE: 'Verzauberkunst', frFR: 'Enchantement', esES: 'Encantamiento', esMX: 'Encantamiento', itIT: 'Incantamento', ptBR: 'Encantamento',
    ruRU: 'Наложение чар', koKR: '마법부여', zhCN: '附魔', zhTW: '附魔', jaJP: '付呪', plPL: 'Zaklinanie', trTR: 'Büyü',
  },
  'Food & Drink': {
    deDE: 'Essen & Trinken', frFR: 'Nourriture et boissons', esES: 'Comida y bebida', esMX: 'Comida y bebida', itIT: 'Cibi e bevande', ptBR: 'Comida e Bebida',
    ruRU: 'Еда и напитки', koKR: '음식과 음료', zhCN: '食物和饮料', zhTW: '食物和飲料', jaJP: '飲食', plPL: 'Jedzenie i napoje', trTR: 'Yiyecek ve İçecek',
  },
  'Flasks & Phials': {
    deDE: 'Fläschchen & Phiolen', frFR: 'Flacons et fioles', esES: 'Frascos y viales', esMX: 'Frascos y viales', itIT: 'Tonici e fiale', ptBR: 'Frascos e Ampolas',
    ruRU: 'Настои и флаконы', koKR: '영약과 약병', zhCN: '合剂与药瓶', zhTW: '精煉與藥瓶', jaJP: 'フラスコと小瓶', plPL: 'Flaszki i fiolki', trTR: 'Şişeler',
  },
  Flasks: {
    deDE: 'Fläschchen', frFR: 'Flacons', esES: 'Frascos', esMX: 'Frascos', itIT: 'Tonici', ptBR: 'Frascos',
    ruRU: 'Настои', koKR: '영약', zhCN: '合剂', zhTW: '精煉藥劑', jaJP: 'フラスコ', plPL: 'Flaszki', trTR: 'İksirler',
  },
  Elixirs: {
    deDE: 'Elixiere', frFR: 'Élixirs', esES: 'Elixires', esMX: 'Elixires', itIT: 'Elisir', ptBR: 'Elixires',
    ruRU: 'Эликсиры', koKR: '비약', zhCN: '药剂', zhTW: '藥劑', jaJP: 'エリクサー', plPL: 'Eliksiry', trTR: 'İksirler',
  },
  Potions: {
    deDE: 'Tränke', frFR: 'Potions', esES: 'Pociones', esMX: 'Pociones', itIT: 'Pozioni', ptBR: 'Poções',
    ruRU: 'Зелья', koKR: '물약', zhCN: '药水', zhTW: '藥水', jaJP: 'ポーション', plPL: 'Mikstury', trTR: 'İksirler',
  },
  Bandages: {
    deDE: 'Verbände', frFR: 'Bandages', esES: 'Vendas', esMX: 'Vendas', itIT: 'Bende', ptBR: 'Ataduras',
    ruRU: 'Бинты', koKR: '붕대', zhCN: '绷带', zhTW: '繃帶', jaJP: '包帯', plPL: 'Bandaże', trTR: 'Bandaj',
  },
  'Finishing Reagents': {
    deDE: 'Abschlussreagenzien', frFR: 'Composants de finition', esES: 'Componentes finales', esMX: 'Componentes finales', itIT: 'Reagenti di rifinitura', ptBR: 'Reagentes de Finalização',
    ruRU: 'Завершающие реагенты', koKR: '마무리 재료', zhCN: '附加材料', zhTW: '精製材料', jaJP: '仕上げ試薬', plPL: 'Odczynniki końcowe', trTR: 'Bitirme Malzemesi',
  },
  'Optional Reagents': {
    deDE: 'Optionale Reagenzien', frFR: 'Composants optionnels', esES: 'Componentes opcionales', esMX: 'Componentes opcionales', itIT: 'Reagenti opzionali', ptBR: 'Reagentes Opcionais',
    ruRU: 'Дополнительные реагенты', koKR: '선택 재료', zhCN: '可选材料', zhTW: '選擇性材料', jaJP: '選択試薬', plPL: 'Odczynniki opcjonalne', trTR: 'İsteğe Bağlı Malzeme',
  },
  Parts: {
    deDE: 'Teile', frFR: 'Pièces', esES: 'Piezas', esMX: 'Piezas', itIT: 'Parti', ptBR: 'Peças',
    ruRU: 'Детали', koKR: '부품', zhCN: '零件', zhTW: '零件', jaJP: '部品', plPL: 'Części', trTR: 'Parçalar',
  },
  Explosives: {
    deDE: 'Sprengstoff', frFR: 'Explosifs', esES: 'Explosivos', esMX: 'Explosivos', itIT: 'Esplosivi', ptBR: 'Explosivos',
    ruRU: 'Взрывчатка', koKR: '폭탄', zhCN: '爆炸物', zhTW: '爆裂物', jaJP: '爆薬', plPL: 'Materiały wybuchowe', trTR: 'Patlayıcı',
  },
  'Explosives and Devices': {
    deDE: 'Sprengstoff und Geräte', frFR: 'Explosifs et appareils', esES: 'Explosivos y dispositivos', esMX: 'Explosivos y dispositivos', itIT: 'Esplosivi e dispositivi', ptBR: 'Explosivos e Dispositivos',
    ruRU: 'Взрывчатка и устройства', koKR: '폭탄과 장치', zhCN: '爆炸物和装置', zhTW: '爆裂物和裝置', jaJP: '爆薬と装置', plPL: 'Ładunki i urządzenia', trTR: 'Patlayıcı ve Aygıtlar',
  },
  Devices: {
    deDE: 'Geräte', frFR: 'Appareils', esES: 'Dispositivos', esMX: 'Dispositivos', itIT: 'Dispositivi', ptBR: 'Dispositivos',
    ruRU: 'Устройства', koKR: '장치', zhCN: '装置', zhTW: '裝置', jaJP: '装置', plPL: 'Urządzenia', trTR: 'Aygıtlar',
  },
  Device: {
    deDE: 'Gerät', frFR: 'Appareil', esES: 'Dispositivo', esMX: 'Dispositivo', itIT: 'Dispositivo', ptBR: 'Dispositivo',
    ruRU: 'Устройство', koKR: '장치', zhCN: '装置', zhTW: '裝置', jaJP: '装置', plPL: 'Urządzenie', trTR: 'Aygıt',
  },
  Junk: {
    deDE: 'Plunder', frFR: 'Camelote', esES: 'Chatarra', esMX: 'Chatarra', itIT: 'Cianfrusaglie', ptBR: 'Lixo',
    ruRU: 'Хлам', koKR: '잡동사니', zhCN: '垃圾', zhTW: '垃圾', jaJP: 'ガラクタ', plPL: 'Śmieci', trTR: 'Hurda',
  },
  Jewelcrafting: {
    deDE: 'Juwelierskunst', frFR: 'Joaillerie', esES: 'Joyería', esMX: 'Joyería', itIT: 'Oreficeria', ptBR: 'Joalheria',
    ruRU: 'Ювелирное дело', koKR: '보석세공', zhCN: '珠宝加工', zhTW: '珠寶設計', jaJP: '宝石細工', plPL: 'Jubilerstwo', trTR: 'Mücevhercilik',
  },
  Inscription: {
    deDE: 'Inschriftenkunde', frFR: 'Calligraphie', esES: 'Inscripción', esMX: 'Inscripción', itIT: 'Runografia', ptBR: 'Escrivania',
    ruRU: 'Начертание', koKR: '주문각인', zhCN: '铭文', zhTW: '銘文學', jaJP: '碑文', plPL: 'Inskrypcja', trTR: 'Yazıt',
  },
  Blacksmithing: {
    deDE: 'Schmiedekunst', frFR: 'Forge', esES: 'Herrería', esMX: 'Herrería', itIT: 'Forgiatura', ptBR: 'Ferraria',
    ruRU: 'Кузнечное дело', koKR: '대장기술', zhCN: '锻造', zhTW: '鍛造', jaJP: '鍛冶', plPL: 'Kowalstwo', trTR: 'Demircilik',
  },
  Leatherworking: {
    deDE: 'Lederverarbeitung', frFR: 'Travail du cuir', esES: 'Peletería', esMX: 'Peletería', itIT: 'Conciatura', ptBR: 'Couraria',
    ruRU: 'Кожевничество', koKR: '가죽세공', zhCN: '制皮', zhTW: '製皮', jaJP: '革細工', plPL: 'Kuśnierstwo', trTR: 'Dericilik',
  },
  Tailoring: {
    deDE: 'Schneiderei', frFR: 'Couture', esES: 'Sastrería', esMX: 'Sastrería', itIT: 'Sartoria', ptBR: 'Alfaiataria',
    ruRU: 'Портняжное дело', koKR: '재봉술', zhCN: '裁缝', zhTW: '裁縫', jaJP: '裁縫', plPL: 'Krawiectwo', trTR: 'Terzilik',
  },
  Engineering: {
    deDE: 'Ingenieurskunst', frFR: 'Ingénierie', esES: 'Ingeniería', esMX: 'Ingeniería', itIT: 'Ingegneria', ptBR: 'Engenharia',
    ruRU: 'Инженерное дело', koKR: '기계공학', zhCN: '工程学', zhTW: '工程學', jaJP: '工学', plPL: 'Inżynieria', trTR: 'Mühendislik',
  },
  'First Aid': {
    deDE: 'Erste Hilfe', frFR: 'Secourisme', esES: 'Primeros auxilios', esMX: 'Primeros auxilios', itIT: 'Primo Soccorso', ptBR: 'Primeiros Socorros',
    ruRU: 'Первая помощь', koKR: '응급치료', zhCN: '急救', zhTW: '急救', jaJP: '応急手当', plPL: 'Pierwsza pomoc', trTR: 'İlk Yardım',
  },
  Fishing: {
    deDE: 'Angeln', frFR: 'Pêche', esES: 'Pesca', esMX: 'Pesca', itIT: 'Pesca', ptBR: 'Pesca',
    ruRU: 'Рыбная ловля', koKR: '낚시', zhCN: '钓鱼', zhTW: '釣魚', jaJP: '釣り', plPL: 'Wędkarstwo', trTR: 'Balıkçılık',
  },
  'Fishing Pole': {
    deDE: 'Angel', frFR: 'Canne à pêche', esES: 'Caña de pescar', esMX: 'Caña de pescar', itIT: 'Canna da pesca', ptBR: 'Vara de Pescar',
    ruRU: 'Удочка', koKR: '낚싯대', zhCN: '鱼竿', zhTW: '釣魚竿', jaJP: '釣り竿', plPL: 'Wędka', trTR: 'Olta',
  },
  'Critical Strike': {
    deDE: 'Kritische Trefferwertung', frFR: 'Coup critique', esES: 'Golpe crítico', esMX: 'Golpe crítico', itIT: 'Indice di critico', ptBR: 'Acerto Crítico',
    ruRU: 'Крит. удар', koKR: '치명타 및 극대화', zhCN: '爆击', zhTW: '致命一擊', jaJP: 'クリティカル', plPL: 'Trafienie krytyczne', trTR: 'Kritik Vuruş',
  },
  Haste: {
    deDE: 'Tempo', frFR: 'Hâte', esES: 'Celeridad', esMX: 'Celeridad', itIT: 'Celerità', ptBR: 'Aceleração',
    ruRU: 'Скорость', koKR: '가속', zhCN: '急速', zhTW: '加速', jaJP: 'ヘイスト', plPL: 'Pośpiech', trTR: 'Hız',
  },
  Mastery: {
    deDE: 'Meisterschaft', frFR: 'Maîtrise', esES: 'Maestría', esMX: 'Maestría', itIT: 'Maestria', ptBR: 'Maestria',
    ruRU: 'Искусность', koKR: '특화', zhCN: '精通', zhTW: '精通', jaJP: '熟練', plPL: 'Mistrzostwo', trTR: 'Ustalık',
  },
  Versatility: {
    deDE: 'Vielseitigkeit', frFR: 'Polyvalence', esES: 'Versatilidad', esMX: 'Versatilidad', itIT: 'Versatilità', ptBR: 'Versatilidade',
    ruRU: 'Универсальность', koKR: '유연성', zhCN: '全能', zhTW: '臨機應變', jaJP: '汎用性', plPL: 'Wszechstronność', trTR: 'Çok Yönlülük',
  },
  Agility: {
    deDE: 'Beweglichkeit', frFR: 'Agilité', esES: 'Agilidad', esMX: 'Agilidad', itIT: 'Agilità', ptBR: 'Agilidade',
    ruRU: 'Ловкость', koKR: '민첩성', zhCN: '敏捷', zhTW: '敏捷', jaJP: '敏捷', plPL: 'Zręczność', trTR: 'Çeviklik',
  },
  Strength: {
    deDE: 'Stärke', frFR: 'Force', esES: 'Fuerza', esMX: 'Fuerza', itIT: 'Forza', ptBR: 'Força',
    ruRU: 'Сила', koKR: '힘', zhCN: '力量', zhTW: '力量', jaJP: '筋力', plPL: 'Siła', trTR: 'Güç',
  },
  Intellect: {
    deDE: 'Intelligenz', frFR: 'Intelligence', esES: 'Intelecto', esMX: 'Intelecto', itIT: 'Intelletto', ptBR: 'Intelecto',
    ruRU: 'Интеллект', koKR: '지능', zhCN: '智力', zhTW: '智力', jaJP: '知力', plPL: 'Intelekt', trTR: 'Zekâ',
  },
  Stamina: {
    deDE: 'Ausdauer', frFR: 'Endurance', esES: 'Aguante', esMX: 'Aguante', itIT: 'Tempra', ptBR: 'Vigor',
    ruRU: 'Выносливость', koKR: '체력', zhCN: '耐力', zhTW: '耐力', jaJP: 'スタミナ', plPL: 'Wytrzymałość', trTR: 'Dayanıklılık',
  },
  'Multiple Stats': {
    deDE: 'Mehrere Werte', frFR: 'Statistiques multiples', esES: 'Múltiples estadísticas', esMX: 'Múltiples estadísticas', itIT: 'Statistiche multiple', ptBR: 'Múltiplos Atributos',
    ruRU: 'Разные характеристики', koKR: '복합 능력치', zhCN: '多属性', zhTW: '多重屬性', jaJP: '複数ステータス', plPL: 'Wiele statystyk', trTR: 'Çoklu Özellik',
  },
  Head: {
    deDE: 'Kopf', frFR: 'Tête', esES: 'Cabeza', esMX: 'Cabeza', itIT: 'Testa', ptBR: 'Cabeça',
    ruRU: 'Голова', koKR: '머리', zhCN: '头部', zhTW: '頭部', jaJP: '頭', plPL: 'Głowa', trTR: 'Baş',
  },
  Neck: {
    deDE: 'Hals', frFR: 'Cou', esES: 'Cuello', esMX: 'Cuello', itIT: 'Collo', ptBR: 'Pescoço',
    ruRU: 'Шея', koKR: '목', zhCN: '颈部', zhTW: '頸部', jaJP: '首', plPL: 'Szyja', trTR: 'Boyun',
  },
  Shoulder: {
    deDE: 'Schulter', frFR: 'Épaule', esES: 'Hombro', esMX: 'Hombro', itIT: 'Spalle', ptBR: 'Ombro',
    ruRU: 'Плечо', koKR: '어깨', zhCN: '肩部', zhTW: '肩部', jaJP: '肩', plPL: 'Ramiona', trTR: 'Omuz',
  },
  Cloak: {
    deDE: 'Umhang', frFR: 'Cape', esES: 'Capa', esMX: 'Capa', itIT: 'Mantello', ptBR: 'Capa',
    ruRU: 'Спина', koKR: '등', zhCN: '披风', zhTW: '披風', jaJP: '背中', plPL: 'Płaszcz', trTR: 'Pelerin',
  },
  Chest: {
    deDE: 'Brust', frFR: 'Torse', esES: 'Pecho', esMX: 'Pecho', itIT: 'Torso', ptBR: 'Torso',
    ruRU: 'Грудь', koKR: '가슴', zhCN: '胸部', zhTW: '胸部', jaJP: '胸', plPL: 'Klatka', trTR: 'Göğüs',
  },
  Wrist: {
    deDE: 'Handgelenk', frFR: 'Poignets', esES: 'Muñecas', esMX: 'Muñecas', itIT: 'Polsi', ptBR: 'Pulsos',
    ruRU: 'Запястья', koKR: '손목', zhCN: '手腕', zhTW: '手腕', jaJP: '手首', plPL: 'Nadgarstki', trTR: 'Bilek',
  },
  Hands: {
    deDE: 'Hände', frFR: 'Mains', esES: 'Manos', esMX: 'Manos', itIT: 'Mani', ptBR: 'Mãos',
    ruRU: 'Кисти рук', koKR: '손', zhCN: '手', zhTW: '手', jaJP: '手', plPL: 'Dłonie', trTR: 'Eller',
  },
  Waist: {
    deDE: 'Taille', frFR: 'Taille', esES: 'Cintura', esMX: 'Cintura', itIT: 'Fianchi', ptBR: 'Cintura',
    ruRU: 'Пояс', koKR: '허리', zhCN: '腰部', zhTW: '腰部', jaJP: '腰', plPL: 'Pas', trTR: 'Bel',
  },
  Legs: {
    deDE: 'Beine', frFR: 'Jambes', esES: 'Piernas', esMX: 'Piernas', itIT: 'Gambe', ptBR: 'Pernas',
    ruRU: 'Ноги', koKR: '다리', zhCN: '腿部', zhTW: '腿部', jaJP: '脚', plPL: 'Nogi', trTR: 'Bacaklar',
  },
  Feet: {
    deDE: 'Füße', frFR: 'Pieds', esES: 'Pies', esMX: 'Pies', itIT: 'Piedi', ptBR: 'Pés',
    ruRU: 'Ступни', koKR: '발', zhCN: '脚', zhTW: '腳', jaJP: '足', plPL: 'Stopy', trTR: 'Ayaklar',
  },
  Finger: {
    deDE: 'Finger', frFR: 'Doigt', esES: 'Dedo', esMX: 'Dedo', itIT: 'Dito', ptBR: 'Dedo',
    ruRU: 'Палец', koKR: '손가락', zhCN: '手指', zhTW: '手指', jaJP: '指', plPL: 'Palec', trTR: 'Parmak',
  },
  Bag: {
    deDE: 'Behälter', frFR: 'Sac', esES: 'Bolsa', esMX: 'Bolsa', itIT: 'Borsa', ptBR: 'Bolsa',
    ruRU: 'Сумка', koKR: '가방', zhCN: '容器', zhTW: '容器', jaJP: 'バッグ', plPL: 'Torba', trTR: 'Çanta',
  },
  'Soul Bag': {
    deDE: 'Seelentasche', frFR: 'Sac d’âme', esES: 'Bolsa de almas', esMX: 'Bolsa de almas', itIT: 'Borsa d’anime', ptBR: 'Bolsa de Almas',
    ruRU: 'Сумка душ', koKR: '영혼의 가방', zhCN: '灵魂袋', zhTW: '靈魂袋', jaJP: 'ソウルバッグ', plPL: 'Torba dusz', trTR: 'Ruh Çantası',
  },
  'Herb Bag': {
    deDE: 'Kräutertasche', frFR: 'Sac d’herbes', esES: 'Bolsa de hierbas', esMX: 'Bolsa de hierbas', itIT: 'Borsa d’erbe', ptBR: 'Bolsa de Plantas',
    ruRU: 'Сумка травника', koKR: '약초 가방', zhCN: '草药袋', zhTW: '草藥包', jaJP: '薬草バッグ', plPL: 'Torba na zioła', trTR: 'Bitki Çantası',
  },
  'Enchanting Bag': {
    deDE: 'Verzauberertasche', frFR: 'Sac d’enchanteur', esES: 'Bolsa de encantamiento', esMX: 'Bolsa de encantamiento', itIT: 'Borsa da incantamento', ptBR: 'Bolsa de Encantamento',
    ruRU: 'Сумка зачаровывателя', koKR: '마법부여 가방', zhCN: '附魔材料袋', zhTW: '附魔包', jaJP: '付呪バッグ', plPL: 'Torba zaklinacza', trTR: 'Büyü Çantası',
  },
  'Engineering Bag': {
    deDE: 'Ingenieurstasche', frFR: 'Sac d’ingénieur', esES: 'Bolsa de ingeniería', esMX: 'Bolsa de ingeniería', itIT: 'Borsa da ingegnere', ptBR: 'Bolsa de Engenharia',
    ruRU: 'Сумка инженера', koKR: '기계공학 가방', zhCN: '工程学材料袋', zhTW: '工程包', jaJP: '工学バッグ', plPL: 'Torba inżyniera', trTR: 'Mühendislik Çantası',
  },
  'Gem Bag': {
    deDE: 'Edelsteintasche', frFR: 'Sac de gemmes', esES: 'Bolsa de gemas', esMX: 'Bolsa de gemas', itIT: 'Borsa di gemme', ptBR: 'Bolsa de Gemas',
    ruRU: 'Сумка ювелира', koKR: '보석 가방', zhCN: '宝石袋', zhTW: '寶石袋', jaJP: '宝石バッグ', plPL: 'Torba na klejnoty', trTR: 'Mücevher Çantası',
  },
  'Mining Bag': {
    deDE: 'Bergbautasche', frFR: 'Sac de mineur', esES: 'Bolsa de minería', esMX: 'Bolsa de minería', itIT: 'Borsa da minatore', ptBR: 'Bolsa de Mineração',
    ruRU: 'Шахтерская сумка', koKR: '채광 자루', zhCN: '矿石袋', zhTW: '礦石包', jaJP: '採掘バッグ', plPL: 'Torba górnika', trTR: 'Madencilik Çantası',
  },
  'Leatherworking Bag': {
    deDE: 'Lederertasche', frFR: 'Sac de travailleur du cuir', esES: 'Bolsa de peletería', esMX: 'Bolsa de peletería', itIT: 'Borsa da conciatore', ptBR: 'Bolsa de Couraria',
    ruRU: 'Сумка кожевника', koKR: '가죽세공 가방', zhCN: '制皮材料袋', zhTW: '製皮包', jaJP: '革細工バッグ', plPL: 'Torba kuśnierza', trTR: 'Dericilik Çantası',
  },
  'Inscription Bag': {
    deDE: 'Schreibertasche', frFR: 'Sac de calligraphe', esES: 'Bolsa de inscripción', esMX: 'Bolsa de inscripción', itIT: 'Borsa da runografo', ptBR: 'Bolsa de Escrivania',
    ruRU: 'Сумка начертателя', koKR: '주문각인 가방', zhCN: '铭文包', zhTW: '銘文包', jaJP: '碑文バッグ', plPL: 'Torba skryby', trTR: 'Yazıt Çantası',
  },
  'Tackle Box': {
    deDE: 'Fischkasten', frFR: 'Boîte de pêcheur', esES: 'Caja de aparejos', esMX: 'Caja de aparejos', itIT: 'Cassetta da pesca', ptBR: 'Caixa de Pesca',
    ruRU: 'Ящик рыболова', koKR: '낚시도구 가방', zhCN: '工具箱', zhTW: '釣具箱', jaJP: '釣り具箱', plPL: 'Skrzynka wędkarska', trTR: 'Olta Kutusu',
  },
  'Cooking Bag': {
    deDE: 'Kochbeutel', frFR: 'Sac de cuisinier', esES: 'Bolsa de cocina', esMX: 'Bolsa de cocina', itIT: 'Borsa da cucina', ptBR: 'Bolsa de Culinária',
    ruRU: 'Сумка повара', koKR: '요리 가방', zhCN: '烹饪包', zhTW: '烹飪包', jaJP: '料理バッグ', plPL: 'Torba kucharza', trTR: 'Aşçılık Çantası',
  },
  'Reagent Bag': {
    deDE: 'Reagenzientasche', frFR: 'Sac de composants', esES: 'Bolsa de componentes', esMX: 'Bolsa de componentes', itIT: 'Borsa di reagenti', ptBR: 'Bolsa de Reagentes',
    ruRU: 'Сумка для реагентов', koKR: '재료 가방', zhCN: '材料包', zhTW: '材料包', jaJP: '試薬バッグ', plPL: 'Torba na odczynniki', trTR: 'Malzeme Çantası',
  },
  Axe: {
    deDE: 'Axt', frFR: 'Hache', esES: 'Hacha', esMX: 'Hacha', itIT: 'Ascia', ptBR: 'Machado',
    ruRU: 'Топор', koKR: '도끼', zhCN: '斧', zhTW: '斧', jaJP: '斧', plPL: 'Topór', trTR: 'Balta',
  },
  Sword: {
    deDE: 'Schwert', frFR: 'Épée', esES: 'Espada', esMX: 'Espada', itIT: 'Spada', ptBR: 'Espada',
    ruRU: 'Меч', koKR: '도검', zhCN: '剑', zhTW: '劍', jaJP: '剣', plPL: 'Miecz', trTR: 'Kılıç',
  },
  Mace: {
    deDE: 'Streitkolben', frFR: 'Masse', esES: 'Maza', esMX: 'Maza', itIT: 'Mazza', ptBR: 'Maça',
    ruRU: 'Дробящее', koKR: '둔기', zhCN: '锤', zhTW: '錘', jaJP: 'メイス', plPL: 'Buława', trTR: 'Gürz',
  },
  Dagger: {
    deDE: 'Dolch', frFR: 'Dague', esES: 'Daga', esMX: 'Daga', itIT: 'Pugnale', ptBR: 'Adaga',
    ruRU: 'Кинжал', koKR: '단검', zhCN: '匕首', zhTW: '匕首', jaJP: '短剣', plPL: 'Sztylet', trTR: 'Hançer',
  },
  'Fist Weapon': {
    deDE: 'Faustwaffe', frFR: 'Arme de pugilat', esES: 'Arma de puño', esMX: 'Arma de puño', itIT: 'Tirapugni', ptBR: 'Arma de Punho',
    ruRU: 'Кистевое', koKR: '장착 무기', zhCN: '拳套', zhTW: '拳套', jaJP: '拳武器', plPL: 'Broń biała', trTR: 'Yumruk Silahı',
  },
  Polearm: {
    deDE: 'Stangenwaffe', frFR: 'Arme d’hast', esES: 'Arma de asta', esMX: 'Arma de asta', itIT: 'Arma ad asta', ptBR: 'Arma de Haste',
    ruRU: 'Древковое', koKR: '장창', zhCN: '长柄武器', zhTW: '長柄武器', jaJP: '長柄武器', plPL: 'Broń drzewcowa', trTR: 'Kargı',
  },
  Staff: {
    deDE: 'Stab', frFR: 'Bâton', esES: 'Bastón', esMX: 'Bastón', itIT: 'Bastone', ptBR: 'Cajado',
    ruRU: 'Посох', koKR: '지팡이', zhCN: '法杖', zhTW: '法杖', jaJP: '杖', plPL: 'Kostur', trTR: 'Asa',
  },
  Bow: {
    deDE: 'Bogen', frFR: 'Arc', esES: 'Arco', esMX: 'Arco', itIT: 'Arco', ptBR: 'Arco',
    ruRU: 'Лук', koKR: '활', zhCN: '弓', zhTW: '弓', jaJP: '弓', plPL: 'Łuk', trTR: 'Yay',
  },
  Crossbow: {
    deDE: 'Armbrust', frFR: 'Arbalète', esES: 'Ballesta', esMX: 'Ballesta', itIT: 'Balestra', ptBR: 'Besta',
    ruRU: 'Арбалет', koKR: '석궁', zhCN: '弩', zhTW: '弩', jaJP: 'クロスボウ', plPL: 'Kusza', trTR: 'Arbalet',
  },
  Gun: {
    deDE: 'Schusswaffe', frFR: 'Fusil', esES: 'Arma de fuego', esMX: 'Arma de fuego', itIT: 'Arma da fuoco', ptBR: 'Arma de Fogo',
    ruRU: 'Огнестрельное', koKR: '총', zhCN: '枪械', zhTW: '槍械', jaJP: '銃', plPL: 'Broń palna', trTR: 'Tüfek',
  },
  Wand: {
    deDE: 'Zauberstab', frFR: 'Baguette', esES: 'Varita', esMX: 'Varita', itIT: 'Bacchetta', ptBR: 'Varinha',
    ruRU: 'Жезл', koKR: '마법봉', zhCN: '魔杖', zhTW: '魔杖', jaJP: 'ワンド', plPL: 'Różdżka', trTR: 'Değnek',
  },
  Thrown: {
    deDE: 'Wurfwaffe', frFR: 'Arme de jet', esES: 'Arma arrojadiza', esMX: 'Arma arrojadiza', itIT: 'Arma da lancio', ptBR: 'Arremesso',
    ruRU: 'Метательное', koKR: '투척 무기', zhCN: '投掷武器', zhTW: '投擲武器', jaJP: '投擲武器', plPL: 'Broń miotana', trTR: 'Fırlatmalı',
  },
  'Two-Handed Weapon': {
    deDE: 'Zweihandwaffe', frFR: 'Arme à deux mains', esES: 'Arma de dos manos', esMX: 'Arma de dos manos', itIT: 'Arma a due mani', ptBR: 'Arma de Duas Mãos',
    ruRU: 'Двуручное оружие', koKR: '양손 무기', zhCN: '双手武器', zhTW: '雙手武器', jaJP: '両手武器', plPL: 'Broń dwuręczna', trTR: 'İki Elli Silah',
  },
  Weapon: {
    deDE: 'Waffe', frFR: 'Arme', esES: 'Arma', esMX: 'Arma', itIT: 'Arma', ptBR: 'Arma',
    ruRU: 'Оружие', koKR: '무기', zhCN: '武器', zhTW: '武器', jaJP: '武器', plPL: 'Broń', trTR: 'Silah',
  },
  Shield: {
    deDE: 'Schild', frFR: 'Bouclier', esES: 'Escudo', esMX: 'Escudo', itIT: 'Scudo', ptBR: 'Escudo',
    ruRU: 'Щит', koKR: '방패', zhCN: '盾牌', zhTW: '盾牌', jaJP: '盾', plPL: 'Tarcza', trTR: 'Kalkan',
  },
  'Shield/Off-hand': {
    deDE: 'Schild / Nebenhand', frFR: 'Bouclier / Main gauche', esES: 'Escudo / Mano izquierda', esMX: 'Escudo / Mano izquierda', itIT: 'Scudo / Mano secondaria', ptBR: 'Escudo / Mão Secundária',
    ruRU: 'Щит / Левая рука', koKR: '방패 / 보조장비', zhCN: '盾牌 / 副手', zhTW: '盾牌 / 副手', jaJP: '盾 / 副手', plPL: 'Tarcza / Lewa ręka', trTR: 'Kalkan / Sol El',
  },
  Mount: {
    deDE: 'Reittier', frFR: 'Monture', esES: 'Montura', esMX: 'Montura', itIT: 'Cavalcatura', ptBR: 'Montaria',
    ruRU: 'Транспорт', koKR: '탈것', zhCN: '坐骑', zhTW: '坐騎', jaJP: 'マウント', plPL: 'Wierzchowiec', trTR: 'Binek',
  },
  'Mount Equipment': {
    deDE: 'Reittierausrüstung', frFR: 'Équipement de monture', esES: 'Equipo de montura', esMX: 'Equipo de montura', itIT: 'Equipaggiamento cavalcatura', ptBR: 'Equipamento de Montaria',
    ruRU: 'Снаряжение для транспорта', koKR: '탈것 장비', zhCN: '坐骑装备', zhTW: '坐騎裝備', jaJP: 'マウント装備', plPL: 'Wyposażenie wierzchowca', trTR: 'Binek Ekipmanı',
  },
  Pet: {
    deDE: 'Haustier', frFR: 'Mascotte', esES: 'Mascota', esMX: 'Mascota', itIT: 'Mascotte', ptBR: 'Mascote',
    ruRU: 'Питомец', koKR: '애완동물', zhCN: '宠物', zhTW: '寵物', jaJP: 'ペット', plPL: 'Chowaniec', trTR: 'Evcil Hayvan',
  },
  'Companion Pets': {
    deDE: 'Haustiere', frFR: 'Mascottes', esES: 'Mascotas de duelo', esMX: 'Mascotas de duelo', itIT: 'Mascotte da compagnia', ptBR: 'Mascotes de Companhia',
    ruRU: 'Питомцы', koKR: '애완동물', zhCN: '小伙伴', zhTW: '戰寵', jaJP: 'コンパニオン', plPL: 'Chowańce', trTR: 'Yoldaş Hayvanlar',
  },
  BattlePet: {
    deDE: 'Kampfhaustier', frFR: 'Mascotte de combat', esES: 'Mascota de duelo', esMX: 'Mascota de duelo', itIT: 'Mascotte da combattimento', ptBR: 'Mascote de Batalha',
    ruRU: 'Боевой питомец', koKR: '전투 애완동물', zhCN: '战斗宠物', zhTW: '戰鬥寵物', jaJP: 'バトルペット', plPL: 'Chowaniec bojowy', trTR: 'Savaş Hayvanı',
  },
  Book: {
    deDE: 'Buch', frFR: 'Livre', esES: 'Libro', esMX: 'Libro', itIT: 'Libro', ptBR: 'Livro',
    ruRU: 'Книга', koKR: '책', zhCN: '书籍', zhTW: '書籍', jaJP: '本', plPL: 'Księga', trTR: 'Kitap',
  },
  Key: {
    deDE: 'Schlüssel', frFR: 'Clé', esES: 'Llave', esMX: 'Llave', itIT: 'Chiave', ptBR: 'Chave',
    ruRU: 'Ключ', koKR: '열쇠', zhCN: '钥匙', zhTW: '鑰匙', jaJP: '鍵', plPL: 'Klucz', trTR: 'Anahtar',
  },
  Holiday: {
    deDE: 'Feiertag', frFR: 'Événement', esES: 'Festivo', esMX: 'Festivo', itIT: 'Festività', ptBR: 'Feriado',
    ruRU: 'Праздник', koKR: '축제', zhCN: '节日', zhTW: '節慶', jaJP: '祝日', plPL: 'Święto', trTR: 'Etkinlik',
  },
  'Housing Dye': {
    deDE: 'Farbstoff', frFR: 'Teinture', esES: 'Tinte', esMX: 'Tinte', itIT: 'Tintura', ptBR: 'Tinta',
    ruRU: 'Краситель', koKR: '염료', zhCN: '染料', zhTW: '染料', jaJP: '染料', plPL: 'Barwnik', trTR: 'Boya',
  },
  Reagent: {
    deDE: 'Reagenz', frFR: 'Composant', esES: 'Componente', esMX: 'Componente', itIT: 'Reagente', ptBR: 'Reagente',
    ruRU: 'Реагент', koKR: '재료', zhCN: '材料', zhTW: '材料', jaJP: '試薬', plPL: 'Odczynnik', trTR: 'Malzeme',
  },
  Scrolls: {
    deDE: 'Schriftrollen', frFR: 'Parchemins', esES: 'Pergaminos', esMX: 'Pergaminos', itIT: 'Pergamene', ptBR: 'Pergaminhos',
    ruRU: 'Свитки', koKR: '두루마리', zhCN: '卷轴', zhTW: '卷軸', jaJP: '巻物', plPL: 'Zwoje', trTR: 'Parşömen',
  },
  'Vantus Runes': {
    deDE: 'Vantusrunen', frFR: 'Runes de Vantus', esES: 'Runas Vantus', esMX: 'Runas Vantus', itIT: 'Rune Vantus', ptBR: 'Runas Vântus',
    ruRU: 'Вантийские руны', koKR: '반투스 룬', zhCN: '凡图斯符文', zhTW: '梵陀符文', jaJP: 'ヴァンタスルーン', plPL: 'Runy Vantus', trTR: 'Vantus Rünü',
  },
  Permanent: {
    deDE: 'Dauerhaft', frFR: 'Permanent', esES: 'Permanente', esMX: 'Permanente', itIT: 'Permanente', ptBR: 'Permanente',
    ruRU: 'Постоянный', koKR: '영구', zhCN: '永久', zhTW: '永久', jaJP: '永続', plPL: 'Stałe', trTR: 'Kalıcı',
  },
  'Item Enhancement': {
    deDE: 'Gegenstandsverbesserung', frFR: 'Amélioration d’objet', esES: 'Mejora de objeto', esMX: 'Mejora de objeto', itIT: 'Potenziamento oggetto', ptBR: 'Melhoria de Item',
    ruRU: 'Улучшение', koKR: '아이템 강화', zhCN: '物品强化', zhTW: '物品強化', jaJP: 'アイテム強化', plPL: 'Ulepszenie', trTR: 'Eşya Geliştirme',
  },
  Quiver: {
    deDE: 'Köcher', frFR: 'Carquois', esES: 'Carcaj', esMX: 'Carcaj', itIT: 'Faretra', ptBR: 'Aljava',
    ruRU: 'Колчан', koKR: '화살통', zhCN: '箭袋', zhTW: '箭袋', jaJP: '矢筒', plPL: 'Kołczan', trTR: 'Sadak',
  },
  'Ammo Pouch': {
    deDE: 'Munitionsbeutel', frFR: 'Giberne', esES: 'Faltriquera de munición', esMX: 'Faltriquera de munición', itIT: 'Borsa di munizioni', ptBR: 'Bornal de Munição',
    ruRU: 'Подсумок', koKR: '탄약 주머니', zhCN: '弹药袋', zhTW: '彈藥袋', jaJP: '弾薬ポーチ', plPL: 'Ładownica', trTR: 'Mühimmat Kesesi',
  },
  Arrow: {
    deDE: 'Pfeil', frFR: 'Flèche', esES: 'Flecha', esMX: 'Flecha', itIT: 'Freccia', ptBR: 'Flecha',
    ruRU: 'Стрела', koKR: '화살', zhCN: '箭', zhTW: '箭', jaJP: '矢', plPL: 'Strzała', trTR: 'Ok',
  },
  Bullet: {
    deDE: 'Kugel', frFR: 'Balle', esES: 'Bala', esMX: 'Bala', itIT: 'Proiettile', ptBR: 'Projétil',
    ruRU: 'Пуля', koKR: '탄환', zhCN: '子弹', zhTW: '子彈', jaJP: '弾', plPL: 'Pocisk', trTR: 'Mermi',
  },
  Idol: {
    deDE: 'Götze', frFR: 'Idole', esES: 'Ídolo', esMX: 'Ídolo', itIT: 'Idolo', ptBR: 'Ídolo',
    ruRU: 'Идол', koKR: '우상', zhCN: '神像', zhTW: '塑像', jaJP: '偶像', plPL: 'Bożek', trTR: 'Put',
  },
  Libram: {
    deDE: 'Buchband', frFR: 'Libram', esES: 'Tratado', esMX: 'Tratado', itIT: 'Tomo', ptBR: 'Livram',
    ruRU: 'Манускрипт', koKR: '성서', zhCN: '圣契', zhTW: '聖契', jaJP: '聖典', plPL: 'Libram', trTR: 'Kitabe',
  },
  Totem: {
    deDE: 'Totem', frFR: 'Totem', esES: 'Tótem', esMX: 'Tótem', itIT: 'Totem', ptBR: 'Totem',
    ruRU: 'Тотем', koKR: '토템', zhCN: '图腾', zhTW: '圖騰', jaJP: 'トーテム', plPL: 'Totem', trTR: 'Totem',
  },
  Consumable: {
    deDE: 'Verbrauchbar', frFR: 'Consommable', esES: 'Consumible', esMX: 'Consumible', itIT: 'Consumabile', ptBR: 'Consumível',
    ruRU: 'Расходуемое', koKR: '소비용품', zhCN: '消耗品', zhTW: '消耗品', jaJP: '消費アイテム', plPL: 'Jednorazowe', trTR: 'Tüketilebilir',
  },
  Miscellaneous: {
    deDE: 'Verschiedenes', frFR: 'Divers', esES: 'Miscelánea', esMX: 'Miscelánea', itIT: 'Varie', ptBR: 'Diversos',
    ruRU: 'Разное', koKR: '기타', zhCN: '其他', zhTW: '其他', jaJP: 'その他', plPL: 'Różne', trTR: 'Çeşitli',
  },
  Misc: {
    deDE: 'Verschiedenes', frFR: 'Divers', esES: 'Miscelánea', esMX: 'Miscelánea', itIT: 'Varie', ptBR: 'Diversos',
    ruRU: 'Разное', koKR: '기타', zhCN: '其他', zhTW: '其他', jaJP: 'その他', plPL: 'Różne', trTR: 'Çeşitli',
  },
  Armor: {
    deDE: 'Rüstung', frFR: 'Armure', esES: 'Armadura', esMX: 'Armadura', itIT: 'Armatura', ptBR: 'Armadura',
    ruRU: 'Доспехи', koKR: '방어구', zhCN: '护甲', zhTW: '護甲', jaJP: '防具', plPL: 'Pancerz', trTR: 'Zırh',
  },
  Quest: {
    deDE: 'Auftrag', frFR: 'Quête', esES: 'Misión', esMX: 'Misión', itIT: 'Missione', ptBR: 'Missão',
    ruRU: 'Задание', koKR: '퀘스트', zhCN: '任务', zhTW: '任務', jaJP: 'クエスト', plPL: 'Zadanie', trTR: 'Görev',
  },
  'Trade Goods (OBSOLETE)': {
    deDE: 'Handelswaren (VERALTET)', frFR: 'Artisanat (OBSOLÈTE)', esES: 'Objetos de comercio (OBSOLETO)', esMX: 'Objetos de comercio (OBSOLETO)',
    itIT: 'Beni commerciali (OBSOLETO)', ptBR: 'Bens Comerciais (OBSOLETO)', ruRU: 'Хозтовары (УСТАР.)', koKR: '직업용품(구)',
    zhCN: '商品 (旧)', zhTW: '交易物品 (舊)', jaJP: '取引商品 (旧)', plPL: 'Towary (PRZESTARZAŁE)', trTR: 'Ticari Mal (ESKİ)',
  },
  Warrior: {
    deDE: 'Krieger', frFR: 'Guerrier', esES: 'Guerrero', esMX: 'Guerrero', itIT: 'Guerriero', ptBR: 'Guerreiro',
    ruRU: 'Воин', koKR: '전사', zhCN: '战士', zhTW: '戰士', jaJP: 'ウォリアー', plPL: 'Wojownik', trTR: 'Savaşçı',
  },
  Paladin: {
    deDE: 'Paladin', frFR: 'Paladin', esES: 'Paladín', esMX: 'Paladín', itIT: 'Paladino', ptBR: 'Paladino',
    ruRU: 'Паладин', koKR: '성기사', zhCN: '圣骑士', zhTW: '聖騎士', jaJP: 'パラディン', plPL: 'Paladyn', trTR: 'Şövalye',
  },
  Hunter: {
    deDE: 'Jäger', frFR: 'Chasseur', esES: 'Cazador', esMX: 'Cazador', itIT: 'Cacciatore', ptBR: 'Caçador',
    ruRU: 'Охотник', koKR: '사냥꾼', zhCN: '猎人', zhTW: '獵人', jaJP: 'ハンター', plPL: 'Łowca', trTR: 'Avcı',
  },
  Rogue: {
    deDE: 'Schurke', frFR: 'Voleur', esES: 'Pícaro', esMX: 'Pícaro', itIT: 'Ladro', ptBR: 'Ladino',
    ruRU: 'Разбойник', koKR: '도적', zhCN: '潜行者', zhTW: '盜賊', jaJP: 'ローグ', plPL: 'Łotr', trTR: 'Haydut',
  },
  Priest: {
    deDE: 'Priester', frFR: 'Prêtre', esES: 'Sacerdote', esMX: 'Sacerdote', itIT: 'Sacerdote', ptBR: 'Sacerdote',
    ruRU: 'Жрец', koKR: '사제', zhCN: '牧师', zhTW: '牧師', jaJP: 'プリースト', plPL: 'Kapłan', trTR: 'Rahip',
  },
  'Death Knight': {
    deDE: 'Todesritter', frFR: 'Chevalier de la mort', esES: 'Caballero de la Muerte', esMX: 'Caballero de la Muerte', itIT: 'Cavaliere della Morte', ptBR: 'Cavaleiro da Morte',
    ruRU: 'Рыцарь смерти', koKR: '죽음의 기사', zhCN: '死亡骑士', zhTW: '死亡騎士', jaJP: 'デスナイト', plPL: 'Rycerz Śmierci', trTR: 'Ölüm Şövalyesi',
  },
  Shaman: {
    deDE: 'Schamane', frFR: 'Chaman', esES: 'Chamán', esMX: 'Chamán', itIT: 'Sciamano', ptBR: 'Xamã',
    ruRU: 'Шаман', koKR: '주술사', zhCN: '萨满祭司', zhTW: '薩滿', jaJP: 'シャーマン', plPL: 'Szaman', trTR: 'Şaman',
  },
  Mage: {
    deDE: 'Magier', frFR: 'Mage', esES: 'Mago', esMX: 'Mago', itIT: 'Mago', ptBR: 'Mago',
    ruRU: 'Маг', koKR: '마법사', zhCN: '法师', zhTW: '法師', jaJP: 'メイジ', plPL: 'Mag', trTR: 'Büyücü',
  },
  Warlock: {
    deDE: 'Hexenmeister', frFR: 'Démoniste', esES: 'Brujo', esMX: 'Brujo', itIT: 'Stregone', ptBR: 'Bruxo',
    ruRU: 'Чернокнижник', koKR: '흑마법사', zhCN: '术士', zhTW: '術士', jaJP: 'ウォーロック', plPL: 'Czarnoksiężnik', trTR: 'Cadı',
  },
  Monk: {
    deDE: 'Mönch', frFR: 'Moine', esES: 'Monje', esMX: 'Monje', itIT: 'Monaco', ptBR: 'Monge',
    ruRU: 'Монах', koKR: '수도사', zhCN: '武僧', zhTW: '武僧', jaJP: 'モンク', plPL: 'Mnich', trTR: 'Keşiş',
  },
  Druid: {
    deDE: 'Druide', frFR: 'Druide', esES: 'Druida', esMX: 'Druida', itIT: 'Druido', ptBR: 'Druida',
    ruRU: 'Друид', koKR: '드루이드', zhCN: '德鲁伊', zhTW: '德魯伊', jaJP: 'ドルイド', plPL: 'Druid', trTR: 'Druid',
  },
  'Demon Hunter': {
    deDE: 'Dämonenjäger', frFR: 'Chasseur de démons', esES: 'Cazador de demonios', esMX: 'Cazador de demonios', itIT: 'Cacciatore di Demoni', ptBR: 'Caçador de Demônios',
    ruRU: 'Охотник на демонов', koKR: '악마사냥꾼', zhCN: '恶魔猎手', zhTW: '惡魔獵人', jaJP: 'デーモンハンター', plPL: 'Łowca Demonów', trTR: 'İblis Avcısı',
  },
  'Trade Goods': {
    deDE: 'Handelswaren', frFR: 'Artisanat', esES: 'Objetos comerciales', esMX: 'Objetos comerciales', itIT: 'Beni commerciali', ptBR: 'Mercadorias',
    ruRU: 'Хозтовары', koKR: '직업용품', zhCN: '商品', zhTW: '交易物品', jaJP: '取引商品', plPL: 'Towary', trTR: 'Ticari Mallar',
  },
  Containers: {
    deDE: 'Behälter', frFR: 'Conteneurs', esES: 'Contenedores', esMX: 'Contenedores', itIT: 'Contenitori', ptBR: 'Recipientes',
    ruRU: 'Сумки', koKR: '가방', zhCN: '容器', zhTW: '容器', jaJP: 'コンテナ', plPL: 'Pojemniki', trTR: 'Konteynerler',
  },
  Consumables: {
    deDE: 'Verbrauchbare Gegenstände', frFR: 'Consommables', esES: 'Consumibles', esMX: 'Consumibles', itIT: 'Consumabili', ptBR: 'Consumíveis',
    ruRU: 'Расходуемые', koKR: '소비용품', zhCN: '消耗品', zhTW: '消耗品', jaJP: '消費アイテム', plPL: 'Przedmioty użytkowe', trTR: 'Tüketilebilir Eşyalar',
  },
  Weapons: {
    deDE: 'Waffen', frFR: 'Armes', esES: 'Armas', esMX: 'Armas', itIT: 'Armi', ptBR: 'Armas',
    ruRU: 'Оружие', koKR: '무기', zhCN: '武器', zhTW: '武器', jaJP: '武器', plPL: 'Broń', trTR: 'Silahlar',
  },
  Gems: {
    deDE: 'Edelsteine', frFR: 'Gemmes', esES: 'Gemas', esMX: 'Gemas', itIT: 'Gemme', ptBR: 'Gemas',
    ruRU: 'Самоцветы', koKR: '보석', zhCN: '宝石', zhTW: '寶石', jaJP: '宝石', plPL: 'Klejnoty', trTR: 'Mücevherler',
  },
  Glyphs: {
    deDE: 'Glyphen', frFR: 'Glyphes', esES: 'Glifos', esMX: 'Glifos', itIT: 'Glifi', ptBR: 'Glifos',
    ruRU: 'Символы', koKR: '문양', zhCN: '雕文', zhTW: '雕紋', jaJP: '紋章', plPL: 'Glify', trTR: 'Glifler',
  },
  Recipes: {
    deDE: 'Rezepte', frFR: 'Recettes', esES: 'Recetas', esMX: 'Recetas', itIT: 'Ricette', ptBR: 'Receitas',
    ruRU: 'Рецепты', koKR: '조제법', zhCN: '配方', zhTW: '配方', jaJP: 'レシピ', plPL: 'Receptury', trTR: 'Tarifler',
  },
  'Quest Items': {
    deDE: 'Questgegenstände', frFR: 'Objets de quête', esES: 'Objetos de misión', esMX: 'Objetos de misión', itIT: 'Oggetti missione', ptBR: 'Itens de Missão',
    ruRU: 'Предметы для заданий', koKR: '퀘스트 아이템', zhCN: '任务物品', zhTW: '任務物品', jaJP: 'クエストアイテム', plPL: 'Przedmioty misji', trTR: 'Görev Eşyaları',
  },
  'Profession Equipment': {
    deDE: 'Berufsausrüstung', frFR: 'Équipement de métier', esES: 'Equipo de profesión', esMX: 'Equipo de profesión', itIT: 'Equipaggiamento professioni', ptBR: 'Equipamento de Profissão',
    ruRU: 'Снаряжение для профессий', koKR: '전문 기술 장비', zhCN: '专业装备', zhTW: '專業裝備', jaJP: '専門装備', plPL: 'Sprzęt do profesji', trTR: 'Meslek Ekipmanı',
  },
  'Battle Pets': {
    deDE: 'Kampfhaustiere', frFR: 'Mascottes de combat', esES: 'Mascotas de duelo', esMX: 'Mascotas de duelo', itIT: 'Mascotte da combattimento', ptBR: 'Mascotes de Batalha',
    ruRU: 'Боевые питомцы', koKR: '전투 애완동물', zhCN: '战斗宠物', zhTW: '戰鬥寵物', jaJP: 'バトルペット', plPL: 'Chowańce bojowe', trTR: 'Savaş Hayvanları',
  },
  Projectile: {
    deDE: 'Projektil', frFR: 'Projectile', esES: 'Proyectil', esMX: 'Proyectil', itIT: 'Proiettile', ptBR: 'Projétil',
    ruRU: 'Боеприпасы', koKR: '투사체', zhCN: '弹药', zhTW: '彈藥', jaJP: '弾薬', plPL: 'Amunicja', trTR: 'Mermi',
  },
  Unclassified: {
    deDE: 'Nicht klassifiziert', frFR: 'Non classé', esES: 'Sin clasificar', esMX: 'Sin clasificar', itIT: 'Non classificato', ptBR: 'Não classificado',
    ruRU: 'Без категории', koKR: '미분류', zhCN: '未分类', zhTW: '未分類', jaJP: '未分類', plPL: 'Niesklasyfikowane', trTR: 'Sınıflandırılmamış',
  },
};

const LOWERCASE_INDEX = new Map<string, LocaleLabelMap>();
for (const [key, map] of Object.entries(SUBCLASS_TRANSLATIONS)) {
  LOWERCASE_INDEX.set(key.toLowerCase(), map);
}

// Singular names Blizzard uses for some classes; they share the plural's translations.
const SINGULAR_ALIASES: Record<string, string> = {
  Gem: 'Gems',
  Recipe: 'Recipes',
  Glyph: 'Glyphs',
  'Battle Pet': 'Battle Pets',
  Container: 'Containers',
};
for (const [alias, target] of Object.entries(SINGULAR_ALIASES)) {
  LOWERCASE_INDEX.set(alias.toLowerCase(), SUBCLASS_TRANSLATIONS[target]!);
}

/**
 * Translates Blizzard catalog class/subclass labels such as "Other", "Cloth",
 * "Metal & Stone", or "Cooking" into the active UI language.
 */
export function localizeCatalogLabel(
  rawLabel: string | undefined | null,
  lang: LanguageCode = getActiveLanguage(),
): string {
  const trimmed = rawLabel?.trim();
  if (!trimmed) return t('UNCLASSIFIED');
  const map = SUBCLASS_TRANSLATIONS[trimmed] ?? LOWERCASE_INDEX.get(trimmed.toLowerCase());
  if (map && map[lang]) return map[lang]!;
  return trimmed;
}
