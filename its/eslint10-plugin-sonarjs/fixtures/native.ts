/** @deprecated */
function old(value: string): string;
function old(value: number): number;
function old(value: string | number) {
  return value;
}
old('hello');
old(42);
/** @deprecated */
const legacy = 1;
console.log(legacy);
export { legacy as previous };
const mixed = old;
/** @deprecated */
declare function obsolete(value: string): string;
/** @deprecated */
declare function obsolete(value: number): number;
const callback = obsolete;

interface Replacer {
  (match: string): string;
}
declare const replaceMatch: Replacer;
'abc'.replace(/ab/, replaceMatch);
'abc'.replace(/ab/, 'x');

function mixedReturn(flag: boolean) {
  if (flag) {
    return new Error();
  }
  return 42;
}

function objectReturns(flag: boolean) {
  if (flag) return replaceMatch;
  return { value: 1 };
}

function callableReturns(flag: boolean) {
  if (flag) return replaceMatch;
  return () => 42;
}
