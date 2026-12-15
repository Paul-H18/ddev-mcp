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
      tsconfig: {
        module: 'esnext',
        target: 'es2022',
        moduleResolution: 'node',
        lib: ['es2022']
      }
    }]
  },
};
