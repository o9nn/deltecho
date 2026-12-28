/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: 'jsdom',
  rootDir: '.',
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^deep-tree-echo-core/dist/(.*)\\.js$': '<rootDir>/../../deep-tree-echo-core/src/$1.ts',
    '^@deltecho/cognitive$': '<rootDir>/../cognitive/index.ts',
    '^@deltecho/shared$': '<rootDir>/../shared/src/index.ts',
    '\\.(css|less|scss|sass)$': 'identity-obj-proxy',
  },
  transform: {
    // DeepTreeEchoBot.tsx shares its basename with DeepTreeEchoBot.ts, so the
    // program-based ts-jest compiler cannot emit it (output collision). Compile
    // this one file with a transpile-only transformer instead.
    '/DeepTreeEchoBot/DeepTreeEchoBot\\.tsx$': '<rootDir>/jest.transpile-tsx.cjs',
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        useESM: true,
        tsconfig: './tsconfig.json',
      },
    ],
  },
  testMatch: [
    '**/__tests__/**/*.test.ts',
    '**/__tests__/**/*.test.tsx',
    '**/*.spec.ts',
    '**/*.spec.tsx',
  ],
  collectCoverageFrom: [
    'DeepTreeEchoBot/**/*.{ts,tsx}',
    'AICompanionHub/**/*.{ts,tsx}',
    'Live2DAvatar/**/*.{ts,tsx}',
    '!**/*.d.ts',
    '!**/node_modules/**',
    '!**/__tests__/**',
  ],
  coverageDirectory: './coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  coverageThreshold: {
    global: {
      branches: 40,
      functions: 40,
      lines: 40,
      statements: 40,
    },
  },
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  verbose: true,
  extensionsToTreatAsEsm: ['.ts', '.tsx'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
};
