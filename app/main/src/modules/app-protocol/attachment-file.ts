import type {AttachmentMediaType} from '@uz/contract/attachments'

import {readFile} from 'node:fs/promises'

const ATTACHMENT_HOST = 'unimatrix-zero'

interface Original {
  path: string
  mediaType: AttachmentMediaType
}

export type OriginalLookup = (id: string) => Original | null

const ATTACHMENT_PATH = /^\/attachments\/([\da-f-]{36})$/u

/**
 * On every response, so nothing served runs as a page unless its response
 * replaces this CSP (ADR 0014).
 */
export const LOCKED_DOWN = {
  'Content-Security-Policy': 'sandbox',
  'X-Content-Type-Options': 'nosniff',
}

/**
 * Never `application/pdf`: Chromium's PDF viewer would show it in a frame
 * (ADR 0014).
 */
export const AS_DOWNLOAD = {
  'Content-Type': 'application/octet-stream',
  'Content-Disposition': 'attachment',
}

export const AS_TEXT = {'Content-Type': 'text/plain; charset=utf-8'}

function refused(status: 403 | 404) {
  return new Response(null, {status, headers: LOCKED_DOWN})
}

function typeHeaders(mediaType: AttachmentMediaType) {
  if (mediaType === 'application/pdf') return AS_DOWNLOAD

  return mediaType === 'text/plain' ? AS_TEXT : {'Content-Type': mediaType}
}

export async function attachmentResponse(
  request: Request,
  lookup: OriginalLookup
): Promise<Response> {
  const url = new URL(request.url)

  if (
    url.host !== ATTACHMENT_HOST ||
    !['GET', 'HEAD'].includes(request.method)
  ) {
    return refused(403)
  }

  const id = ATTACHMENT_PATH.exec(url.pathname)?.[1]
  const original = id === undefined ? null : lookup(id)

  if (!original) return refused(404)

  let body: Uint8Array

  try {
    body = await readFile(original.path)
  } catch {
    return refused(404)
  }

  return new Response(request.method === 'HEAD' ? null : body, {
    headers: {
      ...LOCKED_DOWN,
      ...typeHeaders(original.mediaType),
      'Content-Length': String(body.byteLength),
    },
  })
}
