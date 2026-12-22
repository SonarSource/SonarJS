import { it } from 'mocha';
it('reorders columns', () => {
  if (readOnlyMode) {
    return;
  }
  db.reorderColumns();
});
