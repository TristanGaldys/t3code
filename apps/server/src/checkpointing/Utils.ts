import * as Encoding from "effect/Encoding";
import {
  CheckpointRef,
  ProjectId,
  WorkspaceRootId,
  type ThreadId,
  type ThreadWorkspaceRoot,
} from "@t3tools/contracts";

export const CHECKPOINT_REFS_PREFIX = "refs/t3/checkpoints";
export const PRIMARY_WORKSPACE_ROOT_ID = WorkspaceRootId.make("primary");

export function checkpointRefForThreadTurn(threadId: ThreadId, turnCount: number): CheckpointRef {
  return CheckpointRef.make(
    `${CHECKPOINT_REFS_PREFIX}/${Encoding.encodeBase64Url(threadId)}/turn/${turnCount}`,
  );
}

export function checkpointRefForThreadTurnRoot(
  threadId: ThreadId,
  rootId: WorkspaceRootId,
  turnCount: number,
): CheckpointRef {
  if (rootId === PRIMARY_WORKSPACE_ROOT_ID) {
    return checkpointRefForThreadTurn(threadId, turnCount);
  }
  return CheckpointRef.make(
    `${CHECKPOINT_REFS_PREFIX}/${Encoding.encodeBase64Url(threadId)}/root/${Encoding.encodeBase64Url(rootId)}/turn/${turnCount}`,
  );
}

export function resolveThreadWorkspaceCwd(input: {
  readonly thread: {
    readonly projectId: ProjectId;
    readonly worktreePath: string | null;
  };
  readonly projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly workspaceRoot: string;
  }>;
}): string | undefined {
  const worktreeCwd = input.thread.worktreePath ?? undefined;
  if (worktreeCwd) {
    return worktreeCwd;
  }

  return input.projects.find((project) => project.id === input.thread.projectId)?.workspaceRoot;
}

export function resolveThreadWorkspaceRoots(input: {
  readonly thread: {
    readonly projectId: ProjectId;
    readonly worktreePath: string | null;
    readonly attachedWorkspaceRoots?: ReadonlyArray<ThreadWorkspaceRoot>;
  };
  readonly projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly workspaceRoot: string;
  }>;
  readonly createdAt?: string;
}): ReadonlyArray<ThreadWorkspaceRoot> {
  const primaryPath = resolveThreadWorkspaceCwd(input);
  if (!primaryPath) {
    return input.thread.attachedWorkspaceRoots ?? [];
  }
  const label =
    primaryPath
      .replaceAll("\\", "/")
      .split("/")
      .findLast((segment) => segment.length > 0) ?? primaryPath;
  return [
    {
      id: PRIMARY_WORKSPACE_ROOT_ID,
      label,
      path: primaryPath,
      access: "editable",
      createdAt: input.createdAt ?? new Date(0).toISOString(),
    },
    ...(input.thread.attachedWorkspaceRoots ?? []),
  ];
}
