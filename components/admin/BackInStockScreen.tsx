'use client'

// The page a product's "N waiting" link opens. The same list as the "Back in
// stock" filter on Product questions (BackInStockList), filtered to one product.
import { BackInStockList } from '@/modules/shop/components/admin/BackInStockList'

export function BackInStockScreen({ productId }: { productId?: string }) {
  return (
    <div>
      <div className="page-header"><h1 className="page-title">Back-in-stock requests</h1></div>
      <BackInStockList productId={productId} />
    </div>
  )
}
