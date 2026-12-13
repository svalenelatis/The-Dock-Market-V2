/**
 * Reusable inline validation error display component.
 * Renders adjacent to form fields that fail validation.
 *
 * @param {{ error: string | null | undefined, className?: string }} props
 */
export default function InlineValidationError({ error, className = '' }) {
  if (!error) return null

  return (
    <p
      className={`mt-1 text-sm text-red-600 ${className}`.trim()}
      role="alert"
    >
      {error}
    </p>
  )
}
