function bar(x: boolean) {
  if (x) {
    x = bar();
    if (x) {
    }
  }
}
function getArray(flag: boolean) {
  return flag ? [doA()] : [doB()];
}
function nul() {
  let x = null;
  let y = null;
  y = x;
  return y;
}
function isAnimal(animal: Animal) {
  return Boolean((animal as Cat).meow);
}
let x: A | B | C;
let y: A | B | C;
let z: A | B | C;
let many: A | B | C | D;
function returnNumericLiteral(): any {
  return 1;
}
type T = A & B & A;
interface Options {
  p?: undefined | number;
}
function f(b?: boolean) {}
function foo(p = 42) {}
foo(undefined);
(function (p1, p2) {})(p2, p1);
function returningPromise() {
  return Promise.reject();
}
function check() {
  try {
    returningPromise();
  } catch (e) {}
}
new Promise(resolve => resolve(calc(42)));
var other = external();
other();
other();
var xx = new other();
other();
function immediate() {
  const value = work();
  return value;
}
function disjoint(a: { id: number }, b: { id: string }) {
  return a === b;
}
type Empty = string & null;
Math.abs('42');
function processResult(skip: boolean) {
  if (skip) return;
  return Promise.reject(new Error('Failed'));
}
