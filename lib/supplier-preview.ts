import { createHmac, timingSafeEqual } from 'crypto'
import { cookies } from 'next/headers'
import { prisma } from '@/lib/db/prisma'
import { getSessionSecret } from '@/lib/config/env'
import type { ShpProduct } from '@/modules/shop/lib/types'

// Supplier preview: a password the owner sets on one DRAFT product so people
// without an account (a supplier, a partner) can see its page before it goes on
// sale. See migrations/083_supplier_preview_password.sql.
//
// The password lives in shp_products.preview_password and deliberately never on
// ShpProduct: that type is handed to the public product payload whole, and a
// column mapped onto it would ride out to every visitor. Everything that reads
// or writes it goes through this file.
//
// Once someone types the right password the browser gets one httpOnly cookie,
// PREVIEW_COOKIE, holding "<productId>.<mac>" pairs. The mac is an HMAC of the
// product id AND the password under SESSION_SECRET, so:
//   - nobody can mint one without the password and the secret;
//   - changing or removing the password shuts out every browser it was given to,
//     with no table of grants to tidy up.
// The cookie name is declared in cactus.module.json's cacheBypassCookies, so a
// request carrying it is never served from (or stored in) the shared page store.

export const PREVIEW_COOKIE = 'cactus_shop_preview'
const PREVIEW_COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60
// A browser previewing more drafts than this drops the oldest. Keeps the cookie
// far below the 4KB browsers allow.
const MAX_GRANTS = 20

export const PREVIEW_PASSWORD_MIN = 6
export const PREVIEW_PASSWORD_MAX = 100

/** Only a plain draft can be previewed this way. */
export function isSupplierPreviewable(product: Pick<ShpProduct, 'status' | 'catalogueHidden' | 'partsOnly'>): boolean {
  return product.status === 'DRAFT' && !product.catalogueHidden && !product.partsOnly
}

export async function getProductPreviewPassword(productId: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ preview_password: string | null }>>`
    SELECT "preview_password" FROM "shp_products" WHERE "id" = ${productId} LIMIT 1
  `
  const value = rows[0]?.preview_password
  return value ? value : null
}

export async function setProductPreviewPassword(productId: string, password: string | null): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "shp_products" SET "preview_password" = ${password} WHERE "id" = ${productId}
  `
}

export function previewGrantMac(productId: string, password: string): string {
  return createHmac('sha256', getSessionSecret()).update(`shop-supplier-preview:${productId}:${password}`).digest('base64url')
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Constant-time check of a typed password against the stored one. */
export function previewPasswordMatches(typed: string, stored: string): boolean {
  // Compare macs rather than the raw strings so the lengths compared are always
  // equal and the comparison leaks nothing about the stored password's length.
  return sameText(previewGrantMac('compare', typed.trim()), previewGrantMac('compare', stored))
}

/** Parse the cookie value into productId -> mac, oldest first. Anything malformed is dropped. */
export function parsePreviewCookie(value: string | undefined): Map<string, string> {
  const grants = new Map<string, string>()
  if (!value) return grants
  for (const part of value.split(',')) {
    const dot = part.indexOf('.')
    if (dot <= 0 || dot === part.length - 1) continue
    grants.set(part.slice(0, dot), part.slice(dot + 1))
  }
  return grants
}

export function serialisePreviewCookie(grants: Map<string, string>): string {
  return [...grants].slice(-MAX_GRANTS).map(([id, mac]) => `${id}.${mac}`).join(',')
}

/**
 * Whether this visitor has typed the right password for this draft. Reads a
 * cookie, so only call it on the draft path - an Active product's page must not
 * pay for it.
 */
export async function hasSupplierPreviewAccess(product: Pick<ShpProduct, 'id' | 'status' | 'catalogueHidden' | 'partsOnly'>): Promise<boolean> {
  if (!isSupplierPreviewable(product)) return false
  const grants = parsePreviewCookie((await cookies()).get(PREVIEW_COOKIE)?.value)
  const mac = grants.get(product.id)
  if (!mac) return false
  const password = await getProductPreviewPassword(product.id)
  if (!password) return false
  return sameText(mac, previewGrantMac(product.id, password))
}

/** Whether a visitor without access should be asked for a password rather than shown a 404. */
export async function supplierPreviewAvailable(product: Pick<ShpProduct, 'id' | 'status' | 'catalogueHidden' | 'partsOnly'>): Promise<boolean> {
  if (!isSupplierPreviewable(product)) return false
  return (await getProductPreviewPassword(product.id)) !== null
}

/** Add this product's grant to the visitor's cookie. Call from a route handler only. */
export async function grantSupplierPreview(productId: string, password: string): Promise<void> {
  const jar = await cookies()
  const grants = parsePreviewCookie(jar.get(PREVIEW_COOKIE)?.value)
  grants.delete(productId)
  grants.set(productId, previewGrantMac(productId, password))
  jar.set(PREVIEW_COOKIE, serialisePreviewCookie(grants), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: PREVIEW_COOKIE_MAX_AGE_S,
  })
}
