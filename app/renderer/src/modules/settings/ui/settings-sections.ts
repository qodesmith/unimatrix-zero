export const SECTIONS = [
  'Appearance',
  'Chat',
  'System prompts',
  'Permissions',
  'Tools',
  'Connections',
  'Storage',
  'Archive & restore',
  'Updates & About',
] as const

export type Section = (typeof SECTIONS)[number]
