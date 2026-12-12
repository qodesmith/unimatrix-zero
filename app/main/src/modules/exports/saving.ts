import {z} from 'zod'

const PICK_ANOTHER = 'Pick another place to save it.'

const KnownFailureSchema = z.object({
  code: z.enum(['ENOSPC', 'EACCES', 'EPERM', 'EROFS']),
})

const WRITE_FAILURES: Record<
  z.infer<typeof KnownFailureSchema>['code'],
  string
> = {
  ENOSPC: `The disk is full. Free some space, or ${PICK_ANOTHER.toLowerCase()}`,
  EACCES: `The app isn’t allowed to save there. ${PICK_ANOTHER}`,
  EPERM: `The app isn’t allowed to save there. ${PICK_ANOTHER}`,
  EROFS: `That place can’t be written to. ${PICK_ANOTHER}`,
}

const MessageSchema = z.object({message: z.string()})

/** Turns a failed write into words a non-developer can act on. */
export async function saving(what: string, write: () => Promise<void>) {
  try {
    await write()
  } catch (error) {
    const known = KnownFailureSchema.safeParse(error).data
    const message = MessageSchema.safeParse(error).data?.message

    throw new Error(
      known
        ? WRITE_FAILURES[known.code]
        : `The ${what} couldn’t be saved (${message ?? 'unknown error'}). ${PICK_ANOTHER}`,
      {cause: error}
    )
  }
}
