import { Schema } from "effect"
import { Rpc } from "@opencode/plugin/rpc"
import type { Candidate, Task } from "./parser.ts"

// Candidates are plain titles parsed from the queue file; the RPC only exposes
// what the desktop pill needs, so the shape stays a simple string array.
const CandidateSchema = Schema.Struct({
  title: Schema.String,
  label: Schema.String,
  project: Schema.String,
  date: Schema.NullOr(Schema.String),
  description: Schema.String,
}) satisfies Schema.Schema<Candidate>

// Background tasks come from a separate file and are shown in their own group,
// never mixed into the lessons list or its count.
const TaskSchema = Schema.Struct({
  title: Schema.String,
  project: Schema.String,
  date: Schema.NullOr(Schema.String),
  description: Schema.String,
  status: Schema.NullOr(Schema.String),
}) satisfies Schema.Schema<Task>

/**
 * The server and GUI share this portable contract: the window cannot read the
 * queue file itself, so it asks the server part through `ctx.client.rpc`.
 */
export const LessonsRpc = Rpc.define({
  id: "lessons-candidates",
  methods: {
    list: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Array(CandidateSchema)),
    },
    tasks: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Array(TaskSchema)),
    },
    apply: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.optional(Schema.String) })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
    },
  },
  events: {},
})
