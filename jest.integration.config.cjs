// Integration tests: build the server, start it over stdio and run it against
// real DDEV projects in .integration-projects/, which are kept for the next run
// (see global-setup.ts). Run with `npm run test:integration` (needs Docker + DDEV).
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/integration/**/*.test.ts'],
  globalSetup: '<rootDir>/tests/integration/global-setup.ts',
  globalTeardown: '<rootDir>/tests/integration/global-teardown.ts',
  testTimeout: 120000,
  maxWorkers: 1,
  // Kept DDEV projects and their node_modules are not ours to scan.
  modulePathIgnorePatterns: ['<rootDir>/.integration-projects/', '<rootDir>/tests/integration/fixtures/'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  // ext-apps ships ESM only; compile it to CommonJS like our own sources.
  transformIgnorePatterns: ['/node_modules/(?!@modelcontextprotocol/ext-apps/)'],
  transform: {
    '^.+/node_modules/@modelcontextprotocol/ext-apps/.+\\.js$': ['ts-jest', {
      diagnostics: false,
      tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022' },
    }],
    '^.+\\.ts$': ['ts-jest', {
      // 151002: hybrid module kind hint; we want full type checking anyway.
      diagnostics: { ignoreCodes: [151002] },
      tsconfig: {
        module: 'node16',
        target: 'es2022',
        moduleResolution: 'node16',
        lib: ['es2022']
      }
    }]
  },
};
