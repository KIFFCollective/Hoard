// The numbers and key names that garbage collection (B9, FINDINGS R8) and the upload batch
// share. Kept in one small file so the two sides cannot drift apart: the batch refuses to
// treat an object as "already stored" once it is older than REFRESH_AGE_MS, which is what
// makes it safe for the sweep to delete objects older than GRACE_MS.

const DAY_MS = 24 * 60 * 60 * 1000;

// A sweep never touches an object younger than this (R2 LastModified). 14 days covers a
// push that is refused on a Friday and fixed two weeks later (FINDINGS R8, "Grace period").
export const GRACE_MS = 14 * DAY_MS;

// The upload batch uploads an object again when the stored copy is older than this, which
// resets its LastModified. One day below the grace, so a push that lands within a day of
// its batch always finds the object younger than the grace (FINDINGS R8, race 2).
export const REFRESH_AGE_MS = GRACE_MS - DAY_MS;

// The shortest grace a sweep accepts, unless a test asks for a shorter one explicitly.
// Below this, the one-day margin between REFRESH_AGE_MS and the grace would not exist.
export const MIN_GRACE_MS = DAY_MS;

// Swept objects are moved here, and an R2 lifecycle rule on this exact prefix deletes them
// after 30 days. A leading "." can never start a namespace (names.ts), so this prefix can
// never collide with repo data.
export const TRASH_PREFIX = ".trash/";

export function trashKey(namespace: string, repo: string, oid: string): string {
  return `${TRASH_PREFIX}${namespace}/${repo}/${oid}`;
}

export function isOlderThan(lastModified: Date, ageMs: number, now: Date): boolean {
  return now.getTime() - lastModified.getTime() >= ageMs;
}
