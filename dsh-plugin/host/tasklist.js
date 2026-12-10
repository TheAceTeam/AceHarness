function readTasklistDeliverables(value, nodes) {
  if (!Array.isArray(value) || !value.length) {
    throw new Error("deliverables: List the independently accepted outcomes requested by the user, with one producer task per outcome.");
  }
  const producers = /* @__PURE__ */ new Map();
  const outcomes = /* @__PURE__ */ new Set();
  return value.map((entry, index) => {
    const path = `deliverables[${index}]`;
    if (typeof entry !== "object" || entry === null || !("outcome" in entry) || !("producer" in entry) || Object.keys(entry).some((key) => key !== "outcome" && key !== "producer") || typeof entry.outcome !== "string" || !entry.outcome.trim() || typeof entry.producer !== "string" || !entry.producer.trim()) {
      throw new Error(`${path}: Provide an outcome and its producer task reference.`);
    }
    const outcome = entry.outcome.trim();
    const producer = entry.producer.trim();
    if (!nodes.has(producer)) throw new Error(`${path}: Producer ${producer} is not a task in this plan.`);
    const existing = producers.get(producer);
    if (existing !== void 0) {
      throw new Error(`${path}: ${producer} owns both \u201C${existing}\u201D and \u201C${outcome}\u201D. Give independent outcomes separate tasks and record their actual dependencies.`);
    }
    const normalized = outcome.replace(/\s+/gu, " ").toLowerCase();
    if (outcomes.has(normalized)) throw new Error(`${path}: Assign \u201C${outcome}\u201D to one producer.`);
    producers.set(producer, outcome);
    outcomes.add(normalized);
    return { outcome, producer };
  });
}
function recordBlocker(blockers, summary, location) {
  const existing = blockers.find((blocker2) => blocker2.status === "open" && blocker2.summary === summary && blocker2.taskId === location.taskId && blocker2.stateId === location.stateId && blocker2.stepId === location.stepId);
  if (existing) return existing;
  const blocker = { id: globalThis.crypto.randomUUID(), summary, status: "open", createdAt: (/* @__PURE__ */ new Date()).toISOString(), ...location };
  blockers.push(blocker);
  return blocker;
}
function resolveBlocker(blockers, id, resolution) {
  const blocker = blockers.find((item) => item.id === id);
  if (!blocker) throw new Error("\u627E\u4E0D\u5230\u8FD9\u6761\u963B\u585E\u8BB0\u5F55");
  if (blocker.status === "resolved") {
    if (blocker.resolution === resolution) return blocker;
    throw new Error("\u8FD9\u6761\u963B\u585E\u5DF2\u8BB0\u5F55\u89E3\u51B3\u7ED3\u679C");
  }
  blocker.status = "resolved";
  blocker.resolution = resolution;
  blocker.resolvedAt = (/* @__PURE__ */ new Date()).toISOString();
  return blocker;
}
export {
  readTasklistDeliverables,
  recordBlocker,
  resolveBlocker
};
