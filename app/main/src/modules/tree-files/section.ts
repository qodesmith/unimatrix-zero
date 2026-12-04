import type {FolderInstructions} from './instructions'
import type {PermissionMode} from '@uz/contract/permissions'

/** What the files section says of one Working copy. */
export interface WorkingCopyNotes {
  folder: string
  /** The Tree's first Working copy, and the folder that holds its others. */
  branches: {first: string; others: string}
  /** The Tree's Linked folder, which may be this Working copy. */
  linkedFolder: string | null
  /** The folder's own, read for a Tree with a Linked folder only. */
  instructions: FolderInstructions[]
  missing: string[]
  missingUnknown: boolean
  olderSnapshot: boolean
  setupFailure: string | null
}

const MISSING_NAMED = 4

function branchesLine({folder, branches, linkedFolder}: WorkingCopyNotes) {
  const inApp =
    folder === branches.first
      ? `the folders inside ${branches.others}`
      : `${branches.first} and the others inside ${branches.others}`

  const places =
    linkedFolder === null || linkedFolder === folder
      ? inApp
      : `the user’s folder ${linkedFolder}, ${inApp}`

  return `Other branches of this conversation have their own folders: ${places}. Read them to combine work, but write only in yours.`
}

function instructionsSection(instructions: FolderInstructions[]) {
  return [
    '# The folder’s instructions',
    'Your working folder has its own instructions for working in it. Follow them as you would the user’s.',
    ...instructions.map(
      ({names, text, cut}) =>
        `## ${names.join(' and ')}\n\n${text.trim()}${cut ? `\n\n(This is only the start of ${names[0] ?? 'the file'}: read it for the rest.)` : ''}`
    ),
  ].join('\n\n')
}

const REINSTALL =
  'If they’re still missing when you need them, reinstall or rebuild them.'

function missingLine(missing: string[]) {
  const named = missing.slice(0, MISSING_NAMED).join(', ')
  const more = missing.length - MISSING_NAMED

  return `Your folder was made from saved files, so these didn’t come: ${named}${more > 0 ? ` and ${String(more)} more` : ''}. ${REINSTALL}`
}

const MISSING_UNKNOWN_LINE = `Your folder was made from saved files, so files those leave out, such as node_modules or .env, may not have come. ${REINSTALL}`

const OLDER_SNAPSHOT_LINE =
  'When this branch started, the app couldn’t save the files of the reply it branched from, so your folder was made from an earlier reply’s files, if any.'

function setupLine(failure: string) {
  return `When this folder was made, the user’s setup command for new folders failed: ${failure}`
}

const PERMISSION_MODE_LINES: Record<PermissionMode, string> = {
  'full-access':
    'The user’s Permission mode is Full access: your tool calls run without asking, with no Sandbox.',
  auto: 'The user’s Permission mode is Auto: another AI reviews each tool call that would ask the user, and may refuse it. Commands run inside the Sandbox.',
  'auto-accept-edits':
    'The user’s Permission mode is Auto-accept edits: reading files, edits in your working folder and commands inside the Sandbox run without asking, and the user is asked before anything else.',
  supervised:
    'The user’s Permission mode is Supervised: reading files and commands that only read run without asking, and the user is asked before every edit and any other command.',
}

/** Fixed app text, never a Setting. It must not name the hidden store. */
function filesSection(
  working: WorkingCopyNotes,
  permissionMode: PermissionMode
) {
  return [
    '# Your files',
    `Keep the files you create and edit in your working folder, ${working.folder}. The app saves that folder as it stands when each of your replies ends, so the user can go back to the files of any reply.`,
    'A file you change anywhere else on this computer is not versioned: no reply’s saved files hold the change, going back to an earlier reply does not undo it, and every branch of the conversation shares the one file.',
    PERMISSION_MODE_LINES[permissionMode],
    branchesLine(working),
    ...(working.olderSnapshot ? [OLDER_SNAPSHOT_LINE] : []),
    ...(working.missing.length > 0 ? [missingLine(working.missing)] : []),
    ...(working.missingUnknown ? [MISSING_UNKNOWN_LINE] : []),
    ...(working.setupFailure === null ? [] : [setupLine(working.setupFailure)]),
  ].join('\n\n')
}

/** A Provider dependency on the Model (`plain-words-for-the-user`). */
const USER_SECTION = [
  '# The user',
  'The user may not be a developer: they may have no terminal and may not know developer terms. Do what you can yourself. When you can’t, explain in plain words and give a step they can take without a terminal.',
  'When git asks who is saving a commit, don’t use the user’s real name or email unless they say so: anyone with a copy of the history can read them.',
  'Don’t promise to do something yourself once the user signs in elsewhere, such as in GitHub Desktop: the git you run may not see that sign-in.',
].join('\n\n')

/** The program the AI runs, which `admin-commands` puts on `PATH`. */
const ADMIN_COMMAND = 'uz-admin'

const ASKS_EACH_TIME =
  'Each one asks again, and a No fails the command: don’t run it again unless the user asks. Never ask the user for a password yourself.'

const WAIT_FOR_THE_USER =
  'The user may take a few minutes to answer. Give the command a timeout of at least five minutes, and while it is still running keep waiting for it: don’t end your reply or run it again.'

function adminLines(platform: NodeJS.Platform) {
  const how = `To run a command that needs admin rights, write it as \`${ADMIN_COMMAND} <command>\`. The app shows the user a card naming the command,`

  if (platform === 'win32') {
    return `${how} then Windows asks them to allow it, and the command’s output comes back to you. Don’t ask for admin rights any other way. The command finds programs only in Windows’ own folders, so give one installed anywhere else, such as \`winget\`, by its full path. ${WAIT_FOR_THE_USER} ${ASKS_EACH_TIME}`
  }

  return `${how} they type their computer’s password there, and the command’s output comes back to you. \`sudo\` fails here, and so does a script that runs \`sudo\` inside itself: run each of its admin steps through \`${ADMIN_COMMAND}\` instead. The command gets no input, so give it the flag that answers its questions, such as \`-y\`. ${WAIT_FOR_THE_USER} ${ASKS_EACH_TIME}`
}

/** A Provider dependency on the Model (`admin-commands-go-through-the-card`). */
function adminSection(platform: NodeJS.Platform) {
  return `# Admin commands\n\n${adminLines(platform)}`
}

/** `permissionMode` is the effective one the Reply runs under. */
export function withAppSections(
  systemPrompt: string,
  working: WorkingCopyNotes,
  {
    platform,
    permissionMode,
  }: {platform: NodeJS.Platform; permissionMode: PermissionMode}
) {
  const sections = [
    filesSection(working, permissionMode),
    ...(working.instructions.length > 0
      ? [instructionsSection(working.instructions)]
      : []),
    USER_SECTION,
    adminSection(platform),
  ].join('\n\n')

  return systemPrompt === '' ? sections : `${systemPrompt}\n\n${sections}`
}
