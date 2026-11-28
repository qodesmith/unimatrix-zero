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

export function withAppSections(
  systemPrompt: string,
  treeFolder: string,
  platform: NodeJS.Platform
) {
  const sections = [
    filesSection(treeFolder),
    USER_SECTION,
    adminSection(platform),
  ].join('\n\n')

  return systemPrompt === '' ? sections : `${systemPrompt}\n\n${sections}`
}
