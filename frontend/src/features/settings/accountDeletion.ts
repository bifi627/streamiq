import type { Me } from '../../shared/api'

// What the user types to delete their account.
export const CONFIRM_WORD = 'delete'

export const confirmedDelete = (typed: string) =>
  typed.trim().toLowerCase() === CONFIRM_WORD

// The households that go with the account: the ones it is the last member of.
export const householdsGone = (memberships: Me['memberships']) =>
  memberships.filter((m) => m.members === 1)

// The API's 409: the user is the only admin of a household that has other members.
export const deleteRefusal = (status: number | undefined) =>
  status === 409
    ? "You're the only admin of a household that has other members. Make someone else admin there, or delete that household, first."
    : null
