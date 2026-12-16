// Integration tests: build the server, start it over stdio and run it against
// two temporary DDEV projects (MySQL 8.0 + Postgres 17) that are deleted
// afterwards. Run locally with `npm run test:integration` (needs Docker + DDEV).
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/integration/**/*.test.ts'],
  globalSetup: '<rootDir>/tests/integration/global-setup.ts',
  globalTeardown: '<rootDir>/tests/integration/global-teardown.ts',
  testTimeout: 120000,
  maxWorkers: 1,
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
