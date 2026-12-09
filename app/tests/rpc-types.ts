// Calls into the books worker are checked by the compiler (workers/rpc.ts, BooksApi): tsc fails on this file if a
// misspelt method or a wrong argument ever compiles again.
import { books } from "../src/ui/state";
export const f = () => {
  // @ts-expect-error: a misspelt method no longer compiles
  void books.call("bakcup");
  // @ts-expect-error: neither does a wrong argument
  void books.call("search", [1, 2]);
};
