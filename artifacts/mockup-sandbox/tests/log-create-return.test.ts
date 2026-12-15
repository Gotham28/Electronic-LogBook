import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import {
  LEGACY_LOG_LIST_PATHS,
  LOG_RETURN_FALLBACK_PATH,
  attachCreateIntentScopeToHistory,
  canExecuteCreateReturn,
  consumeLogCreateIntent,
  executePendingCreateReturn,
  isLegacyLogListPath,
  normalizeCreateReturnPath,
  readCreateReturnFromHistory,
  readPendingCreateReturn,
  scheduleCreateReturn,
  type LogCreateScope,
  type ReturnWindowLike,
} from "../src/lib/log-create-navigation.ts";

const srcDir = path.resolve(import.meta.dirname, "../src");

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? tsxFiles(full) : full.endsWith(".tsx") ? [full] : [];
  });
}

test("normalizeCreateReturnPath accepts in-app paths", () => {
  assert.equal(normalizeCreateReturnPath("/mochi", "/cases"), "/mochi");
  assert.equal(normalizeCreateReturnPath("/?tab=x", "/cases"), "/?tab=x");
});

test("normalizeCreateReturnPath rejects unsafe or invalid values", () => {
  for (const bad of ["//evil.com", "https://x", "\\x", "/a\\b", "", null, undefined, 5, {}]) {
    assert.equal(normalizeCreateReturnPath(bad, "/cases"), null, String(bad));
  }
  assert.equal(normalizeCreateReturnPath("/", "/cases"), "/");
});

test("normalizeCreateReturnPath never returns an old log list page", () => {
  assert.equal(normalizeCreateReturnPath("/postings", "/cases"), "/logbook");
  assert.equal(normalizeCreateReturnPath("/cases?x=1", "/procedures"), "/logbook");
  assert.equal(normalizeCreateReturnPath("/academics/year-1", "/cases"), "/logbook");
  assert.equal(normalizeCreateReturnPath("/cases", "/cases"), "/logbook");
  assert.equal(normalizeCreateReturnPath("/cases?x=1", "/cases"), "/logbook");
  assert.equal(normalizeCreateReturnPath("/mochi", "/cases"), "/mochi");
  assert.equal(normalizeCreateReturnPath("/logbook", "/cases"), "/logbook");
  for (const legacy of LEGACY_LOG_LIST_PATHS) assert.ok(isLegacyLogListPath(legacy), legacy);
  assert.ok(isLegacyLogListPath("/academics/year-1"));
  assert.ok(!isLegacyLogListPath("/logbook"));
  assert.equal(LOG_RETURN_FALLBACK_PATH, "/logbook");
});

test("normalizeCreateReturnPath strips create and draft params", () => {
  assert.equal(normalizeCreateReturnPath("/mochi?create=case&draft=9&tab=a#h", "/cases"), "/mochi?tab=a#h");
  assert.equal(normalizeCreateReturnPath("/mochi?create=case", "/cases"), "/mochi");
});

test("every useLogCreateIntent caller passes the open state", () => {
  const callers = tsxFiles(srcDir).filter((file) => readFileSync(file, "utf8").includes("useLogCreateIntent("));
  assert.ok(callers.length >= 10, `expected at least 10 callers, found ${callers.length}`);
  for (const file of callers) {
    const rest = readFileSync(file, "utf8");
    const call = rest.slice(rest.indexOf("useLogCreateIntent("));
    const targetIdx = call.indexOf("targetPath:");
    assert.ok(targetIdx > -1, `${file}: no options object`);
    assert.match(call.slice(targetIdx, targetIdx + 400), /\bopen\s*[:,]/, `${path.basename(file)} must pass open:`);
  }
});

function extractCallbackSource(source: string, name: string): string {
  const start = source.indexOf(`const ${name} =`);
  assert.ok(start > -1, `Expected ${name} to exist`);
  const end = source.indexOf("}, [", start);
  assert.ok(end > start, `Expected dependency array closing ${name}`);
  return source.slice(start, end);
}

