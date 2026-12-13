/**
 * An error whose message is safe to show to the person who caused it.
 * The error handler sends the message with the given status.
 */
class UserError extends Error {
  constructor(message, statusCode = 400) {
    super(message)
    this.name = 'UserError'
    this.statusCode = statusCode
  }
}

/** Database error codes that are the caller's fault, not ours. */
const USER_ERRORS = {
  GM400: (error) => new UserError(error.message),       // raised by our own functions (migration 019)
  GM404: (error) => new UserError(error.message, 404),
  PGRST116: (_, what) => new UserError(`${what} not found`, 404), // .single() found no row
  23505: (_, what) => new UserError(`${what} already exists`, 409),
  23503: (_, what) => new UserError(`${what} refers to something that doesn't exist, or is still in use`),
  '22P02': () => new UserError('Invalid ID or value'),
}

/**
 * Return the data from a Supabase result, or throw.
 * @param {{ data: any, error: object|null }} result
 * @param {string} what - What was being read or saved, e.g. "Ship". Used in messages.
 */
function unwrap({ data, error }, what = 'Record') {
  if (!error) return data
  const toUserError = USER_ERRORS[error.code]
  if (toUserError) throw toUserError(error, what)
  const err = new Error(`${what}: ${error.message}`)
  err.code = error.code
  throw err
}

module.exports = { UserError, unwrap }
