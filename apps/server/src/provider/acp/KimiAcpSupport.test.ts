import { Effect } from "effect";
import type * as EffectAcpSchema from "effect-acp/schema";
import { describe, expect, it } from "vitest";

import {
  applyKimiAcpModelSelection,
  buildKimiAcpSpawnInput,
  KIMI_AUTH_METHOD_ID,
  resolveKimiAcpBaseModelId,
} from "./KimiAcpSupport.ts";

const kimiConfigOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption> = [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: "kimi-code/kimi-for-coding,thinking",
    options: [
      { value: "kimi-code/kimi-for-coding", name: "Kimi K2.6" },
      { value: "kimi-code/kimi-for-coding,thinking", name: "Kimi K2.6 Thinking" },
    ],
  },
  {
    id: "thinking",
    name: "Thinking",
    category: "model_config",
    type: "select",
    currentValue: "medium",
    options: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
  },
];

describe("KimiAcpSupport", () => {
  it("uses Kimi's advertised terminal auth method id", () => {
    expect(KIMI_AUTH_METHOD_ID).toBe("login");
  });

  it("builds the default Kimi ACP command", () => {
    expect(buildKimiAcpSpawnInput(undefined, "/tmp/project")).toEqual({
      command: "kimi",
      args: ["acp"],
      cwd: "/tmp/project",
    });
  });

  it("maps UI Kimi model aliases to ACP model ids", () => {
    expect(resolveKimiAcpBaseModelId("kimi-for-coding")).toBe("kimi-code/kimi-for-coding");
    expect(resolveKimiAcpBaseModelId("kimi-k2.6-thinking")).toBe(
      "kimi-code/kimi-for-coding,thinking",
    );
  });

  it("sets the ACP model id before applying reasoning options", async () => {
    const calls: Array<
      | { readonly type: "model"; readonly value: string }
      | { readonly type: "config"; readonly configId: string; readonly value: string | boolean }
    > = [];

    const runtime = {
      getConfigOptions: Effect.succeed(kimiConfigOptions),
      setModel: (value: string) =>
        Effect.sync(() => {
          calls.push({ type: "model", value });
        }),
      setConfigOption: (configId: string, value: string | boolean) =>
        Effect.sync(() => {
          calls.push({ type: "config", configId, value });
        }),
    };

    await Effect.runPromise(
      applyKimiAcpModelSelection({
        runtime,
        model: "kimi-for-coding",
        selections: [{ id: "reasoning", value: "high" }],
        mapError: ({ step, configId, cause }) =>
          new Error(
            step === "set-config-option"
              ? `failed to set config option ${configId}: ${cause.message}`
              : `failed to set model: ${cause.message}`,
          ),
      }),
    );

    expect(calls).toEqual([
      { type: "model", value: "kimi-code/kimi-for-coding" },
      { type: "config", configId: "thinking", value: "high" },
    ]);
  });
});
