/**
 * Platform Admin — shared K1–K8 route helpers.
 */
import { NextRequest, NextResponse } from 'next/server'
import type { ZodType } from 'zod'
import { sageErrorResponse } from './route-helpers'

export function institutionalClassificationResponse(error: unknown): NextResponse | null {
  if (error instanceof Error && /actor kind is required|missing or unknown|conflicts with the authenticated/i.test(error.message)) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'ACTOR_CLASSIFICATION_REQUIRED',
          message: 'SAGE authenticated actor kind is required: authentication classification is missing or unknown',
        },
      },
      { status: 403 },
    )
  }
  return null
}

export function institutionalErrorResponse(error: unknown): NextResponse {
  return institutionalClassificationResponse(error) ?? sageErrorResponse(error)
}

export function requireIdempotencyKey(request: NextRequest): NextResponse | null {
  const idempotencyKey = request.headers.get('Idempotency-Key')
  if (!idempotencyKey || idempotencyKey.trim().length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key header is required' },
      },
      { status: 400 },
    )
  }
  return null
}

export async function parseStrictBody<T>(
  request: NextRequest,
  schema: ZodType<T>,
  invalidMessage: string,
): Promise<{ data: T } | { response: NextResponse }> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return {
      response: NextResponse.json(
        { ok: false, error: { code: 'INVALID_JSON', message: 'Body must be JSON' } },
        { status: 400 },
      ),
    }
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return {
      response: NextResponse.json(
        {
          ok: false,
          error: {
            code: 'VALIDATION_FAILED',
            message: invalidMessage,
            details: parsed.error.flatten(),
          },
        },
        { status: 400 },
      ),
    }
  }
  return { data: parsed.data }
}
