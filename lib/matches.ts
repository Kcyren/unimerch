/** Longer than anything a form, a receipt line or a QR code holds. Nothing longer is checked, so a huge text can't slow the app. */
const LONGEST = 2000

/** What the pattern found in the text, or null */
export const findMatch = (text: string, pattern: RegExp) => (text.length > LONGEST ? null : pattern.exec(text))

/** Does the text look the way the pattern says? */
export const matches = (text: string, pattern: RegExp) => findMatch(text, pattern) !== null

/** A day written as 2026-12-13 */
export const isDay = (text: string) => matches(text, /^\d{4}-\d{2}-\d{2}$/)

/** Digits only: 0, 12, 250 */
export const isWholeNumber = (text: string) => matches(text, /^\d+$/)
