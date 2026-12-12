import { describe, expect, it } from "vitest";
import { GraphStore, type GraphEdge, type GraphNode } from "@/lib/graph/store";
import { parseTurns } from "@/lib/transcript";
import { parseIntent } from "@/lib/agent/triage";

const schema = { anchorTypes: ["Person", "Organization"], subjectTypes: ["Project", "Topic"], perMeetingTypes: ["Decision"], relationTypes: [], descriptions: {} };
const node = (id: string, type: string, label: string, meetingCount = 1): GraphNode => ({ id, type, label, description: "", meetingCount, embedding: null });

function graph() {
  const nodes = [node("person:ana", "Person", "Ana", 2), node("project:billing", "Project", "Billing migration", 2), node("decision:m2:0", "Decision", "Move to April")];
  const edges: GraphEdge[] = [
    { source: "person:ana", rel: "ATTENDED", target: "m1", kind: "entity-meeting" },
    { source: "person:ana", rel: "ATTENDED", target: "m2", kind: "entity-meeting" },
    { source: "m1", rel: "DISCUSSED", target: "project:billing", kind: "meeting-entity" },
    { source: "m2", rel: "DISCUSSED", target: "project:billing", kind: "meeting-entity" },
    { source: "decision:m2:0", rel: "ABOUT", target: "project:billing", kind: "entity-entity" },
  ];
  return new GraphStore(nodes, edges, schema, ["Host"]);
}

describe("GraphStore", () => {
  it("resolves by label within the requested types", () => {
    const g = graph();
    expect(g.resolveEntity("billing", ["Project"]).map((n) => n.id)).toEqual(["project:billing"]);
    expect(g.resolveEntity("billing", ["Person"])).toEqual([]);
  });
  it("collects meetings from both membership directions", () => {
    const g = graph();
    expect(g.meetingsForEntity("person:ana").sort()).toEqual(["m1", "m2"]);
    expect(g.meetingsForEntity("project:billing").sort()).toEqual(["m1", "m2"]);
  });
  it("expands hops and filters by relation", () => {
    const g = graph();
    const one = g.expand(["decision:m2:0"], 1);
    expect(one.nodes.map((n) => n.id).sort()).toEqual(["decision:m2:0", "project:billing"]);
    expect(g.expand(["decision:m2:0"], 2, ["ABOUT"]).edges).toHaveLength(1);
  });
  it("resolves by vector similarity", () => {
    const g = graph();
    g.nodes.get("project:billing")!.embedding = [1, 0];
    g.nodes.get("person:ana")!.embedding = [0, 1];
    expect(g.resolveByVector([0.9, 0.1], ["Project", "Person"], 5, 0.5).map((n) => n.id)).toEqual(["project:billing"]);
  });
});

describe("parseTurns", () => {
  it("splits one turn per line and joins continuation lines", () => {
    expect(parseTurns("Ana: Hi there\nBo: Hello\nstill Bo\n\nAna: Bye")).toEqual([
      { speaker: "Ana", text: "Hi there" },
      { speaker: "Bo", text: "Hello still Bo" },
      { speaker: "Ana", text: "Bye" },
    ]);
    expect(parseTurns("no labels here")).toEqual([{ speaker: "", text: "no labels here" }]);
  });
});

describe("parseIntent", () => {
  it("reads the one-word classifier output", () => {
    expect(parseIntent("corpus")).toBe("corpus");
    expect(parseIntent("Intent: System.")).toBe("system");
    expect(parseIntent("I am not sure")).toBeNull();
  });
});
