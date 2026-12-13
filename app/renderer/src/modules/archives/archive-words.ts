import type {ArchiveOf} from './use-archive'

const KEPT = 'in one file you can restore later'

const NO_SIGN_INS = 'Sign-ins are never included.'

export function archiveLine(of: ArchiveOf, trees: number) {
  if (of.kind === 'tree') {
    return `Everything in this Tree, ${KEPT}, on this computer or another. ${NO_SIGN_INS}`
  }

  const which = trees === 1 ? 'Your 1 Tree' : `All ${trees} Trees`

  return `${which} plus your Settings, ${KEPT}. ${NO_SIGN_INS}`
}
