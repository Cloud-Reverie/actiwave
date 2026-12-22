import { describe, expect, it, vi } from "vitest";
import { PhoneHistory } from "./phone-history";

/** 一个只认条目和指针的浏览器历史;go() 之后手动 flush 才派发 popstate(和浏览器一样是异步的) */
function browser(href = "/shot") {
  const entries: Array<{ state: unknown; href: string }> = [{ state: null, href }];
  let at = 0;
  let queued = 0;
  const location = {
    get href() { return entries[at]!.href; },
    get pathname() { return entries[at]!.href.split("?")[0]!; },
  };
  const host = {
    location,
    history: {
      get state() { return entries[at]!.state; },
      pushState(state: unknown, _: string, url?: string | URL | null) {
        entries.splice(at + 1);
        entries.push({ state, href: String(url) });
        at += 1;
      },
      replaceState(state: unknown, _: string, url?: string | URL | null) {
        entries[at] = { state, href: String(url) };
      },
      go(n = 0) { queued += n; },
    },
  };
  const h = new PhoneHistory(host);
  const flush = () => {
    while (queued !== 0) {
      const n = queued;
      queued = 0;
      at = Math.max(0, at + n);
      h.onPop();
    }
  };
  return { h, flush, back: () => { queued -= 1; flush(); }, at: () => at, href: () => location.href, size: () => entries.length };
}

describe("PhoneHistory", () => {
  it("each page is one step back", () => {
    const b = browser();
    b.h.push("/shot?edit=beat:1");
    b.h.push("/shot?edit=image:2");
    b.back();
    expect(b.href()).toBe("/shot?edit=beat:1");
    b.back();
    expect(b.href()).toBe("/shot");
  });

  it("back closes the open sheet and stays on the page", () => {
    const b = browser();
    b.h.push("/shot?edit=beat:1");
    const onBack = vi.fn();
    b.h.openLayer(onBack);
    b.back();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(b.href()).toBe("/shot?edit=beat:1");
    b.back();
    expect(b.href()).toBe("/shot");
  });

  it("a sheet closed by a tap does not cost an extra back", () => {
    const b = browser();
    b.h.push("/shot?edit=beat:1");
    b.h.openLayer(vi.fn())();
    b.back();
    expect(b.href()).toBe("/shot");
  });

  it("the next sheet reuses the entry a closed one left behind", () => {
    const b = browser();
    b.h.openLayer(vi.fn())();
    const size = b.size();
    const onBack = vi.fn();
    b.h.openLayer(onBack);
    expect(b.size()).toBe(size);
    b.back();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(b.at()).toBe(0);
  });

  it("choosing something in a sheet that opens a page leaves one entry", () => {
    const b = browser();
    b.h.push("/shot?edit=beat:1");
    b.h.openLayer(vi.fn())();
    b.h.push("/shot?edit=image:2");
    b.back();
    expect(b.href()).toBe("/shot?edit=beat:1");
    b.back();
    expect(b.href()).toBe("/shot");
  });

  it("the back button in the header skips closed sheets and falls back on a shared link", () => {
    const b = browser();
    b.h.push("/shot?edit=beat:1");
    b.h.openLayer(vi.fn())();
    b.h.up("/shot");
    b.flush();
    expect(b.href()).toBe("/shot");
    expect(b.at()).toBe(0);

    const linked = browser("/shot?edit=beat:1");
    linked.h.up("/shot");
    linked.flush();
    expect(linked.href()).toBe("/shot");
    expect(linked.at()).toBe(0);
  });

  it("a layer opened from another layer closes first", () => {
    const b = browser();
    const sheet = vi.fn();
    const text = vi.fn();
    b.h.openLayer(sheet);
    b.h.openLayer(text);
    b.back();
    expect(text).toHaveBeenCalledTimes(1);
    expect(sheet).not.toHaveBeenCalled();
    b.back();
    expect(sheet).toHaveBeenCalledTimes(1);
  });

  it("opening a page or going up from a sheet that is still open takes the sheet along", () => {
    const b = browser();
    b.h.push("/shot?edit=beat:1");
    const sheet = vi.fn();
    b.h.openLayer(sheet);
    b.h.push("/shot?edit=image:2");
    b.back();
    expect(b.href()).toBe("/shot?edit=beat:1");
    b.h.openLayer(sheet);
    b.h.up("/shot");
    b.flush();
    expect(b.href()).toBe("/shot");
    expect(b.at()).toBe(0);
    expect(sheet).not.toHaveBeenCalled();
  });
});
