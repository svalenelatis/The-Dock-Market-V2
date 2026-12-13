/**
 * Shifts a label so it covers its point and stays inside the map: centered in the
 * middle, and sliding toward its left or right edge (or top or bottom) as the
 * point nears that edge of the map.
 *
 * @param {{ left: string, bottom: string }} position - Percentages from the Coordinate_Scaler
 * @returns {string} A CSS transform
 */
export function labelShift({ left, bottom }) {
  return `translate(${-parseFloat(left)}%, ${parseFloat(bottom)}%)`
}

/**
 * CityMarker — Interactive marker placed on the map at a city's geographic position.
 *
 * Renders as a <button> for native keyboard accessibility (focus, Enter/Space activation).
 * Positioned absolutely using percentage-based left/bottom values from the Coordinate_Scaler.
 *
 * Props:
 *   city    — { id, name, location: { x, y } }
 *   style   — { left: string, bottom: string } (percentage positions)
 *   onClick — callback when the marker is activated
 */
export default function CityMarker({ city, style, onClick }) {
  return (
    <div className="absolute" style={{ left: style.left, bottom: style.bottom, transform: labelShift(style) }}>
      <button
        type="button"
        aria-label={city.name}
        onClick={onClick}
        className="flex flex-col items-center cursor-pointer transition-transform duration-150 hover:scale-110 hover:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 rounded"
      >
        <span className="text-xs font-semibold whitespace-nowrap bg-white/80 px-1 rounded shadow">
          {city.name}
        </span>
      </button>
    </div>
  )
}
