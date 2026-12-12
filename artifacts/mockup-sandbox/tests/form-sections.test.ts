import assert from "node:assert/strict";
import test from "node:test";
import { formSectionScrollTop, getFormSectionProgress } from "../src/lib/form-sections.ts";

test("section anchors offset for navigation and stay within the scrollable form", () => {
  assert.equal(formSectionScrollTop(50, 80, 500), 0);
  assert.equal(formSectionScrollTop(290, 80, 500), 210);
  assert.equal(formSectionScrollTop(660, 80, 500), 500);
});

test("scroll progress activates sections as their anchors reach the navigation", () => {
  const tops = [165, 330, 780];
  assert.deepEqual(getFormSectionProgress(tops, 0, 600, 80), { activeIndex: 0, percent: 0 });
  assert.deepEqual(getFormSectionProgress(tops, 248, 600, 80), { activeIndex: 0, percent: 41 });
  assert.deepEqual(getFormSectionProgress(tops, 250, 600, 80), { activeIndex: 1, percent: 42 });
  assert.deepEqual(getFormSectionProgress(tops, 550, 600, 80), { activeIndex: 1, percent: 92 });
  assert.deepEqual(getFormSectionProgress(tops, 600, 600, 80), { activeIndex: 2, percent: 100 });
});

test("progress handles overscroll and forms that fit in the viewport", () => {
  assert.deepEqual(getFormSectionProgress([100, 200], -30, 100, 40), { activeIndex: 0, percent: 0 });
  assert.deepEqual(getFormSectionProgress([100, 200], 140, 100, 40), { activeIndex: 1, percent: 100 });
  assert.deepEqual(getFormSectionProgress([100, 200], 0, 0, 40), { activeIndex: 0, percent: 0 });
  assert.deepEqual(getFormSectionProgress([], 0, 0, 40), { activeIndex: -1, percent: 0 });
});
