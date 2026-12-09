import {defineConfig} from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: [
    './src/modules/database/schema.ts',
    './src/modules/database/search-schema.ts',
    './src/modules/database/tools-schema.ts',
  ],
  out: './drizzle',
})
