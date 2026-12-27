import { z } from "zod";
import { usernameSchema } from "@/features/identity/domain/credentials";

export const RoleSchema = z.enum(["owner", "admin", "employee"]);

const memberFields = {
  username: usernameSchema,
  role: RoleSchema.exclude(["owner"]),
};

export const AddMemberSchema = z.union([
  z.strictObject({ ...memberFields, password: z.string().min(8).max(128) }),
  z.strictObject({ ...memberFields, existing: z.literal(true) }),
]);

export const ChangeRoleSchema = z.object({
  membershipId: z.string().uuid(),
  role: RoleSchema,
});

export const DeleteMemberSchema = z.object({
  membershipId: z.string().uuid(),
});

export const RevokeMemberSchema = DeleteMemberSchema;

export type AddMemberInput = z.infer<typeof AddMemberSchema>;
export type ChangeRoleInput = z.infer<typeof ChangeRoleSchema>;
export type DeleteMemberInput = z.infer<typeof DeleteMemberSchema>;
export type RevokeMemberInput = DeleteMemberInput;

export type MemberOutput = {
  id: string;
  username: string | null;
  email: string | null;
  role: "owner" | "admin" | "employee";
  status: "active" | "revoked";
  createdAt: Date;
};
