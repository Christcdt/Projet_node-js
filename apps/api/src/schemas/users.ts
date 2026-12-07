import { v } from "@carnet/framework";

export const ProfileUpdate = v.object({
  displayName: v.string({ min: 1, max: 50 }),
});

export type ProfileUpdate = v.Infer<typeof ProfileUpdate>;