import * as v from "@carnet/framework/validation";

export const ProfileUpdate = v.object({
  displayName: v.string({ min: 1, max: 50 }),
});

export type ProfileUpdate = v.Infer<typeof ProfileUpdate>;