import {vendorEnvironment} from '#modules/vendor-environment/main'

// `project_doc_max_bytes=0` keeps `AGENTS.md` out. Never make `CODEX_HOME` trust a project:
// its `.codex/config.toml` would load. The `file` stores keep tokens out of the Keychain,
// which asks again after each update of an unsigned app (ADR 0006).
const CODEX_ARGS = [
  '-c',
  'check_for_update_on_startup=false',
  '-c',
  'project_doc_max_bytes=0',
  '-c',
  'cli_auth_credentials_store="file"',
  '-c',
  'mcp_oauth_credentials_store="file"',
]

// Debian's `/etc/profile` drops the app's `git` from a login shell's `PATH`
// (ADR 0026). A Mac needs the login shell to find the user's tools. On Windows
// MXC needs no administrator setup, and is ChatGPT desktop's choice (ADR 0018).
export function codexArgs(platform: NodeJS.Platform) {
  if (platform === 'linux') {
    return [...CODEX_ARGS, '-c', 'allow_login_shell=false']
  }

  return platform === 'win32'
    ? [...CODEX_ARGS, '-c', 'features.prefer_mxc=true']
    : CODEX_ARGS
}

export function codexEnvironment(base: NodeJS.ProcessEnv, codexHome: string) {
  return {...vendorEnvironment(base), CODEX_HOME: codexHome}
}
