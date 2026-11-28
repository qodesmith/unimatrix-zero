import type {PermissionMode} from '@uz/contract/permissions'
import type {ProviderId} from '@uz/contract/providers'

/** Fixed app text, never a Setting. It must not name the hidden store. */
function filesSection(treeFolder: string) {
  return [
    '# Your files',
    `Keep the files you create and edit in your working folder, ${treeFolder}. The app saves that folder as it stands when each of your replies ends, so the user can go back to the files of any reply.`,
    'A file you change anywhere else on this computer is not versioned: no reply’s saved files hold the change, going back to an earlier reply does not undo it, and every branch of the conversation shares the one file.',
  ].join('\n\n')
}

/** A Provider dependency on the Model (`plain-words-for-the-user`). */
const USER_SECTION = [
  '# The user',
  'The user may not be a developer: they may have no terminal and may not know developer terms. Do what you can yourself. When you can’t, explain in plain words and give a step they can take without a terminal.',
  'When git asks who is saving a commit, don’t use the user’s real name or email unless they say so: anyone with a copy of the history can read them.',
  'Don’t promise to do something yourself once the user signs in elsewhere, such as in GitHub Desktop: the git you run may not see that sign-in.',
].join('\n\n')

/** The program the AI runs on Windows; `admin-commands` writes it. */
export const WINDOWS_ADMIN_COMMAND = 'uz-admin'

export interface AdminSetting {
  platform: NodeJS.Platform
  provider: ProviderId
  permissionMode: PermissionMode
}

const ASKS_EACH_TIME =
  'Each one asks again, and a No fails the command: don’t run it again unless the user asks. Never ask the user for a password yourself.'

/**
 * On a Mac, a command Codex lets out of the Sandbox still can't run `sudo` (ADR
 * 0029).
 */
function sudoIsBlocked({platform, provider, permissionMode}: AdminSetting) {
  return (
    platform === 'darwin' &&
    provider === 'chatgpt' &&
    permissionMode !== 'full-access'
  )
}

/** `claude` on a Mac: inside the Sandbox `sudo` never starts (ADR 0029). */
function outsideSandbox({permissionMode}: AdminSetting) {
  return permissionMode === 'full-access'
    ? ''
    : 'The Sandbox blocks `sudo`, so ask to run that command outside the Sandbox from the start: don’t try it inside first. '
}

function adminLines(setting: AdminSetting) {
  if (sudoIsBlocked(setting)) {
    return 'A command that needs admin rights can’t run in this conversation: `sudo` is blocked here, so don’t try it. Tell the user in plain words that the fix needs admin rights, and that switching this conversation’s Permission mode to Full access lets you do it.'
  }

  if (setting.platform === 'win32') {
    return `To run a command that needs admin rights, write it as \`${WINDOWS_ADMIN_COMMAND} <command>\`. The app shows the user a card naming the command, then Windows asks them to allow it, and the command’s output comes back to you. Don’t ask for admin rights any other way. ${ASKS_EACH_TIME}`
  }

  if (setting.platform === 'darwin') {
    return `To run a command that needs admin rights, write it as \`sudo -A <command>\`. The app shows the user a card naming the command, and they type their computer’s password there. Plain \`sudo\` fails here, for lack of a terminal. ${outsideSandbox(setting)}${ASKS_EACH_TIME}`
  }

  return `To run a command that needs admin rights, write it as \`sudo <command>\`. The app shows the user a card naming the command, and they type their computer’s password there. If \`sudo\` says it needs a terminal, admin commands can’t run on this computer: tell the user so in plain words. ${ASKS_EACH_TIME}`
}

/** A Provider dependency on the Model (`admin-commands-go-through-the-card`). */
function adminSection(setting: AdminSetting) {
  return `# Admin commands\n\n${adminLines(setting)}`
}

export function withAppSections(
  systemPrompt: string,
  treeFolder: string,
  admin?: AdminSetting
) {
  const sections = [
    filesSection(treeFolder),
    USER_SECTION,
    ...(admin ? [adminSection(admin)] : []),
  ].join('\n\n')

  return systemPrompt === '' ? sections : `${systemPrompt}\n\n${sections}`
}
