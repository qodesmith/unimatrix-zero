import type {useTrees} from '#modules/trees/main'
import type {Tree} from '@uz/contract/trees'
import type {ReactNode} from 'react'

import {ArchiveSection} from '#modules/archives/main'
import {DiagnosticsSection} from '#modules/diagnostics/main'
import {SidebarSections, useLayout} from '#modules/layout/main'
import {PermissionsSection} from '#modules/permissions/main'
import {ReportSection} from '#modules/reports/main'
import {SearchTreesButton} from '#modules/search/main'
import {SettingsPage, useSettingsSheet} from '#modules/settings/main'
import {SystemPromptsSection} from '#modules/system-prompts/main'
import {ToolsSection} from '#modules/tools/main'
import {
  FilesSection,
  FolderActions,
  LinkedFolderPath,
} from '#modules/tree-files/main'
import {
  NewCollectionButton,
  NewTreeButton,
  nextCollectionName,
  StorageSection,
  TreeList,
  TreePanel,
  TreeSortMenu,
  TreeTitle,
} from '#modules/trees/main'
import {useTreeStreaming} from '#modules/turns/main'
import {
  UpdatePill,
  UpdatesSection,
  VersionsSection,
} from '#modules/updates/main'
import {UsageRings, UsageSection} from '#modules/usage/main'
import {Alert, AlertDescription} from '#shadcn/ui/alert'
import {Sheet, SheetContent, SheetTrigger} from '#shadcn/ui/sheet'
import {
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '#shadcn/ui/sidebar'
import {SettingsIcon} from 'lucide-react'

interface AppSidebarProps {
  trees: ReturnType<typeof useTrees>
  onSearch: () => void
  connections: ReactNode
}

export function AppSidebar({trees, onSearch, connections}: AppSidebarProps) {
  const sheet = useSettingsSheet()
  const {openTree, panel} = trees

  const usageCollapsed = useLayout(
    layout => layout.sidebarSections.usage.collapsed
  )

  return (
    <>
      <SidebarHeader>
        <h1 className="px-2 pt-2 text-sm font-semibold">Unimatrix Zero</h1>
      </SidebarHeader>
      <SidebarContent className="gap-0 overflow-hidden">
        <SidebarSections
          trees={{
            title: 'Trees',
            actions: (
              <>
                <SearchTreesButton onSearch={onSearch} />
                <NewTreeButton onCreate={() => void trees.create()} />
                <NewCollectionButton
                  onCreate={() =>
                    void trees.createCollection(
                      nextCollectionName(trees.collections)
                    )
                  }
                />
                <TreeSortMenu />
              </>
            ),
            children: (
              <TreeList
                trees={trees.trees}
                collections={trees.collections}
                hasTrees={trees.hasTrees}
                openTreeId={trees.openTree?.id ?? null}
                renamingCollectionId={trees.renamingCollectionId}
                onOpen={treeId => void trees.open(treeId)}
                onShowPanel={trees.showPanel}
                onRename={(treeId, title) => void trees.rename(treeId, title)}
                onMove={(treeIds, collectionId) =>
                  void trees.moveToCollection(treeIds, collectionId)
                }
                onRenamingCollection={trees.setRenamingCollectionId}
                onRenameCollection={(collectionId, name) =>
                  void trees.renameCollection(collectionId, name)
                }
                onDeleteCollection={collectionId =>
                  void trees.deleteCollection(collectionId)
                }
              />
            ),
          }}
          files={{
            title: 'Files',
            actions: openTree?.linkedFolder && (
              <>
                <LinkedFolderPath folder={openTree.linkedFolder.path} />
                <FolderActions
                  treeId={openTree.id}
                  linkedFolder={openTree.linkedFolder}
                />
              </>
            ),
            children: openTree ? (
              <OpenTreeFiles tree={openTree} />
            ) : (
              <FilesSection />
            ),
          }}
          usage={{
            title: 'Usage',
            actions: usageCollapsed && <UsageRings />,
            children: <UsageSection />,
          }}
        />
        {trees.error && (
          <Alert variant="destructive" className="mx-2 my-2 w-auto">
            <AlertDescription className="text-xs">
              {trees.error}
            </AlertDescription>
          </Alert>
        )}
      </SidebarContent>
      <SidebarFooter>
        <UpdatePill />
        <SidebarMenu>
          <SidebarMenuItem>
            <Sheet open={sheet.open} onOpenChange={sheet.setOpen}>
              <SheetTrigger render={<SidebarMenuButton />}>
                <SettingsIcon />
                <span>Settings</span>
              </SheetTrigger>
              <SheetContent
                aria-label="Settings"
                className="w-full gap-0 p-0 data-[side=right]:sm:max-w-4xl"
              >
                <SettingsPage
                  connections={connections}
                  systemPrompts={<SystemPromptsSection />}
                  permissions={
                    <PermissionsSection
                      trees={trees.trees}
                      TreeTitle={TreeTitle}
                      onOpenTreePanel={treeId => {
                        sheet.setOpen(false)
                        trees.showPanel(treeId)
                      }}
                    />
                  }
                  tools={<ToolsSection openTreeId={openTree?.id ?? null} />}
                  storage={<StorageSection />}
                  archive={<ArchiveSection />}
                  about={
                    <>
                      <UpdatesSection />
                      <VersionsSection />
                      <ReportSection />
                      <DiagnosticsSection />
                    </>
                  }
                />
              </SheetContent>
            </Sheet>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      {panel.tree && (
        <TreePanel
          tree={panel.tree}
          open={panel.open}
          onOpenChange={open => {
            if (!open) trees.closePanel()
          }}
        />
      )}
    </>
  )
}

function OpenTreeFiles({tree}: {tree: Tree}) {
  return (
    <FilesSection
      linkedFolder={tree.linkedFolder}
      replyBeingWritten={useTreeStreaming(tree.id)}
    />
  )
}
