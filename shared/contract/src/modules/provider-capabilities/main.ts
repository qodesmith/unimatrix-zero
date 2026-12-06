import type {Capabilities, ProviderId} from '#modules/providers/main'

/**
 * What each Provider can do, reported by its driver. In the renderer only
 * `test-providers` may import it: the UI branches on a status's capabilities,
 * never on a Provider's name (PRD §21).
 */
export const PROVIDER_CAPABILITIES: Record<ProviderId, Capabilities> = {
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
