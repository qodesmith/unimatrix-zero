import type {Attachment} from '@uz/contract/attachments'
import type {Command} from '@uz/contract/commands'

import {
  AttachmentMediaTypeSchema,
  FOLDER_MEDIA_TYPE,
} from '@uz/contract/attachments'

type AttachmentAdd = Extract<Command, {type: 'attachment.add'}>

function mediaTypeOf(type = '') {
  const known = AttachmentMediaTypeSchema.safeParse(type).data

  if (known && known !== FOLDER_MEDIA_TYPE) return known

  return type.startsWith('text/') ? 'text/plain' : 'application/octet-stream'
}

export function fakeAttachments() {
  const attachments = new Map<string, Attachment>()
  const dropped = new Map<string, File>()

  function keep({file, shrunk}: AttachmentAdd) {
    const from = file.type === 'dropped' ? dropped.get(file.fileId) : null

    const attachment: Attachment = {
      id: crypto.randomUUID(),
      name: from?.name ?? (file.type === 'pasted' ? file.name : 'file'),
      mediaType: mediaTypeOf(from?.type),
      size: from?.size ?? (file.type === 'pasted' ? file.bytes.byteLength : 0),
      shrunkSize: shrunk?.byteLength ?? null,
      folderPath: null,
      missing: false,
      extraction: null,
    }

    attachments.set(attachment.id, attachment)

    return attachment
  }

  function attachmentsOf(ids: string[] = []) {
    return ids.flatMap(id => attachments.get(id) ?? [])
  }

  return {dropped, keep, attachmentsOf}
}
