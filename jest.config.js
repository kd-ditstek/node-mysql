'use strict';

const common = {
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/tests/setup/env.js'],
};

/** @type {import('jest').Config} */
module.exports = {
  // Integration and e2e suites share one MySQL database and Redis instance.
  maxWorkers: 1,
  testTimeout: 30_000,
  collectCoverageFrom: [
    'src/**/*.js',
    '!src/server.js',
    '!src/worker.js',
    '!src/database/migrations/**',
    '!src/database/seeders/**',
  ],
  coverageReporters: ['text-summary', 'lcov'],
  projects: [
    { ...common, displayName: 'unit', testMatch: ['<rootDir>/tests/unit/**/*.test.js'] },
    {
      ...common,
      displayName: 'integration',
      testMatch: ['<rootDir>/tests/integration/**/*.test.js'],
      globalSetup: '<rootDir>/tests/setup/global-setup.js',
    },
    {
      ...common,
      displayName: 'e2e',
      testMatch: ['<rootDir>/tests/e2e/**/*.test.js'],
      globalSetup: '<rootDir>/tests/setup/global-setup.js',
    },
  ],
};
