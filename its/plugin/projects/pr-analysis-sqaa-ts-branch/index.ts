import { answer } from './answer';

// S4123 ("await" should only be used with promises) needs the type of "answer", which is declared in another file
export async function read() {
  return await answer;
}

// S1116 (extra semicolon) needs no context: it shows that the file was analyzed
;
