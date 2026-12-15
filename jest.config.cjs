// Unit tests: fast, no DDEV or Docker needed. Run with `npm test` (also in CI).
// Integration tests against real DDEV projects use jest.integration.config.cjs.
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/unit/**/*.test.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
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
