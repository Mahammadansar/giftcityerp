// Rules for sign-in details, shared by company users and platform administrators.
import { fail, required, text } from "./validate.ts"

export const BCRYPT_ROUNDS = 10

export function email(value: unknown) {
  const address = required(value, "Email", 200).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) fail("Enter a valid email address.")
  return address
}

export function newPassword(value: unknown) {
  const password = text(value ?? "", "Password", 200)
  if (password.length < 8) fail("The password needs at least 8 characters.")
  // bcrypt reads only the first 72 bytes.
  if (Buffer.byteLength(password) > 72) fail("The password is too long.")
  return password
}
