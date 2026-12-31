"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../src/logic.js");

test("explains digit quantifier and anchors in plain English", () => {
  const segs = L.explainRegex("^\\d{3}$");
  const text = segs.map((s) => s.explanation).join(" | ");
  assert.match(text, /start of the line/);
  assert.match(text, /digit/);
  assert.match(text, /exactly 3 times/);
  assert.match(text, /end of the line/);
});

test("explains character class and alternation and group", () => {
  const segs = L.explainRegex("(cat|dog)[A-Z]+");
  const text = segs.map((s) => s.token + "=" + s.explanation).join(" | ");
  assert.match(text, /capturing group/);
  assert.match(text, /OR/);
  assert.match(text, /character in the set/);
  assert.match(text, /one or more times/);
});

test("explains escapes, optional and named groups", () => {
  const segs = L.explainRegex("(?<year>\\d{4})-\\w+\\.?");
  const text = segs.map((s) => s.explanation).join(" | ");
  assert.match(text, /named group called year/);
  assert.match(text, /word character/);
  assert.match(text, /literal dot/);
});

test("explains grouped alternation precedence without changing tokens", () => {
  for (const group of ["(", "(?:", "(?<choice>"]) {
    const segs = L.explainRegex("^x" + group + "ab|cd+)y$");
    assert.deepEqual(segs.map((s) => s.token), ["^", "x", group, "a", "b", "|", "c", "d", ")", "y", "$"], group);
    const alternation = segs.find((s) => s.token === "|");
    assert.match(alternation.explanation, /concatenation and quantifiers take precedence over OR/, group);
    assert.match(alternation.explanation, /parentheses limit the choice to the enclosing group/, group);
    assert.match(segs.find((s) => s.token === "d").explanation, /one or more times/, group);
  }
});

test("bulk per-line matching with pass and fail split", () => {
  const out = L.testLines("^\\d+$", "", "123\nabc\n456");
  assert.equal(out.error, null);
  assert.deepEqual(out.results.map((r) => r.matched), [true, false, true]);
  const split = L.splitMatchedUnmatched(out.results);
  assert.equal(split.matched.length, 2);
  assert.equal(split.unmatched.length, 1);
});

test("invalid pattern reports an error instead of throwing", () => {
  const out = L.testLines("(", "", "anything");
  assert.ok(out.error);
  assert.equal(out.results.length, 0);
});

test("flags are honoured and captures are returned", () => {
  const out = L.testLines("error", "i", "All good\nAn ERROR happened");
  assert.equal(out.results[1].matched, true);
  const caps = L.testLines("(\\d+)-(\\d+)", "", "range 10-20 end");
  assert.deepEqual(caps.results[0].matches[0].captures, ["10", "20"]);
});

test("named group extraction builds rows", () => {
  const out = L.extractNamedGroups("(?<user>\\w+)@(?<domain>[\\w.]+)", "", "mail ana@example.com now");
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].user, "ana");
  assert.equal(out.rows[0].domain, "example.com");
  const csv = L.namedGroupsToCSV(out.rows);
  assert.match(csv, /user/);
});

test("pattern library entries all compile and match their example", () => {
  assert.ok(L.PATTERN_LIBRARY.length >= 5);
  for (const entry of L.PATTERN_LIBRARY) {
    const out = L.testLines(entry.pattern, "", entry.example);
    assert.equal(out.error, null, entry.name);
    assert.equal(out.results[0].matched, true, entry.name);
  }
});

test("line limit truncates long input", () => {
  const many = Array.from({ length: L.MAX_LINES + 10 }, () => "x").join("\n");
  const out = L.testLines("x", "", many);
  assert.equal(out.truncated, true);
  assert.equal(out.results.length, L.MAX_LINES);
});

test("results CSV export shape", () => {
  const out = L.testLines("a+", "", "aaa\nbbb");
  const csv = L.resultsToCSV(out.results);
  assert.match(csv, /lineNumber,matched,firstMatch,line/);
  assert.match(csv, /1,yes,aaa/);
});

test("parses CSV headers, empty fields, escaped quotes and multiline values", () => {
  const rows = L.parseCSV('\uFEFFname,note,code\r\nA,"first\nsecond",AB-12\r\nB,"a ""quote"", here",\r\n');
  assert.deepEqual(rows, [
    ["name", "note", "code"],
    ["A", "first\nsecond", "AB-12"],
    ["B", 'a "quote", here', ""],
  ]);
  assert.deepEqual(L.parseCSV("a,b,\n"), [["a", "b", ""]]);
  assert.deepEqual(L.parseCSV("a,b\n\n"), [["a", "b"], [""]]);
});

test("rejects unclosed and misplaced CSV quotes", () => {
  for (const csv of ['a,"unclosed', 'a,un"quoted', 'a,"closed"extra']) {
    assert.throws(() => L.parseCSV(csv), Error, csv);
  }
});

test("tests and extracts named groups from a selected CSV column", () => {
  const rows = L.parseCSV("name,code\nA,AB-12\nB,none\nC,XY-34\n");
  const column = rows.slice(1).map((row) => row[1]);
  const out = L.testLines("^[A-Z]{2}-\\d{2}$", "", column);
  assert.equal(out.error, null);
  assert.deepEqual(out.results.map((row) => [row.lineNumber, row.line, row.matched]), [
    [1, "AB-12", true], [2, "none", false], [3, "XY-34", true],
  ]);
  const groups = L.extractNamedGroups("^(?<prefix>[A-Z]{2})-(?<number>\\d{2})$", "", column);
  assert.equal(groups.error, null);
  assert.deepEqual(groups.rows, [
    { lineNumber: 1, match: "AB-12", prefix: "AB", number: "12" },
    { lineNumber: 3, match: "XY-34", prefix: "XY", number: "34" },
  ]);
});

test("treats each selected multiline CSV value as one test", () => {
  const column = L.parseCSV('note\n"first\nsecond"\nlast\n').slice(1).map((row) => row[0]);
  const pattern = "^(?<value>[\\s\\S]+)$";
  const out = L.testLines(pattern, "", column);
  assert.deepEqual(out.results.map((row) => row.line), ["first\nsecond", "last"]);
  assert.deepEqual(L.extractNamedGroups(pattern, "", column).rows, [
    { lineNumber: 1, match: "first\nsecond", value: "first\nsecond" },
    { lineNumber: 2, match: "last", value: "last" },
  ]);
});

test("both exports keep quoted line breaks inside a selected cell", () => {
  for (const value of ["one\rtwo", "one\ntwo", "one\r\ntwo", 'one, "two"']) {
    const column = L.parseCSV('A,"' + value.replace(/"/g, '""') + '"\r\n').map(row => row[1]);
    const pattern = "^(?<text>[\\s\\S]+)$";
    const results = L.testLines(pattern, "", column).results;
    const groups = L.extractNamedGroups(pattern, "", column).rows;
    assert.deepEqual(L.parseCSV(L.resultsToCSV(results)).slice(1), [["1", "yes", value, value]]);
    assert.deepEqual(L.parseCSV(L.namedGroupsToCSV(groups)).slice(1), [["1", value, value]]);
  }
});
