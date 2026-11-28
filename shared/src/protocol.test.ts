import { describe, expect, it } from "vitest";
import {
  ClientMessageSchema,
  MAX_TEXT_LENGTH,
  STAGE_POST_MESSAGE_SOURCE,
  ServerMessageSchema,
  StagePostMessageSchema,
} from "./protocol.js";

describe("shared WebSocket and stage protocol schemas", () => {
  it("validates a client text.query frame and enforces max length", () => {
    const valid = ClientMessageSchema.safeParse({
      type: "text.query",
      turnId: "turn-1",
      text: "  How does a volcano erupt?  ",
      language: "en",
    });

    expect(valid.success).toBe(true);
    if (valid.success && valid.data.type === "text.query") {
      expect(valid.data.text).toBe("How does a volcano erupt?");
    }

    const tooLong = ClientMessageSchema.safeParse({
      type: "text.query",
      turnId: "turn-2",
      text: "a".repeat(MAX_TEXT_LENGTH + 1),
    });
    expect(tooLong.success).toBe(false);
  });

  it("validates a server stage.status frame", () => {
    const result = ServerMessageSchema.safeParse({
      type: "stage.status",
      turnId: "turn-1",
      stage: "espresso",
      state: "completed",
      latencyMs: 420,
    });

    expect(result.success).toBe(true);
  });

  it("rejects iframe postMessage events with an unexpected source", () => {
    const valid = StagePostMessageSchema.safeParse({
      source: STAGE_POST_MESSAGE_SOURCE,
      type: "speak",
      label: "Magma Chamber",
    });
    expect(valid.success).toBe(true);

    const untrusted = StagePostMessageSchema.safeParse({
      source: "unknown-origin",
      type: "speak",
      label: "Magma Chamber",
    });
    expect(untrusted.success).toBe(false);
  });
});
