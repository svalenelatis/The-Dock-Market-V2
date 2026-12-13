/** Ship statuses */
const SHIP_STATUS = Object.freeze({
  READY: 'READY',
  TRAVELING: 'TRAVELING',
})

/** Transaction types */
const TRANSACTION_TYPE = Object.freeze({
  BUY: 'BUY',
  SELL: 'SELL',
  TRANSFER: 'TRANSFER',
})

/** Transaction statuses */
const TRANSACTION_STATUS = Object.freeze({
  PENDING: 'PENDING',
  EXECUTING: 'EXECUTING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
})

module.exports = {
  SHIP_STATUS,
  TRANSACTION_TYPE,
  TRANSACTION_STATUS,
}
