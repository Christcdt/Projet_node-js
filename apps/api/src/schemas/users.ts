import { v } from "@carnet/framework";

export const ProfileUpdate = v.object({
  displayName: v.string({ min: 1, max: 60 }), // même limite que RegisterSchema
});

export type ProfileUpdate = v.Infer<typeof ProfileUpdate>;