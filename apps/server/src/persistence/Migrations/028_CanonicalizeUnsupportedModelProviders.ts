import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

const FALLBACK_MODEL_SELECTION_JSON = JSON.stringify({
  provider: "codex",
  model: "gpt-5.4",
  options: [],
});

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    UPDATE projection_threads
    SET model_selection_json = ${FALLBACK_MODEL_SELECTION_JSON}
    WHERE json_extract(model_selection_json, '$.provider') NOT IN (
      'codex',
      'claudeAgent',
      'cursor',
      'opencode'
    )
  `;

  yield* sql`
    UPDATE projection_projects
    SET default_model_selection_json = ${FALLBACK_MODEL_SELECTION_JSON}
    WHERE default_model_selection_json IS NOT NULL
      AND json_extract(default_model_selection_json, '$.provider') NOT IN (
        'codex',
        'claudeAgent',
        'cursor',
        'opencode'
      )
  `;

  yield* sql`
    UPDATE orchestration_events
    SET payload_json = json_set(
      payload_json,
      '$.modelSelection',
      json(${FALLBACK_MODEL_SELECTION_JSON})
    )
    WHERE json_extract(payload_json, '$.modelSelection.provider') IS NOT NULL
      AND json_extract(payload_json, '$.modelSelection.provider') NOT IN (
        'codex',
        'claudeAgent',
        'cursor',
        'opencode'
      )
  `;

  yield* sql`
    UPDATE orchestration_events
    SET payload_json = json_set(
      payload_json,
      '$.defaultModelSelection',
      json(${FALLBACK_MODEL_SELECTION_JSON})
    )
    WHERE json_extract(payload_json, '$.defaultModelSelection.provider') IS NOT NULL
      AND json_extract(payload_json, '$.defaultModelSelection.provider') NOT IN (
        'codex',
        'claudeAgent',
        'cursor',
        'opencode'
      )
  `;
});
