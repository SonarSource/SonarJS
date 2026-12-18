import { answer } from './answer';

// Recorded without issues. The agentic analysis submits an edit of this file, "return await answer;;", which raises
// S1116 (extra semicolon, needs no context) and S4123 ("await" of a non-promise, needs the type of "answer")
export async function read() {
  return answer;
}
