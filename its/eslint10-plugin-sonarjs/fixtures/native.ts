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
