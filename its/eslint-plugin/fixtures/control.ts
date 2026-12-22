// TODO
// FIXME
// NOSONAR
// function unused() { return 1; }

export default class my_class {}
if (a || b) {
} else if (b) {
}
if (a) {
} else {
}
if (x)
  if (y) {
  }
if (a) {
  if (b) {
    for (const i of arr) {
      while (true) {
        if (x) break;
      }
    }
  }
}
invalidLabel: var counter = 0;
for (var property in obj) {
  if (foo()) continue;
  if (bar()) break;
}
for (const key in [3, 4, 5]) {
  console.log(key);
}
for (; (i = 0););
for (var i = 0; i < 5; i++) {
  i = 5;
}
while (true) {
  var timeout = 5000;
  new Promise(resolve => setTimeout(resolve, timeout));
}
switch (a) {
  case 1:
    break;
  default:
    doSomething();
    break;
  case 2:
    break;
  case 3:
    break;
  case 4:
    break;
}
switch (true) {
  case cond1() || cond2():
    switch (a) {
      case 1:
        break;
    }
}
switch (k) {
  case 0:
  case 1:
    l: while (b) {}
}
for (key in obj) a[key] = b[key];
run();
try {
} catch (e) {
  throw e;
}
function inverted() {
  if (baz()) {
    return false;
  } else {
    return true;
  }
}
function redundant(x) {
  console.log(x);
  return;
}
function same(p) {
  if (p) {
    return 'foo';
  }
  return 'foo';
}
switch (x) {
  case one || two:
    break;
}
