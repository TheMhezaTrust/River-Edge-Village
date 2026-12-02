import { can } from "./roles.js";

// POPIA. Operations / Site Manager may see members as a contact list — who holds
// which erf and how to reach them — and nothing else. The rule is applied where the
// rows are selected rather than in the UI, so the excluded fields never reach the
// network: no ID number, no address, no date of birth, no beneficiaries, no prices,
// no payments, no balances.
//
// The gate is finance:view. Every role that may see what a member owes also sees the
// full record; the one role that may not gets the projection below. The workstation
// pages check the same permission, so the columns hidden on screen are exactly the
// fields absent from the payload — and a role that cannot see a column cannot get
// the value from the response either.
export function seesMemberFinancials(user) {
  return can(user, "finance:view");
}

// Shared by GET /api/members and GET /api/members/[id]. Plot prices are left out on
// purpose: the role reads them on the Plots module, but a price attached to a named
// person is the member's financial position, which is what POPIA closes here.
export const MEMBER_CONTACT_SELECT = {
  id: true,
  fullName: true,
  phone: true,
  email: true,
  plots: {
    select: { id: true, number: true, block: true, status: true },
    orderBy: { number: "asc" },
  },
};
