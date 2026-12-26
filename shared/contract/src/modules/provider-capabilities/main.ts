import type {Capabilities, ProviderId} from '#modules/providers/main'

export const PROVIDER_CAPABILITIES: Record<ProviderId, Capabilities> = {
  claude: {
    pdfAttachments: true,
    mcpOAuth: true,
    sseMcp: true,
    sessionFromTranscript: true,
  },
  chatgpt: {
    pdfAttachments: false,
    mcpOAuth: true,
    sseMcp: false,
    sessionFromTranscript: false,
  },
}
