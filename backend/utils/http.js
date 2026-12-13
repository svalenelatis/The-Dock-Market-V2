const { UserError } = require('../lib/errors')

/**
 * Wrap an async route so anything it throws reaches middleware/errorHandler.js.
 * Throw a UserError for problems the caller should hear about. Every error
 * response then has the same shape: { error: string, correlationId }.
 */
function route(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res)
    } catch (err) {
      next(err)
    }
  }
}

/** Throw if a validator from admin-validators.js found problems. */
function assertValid({ isValid, errors }) {
  if (!isValid) throw new UserError(errors.join('. '))
}

/** The first row of an update or delete, or a 404 if nothing matched. */
function firstRow(rows, what) {
  if (!rows || rows.length === 0) throw new UserError(`${what} not found`, 404)
  return rows[0]
}

module.exports = { route, assertValid, firstRow }
