/**
 * KimiProviderLive — Kimi CLI health/status provider snapshot.
 *
 * Probes the user's locally-installed `kimi` binary for version and
 * availability. Authentication is delegated to the `kimi` CLI itself
 * (`~/.kimi/` session); T3 Code does not run the Kimi OAuth flow.
 * When the binary is installed and responds to `--version` we report
 * `status: "ready"` with `auth: { status: "unknown" }`. Real auth
 * errors surface via ACP when the adapter attempts to start a session.
 *
 * @module KimiProviderLive
 */
import type {
  KimiSettings,
  ModelCapabilities,
  ServerProvider,
  ServerProviderModel,
  ServerSettingsError,
} from "@t3tools/contracts";
import { Cause, Effect, Equal, Layer, Option, Result, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process";
import { createModelCapabilities } from "@t3tools/shared/model";

import {
  buildServerProvider,
  collectStreamAsString,
  isCommandMissingCause,
  parseGenericCliVersion,
  providerModelsFromSettings,
  type CommandResult,
} from "../providerSnapshot.ts";
import { makeManagedServerProvider } from "../makeManagedServerProvider.ts";
import { KimiProvider } from "../Services/KimiProvider.ts";
import { ServerSettingsService } from "../../serverSettings.ts";

const PROVIDER = "kimi" as const;
const KIMI_PRESENTATION = {
  displayName: "Kimi",
  badgeLabel: "Early Access",
  showInteractionModeToggle: false,
} as const;

const EMPTY_CAPABILITIES: ModelCapabilities = createModelCapabilities({
  optionDescriptors: [],
});

const KIMI_REFRESH_INTERVAL = "1 hour";
const VERSION_TIMEOUT_MS = 8_000;

/**
 * Static built-in Kimi model catalog. Kimi's primary public model for
 * coding is `kimi-for-coding` (Kimi K2.6). Additional variants added
 * here (or provided by the user via `customModels`) will surface in the
 * picker.
 */
function kimiBuiltInModels(): ReadonlyArray<ServerProviderModel> {
  return [
    {
      slug: "kimi-for-coding",
      name: "Kimi K2.6",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "reasoning",
            label: "Reasoning",
            type: "select" as const,
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
            ],
            currentValue: "medium",
          },
        ],
      }),
    },
  ];
}

function getKimiFallbackModels(
  kimiSettings: Pick<KimiSettings, "customModels">,
): ReadonlyArray<ServerProviderModel> {
  return providerModelsFromSettings(
    kimiBuiltInModels(),
    PROVIDER,
    kimiSettings.customModels,
    EMPTY_CAPABILITIES,
  );
}

function buildInitialKimiProviderSnapshot(kimiSettings: KimiSettings): ServerProvider {
  const checkedAt = new Date().toISOString();
  const models = getKimiFallbackModels(kimiSettings);

  if (!kimiSettings.enabled) {
    return buildServerProvider({
      provider: PROVIDER,
      presentation: KIMI_PRESENTATION,
      enabled: false,
      checkedAt,
      models,
      probe: {
        installed: false,
        version: null,
        status: "warning",
        auth: { status: "unknown" },
        message: "Kimi is disabled in T3 Code settings.",
      },
    });
  }

  return buildServerProvider({
    provider: PROVIDER,
    presentation: KIMI_PRESENTATION,
    enabled: true,
    checkedAt,
    models,
    probe: {
      installed: true,
      version: null,
      status: "warning",
      auth: { status: "unknown" },
      message: "Checking Kimi CLI availability...",
    },
  });
}

const runKimiCommand = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const kimiSettings = yield* Effect.service(ServerSettingsService).pipe(
      Effect.flatMap((service) => service.getSettings),
      Effect.map((settings) => settings.providers.kimi),
    );
    const command = ChildProcess.make(kimiSettings.binaryPath, [...args], {
      shell: process.platform === "win32",
    });

    const child = yield* spawner.spawn(command);
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        collectStreamAsString(child.stdout),
        collectStreamAsString(child.stderr),
        child.exitCode.pipe(Effect.map(Number)),
      ],
      { concurrency: "unbounded" },
    );

    return { stdout, stderr, code: exitCode } satisfies CommandResult;
  }).pipe(Effect.scoped);

