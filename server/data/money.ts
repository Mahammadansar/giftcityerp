/** Whether a log entry talks about money, so it can be hidden from roles that see none. */
export function mentionsMoney(message: string, currency: string) {
  return new RegExp(`${currency}|discount|VAT rate|payment|recorded the advance|added charge`, "i").test(message)
}
