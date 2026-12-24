import type { MenuCategoryDto, MenuItemDto } from '../../api/menu';

/** Tolerate a mobile keyboard without Turkish letters, as well as Turkish case rules. */
function searchKey(input: string) {
  return input
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/ı/g, 'i')
    .trim();
}
export function filterMenu(categories: MenuCategoryDto[], search: string, categoryId: string) {
  const words = searchKey(search).split(/\s+/).filter(Boolean);
  return categories
    .filter((c) => !categoryId || c.id === categoryId)
    .map((category) => ({
      ...category,
      items: category.items.filter((item) => {
        const haystack = searchKey([category.name, item.name, item.description ?? ''].join(' '));
        return words.every((word) => haystack.includes(word));
      }),
    }))
    .filter((category) => category.items.length > 0);
}

/** A displayed basket price is not consent to a new price, removed option, or unavailable item. */
export function cartIssue(item: MenuItemDto | undefined, optionIds: string[], priceSeen: number) {
  if (!item || !item.isActive || item.isOutOfStock) return 'Ürün şu anda sipariş edilemiyor.';
  const groups = item.optionGroups ?? [],
    wanted = new Set(optionIds),
    found = new Set<string>();
  let priceInKurus = Math.round(Number(item.price) * 100);
  for (const g of groups) {
    let count = 0;
    for (const option of g.options)
      if (wanted.has(option.id)) {
        found.add(option.id);
        count++;
        priceInKurus += Math.round(Number(option.priceDelta) * 100);
      }
    if (
      (g.isRequired && count < Math.max(1, g.minSelect)) ||
      (count > 0 && count < g.minSelect) ||
      count > g.maxSelect
    )
      return 'Ürünün seçenekleri değişti.';
  }
  if (found.size !== wanted.size) return 'Seçtiğiniz seçenek artık menüde yok.';
  if (!Number.isSafeInteger(priceInKurus) || priceInKurus !== Math.round(priceSeen * 100))
    return 'Ürünün fiyatı değişti.';
  return null;
}
