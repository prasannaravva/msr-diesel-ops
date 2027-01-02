import type { AccessScope } from "@/features/identity/domain/access";

export const UOMS = ["No", "L", "Set", "Barrel", "Mtr", "Bundle"] as const;
export type IndentUom = typeof UOMS[number];

export function uomLabel(uom: IndentUom) {
  return uom === "No" ? "No." : uom === "Mtr" ? "Mtr." : uom;
}

/** Requesters correct their own unconfirmed rows; purchase reviewers correct any scoped row. */
export function canEditIndent(actor: AccessScope, item: { siteId: number; createdBy: string; purchaseDate: unknown }) {
  return actor.permissions.has("indent.view") &&
    (actor.sites === "all" || actor.sites.includes(item.siteId)) &&
    (actor.permissions.has("indent.confirm") ||
      (actor.permissions.has("indent.create") && item.createdBy === actor.userId && item.purchaseDate === null));
}