test("only the phone (+) flow attaches return-on-close state; draft and repeat-log keep scope only", () => {
  const appLayoutSource = readFileSync(path.join(srcDir, "components/layout/AppLayout.tsx"), "utf8");
  const bottomNavSource = readFileSync(path.join(srcDir, "components/layout/MobileBottomNav.tsx"), "utf8");
  const logbookSource = readFileSync(path.join(srcDir, "components/pages/LogbookPage.tsx"), "utf8");
  const psychWorkspaceSource = readFileSync(path.join(srcDir, "components/pages/PsychiatryWorkspace.tsx"), "utf8");
  const psychShortCasesSource = readFileSync(path.join(srcDir, "components/pages/PsychiatryShortCasesPage.tsx"), "utf8");

  const mobileAddBlock = extractCallbackSource(appLayoutSource, "handleMobileAddLogSelect");
  assert.match(mobileAddBlock, /source\s*===\s*["']plus-sheet["']/);
  assert.match(mobileAddBlock, /window\.matchMedia\(["']\(max-width:\s*767px\)["']\)\.matches/);
  const mobileAddCalls = [...mobileAddBlock.matchAll(/attachCreateIntentScopeToHistory\(([^)]*)\)/g)];
  assert.equal(mobileAddCalls.length, 3, "handleMobileAddLogSelect should handle Psychiatry /new, same-route, and cross-route create intents");
  for (const call of mobileAddCalls) {
    const args = call[1].split(",").map((part) => part.trim());
    assert.equal(args.length, 3, `handleMobileAddLogSelect call (${call[1]}) must pass phone-gated returnTo`);
    assert.equal(args[2], "returnTo");
  }

  // MobileBottomNav must distinguish physical (+) drawer tiles from the direct Mochi Coach event.
  assert.match(bottomNavSource, /onAddLogSelect\(matchingOption,\s*["']mochi-coach["']\)/);
  const plusSheetCalls = [...bottomNavSource.matchAll(/onAddLogSelect\?\.\(\s*option,\s*["']plus-sheet["']\s*\)/g)];
  assert.equal(plusSheetCalls.length, 2, "Both grouped Psychiatry and standard (+) drawer tile lists must pass 'plus-sheet'");

  // Psychiatry dedicated /new add forms read validated return metadata only on phone add mode; edit forms stay unchanged.
  assert.match(psychWorkspaceSource, /readPendingCreateReturn\(["']psychiatry-entry["'],\s*`\$\{SHORT_CASES_PATH\}\/new`\)/);
  assert.match(psychWorkspaceSource, /readPendingCreateReturn\(["']psychiatry-entry["'],\s*`\$\{entryLink\(section\)\}\/new`\)/);
  assert.match(psychWorkspaceSource, /isMobile && !entry && pendingCreateReturn[\s\S]*?executePendingCreateReturn\(pendingCreateReturn\)/);
  assert.doesNotMatch(psychWorkspaceSource, /extra === "edit"[\s\S]{0,160}createReturn=/);
  assert.match(psychShortCasesSource, /mode === "add" && isMobile[\s\S]{0,160}readPendingCreateReturn\(["']psychiatry-entry["'],\s*`\$\{SHORT_CASES_PATH\}\/new`\)/);
  assert.match(psychShortCasesSource, /isMobile && !entry && pendingCreateReturn[\s\S]*?executePendingCreateReturn\(pendingCreateReturn\)/);
  assert.doesNotMatch(psychShortCasesSource, /mode === "edit"[\s\S]{0,180}createReturn=/);

  const editDraftBlock = extractCallbackSource(appLayoutSource, "handleEditDraft");
  const editDraftCalls = [...editDraftBlock.matchAll(/attachCreateIntentScopeToHistory\(([^)]*)\)/g)];
  assert.equal(editDraftCalls.length, 2, "handleEditDraft should handle same-route and cross-route draft opens");
  for (const call of editDraftCalls) {
    const args = call[1].split(",").map((part) => part.trim());
    assert.equal(args.length, 2, `handleEditDraft call (${call[1]}) must not attach returnTo`);
  }

  const logAnotherMatch = logbookSource.match(/const logAnother =[\s\S]*?\n  \};/);
  assert.ok(logAnotherMatch, "Expected logAnother in LogbookPage.tsx");
  const logAnotherCalls = [...logAnotherMatch[0].matchAll(/attachCreateIntentScopeToHistory\(([^)]*)\)/g)];
  assert.equal(logAnotherCalls.length, 1);
  assert.equal(logAnotherCalls[0][1].split(",").length, 2, "logAnother must not attach returnTo");

  // Ensure no other file in src attaches a return path to attachCreateIntentScopeToHistory.
  for (const file of tsxFiles(srcDir)) {
    if (file.endsWith("AppLayout.tsx")) continue;
    const text = readFileSync(file, "utf8");
    for (const call of text.matchAll(/attachCreateIntentScopeToHistory\(([^)]*)\)/g)) {
      assert.equal(call[1].split(",").length, 2, `${path.basename(file)}: unexpected 3-arg attachCreateIntentScopeToHistory`);
    }
  }
});

test("log-create-navigation cleans up timers on close/unmount", () => {
  const navSource = readFileSync(path.join(srcDir, "lib/log-create-navigation.ts"), "utf8");
  const sf = ts.createSourceFile("log-create-navigation.ts", navSource, ts.ScriptTarget.Latest, true);
  assert.ok(sf.statements.length > 0);
  assert.match(navSource, /clearTimeout\(timer\)/);
  assert.match(navSource, /cancelReturnRef\.current\?\.\(\)/);
});

const sampleScope: LogCreateScope = {
  userId: 1001,
  studentProfileId: 1,
  role: "student",
  departmentId: 101,
  demoMode: true,
};

function withMockWindow(
  initialHref: string,
  fn: (ctx: {
    win: ReturnWindowLike & { sessionStorage: Storage };
    backCalls: () => number;
    replaces: () => Array<{ state: unknown; url: string }>;
    popStates: () => number;
    navigateUnrelated: (href: string, state?: unknown) => void;
  }) => Promise<void> | void,
) {
  const originalWindow = (globalThis as { window?: unknown }).window;
  let parsed = new URL(initialHref, "http://return.invalid");
  let historyState: unknown = null;
  let backCount = 0;
  let popCount = 0;
  const replaceLog: Array<{ state: unknown; url: string }> = [];
  const sessionStore = new Map<string, string>([
    ["elogbook-user", JSON.stringify({
      id: sampleScope.userId,
      studentProfileId: sampleScope.studentProfileId,
      role: sampleScope.role,
      departmentId: sampleScope.departmentId,
      isDemoMode: sampleScope.demoMode,
    })],
  ]);

  const win = {
    location: {
      get pathname() { return parsed.pathname; },
      get search() { return parsed.search; },
      get hash() { return parsed.hash; },
    },
    history: {
      get state() { return historyState; },
      back: () => { backCount += 1; },
      replaceState: (data: unknown, _unused: string, url?: string | URL | null) => {
        historyState = data;
        if (typeof url === "string") {
          parsed = new URL(url, "http://return.invalid");
        }
        replaceLog.push({ state: data, url: `${parsed.pathname}${parsed.search}${parsed.hash}` });
      },
    },
    dispatchEvent: (event: Event) => {
      if (event.type === "popstate") popCount += 1;
      return true;
    },
    sessionStorage: {
      get length() { return sessionStore.size; },
      clear: () => sessionStore.clear(),
      getItem: (k: string) => sessionStore.get(k) ?? null,
      key: (i: number) => [...sessionStore.keys()][i] ?? null,
      removeItem: (k: string) => { sessionStore.delete(k); },
      setItem: (k: string, v: string) => { sessionStore.set(k, v); },
    } as Storage,
  };

  (globalThis as { window?: unknown }).window = win;
  const run = async () => {
    try {
      await fn({
        win,
        backCalls: () => backCount,
        replaces: () => replaceLog,
        popStates: () => popCount,
        navigateUnrelated: (href: string, state: unknown = null) => {
          parsed = new URL(href, "http://return.invalid");
          historyState = state;
        },
      });
    } finally {
      if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = originalWindow;
    }
  };
  return run();
}

test("phone (+) return-on-close navigates back from non-legacy origin and replaces legacy origin with /logbook", async () => {
  await withMockWindow("/cases?create=case", async ({ win, backCalls, replaces, popStates }) => {
    attachCreateIntentScopeToHistory("case", sampleScope, "/mochi");
    assert.equal(consumeLogCreateIntent(["case"], "/cases"), "case");
    const pending = readPendingCreateReturn("case", "/cases", win);
    assert.ok(pending);
    assert.equal(pending.returnTo, "/mochi");
    assert.equal(pending.fallback, false);

    const cancel = scheduleCreateReturn(pending, win);
    assert.ok(cancel);
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(backCalls(), 1);
    assert.equal(popStates(), 0);
    assert.equal(replaces().at(-1)?.url, "/cases");
  });

  await withMockWindow("/cases?create=case", async ({ win, backCalls, replaces, popStates }) => {
    attachCreateIntentScopeToHistory("case", sampleScope, "/postings");
    assert.equal(consumeLogCreateIntent(["case"], "/cases"), "case");
    const pending = readPendingCreateReturn("case", "/cases", win);
    assert.ok(pending);
    assert.equal(pending.returnTo, "/logbook");
    assert.equal(pending.fallback, true);

    const cancel = scheduleCreateReturn(pending, win);
    assert.ok(cancel);
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(backCalls(), 0);
    assert.equal(popStates(), 1);
    assert.equal(replaces().at(-1)?.url, "/logbook");
  });
});

test("pending create return cancels cleanly and never replaces a later unrelated navigation", async () => {
  await withMockWindow("/cases?create=case", async ({ win, backCalls, replaces, popStates, navigateUnrelated }) => {
    attachCreateIntentScopeToHistory("case", sampleScope, "/mochi");
    assert.equal(consumeLogCreateIntent(["case"], "/cases"), "case");
    const pending = readPendingCreateReturn("case", "/cases", win)!;

    // 1. Unrelated navigation before closing avoids queuing a timer at all.
    navigateUnrelated("/assessments", null);
    assert.equal(canExecuteCreateReturn(pending, win), false);
    assert.equal(scheduleCreateReturn(pending, win), null);
    assert.equal(executePendingCreateReturn(pending, win), "skipped");
  });

  await withMockWindow("/cases?create=case", async ({ win, backCalls, replaces, popStates, navigateUnrelated }) => {
    attachCreateIntentScopeToHistory("case", sampleScope, "/postings");
    assert.equal(consumeLogCreateIntent(["case"], "/cases"), "case");
    const pending = readPendingCreateReturn("case", "/cases", win)!;
    const beforeReplaces = replaces().length;

    // 2. Unrelated same-route query/state navigation after queueing skips execution.
    const cancel = scheduleCreateReturn(pending, win);
    assert.ok(cancel);
    navigateUnrelated("/cases?filter=verified", { unrelated: true });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(backCalls(), 0);
    assert.equal(popStates(), 0);
    assert.equal(replaces().length, beforeReplaces);
    assert.equal(`${win.location.pathname}${win.location.search}`, "/cases?filter=verified");
  });

  await withMockWindow("/cases?create=case", async ({ win, backCalls, replaces, popStates }) => {
    attachCreateIntentScopeToHistory("case", sampleScope, "/mochi");
    assert.equal(consumeLogCreateIntent(["case"], "/cases"), "case");
    const pending = readPendingCreateReturn("case", "/cases", win)!;
    const beforeReplaces = replaces().length;

    // 3. Cleanup cancellation stops the timer before it fires.
    const cancel = scheduleCreateReturn(pending, win)!;
    cancel();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(backCalls(), 0);
    assert.equal(popStates(), 0);
    assert.equal(replaces().length, beforeReplaces);
  });

  await withMockWindow("/cases?create=case&draft=9", ({ win }) => {
    // 4. Draft/repeat-log (no returnTo) preserves scope without storing return state.
    attachCreateIntentScopeToHistory("case", sampleScope);
    assert.equal(readCreateReturnFromHistory("case", "/cases"), null);
    assert.equal(readPendingCreateReturn("case", "/cases", win), null);
    assert.equal(consumeLogCreateIntent(["case"], "/cases"), "case");
  });
});

test("dedicated Psychiatry /new routes return on Cancel from phone (+) and clear stale state on Mochi Coach", async () => {
  await withMockWindow("/psychiatry/long/new", ({ win, backCalls, popStates }) => {
    attachCreateIntentScopeToHistory("psychiatry-entry", sampleScope, "/mochi");
    const pending = readPendingCreateReturn("psychiatry-entry", "/psychiatry/long/new", win);
    assert.ok(pending);
    assert.equal(pending.returnTo, "/mochi");
    assert.equal(pending.fallback, false);
    assert.equal(executePendingCreateReturn(pending, win), "back");
    assert.equal(backCalls(), 1);
    assert.equal(popStates(), 0);
  });

  await withMockWindow("/psychiatry/short-cases/new", ({ win, backCalls }) => {
    attachCreateIntentScopeToHistory("psychiatry-entry", sampleScope, "/psychiatry/short-cases");
    const pending = readPendingCreateReturn("psychiatry-entry", "/psychiatry/short-cases/new", win);
    assert.ok(pending);
    assert.equal(pending.returnTo, "/psychiatry/short-cases");
    assert.equal(executePendingCreateReturn(pending, win), "back");
    assert.equal(backCalls(), 1);

    // Mochi Coach or direct non-tile navigation passes no returnTo and clears prior return metadata.
    attachCreateIntentScopeToHistory("psychiatry-entry", sampleScope);
    assert.equal(readPendingCreateReturn("psychiatry-entry", "/psychiatry/short-cases/new", win), null);
    assert.equal(canExecuteCreateReturn(pending, win), false);
    assert.equal(executePendingCreateReturn(pending, win), "skipped");
  });
});

test("return-on-close guards against route mismatch, external URLs, stale state, and cross-role/profile use", async () => {
  await withMockWindow("/psychiatry/long/new", ({ win, navigateUnrelated }) => {
    // External / unsafe URLs and same-route return paths are never stored.
    for (const badReturn of ["https://evil.example/x", "//evil.example", "/psychiatry/long/new"]) {
      attachCreateIntentScopeToHistory("psychiatry-entry", sampleScope, badReturn);
      assert.equal(readCreateReturnFromHistory("psychiatry-entry", "/psychiatry/long/new"), null);
      assert.equal(readPendingCreateReturn("psychiatry-entry", "/psychiatry/long/new", win), null);
    }

    // Valid Psychiatry return metadata is strictly route-scoped.
    attachCreateIntentScopeToHistory("psychiatry-entry", sampleScope, "/mochi");
    assert.equal(readCreateReturnFromHistory("psychiatry-entry", "/psychiatry/short-cases/new"), null);
    assert.equal(readPendingCreateReturn("psychiatry-entry", "/psychiatry/short-cases/new", win), null);

    // Cross-route history leak onto another /new route with the same action is rejected.
    const validLongPending = readPendingCreateReturn("psychiatry-entry", "/psychiatry/long/new", win);
    assert.ok(validLongPending);
    navigateUnrelated("/psychiatry/short-cases/new", win.history.state);
    assert.equal(readPendingCreateReturn("psychiatry-entry", "/psychiatry/short-cases/new", win), null);
    assert.equal(canExecuteCreateReturn(validLongPending, win), false);
    assert.equal(executePendingCreateReturn(validLongPending, win), "skipped");
  });

  await withMockWindow("/psychiatry/short-cases/new", ({ win }) => {
    // Non-student scope cannot store return metadata.
    attachCreateIntentScopeToHistory("psychiatry-entry", { ...sampleScope, role: "professor" }, "/mochi");
    assert.equal(readPendingCreateReturn("psychiatry-entry", "/psychiatry/short-cases/new", win), null);

    // Switching role, student profile, department, demo mode, or logging out invalidates pending return.
    attachCreateIntentScopeToHistory("psychiatry-entry", sampleScope, "/logbook");
    const pending = readPendingCreateReturn("psychiatry-entry", "/psychiatry/short-cases/new", win);
    assert.ok(pending);

    const mutations = [
      { id: sampleScope.userId, studentProfileId: null, role: "hod", departmentId: sampleScope.departmentId, isDemoMode: sampleScope.demoMode },
      { id: 1004, studentProfileId: 4, role: "student", departmentId: sampleScope.departmentId, isDemoMode: sampleScope.demoMode },
      { id: sampleScope.userId, studentProfileId: sampleScope.studentProfileId, role: "student", departmentId: 102, isDemoMode: sampleScope.demoMode },
      { id: sampleScope.userId, studentProfileId: sampleScope.studentProfileId, role: "student", departmentId: sampleScope.departmentId, isDemoMode: false },
    ];
    for (const nextUser of mutations) {
      win.sessionStorage.setItem("elogbook-user", JSON.stringify(nextUser));
      assert.equal(readCreateReturnFromHistory("psychiatry-entry", "/psychiatry/short-cases/new"), null);
      assert.equal(readPendingCreateReturn("psychiatry-entry", "/psychiatry/short-cases/new", win), null);
      assert.equal(canExecuteCreateReturn(pending, win), false);
      assert.equal(executePendingCreateReturn(pending, win), "skipped");
    }

    win.sessionStorage.removeItem("elogbook-user");
    assert.equal(readPendingCreateReturn("psychiatry-entry", "/psychiatry/short-cases/new", win), null);
    assert.equal(executePendingCreateReturn(pending, win), "skipped");
  });
});
