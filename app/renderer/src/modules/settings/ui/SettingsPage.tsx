import type {Section} from './settings-sections'
import type {ReactNode} from 'react'

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from '#shadcn/ui/sidebar'

import {useSettingsSheet} from '../settings-sheet'
import {AppearanceSection, ChatSection} from './Sections'
import {SECTIONS} from './settings-sections'

interface SettingsPageProps {
  connections: ReactNode
  systemPrompts: ReactNode
  permissions: ReactNode
  tools: ReactNode
  storage: ReactNode
  archive: ReactNode
  about: ReactNode
}

export function SettingsPage({
  connections,
  systemPrompts,
  permissions,
  tools,
  storage,
  archive,
  about,
}: SettingsPageProps) {
  const sheet = useSettingsSheet()
  const openSection = sheet.section

  const content: Partial<Record<Section, ReactNode>> = {
    Appearance: <AppearanceSection />,
    Chat: <ChatSection />,
    'System prompts': systemPrompts,
    Permissions: permissions,
    Tools: tools,
    Connections: connections,
    Storage: storage,
    'Archive & restore': archive,
    'Updates & About': about,
  }

  return (
    <SidebarProvider className="h-full min-h-0 bg-background">
      <Sidebar
        collapsible="none"
        className="w-52 border-r border-sidebar-border"
      >
        <SidebarHeader>
          <h1 className="px-2 pt-2 text-lg font-semibold">Settings</h1>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <nav aria-label="Settings sections">
                <SidebarMenu>
                  {SECTIONS.map(section => (
                    <SidebarMenuItem key={section}>
                      <SidebarMenuButton
                        isActive={section === openSection}
                        aria-current={
                          section === openSection ? 'page' : undefined
                        }
                        disabled={content[section] === undefined}
                        onClick={() => sheet.choose(section)}
                      >
                        <span>{section}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </nav>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <section
        aria-label={openSection}
        className="h-full min-w-0 flex-1 overflow-y-auto p-8"
      >
        <div className="flex max-w-2xl flex-col gap-8">
          <h2 className="text-2xl font-semibold">{openSection}</h2>
          {content[openSection]}
        </div>
      </section>
    </SidebarProvider>
  )
}
