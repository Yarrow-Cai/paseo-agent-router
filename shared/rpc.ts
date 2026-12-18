// Wire contracts shared by the daemon-side plugin and the settings screen.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const PaseoProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  model: z.string().optional(),
  notes: z.string().optional(),
});

export type PaseoProfileInfo = z.infer<typeof PaseoProfileSchema>;

/** Lists Paseo's own agent profiles so the settings screen can import them. */
export const ListProfilesRpc = defineRpc({
  name: "agent-router.list-profiles",
  input: z.object({}),
  output: z.object({
    profiles: z.array(PaseoProfileSchema),
    error: z.string().optional(),
  }),
});
