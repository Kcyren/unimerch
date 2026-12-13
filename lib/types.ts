// Short names for common type shapes, so long property lists stay readable.

/** May be empty: no value was found or chosen */
export type Nullable<T> = T | null
/** May be left out */
export type Optional<T> = T | undefined
/** May be left out or empty */
export type Nullish<T> = T | null | undefined
/** Any one of the listed types: OneOf<[Campus, ""]> */
export type OneOf<T extends readonly unknown[]> = T[number]
/** Everything in A plus everything in B */
export type With<A, B> = A & B
/** A function that takes these inputs: Fn<[day: string]>, or Fn<[day: string], boolean> when it gives something back */
export type Fn<Inputs extends unknown[], Output = void> = (...inputs: Inputs) => Output
/** A class that is made with these inputs */
export type New<Inputs extends unknown[], Made> = new (...inputs: Inputs) => Made
