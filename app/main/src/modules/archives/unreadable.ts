export class OwnFilesUnreadable extends Error {
  constructor(cause: unknown) {
    super(
      'Unimatrix Zero can’t read some of its own files, so it can’t make this Archive. Restart the app and try again, and if that doesn’t help, report the problem.',
      {cause}
    )
  }
}
