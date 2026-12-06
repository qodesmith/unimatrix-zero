/** In px. */
const AT_BOTTOM = 24

export function atBottom({scrollHeight, scrollTop, clientHeight}: HTMLElement) {
  return scrollHeight - scrollTop - clientHeight < AT_BOTTOM
}