export const checkKimiProviderStatus = Effect.fn("checkKimiProviderStatus")(
  function* (): Effect.fn.Return<
    ServerProvider,
    ServerSettingsError,
    ChildProcessSpawner.ChildProcessSpawner | ServerSettingsService
  > {
    const kimiSettings = yield* Effect.service(ServerSettingsService).pipe(
      Effect.flatMap((service) => service.getSettings),
      Effect.map((settings) => settings.providers.kimi),
    );
    const checkedAt = new Date().toISOString();
    const fallbackModels = getKimiFallbackModels(kimiSettings);

    if (!kimiSettings.enabled) {
      return buildServerProvider({
        provider: PROVIDER,
        presentation: KIMI_PRESENTATION,
        enabled: false,
        checkedAt,
        models: fallbackModels,
        probe: {
          installed: false,
          version: null,
          status: "warning",
          auth: { status: "unknown" },
          message: "Kimi is disabled in T3 Code settings.",
        },
      });
    }

    const versionProbe = yield* runKimiCommand(["--version"]).pipe(
      Effect.timeoutOption(VERSION_TIMEOUT_MS),
      Effect.result,
    );

    if (Result.isFailure(versionProbe)) {
      const error = versionProbe.failure;
      return buildServerProvider({
        provider: PROVIDER,
        presentation: KIMI_PRESENTATION,
        enabled: kimiSettings.enabled,
        checkedAt,
        models: fallbackModels,
        probe: {
          installed: !isCommandMissingCause(error),
          version: null,
          status: "error",
          auth: { status: "unknown" },
          message: isCommandMissingCause(error)
            ? "Kimi CLI (`kimi`) is not installed or not on PATH. See https://pypi.org/project/kimi-code/ to install."
            : `Failed to execute Kimi CLI health check: ${error instanceof Error ? error.message : String(error)}.`,
        },
      });
    }

    if (Option.isNone(versionProbe.success)) {
      return buildServerProvider({
        provider: PROVIDER,
        presentation: KIMI_PRESENTATION,
        enabled: kimiSettings.enabled,
        checkedAt,
        models: fallbackModels,
        probe: {
          installed: true,
          version: null,
          status: "error",
          auth: { status: "unknown" },
          message: "Kimi CLI is installed but timed out while running `kimi --version`.",
        },
      });
    }

    const result = versionProbe.success.value;
    const combined = `${result.stdout}\n${result.stderr}`;
    const version = parseGenericCliVersion(combined);

    return buildServerProvider({
      provider: PROVIDER,
      presentation: KIMI_PRESENTATION,
      enabled: kimiSettings.enabled,
      checkedAt,
      models: fallbackModels,
      probe: {
        installed: true,
        version,
        status: "ready",
        // Kimi's auth state cannot be probed non-interactively. Real
        // auth errors surface when `kimi acp` runs during session start;
        // at snapshot time we report "unknown" so the UI shows a
        // neutral state instead of a false green/red.
        auth: { status: "unknown" },
        message: "Kimi CLI detected. Run `kimi` and `/login` in a terminal if not authenticated.",
      },
    });
  },
);

export const KimiProviderLive = Layer.effect(
  KimiProvider,
  Effect.gen(function* () {
    const serverSettings = yield* ServerSettingsService;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const checkProvider = checkKimiProviderStatus().pipe(
      Effect.provideService(ServerSettingsService, serverSettings),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.tapError((cause) =>
        Effect.logWarning("Kimi provider status check failed", {
          cause: Cause.pretty(Cause.fail(cause)),
        }),
      ),
    );

    return yield* makeManagedServerProvider<KimiSettings>({
      getSettings: serverSettings.getSettings.pipe(
        Effect.map((settings) => settings.providers.kimi),
        Effect.orDie,
      ),
      streamSettings: serverSettings.streamChanges.pipe(
        Stream.map((settings) => settings.providers.kimi),
      ),
      haveSettingsChanged: (previous, next) => !Equal.equals(previous, next),
      initialSnapshot: buildInitialKimiProviderSnapshot,
      checkProvider,
      refreshInterval: KIMI_REFRESH_INTERVAL,
    });
  }),
);
