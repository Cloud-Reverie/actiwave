import { describe, expect, it } from "vitest";
import { macSignCommands, macSigningFromEnv } from "./mac-signing";

const full = {
  APPLE_SIGN_P12_FILE: "/run/secrets/devid.p12",
  APPLE_SIGN_P12_PASSWORD_FILE: "/run/secrets/devid.pass",
  APPLE_NOTARY_API_KEY_FILE: "/run/secrets/notary.json",
};

describe("macSigningFromEnv", () => {
  it("都没配时用 ad-hoc", () => {
    expect(macSigningFromEnv({})).toEqual({ mode: "ad-hoc" });
    expect(macSigningFromEnv({ APPLE_SIGN_P12_FILE: "  " })).toEqual({ mode: "ad-hoc" });
  });

  it("配齐后启用 Developer ID", () => {
    expect(macSigningFromEnv(full)).toEqual({
      mode: "developer-id",
      p12File: full.APPLE_SIGN_P12_FILE,
      p12PasswordFile: full.APPLE_SIGN_P12_PASSWORD_FILE,
      notaryKeyFile: full.APPLE_NOTARY_API_KEY_FILE,
    });
  });

  it("只配一部分直接报错并指出缺哪个", () => {
    expect(() => macSigningFromEnv({ APPLE_SIGN_P12_FILE: "/x.p12" })).toThrow(/APPLE_SIGN_P12_PASSWORD_FILE.*APPLE_NOTARY_API_KEY_FILE/);
  });
});

describe("macSignCommands", () => {
  it("ad-hoc 只签一次", () => {
    expect(macSignCommands({ mode: "ad-hoc" }, "/w/作品.app")).toEqual([["sign", "/w/作品.app"]]);
  });

  it("Developer ID:先按公证要求签名,再公证并装订到 .app", () => {
    const cmds = macSignCommands(macSigningFromEnv(full), "/w/作品.app");
    expect(cmds).toHaveLength(2);
    expect(cmds[0]).toEqual(expect.arrayContaining(["sign", "--for-notarization", "--p12-file", full.APPLE_SIGN_P12_FILE]));
    expect(cmds[0]!.at(-1)).toBe("/w/作品.app");
    expect(cmds[1]).toEqual(expect.arrayContaining(["notary-submit", "--staple", "--api-key-file", full.APPLE_NOTARY_API_KEY_FILE]));
    expect(cmds[1]!.at(-1)).toBe("/w/作品.app");
  });
});
