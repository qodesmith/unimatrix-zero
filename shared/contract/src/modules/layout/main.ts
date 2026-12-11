import {ProviderIdSchema} from '#modules/providers/main'
import {z} from 'zod'

export const SIDEBAR_MIN_WIDTH = 290

export const SIDEBAR_MAX_WIDTH = 640

export const SidebarSectionIdSchema = z.enum(['trees', 'files', 'usage'])

export type SidebarSectionId = z.infer<typeof SidebarSectionIdSchema>

export const SidebarSectionSchema = z.strictObject({
  size: z.number().min(0).max(100),
  collapsed: z.boolean(),
})

export type SidebarSection = z.infer<typeof SidebarSectionSchema>

export const RECENT_SEARCH_TREES = 8

export const TreeSortSchema = z.enum(['last-active', 'created', 'name'])

export type TreeSort = z.infer<typeof TreeSortSchema>

/** What the app remembers and restores on its own; never a Setting (ADR 0021). */
export const LayoutSchema = z.strictObject({
  sidebarOpen: z.boolean(),
  sidebarWidth: z.number().min(SIDEBAR_MIN_WIDTH).max(SIDEBAR_MAX_WIDTH),
  sidebarSections: z.record(SidebarSectionIdSchema, SidebarSectionSchema),
  treeSort: TreeSortSchema,
  /** The Trees last opened from search, newest first. */
  recentSearchTreeIds: z.array(z.uuid()).max(RECENT_SEARCH_TREES),
  /** Each Provider the user was told its Sandbox can't run here (ADR 0018). */
  sandboxNoticeShownFor: z.array(ProviderIdSchema).readonly(),
  /**
   * Each Provider the user was told an empty drive keeps its commands in the
   * Sandbox (ADR 0018).
   */
  outsideSandboxNoticeShownFor: z.array(ProviderIdSchema).readonly(),
})

export type Layout = z.infer<typeof LayoutSchema>

export const DEFAULT_SIDEBAR_SECTIONS: Layout['sidebarSections'] = {
  trees: {size: 55, collapsed: false},
  files: {size: 30, collapsed: false},
  usage: {size: 15, collapsed: false},
}

export const DEFAULT_LAYOUT: Layout = {
  sidebarOpen: true,
  sidebarWidth: SIDEBAR_MIN_WIDTH,
  sidebarSections: DEFAULT_SIDEBAR_SECTIONS,
  treeSort: 'last-active',
  recentSearchTreeIds: [],
  sandboxNoticeShownFor: [],
  outsideSandboxNoticeShownFor: [],
}

export const LayoutUpdateSchema = LayoutSchema.partial()

export type LayoutUpdate = z.infer<typeof LayoutUpdateSchema>
