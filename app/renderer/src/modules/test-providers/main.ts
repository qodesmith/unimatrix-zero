import type {Capabilities, ProviderId} from '@uz/contract/providers'

/** What each Provider's real driver reports. */
export const CAPABILITIES: Record<ProviderId, Capabilities> = {
  claude: {
    pdfAttachments: true,
    skillScriptsInPlainTrees: true,
    mcpOAuth: true,
    sseMcp: true,
    sessionFromTranscript: true,
  },
  chatgpt: {
    pdfAttachments: false,
    skillScriptsInPlainTrees: false,
    mcpOAuth: true,
    sseMcp: false,
    sessionFromTranscript: false,
  },
}
