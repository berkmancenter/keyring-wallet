// node --test e2e/lib/banner.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { printFailure } from "./banner.js";

const captured = (fn) => {
  const out = [];
  const error = console.error;
  console.error = (s) => out.push(String(s));
  try {
    fn();
  } finally {
    console.error = error;
  }
  return out.join("\n");
};

test("prints the error's message", () => {
  assert.match(captured(() => printFailure("x", new Error("element testID=MyVtaRow not found"))), /MyVtaRow not found/);
});

test("with no error given it still prints the banner, and does not throw", () => {
  assert.match(captured(() => printFailure("x")), /E2E FAILED — x[\s\S]*no error given/);
});

test("a thrown string is printed as it is", () => {
  assert.match(captured(() => printFailure("x", "boom")), /boom/);
});
