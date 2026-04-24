import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { parseCompatibleCodexModelListResponse } from "./CodexProvider.ts";

describe("parseCompatibleCodexModelListResponse", () => {
  it("keeps models when older app-server payloads omit newer metadata fields", () => {
    const parsed = parseCompatibleCodexModelListResponse({
      data: [
        {
          model: "gpt-5.4",
          displayName: "gpt-5.4",
        },
        {
          model: "gpt-5.4-codex",
          displayName: "gpt-5.4-codex",
          defaultReasoningEffort: "medium",
          supportedReasoningEfforts: [
            { reasoningEffort: "low", description: "Low" },
            { reasoningEffort: "medium", description: "Medium" },
            { reasoningEffort: "high", description: "High" },
          ],
          additionalSpeedTiers: ["fast"],
        },
      ],
      nextCursor: "page-2",
    });

    assert.equal(parsed.nextCursor, "page-2");
    assert.deepStrictEqual(
      parsed.models.map((model) => ({ slug: model.slug, name: model.name })),
      [
        { slug: "gpt-5.4", name: "GPT-5.4" },
        { slug: "gpt-5.4-codex", name: "GPT-5.4-Codex" },
      ],
    );
    const firstModel = parsed.models[0];
    const secondModel = parsed.models[1];
    assert.ok(firstModel);
    assert.ok(secondModel);
    assert.equal(firstModel.capabilities?.optionDescriptors?.length ?? 0, 0);
    assert.equal(secondModel.capabilities?.optionDescriptors?.length ?? 0, 2);
  });

  it("ignores malformed entries instead of dropping the whole model list", () => {
    const parsed = parseCompatibleCodexModelListResponse({
      data: [{ id: "missing-model" }, { model: "o4-mini", displayName: "o4-mini" }],
    });

    assert.deepStrictEqual(
      parsed.models.map((model) => model.slug),
      ["o4-mini"],
    );
  });
});
