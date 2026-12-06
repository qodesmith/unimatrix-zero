import {vendorEnvironment} from '#modules/vendor-environment/main'

/**
 * `project_doc_max_bytes=0` keeps `AGENTS.md` out. A project's
 * `.codex/config.toml` loads only if `CODEX_HOME` trusts it; never write that.
 * The `file` stores keep sign-in and MCP tokens out of the Keychain, which
 * asks again after each update of an unsigned app (ADR 0006). Models marked
 * `multi_agent_version: v2` ignore the feature flag, hence `agents.enabled`.
 */
const CODEX_ARGS = [
  '-c',
  'check_for_update_on_startup=false',
  '-c',
  'project_doc_max_bytes=0',
  '-c',
  'cli_auth_credentials_store="file"',
  '-c',
  'mcp_oauth_credentials_store="file"',
  '-c',
  'features.multi_agent=false',
  '-c',
  'agents.enabled=false',
]

/**
 * Debian's `/etc/profile` drops the app's `git` from a login shell's `PATH`
 * (ADR 0026). A Mac needs the login shell to find the user's tools.
 */
export function codexArgs(platform: NodeJS.Platform) {
  return platform === 'linux'
    ? [...CODEX_ARGS, '-c', 'allow_login_shell=false']
    : CODEX_ARGS
}

export function codexEnvironment(base: NodeJS.ProcessEnv, codexHome: string) {
  return {...vendorEnvironment(base), CODEX_HOME: codexHome}
}
