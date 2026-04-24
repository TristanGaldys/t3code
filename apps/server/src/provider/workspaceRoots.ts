import type { ThreadWorkspaceRoot } from "@t3tools/contracts";

export function formatWorkspaceRootsInstructions(
  workspaceRoots: ReadonlyArray<ThreadWorkspaceRoot> | undefined,
): string | undefined {
  if (!workspaceRoots || workspaceRoots.length === 0) {
    return undefined;
  }

  const lines = workspaceRoots.map((root, index) => {
    const role = index === 0 ? "primary cwd" : "attached";
    return `- ${root.label}: ${root.path} (${role}, ${root.access})`;
  });

  return [
    "Workspace folders for this thread:",
    ...lines,
    "Use the primary workspace as the current working directory.",
    "Reference roots are read/search context. Editable roots may be changed when the runtime permits writes.",
  ].join("\n");
}

export function prependWorkspaceRootsInstructions(input: {
  readonly text: string | undefined;
  readonly workspaceRoots: ReadonlyArray<ThreadWorkspaceRoot> | undefined;
}): string | undefined {
  const instructions = formatWorkspaceRootsInstructions(input.workspaceRoots);
  if (!instructions) {
    return input.text;
  }

  const text = input.text?.trim();
  if (!text) {
    return instructions;
  }

  return `${instructions}\n\n${text}`;
}

export function resolveWorkspaceRootPaths(input: {
  readonly cwd?: string | undefined;
  readonly workspaceRoots?: ReadonlyArray<ThreadWorkspaceRoot> | undefined;
}): Array<string> {
  const paths = input.workspaceRoots?.map((root) => root.path) ?? (input.cwd ? [input.cwd] : []);
  const seen = new Set<string>();
  return paths.filter((directory) => {
    const key = directory.toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
