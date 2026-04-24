import {
  OrchestrationGetTurnDiffResult,
  type OrchestrationGetFullThreadDiffInput,
  type OrchestrationGetFullThreadDiffResult,
  type OrchestrationGetTurnDiffResult as OrchestrationGetTurnDiffResultType,
} from "@t3tools/contracts";
import { Effect, Layer, Option, Schema } from "effect";

import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { CheckpointInvariantError, CheckpointUnavailableError } from "../Errors.ts";
import {
  checkpointRefForThreadTurnRoot,
  PRIMARY_WORKSPACE_ROOT_ID,
  resolveThreadWorkspaceRoots,
} from "../Utils.ts";
import { CheckpointStore } from "../Services/CheckpointStore.ts";
import {
  CheckpointDiffQuery,
  type CheckpointDiffQueryShape,
} from "../Services/CheckpointDiffQuery.ts";

const isTurnDiffResult = Schema.is(OrchestrationGetTurnDiffResult);

const make = Effect.gen(function* () {
  const projectionSnapshotQuery = yield* ProjectionSnapshotQuery;
  const checkpointStore = yield* CheckpointStore;

  const getTurnDiff: CheckpointDiffQueryShape["getTurnDiff"] = Effect.fn("getTurnDiff")(
    function* (input) {
      const operation = "CheckpointDiffQuery.getTurnDiff";

      if (input.fromTurnCount === input.toTurnCount) {
        const emptyDiff: OrchestrationGetTurnDiffResultType = {
          threadId: input.threadId,
          fromTurnCount: input.fromTurnCount,
          toTurnCount: input.toTurnCount,
          diff: "",
        };
        if (!isTurnDiffResult(emptyDiff)) {
          return yield* new CheckpointInvariantError({
            operation,
            detail: "Computed turn diff result does not satisfy contract schema.",
          });
        }
        return emptyDiff;
      }

      const threadContext = yield* projectionSnapshotQuery.getThreadCheckpointContext(
        input.threadId,
      );
      if (Option.isNone(threadContext)) {
        return yield* new CheckpointInvariantError({
          operation,
          detail: `Thread '${input.threadId}' not found.`,
        });
      }

      const maxTurnCount = threadContext.value.checkpoints.reduce(
        (max, checkpoint) => Math.max(max, checkpoint.checkpointTurnCount),
        0,
      );
      if (input.toTurnCount > maxTurnCount) {
        return yield* new CheckpointUnavailableError({
          threadId: input.threadId,
          turnCount: input.toTurnCount,
          detail: `Turn diff range exceeds current turn count: requested ${input.toTurnCount}, current ${maxTurnCount}.`,
        });
      }

      const workspaceRoots = resolveThreadWorkspaceRoots({
        thread: threadContext.value,
        projects: [
          {
            id: threadContext.value.projectId,
            workspaceRoot: threadContext.value.workspaceRoot,
          },
        ],
      });
      if (workspaceRoots.length === 0) {
        return yield* new CheckpointInvariantError({
          operation,
          detail: `Workspace path missing for thread '${input.threadId}' when computing turn diff.`,
        });
      }

      const checkpointRoots = yield* Effect.filter(
        workspaceRoots,
        (root) =>
          root.access === "editable"
            ? checkpointStore.isGitRepository(root.path)
            : Effect.succeed(false),
        { concurrency: 1 },
      );
      if (checkpointRoots.length === 0) {
        return yield* new CheckpointUnavailableError({
          threadId: input.threadId,
          turnCount: input.toTurnCount,
          detail: "No editable git workspace roots are available for this thread.",
        });
      }

      const diffs = yield* Effect.forEach(
        checkpointRoots,
        (root) =>
          Effect.gen(function* () {
            const rootId = root.id ?? PRIMARY_WORKSPACE_ROOT_ID;
            const fromCheckpointRef = checkpointRefForThreadTurnRoot(
              input.threadId,
              rootId,
              input.fromTurnCount,
            );
            const toCheckpointRef = checkpointRefForThreadTurnRoot(
              input.threadId,
              rootId,
              input.toTurnCount,
            );
            const [fromExists, toExists] = yield* Effect.all(
              [
                checkpointStore.hasCheckpointRef({
                  cwd: root.path,
                  checkpointRef: fromCheckpointRef,
                }),
                checkpointStore.hasCheckpointRef({
                  cwd: root.path,
                  checkpointRef: toCheckpointRef,
                }),
              ],
              { concurrency: "unbounded" },
            );

            if (!fromExists) {
              return yield* new CheckpointUnavailableError({
                threadId: input.threadId,
                turnCount: input.fromTurnCount,
                detail: `Filesystem checkpoint is unavailable for ${root.label} at turn ${input.fromTurnCount}.`,
              });
            }
            if (!toExists) {
              return yield* new CheckpointUnavailableError({
                threadId: input.threadId,
                turnCount: input.toTurnCount,
                detail: `Filesystem checkpoint is unavailable for ${root.label} at turn ${input.toTurnCount}.`,
              });
            }

            return yield* checkpointStore.diffCheckpoints({
              cwd: root.path,
              fromCheckpointRef,
              toCheckpointRef,
              fallbackFromToHead: false,
            });
          }),
        { concurrency: 1 },
      );
      const diff = diffs.filter((entry) => entry.length > 0).join("\n");

      const turnDiff: OrchestrationGetTurnDiffResultType = {
        threadId: input.threadId,
        fromTurnCount: input.fromTurnCount,
        toTurnCount: input.toTurnCount,
        diff,
      };
      if (!isTurnDiffResult(turnDiff)) {
        return yield* new CheckpointInvariantError({
          operation,
          detail: "Computed turn diff result does not satisfy contract schema.",
        });
      }

      return turnDiff;
    },
  );

  const getFullThreadDiff: CheckpointDiffQueryShape["getFullThreadDiff"] = (
    input: OrchestrationGetFullThreadDiffInput,
  ) =>
    getTurnDiff({
      threadId: input.threadId,
      fromTurnCount: 0,
      toTurnCount: input.toTurnCount,
    }).pipe(Effect.map((result): OrchestrationGetFullThreadDiffResult => result));

  return {
    getTurnDiff,
    getFullThreadDiff,
  } satisfies CheckpointDiffQueryShape;
});

export const CheckpointDiffQueryLive = Layer.effect(CheckpointDiffQuery, make);
