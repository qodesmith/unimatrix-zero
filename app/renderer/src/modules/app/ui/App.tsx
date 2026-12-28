import {RestoreProvider} from '#modules/archives/main'
import {BandsProvider, CanvasBand} from '#modules/bands/main'
import {Canvas} from '#modules/canvas/main'
import {
  Connections,
  ConnectionsProvider,
  ProviderTabs,
} from '#modules/connections/main'
import {
  LayoutProvider,
  LayoutSidebar,
  SidebarToggle,
  useLayout,
  useUpdateLayout,
} from '#modules/layout/main'
import {McpServersProvider} from '#modules/mcp-servers/main'
import {
  OutsideSandboxNotice,
  SandboxNoticeProvider,
} from '#modules/permissions/main'
import {
  SearchPalette,
  useSearchShortcut,
  withRecent,
} from '#modules/search/main'
import {
  CompactionSettings,
  FollowFontSize,
  FollowTheme,
  SettingsProvider,
} from '#modules/settings/main'
import {SkillsProvider} from '#modules/skills/main'
import {SummariesProvider, SummaryPanel} from '#modules/summaries/main'
import {SystemPromptsProvider} from '#modules/system-prompts/main'
import {ThemesProvider} from '#modules/theme/main'
import {
  LinkedFolderContext,
  TreeFilePreview,
  TreeFilesProvider,
} from '#modules/tree-files/main'
import {
  NoTreeOpen,
  TreesContext,
  TreeTitle,
  useTrees,
} from '#modules/trees/main'
import {LiveReplies} from '#modules/turns/main'
import {UpdatesProvider, WhatsNewDialog} from '#modules/updates/main'
import {ProviderUsage} from '#modules/usage/main'
import {SidebarInset} from '#shadcn/ui/sidebar'
import {Toaster} from '#shadcn/ui/sonner'
import {TooltipProvider} from '#shadcn/ui/tooltip'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {useState} from 'react'

import {useFirstLaunch} from '../first-launch/use-first-launch'
import {AppSidebar} from './AppSidebar'
import {SnapshotsWaiting} from './SnapshotsWaiting'

export function App() {
  // oxlint-disable-next-line react/hook-use-state -- created once and never replaced
  const [queryClient] = useState(() => new QueryClient())

  return (
    <QueryClientProvider client={queryClient}>
      <SettingsProvider>
        <FollowFontSize />
        <ThemesProvider>
          <FollowTheme />
          <SystemPromptsProvider>
            <McpServersProvider>
              <SkillsProvider>
                <LayoutProvider>
                  <SandboxNoticeProvider>
                    <ConnectionsProvider>
                      <LiveReplies>
                        <TreeFilesProvider>
                          <SummariesProvider>
                            <TooltipProvider>
                              <RestoreProvider>
                                <UpdatesProvider>
                                  <BandsProvider>
                                    <AppLayout />
                                  </BandsProvider>
                                  <WhatsNewDialog />
                                </UpdatesProvider>
                              </RestoreProvider>
                            </TooltipProvider>
                          </SummariesProvider>
                        </TreeFilesProvider>
                        <SnapshotsWaiting />
                        <OutsideSandboxNotice />
                        <Toaster />
                      </LiveReplies>
                    </ConnectionsProvider>
                  </SandboxNoticeProvider>
                </LayoutProvider>
              </SkillsProvider>
            </McpServersProvider>
          </SystemPromptsProvider>
        </ThemesProvider>
      </SettingsProvider>
    </QueryClientProvider>
  )
}

function AppLayout() {
  const [inset, setInset] = useState<HTMLElement | null>(null)
  const trees = useTrees()
  const {hasTrees, openTree, create} = trees

  const firstLaunch = useFirstLaunch(create)
  const [searching, setSearching] = useState(false)

  const recentSearchTreeIds = useLayout(layout => layout.recentSearchTreeIds)

  const updateLayout = useUpdateLayout()

  useSearchShortcut(() => {
    if (firstLaunch.status === 'ready') setSearching(true)
  })

  switch (firstLaunch.status) {
    case 'loading':
      return null
    case 'connecting':
    case 'starting':
      return (
        <main className="h-full overflow-y-auto">
          <Connections onStart={firstLaunch.start} />
        </main>
      )
    case 'ready':
      break
    default:
      throw new Error('Unknown first launch state.')
  }

  return (
    <TreesContext value={trees.store}>
      <LayoutSidebar
        sidebar={
          <AppSidebar
            trees={trees}
            onSearch={() => setSearching(true)}
            connections={
              <ProviderTabs
                providerSettings={CompactionSettings}
                usage={ProviderUsage}
              />
            }
          />
        }
      >
        <SidebarInset
          ref={setInset}
          className="min-h-0 min-w-0 bg-canvas-background"
        >
          {openTree ? (
            <div className="min-h-0 flex-1">
              <LinkedFolderContext value={openTree.linkedFolder}>
                <Canvas
                  key={openTree.id}
                  treeId={openTree.id}
                  searchMark={trees.searchMark}
                  systemPromptId={openTree.systemPrompt.id}
                  title={<TreeTitle tree={openTree} />}
                  sidebarToggle={<SidebarToggle />}
                />
              </LinkedFolderContext>
            </div>
          ) : (
            <>
              <header className="flex min-h-12 shrink-0 items-center px-4 pt-4 pb-2">
                <SidebarToggle />
              </header>
              <div className="relative flex min-h-0 flex-1 flex-col">
                {hasTrees !== null && (
                  <NoTreeOpen
                    hasTrees={hasTrees}
                    onCreate={() => void create()}
                  />
                )}
                <CanvasBand />
              </div>
            </>
          )}
          <TreeFilePreview container={inset} />
          <SummaryPanel />
        </SidebarInset>
      </LayoutSidebar>
      <SearchPalette
        open={searching}
        onOpenChange={setSearching}
        trees={trees.trees}
        collections={trees.collections}
        recentIds={recentSearchTreeIds}
        onOpenResult={({treeId, match}, query) => {
          void updateLayout({
            recentSearchTreeIds: withRecent(recentSearchTreeIds, treeId),
          })
          void trees.openFromSearch(
            treeId,
            match && (match.replyId ?? match.promptId),
            query
          )
        }}
      />
    </TreesContext>
  )
}
