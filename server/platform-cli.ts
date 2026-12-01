// npm run platform:admin -- <email> "<name>"
// Creates a platform administrator, or gives an existing one a new password. The password is shown once.
import { randomBytes } from "node:crypto"
import bcrypt from "bcrypt"
import { BCRYPT_ROUNDS, email } from "./credentials.ts"
import { saveAdmin } from "./data/platform.ts"

const [address, name = "Platform administrator"] = process.argv.slice(2)
if (!address) {
  console.error('Usage: npm run platform:admin -- <email> "<name>"')
  process.exit(1)
}

const password = randomBytes(15).toString("base64url")
await saveAdmin(name, email(address), await bcrypt.hash(password, BCRYPT_ROUNDS))
console.log(`Platform administrator: ${email(address)}\nPassword (shown once): ${password}`)
