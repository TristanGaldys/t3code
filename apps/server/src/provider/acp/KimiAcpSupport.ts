/**
 * KimiAcpSupport — shared helpers for running Kimi CLI's ACP agent.
 *
 * Kimi CLI exposes an Agent Client Protocol endpoint via `kimi acp`. This
 * module adapts the generic `AcpSessionRuntime` for Kimi's binary and
 * ACP-level authentication method id, and surfaces Kimi-flavored helpers
 * the adapter and text-generation layers can reuse.
 *
 * @module KimiAcpSupport
 */
import { type KimiSettings, type ProviderOptionSelection } from "@t3tools/contracts";
import { Effect, Layer, Scope } from "effect";
import { ChildProcessSpawner } from "effect/unstable/process";
import type * as EffectAcpErrors from "effect-acp/errors";
import type * as EffectAcpSchema from "effect-acp/schema";

import {
  AcpSessionRuntime,
  type AcpSessionRuntimeOptions,
  type AcpSessionRuntimeShape,
  type AcpSpawnInput,
} from "./AcpSessionRuntime.ts";

/**
 * Kimi ACP auth method id. `kimi acp` advertises this terminal-auth method
 * from `initialize`; the terminal flow itself is still handled by `kimi login`.
 */
export const KIMI_AUTH_METHOD_ID = "login" as const;

type KimiAcpRuntimeKimiSettings = Pick<KimiSettings, "binaryPath">;

export interface KimiAcpRuntimeInput extends Omit<
  AcpSessionRuntimeOptions,
  "authMethodId" | "clientCapabilities" | "spawn"
> {
  readonly childProcessSpawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly kimiSettings: KimiAcpRuntimeKimiSettings | null | undefined;
}

export interface KimiAcpModelSelectionErrorContext {
  readonly cause: EffectAcpErrors.AcpError;
  readonly step: "set-config-option" | "set-model";
  readonly configId?: string;
}

/**
 * Build the spawn args for `kimi acp`.
 *
 * Respects a user-configured binary path (falls back to `kimi` on PATH).
 */
export function buildKimiAcpSpawnInput(
  kimiSettings: KimiAcpRuntimeKimiSettings | null | undefined,
  cwd: string,
): AcpSpawnInput {
  return {
    command: kimiSettings?.binaryPath || "kimi",
    args: ["acp"],
    cwd,
  };
}

/**
 * Build a Kimi-configured ACP session runtime.
 *
 * The runtime spawns `kimi acp` as a child process, performs the ACP
 * handshake (initialize + authenticate), creates (or resumes) a session,
 * and exposes the canonical ACP surface the adapter wires event handlers
 * onto.
 */
export const makeKimiAcpRuntime = (
  input: KimiAcpRuntimeInput,
): Effect.Effect<AcpSessionRuntimeShape, EffectAcpErrors.AcpError, Scope.Scope> =>
  Effect.gen(function* () {
    const acpContext = yield* Layer.build(
      AcpSessionRuntime.layer({
        ...input,
        spawn: buildKimiAcpSpawnInput(input.kimiSettings, input.cwd),
        authMethodId: KIMI_AUTH_METHOD_ID,
      }).pipe(
        Layer.provide(
          Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, input.childProcessSpawner),
        ),
      ),
    );
    return yield* Effect.service(AcpSessionRuntime).pipe(Effect.provide(acpContext));
  });

/**
 * Normalize a reasoning-effort selection to the values Kimi recognizes:
 * `low` / `medium` / `high` (Kimi's thinking-mode knob on the ACP side).
 */
export function normalizeKimiReasoningValue(
  value: string | null | undefined,
): "low" | "medium" | "high" | undefined {
  const normalized = value?.trim().toLowerCase();
  switch (normalized) {
    case "low":
    case "medium":
    case "high":
      return normalized;
    default:
      return undefined;
  }
}

/**
 * Resolve the canonical Kimi model id, applying common aliases so the
 * surface accepts `kimi-for-coding`, `kimi-k2.6`, `k2.6`, etc.
 */
export function resolveKimiAcpBaseModelId(model: string | null | undefined): string {
  const trimmed = model?.trim().toLowerCase();
  if (!trimmed) {
    return "kimi-code/kimi-for-coding";
  }
  switch (trimmed) {
    case "kimi-for-coding":
    case "k2.6":
    case "kimi-k2.6":
    case "k2":
    case "kimi-k2":
      return "kimi-code/kimi-for-coding";
    case "kimi-for-coding,thinking":
    case "k2.6-thinking":
    case "kimi-k2.6-thinking":
    case "k2-thinking":
    case "kimi-k2-thinking":
      return "kimi-code/kimi-for-coding,thinking";
    default:
      return trimmed;
  }
}

const REASONING_SELECTION_ID = "reasoning" as const;

function findReasoningSelection(
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): string | undefined {
  if (!selections) return undefined;
  for (const entry of selections) {
    if (entry.id === REASONING_SELECTION_ID && typeof entry.value === "string") {
      return entry.value;
    }
  }
  return undefined;
}

/**
 * Find a session config option whose id or name looks like Kimi's
 * reasoning-effort / thinking-level knob. We do a loose match because
 * different Kimi CLI versions have named this option slightly
 * differently.
 */
function findKimiReasoningConfigOption(
  configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption>,
): EffectAcpSchema.SessionConfigOption | undefined {
  return configOptions.find((option) => {
    const id = option.id.trim().toLowerCase();
    const name = option.name.trim().toLowerCase();
    return (
      id === "reasoning" ||
      id === "reasoning_effort" ||
      id === "thinking" ||
      name.includes("reasoning") ||
      name.includes("thinking")
    );
  });
}

interface KimiAcpModelSelectionRuntime {
  readonly getConfigOptions: AcpSessionRuntimeShape["getConfigOptions"];
  readonly setConfigOption: (
    configId: string,
    value: string | boolean,
  ) => Effect.Effect<unknown, EffectAcpErrors.AcpError>;
  readonly setModel: (model: string) => Effect.Effect<unknown, EffectAcpErrors.AcpError>;
}

/**
 * Apply a Kimi model selection (model id + reasoning selection) to a
 * running ACP session via `setModel` + `setConfigOption`. Failures are
 * routed through `mapError` so callers can convert them to their own
 * error taxonomy.
 */
export function applyKimiAcpModelSelection<E>(input: {
  readonly runtime: KimiAcpModelSelectionRuntime;
  readonly model: string | null | undefined;
  readonly selections: ReadonlyArray<ProviderOptionSelection> | null | undefined;
  readonly mapError: (context: KimiAcpModelSelectionErrorContext) => E;
}): Effect.Effect<void, E> {
  return Effect.gen(function* () {
    yield* input.runtime.setModel(resolveKimiAcpBaseModelId(input.model)).pipe(
      Effect.mapError((cause) =>
        input.mapError({
          cause,
          step: "set-model",
        }),
      ),
    );

    const requestedReasoning = normalizeKimiReasoningValue(
      findReasoningSelection(input.selections),
    );
    if (!requestedReasoning) {
      return;
    }

    const configOptions = yield* input.runtime.getConfigOptions;
    const reasoningOption = findKimiReasoningConfigOption(configOptions);
    if (!reasoningOption) {
      // Kimi's ACP session didn't expose a reasoning knob — nothing to set.
      return;
    }

    yield* input.runtime.setConfigOption(reasoningOption.id, requestedReasoning).pipe(
      Effect.mapError((cause) =>
        input.mapError({
          cause,
          step: "set-config-option",
          configId: reasoningOption.id,
        }),
      ),
    );
  });
}
