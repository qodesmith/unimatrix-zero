import type {ReactNode} from 'react'

import {DOWNLOAD_PAGE} from '@uz/contract/updates'

export function ExternalLink({
  href,
  children,
}: {
  href: string
  children: ReactNode
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-primary underline-offset-4 hover:underline"
    >
      {children}
    </a>
  )
}

export function DownloadPageLink() {
  return <ExternalLink href={DOWNLOAD_PAGE}>unimatrixzero.dev</ExternalLink>
}
