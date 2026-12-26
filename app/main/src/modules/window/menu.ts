import type {MenuItemConstructorOptions} from 'electron'

export function menuTemplate(
  platform: NodeJS.Platform
): MenuItemConstructorOptions[] {
  return [
    ...(platform === 'darwin' ? [{role: 'appMenu' as const}] : []),
    {role: 'fileMenu'},
    {role: 'editMenu'},
    {
      label: 'View',
      submenu: [
        {role: 'reload'},
        {role: 'forceReload'},
        {role: 'toggleDevTools'},
        {type: 'separator'},
        {role: 'togglefullscreen'},
      ],
    },
    {role: 'windowMenu'},
  ]
}
