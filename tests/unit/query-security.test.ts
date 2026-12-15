import { isReadOnlyQuery, validateQuerySecurity } from '../../src/database-service.js';

describe('isReadOnlyQuery', () => {
  test.each([
    'SELECT * FROM users',
    'SHOW TABLES',
    'DESCRIBE users',
    'EXPLAIN SELECT * FROM users',
    'WITH t AS (SELECT 1) SELECT * FROM t',
  ])('allows %s', (query) => {
    expect(isReadOnlyQuery(query)).toBe(true);
  });

  test.each([
    'INSERT INTO users (name) VALUES ("x")',
    'UPDATE users SET name = "x"',
    'DELETE FROM users',
    'DROP TABLE users',
    'SELECT 1; DELETE FROM users',
  ])('rejects %s', (query) => {
    expect(isReadOnlyQuery(query)).toBe(false);
  });
});

describe('validateQuerySecurity', () => {
  test('blocks writes in read-only mode', () => {
    expect(validateQuerySecurity('UPDATE users SET name = "x"', false).allowed).toBe(false);
  });

  test('allows writes with write access', () => {
    expect(validateQuerySecurity('UPDATE users SET name = "x"', true).allowed).toBe(true);
  });

  test.each([
    'DROP DATABASE db',
    'SELECT * INTO OUTFILE "/tmp/x" FROM users',
    'SELECT LOAD_FILE("/etc/passwd")',
  ])('always blocks %s, even with write access', (query) => {
    expect(validateQuerySecurity(query, true).allowed).toBe(false);
  });
});
