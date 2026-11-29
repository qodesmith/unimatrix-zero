export function fileName(path: string) {
  return path.split(/[/\\]/u).findLast(segment => segment !== '') ?? path
}
