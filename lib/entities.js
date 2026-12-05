// The Trust banks through two separate legal entities, and every money-moving
// record names which one paid (or received) so the Cash Flow and the formal
// statements can be filtered per entity. The strings here are the exact legal
// names; they are stored verbatim on Income/Expense/Distribution rows and on the
// ledger Transaction each one posts, so a rename would orphan history — change
// them only with a migration in mind.
export const TRUST_ENTITY = "The Mheza Trust";
export const COOP_ENTITY = "River Edge SA Primary Co-operative Ltd";

export const LEGAL_ENTITIES = [TRUST_ENTITY, COOP_ENTITY];

export const isLegalEntity = (value) => LEGAL_ENTITIES.includes(value);

// Compact labels for table cells and filter chips; the full legal names stay on the
// dropdowns and anything printed, so the stored value is never abbreviated.
const ENTITY_SHORT = {
  [TRUST_ENTITY]: "Mheza Trust",
  [COOP_ENTITY]: "River Edge Co-op",
};
export const entityLabel = (value) => (value ? ENTITY_SHORT[value] || value : "—");

// Member plot payments are Trust revenue (ledger account 4100, and every member
// statement, IT3(t) and payslip is Trust-branded), so income captured from a
// payment is attributed to the Trust unless Finance says otherwise.
export const DEFAULT_INCOME_ENTITY = TRUST_ENTITY;
