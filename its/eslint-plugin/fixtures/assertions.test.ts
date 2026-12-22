import { test, expect, it } from 'vitest';
import assert from 'node:assert';
assert.ok(a && b);
test('same', () => {});
test('same', () => {});
test('', () => {});
test.each([[], []])('case %i', () => {});
it.each([])('empty', () => {});
test('user', () => {
  const user = getUser();
  expect(user).toMatchInlineSnapshot(`id: ${user.id}`);
  expect(Promise.resolve(42)).resolves.toBe(42);
  const token: symbol = Symbol();
  expect(token).toBe(1);
});
declare const value: object;
expect(value).toThrow();
