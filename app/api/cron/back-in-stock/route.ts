import { NextRequest, NextResponse } from 'next/server'
import { errorResponse } from '@/lib/utils'
import { sendDueBackInStockAlerts } from '@/modules/shop/lib/back-in-stock-trigger'

// Every half hour (manifest cronJobs). Sends every waiting back-in-stock alert
// whose product or variation is buyable again, however the stock got there:
// a supplier feed, a variation edited on its own screen, a spreadsheet import.
// A shop with nobody waiting runs one indexed query and stops. See
// lib/back-in-stock-trigger.ts.
async function handle(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return errorResponse('CRON_SECRET is not configured', 503)
  const auth = request.headers.get('authorization')
  if (auth !== `Bearer ${secret}`) return errorResponse('Unauthorized', 401)

  const run = await sendDueBackInStockAlerts()
  // A failure is said in words for the Schedules page, and the ones that did
  // not go are back in the queue for the next run.
  const error = run.failed > 0
    ? `${run.failed} back-in-stock email${run.failed === 1 ? '' : 's'} did not send (${run.lastError ?? 'unknown error'}); ${run.failed === 1 ? 'it' : 'they'} will be tried again on the next run.`
    : null
  return NextResponse.json(
    { ok: error === null, ...(error ? { error } : {}), sent: run.sent, failed: run.failed },
    { status: error === null ? 200 : 500 },
  )
}

export async function GET(request: NextRequest) {
  return handle(request)
}

export async function POST(request: NextRequest) {
  return handle(request)
}
