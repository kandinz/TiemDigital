export interface SortableCatalogItem {
  name: string;
  costVnd: number;
  stockCount: number | null;
  available: boolean;
}

/** Sản phẩm NCC còn bán được; tồn kho null nghĩa là NCC không công bố số lượng. */
export function isCatalogItemInStock(item: Pick<SortableCatalogItem, 'available' | 'stockCount'>): boolean {
  return item.available && item.stockCount !== 0;
}

/** Còn hàng lên trước, rồi giá rẻ nhất; giá 0 là NCC chưa báo giá nên xếp sau các món có giá. */
export function compareCatalogItems(a: SortableCatalogItem, b: SortableCatalogItem): number {
  return (
    Number(isCatalogItemInStock(b)) - Number(isCatalogItemInStock(a)) ||
    Number(b.costVnd > 0) - Number(a.costVnd > 0) ||
    a.costVnd - b.costVnd ||
    a.name.localeCompare(b.name, 'vi', { numeric: true })
  );
}
