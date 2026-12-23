import type {OxlintConfig} from 'oxlint'

// oxlint-disable max-lines -- a split list hides which rules are on
import {defineConfig} from 'oxlint'

// Leaves out `@tanstack/ai-client` on purpose: it stays a later option.
const NO_AI_LIBRARY = {
  group: [
    'ai',
    'ai/*',
    '@ai-sdk/*',
    '@tanstack/ai',
    '@tanstack/ai-anthropic',
    '@tanstack/ai-openai',
    '@tanstack/ai-react',
    '@openai/codex-sdk',
    'langchain',
    'langchain/*',
    '@langchain/*',
  ],
  message:
    'No AI library: drive the Provider SDKs directly and map them into the contract (ADR 0005).',
}

const VENDOR_SDK = {
  group: ['@anthropic-ai/claude-agent-sdk', '@anthropic-ai/claude-agent-sdk/*'],
  message:
    'Vendor SDKs stay inside app/provider-host, which translates them into the contract (ADR 0015).',
}

const LUCIDE_ICON_SUFFIX = {
  group: ['lucide-react'],
  allowImportNamePattern: 'Icon$|^Lucide|^createLucideIcon$',
  message:
    'Import lucide icons with the Icon suffix, e.g. HomeIcon instead of Home.',
}

const CAPABILITIES_TABLE = {
  group: ['@uz/contract/provider-capabilities'],
  message:
    'The UI branches on a status’s capabilities, never on a Provider’s name (PRD §21). Fakes and tests take the table from test-providers.',
}

type RestrictedImports = NonNullable<
  OxlintConfig['rules']
>['no-restricted-imports']

function restrictedImports(input: {
  vendorSdk: boolean
  capabilitiesTable: boolean
}): RestrictedImports {
  const {vendorSdk, capabilitiesTable} = input

  return [
    'error',
    {
      patterns: [
        NO_AI_LIBRARY,
        LUCIDE_ICON_SUFFIX,
        ...(vendorSdk ? [] : [VENDOR_SDK]),
        ...(capabilitiesTable ? [] : [CAPABILITIES_TABLE]),
      ],
    },
  ]
}

