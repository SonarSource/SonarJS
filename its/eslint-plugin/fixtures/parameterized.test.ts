import { test, expect } from 'bun:test';

test('normalizes 200', () => {
  const status = normalize(200);
  expect(status).toBe(200);
  expect(status).toBeGreaterThan(199);
});

test('normalizes 201', () => {
  const status = normalize(201);
  expect(status).toBe(201);
  expect(status).toBeGreaterThan(199);
});

test('normalizes 202', () => {
  const status = normalize(202);
  expect(status).toBe(202);
  expect(status).toBeGreaterThan(199);
});
