import {vendorEnvironment} from '#modules/vendor-environment/main'

// Never make `CODEX_HOME` trust a project: its config would load.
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
