# Test framework support

- Keep framework-specific syntax and binding resolution in the framework helper. Check declared dependencies before looking for imports when a framework requires both.
- Expose test declarations, runnable callbacks, and modifiers through the shared test-structure helpers. Register assertions in `assertion-frameworks.ts` and use the catalog from rules.
- The test declaration registry currently recognizes AVA. The skipped-test lookup also uses the framework helpers for Jasmine, Jest, Vitest, Mocha, Cypress, Playwright, and Node.js. It returns the report location and reason information for S1607.
- Rules decide when to report an issue or accept uncertain evidence. For example, S2699 may accept passing a test context to a helper. The assertion catalog requires evidence of an assertion call.
- Review the consumers of a shared helper or catalog entry before extending it. Add regression tests for the affected rules. Cover JavaScript and TypeScript with and without type information where applicable.