const config: OxlintConfig = {
  ignorePatterns: [
    '**/dist/**',
    '**/.tsout/**',
    '.agents/**',
    '.claude/**',
    'skills-lock.json',
    'tooling/oxlint/anti-slop/**',
    'app/provider-host/src/modules/codex-driver/protocol/**',
  ],

  jsPlugins: [
    './tooling/oxlint/uz/index.ts',
    {name: 'anti-slop', specifier: './tooling/oxlint/anti-slop/index.ts'},
  ],

  plugins: [
    'eslint',
    'import',
    'oxc',
    'promise',
    'react',
    'typescript',
    'unicorn',
    'vitest',
  ],
  categories: {
    correctness: 'error',
    suspicious: 'error',
    perf: 'error',
  },
  options: {
    typeAware: true,
    maxWarnings: 0,
    reportUnusedDisableDirectives: 'error',
  },
  env: {
    builtin: true,
  },
  overrides: [
    {
      files: ['app/renderer/src/**'],
      env: {browser: true},
      rules: {
        'uz/no-hardcoded-colors': 'error',
        'no-restricted-imports': restrictedImports({
          vendorSdk: false,
          capabilitiesTable: false,
        }),
      },
    },
    {
      files: ['app/renderer/src/modules/test-providers/**'],
      rules: {
        'no-restricted-imports': restrictedImports({
          vendorSdk: false,
          capabilitiesTable: true,
        }),
      },
    },
    {
      // Registry components import these exact files, so they keep shadcn's layout.
      files: ['app/renderer/src/shadcn/**'],
      rules: {
        'max-lines': 'off',
        'react/only-export-components': 'off',
      },
    },
    {
      files: ['app/renderer/src/modules/theme/**'],
      rules: {
        'uz/no-hardcoded-colors': 'off',
      },
    },
    {
      files: [
        'app/main/**',
        'app/preload/**',
        'app/provider-host/**',
        'scripts/**',
        'shell/**',
        'tooling/**',
      ],
      env: {node: true},
    },
    {
      files: ['app/provider-host/**'],
      rules: {
        'no-restricted-imports': restrictedImports({
          vendorSdk: true,
          capabilitiesTable: true,
        }),
      },
    },
    {
      files: [
        '**/vite.config.ts',
        '**/drizzle.config.ts',
        'oxlint.config.ts',
        'vitest.config.ts',
        'tooling/oxlint/uz/index.ts',
      ],
      rules: {
        'import/no-default-export': 'off',
      },
    },
    {
      files: ['scripts/**', 'shell/scripts/**', 'tooling/**'],
      rules: {
        'no-console': 'off',
      },
    },
    {
      files: ['**/*.test.*'],
      rules: {
        'max-lines': 'off',
        'no-empty-function': 'off',
        'typescript/no-unsafe-type-assertion': 'off',
        'typescript/unbound-method': 'off',
      },
    },
    {
      files: ['tooling/oxlint/**'],
      rules: {
        'anti-slop/no-runtime-typeof': 'off',
      },
    },
    {
      files: ['tooling/oxlint/**/*.test.ts'],
      rules: {
        'no-template-curly-in-string': 'off',
      },
    },
  ],
  rules: {
    complexity: ['error', {max: 15}],

    'func-style': ['error', 'declaration', {allowArrowFunctions: false}],

    'accessor-pairs': 'error',
    'array-callback-return': 'error',
    'default-case': 'off',
    'default-case-last': 'error',
    eqeqeq: 'error',
    'max-lines': [
      'warn',
      {max: 400, skipBlankLines: true, skipComments: false},
    ],
    'no-alert': 'error',
    'no-array-constructor': 'error',
    'no-await-in-loop': 'off',
    'no-bitwise': 'warn',
    'no-console': 'error',
    'no-else-return': 'error',
    'no-empty': 'error',
    'no-empty-function': 'warn',
    'no-extend-native': 'error',
    'no-extra-bind': 'error',
    'no-fallthrough': 'error',
    'no-implicit-coercion': [
      'error',
      {boolean: false, number: false, string: true},
    ],
    'no-labels': 'error',
    'no-multi-assign': 'error',
    'no-negated-condition': 'warn',
    'no-new-func': 'error',
    'no-object-constructor': 'error',
    'no-promise-executor-return': 'error',
    'no-proto': 'error',
    'no-restricted-imports': restrictedImports({
      vendorSdk: false,
      capabilitiesTable: true,
    }),
    'no-return-assign': 'error',
    'no-script-url': 'error',
    'no-sequences': 'error',
    'no-shadow': 'warn',
    'no-template-curly-in-string': 'warn',
    'no-underscore-dangle': 'off',
    'no-unexpected-multiline': 'warn',
    'no-unneeded-ternary': 'warn',
    'no-var': 'error',
    'object-shorthand': 'warn',
    'prefer-const': 'warn',
    'prefer-destructuring': 'warn',
    'prefer-object-has-own': 'warn',
    'prefer-rest-params': 'error',
    'preserve-caught-error': 'error',
    radix: 'error',
    'sort-imports': ['error', {ignoreDeclarationSort: true}],
    'symbol-description': 'error',
    yoda: 'error',

    'typescript/adjacent-overload-signatures': 'error',
    'typescript/array-type': ['warn', {default: 'array', readonly: 'array'}],
    'typescript/ban-ts-comment': [
      'error',
      {
        'ts-check': false,
        'ts-nocheck': false,
        'ts-expect-error': 'allow-with-description',
        'ts-ignore': false,
      },
    ],
    'typescript/consistent-indexed-object-style': ['error', 'record'],
    'typescript/consistent-type-definitions': ['error', 'interface'],
    'typescript/consistent-type-exports': 'error',
    'typescript/consistent-type-imports': 'error',
    'typescript/dot-notation': 'error',
    'typescript/no-confusing-non-null-assertion': 'error',
    'typescript/no-empty-interface': 'error',
    'typescript/no-empty-object-type': 'error',
    'typescript/no-explicit-any': ['error', {fixToUnknown: true}],
    'typescript/no-floating-promises': 'error',
    'typescript/no-generated-empty-object-type': 'error',
    'typescript/no-import-type-side-effects': 'error',
    'typescript/no-inferrable-types': 'error',
    'typescript/no-misused-promises': 'error',
    'typescript/no-non-null-assertion': 'error',
    'typescript/no-require-imports': 'error',
    'typescript/no-unnecessary-condition': 'error',
    'typescript/no-unsafe-type-assertion': 'error',
    'typescript/prefer-for-of': 'warn',
    'typescript/prefer-nullish-coalescing': 'warn',
    'typescript/prefer-optional-chain': 'warn',
    'typescript/prefer-reduce-type-parameter': 'error',
    'typescript/prefer-ts-expect-error': 'error',
    'typescript/promise-function-async': 'error',
    'typescript/restrict-plus-operands': [
      'error',
      {
        allowBoolean: false,
        allowNullish: false,
        allowNumberAndString: false,
        allowRegExp: false,
      },
    ],
    'typescript/switch-exhaustiveness-check': [
      'error',
      {requireDefaultForNonUnion: true},
    ],
    'typescript/unified-signatures': 'error',

    'unicorn/error-message': 'error',
    'unicorn/explicit-timer-delay': ['error', 'always'],
    'unicorn/import-style': [
      'error',
      {checkExportFrom: true, checkImport: false},
    ],
    'unicorn/new-for-builtins': 'error',
    'unicorn/no-anonymous-default-export': 'error',
    'unicorn/no-array-fill-with-reference-type': 'error',
    'unicorn/no-document-cookie': 'error',
    'unicorn/no-instanceof-array': 'error',
    'unicorn/no-lonely-if': 'error',
    'unicorn/no-new-buffer': 'error',
    'unicorn/no-null': 'off',
    'unicorn/no-typeof-undefined': 'error',
    'unicorn/no-useless-iterator-to-array': 'error',
    'unicorn/prefer-array-find': 'error',
    'unicorn/prefer-array-some': 'error',
    'unicorn/prefer-at': 'error',
    'unicorn/prefer-date-now': 'error',
    'unicorn/prefer-default-parameters': 'error',
    'unicorn/prefer-export-from': 'error',
    'unicorn/prefer-global-this': 'error',
    'unicorn/prefer-includes': 'error',
    'unicorn/prefer-keyboard-event-key': 'error',
    'unicorn/prefer-logical-operator-over-ternary': 'error',
    'unicorn/prefer-math-min-max': 'error',
    'unicorn/prefer-node-protocol': 'error',
    'unicorn/prefer-set-has': 'off',
    'unicorn/prefer-single-call': 'error',
    'unicorn/prefer-string-replace-all': 'error',
    'unicorn/prefer-string-trim-start-end': 'error',
    'unicorn/prefer-ternary': 'error',
    'unicorn/require-number-to-fixed-digits-argument': 'error',
    'unicorn/require-post-message-target-origin': 'off',
    'unicorn/switch-case-braces': ['error', 'avoid'],
    'unicorn/text-encoding-identifier-case': 'error',
    'unicorn/throw-new-error': 'error',

    'react/button-has-type': 'error',
    'react/checked-requires-onchange-or-readonly': 'error',
    'react/exhaustive-deps': 'off', // replaced by react/exhaustive-effect-dependencies
    'react/hook-use-state': 'error',
    'react/iframe-missing-sandbox': 'error',
    'react/jsx-boolean-value': ['error', 'never'],
    'react/jsx-curly-brace-presence': ['error', {propElementValues: 'always'}],
    'react/jsx-fragments': ['error', 'syntax'],
    'react/jsx-key': 'error',
    'react/jsx-no-comment-textnodes': 'error',
    'react/jsx-no-constructed-context-values': 'error',
    'react/jsx-no-duplicate-props': 'error',
    'react/jsx-no-script-url': 'error',
    'react/jsx-no-target-blank': 'error',
    'react/jsx-no-useless-fragment': 'error',
    'react/jsx-pascal-case': 'error',
    'react/jsx-props-no-spread-multi': 'error',
    'react/no-array-index-key': 'warn',
    'react/no-danger': 'error',
    'react/no-danger-with-children': 'error',
    'react/no-namespace': 'error',
    'react/no-object-type-as-default-prop': 'error',
    'react/no-react-children': 'error',
    'react/no-render-return-value': 'error',
    'react/no-unescaped-entities': 'error',
    'react/no-unknown-property': 'error',
    'react/no-unstable-nested-components': 'error',
    'react/only-export-components': ['error', {allowConstantExport: true}],
    'react/prefer-function-component': 'error',
    'react/react-in-jsx-scope': 'off',
    'react/capitalized-calls': 'error',
    'react/error-boundaries': 'error',
    'react/exhaustive-effect-dependencies': 'error',
    'react/globals': 'error',
    'react/hooks': 'error',
    'react/immutability': 'error',
    'react/incompatible-library': 'error',
    'react/memo-dependencies': 'error',
    'react/no-deriving-state-in-effects': 'error',
    'react/purity': 'error',
    'react/refs': 'error',
    'react/rule-suppression': 'error',
    'react/rules-of-hooks': 'off', // replaced by react/hooks
    'react/self-closing-comp': 'error',
    'react/set-state-in-effect': 'error',
    'react/set-state-in-render': 'error',
    'react/static-components': 'error',
    'react/style-prop-object': 'error',
    'react/use-memo': 'error',
    'react/void-dom-elements-no-children': 'error',
    'react/void-use-memo': 'error',

    'oxc/branches-sharing-code': 'error',
    'oxc/misrefactored-assign-op': 'error',
    'oxc/no-accumulating-spread': 'error',
    'oxc/no-barrel-file': 'error',
    'oxc/no-const-enum': 'error',

    'import/consistent-type-specifier-style': ['error', 'prefer-top-level'],
    'import/default': 'error',
    'import/export': 'error',
    'import/newline-after-import': 'error',
    'import/no-absolute-path': 'error',
    'import/no-cycle': 'error',
    'import/no-default-export': 'error',
    'import/no-duplicates': 'error',
    'import/no-empty-named-blocks': 'error',
    'import/no-mutable-exports': 'error',
    'import/no-self-import': 'error',
    'import/no-unassigned-import': ['error', {allow: ['**/*.css']}],
    // Every package sets `"type": "module"`, so this only reports false positives.
    'import/unambiguous': 'off',

    'promise/always-return': 'warn',
    'promise/no-multiple-resolved': 'error',
    'promise/no-nesting': 'error',
    'promise/no-new-statics': 'error',
    'promise/no-promise-in-callback': 'error',
    'promise/no-return-in-finally': 'error',
    'promise/no-return-wrap': 'error',
    'promise/param-names': 'error',
    'promise/prefer-catch': 'error',

    'uz/module-boundaries': 'error',
    'uz/no-excluded-shadcn': 'error',
    'uz/no-fixture-assertion': 'error',
    'uz/no-rsc-directives': 'error',
    // Top level: a Radix import fails anywhere; plain controls only exist in the renderer.
    'uz/shadcn-base-ui': 'error',
    'uz/tsx-under-ui': 'error',

    'anti-slop/no-array-filter-map': 'error',
    'anti-slop/no-chained-type-assertions': 'error',
    'anti-slop/no-known-value-widening': 'error',
    'anti-slop/no-module-mocking': 'error',
    'anti-slop/no-object-parameters': 'error',
    'anti-slop/no-reduce-accumulator-copy': 'error',
    'anti-slop/no-reflect-apply': 'error',
    'anti-slop/no-reflect-get': 'error',
    'anti-slop/no-runtime-typeof': ['error', {allowInTypeGuards: true}],
    'anti-slop/no-shape-in-symbol-names': 'error',
    'anti-slop/no-unknown-parameters': 'error',
    'anti-slop/no-unknown-returns': 'error',
    'anti-slop/no-unknown-type-aliases': 'error',
    'anti-slop/no-unsafe-dictionary-type': 'error',
    'anti-slop/no-widen-then-assert': 'error',
    'anti-slop/require-readable-spacing': 'error',
  },
}

export default defineConfig(config)
