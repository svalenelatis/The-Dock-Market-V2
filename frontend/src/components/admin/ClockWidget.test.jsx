import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import ClockWidget from './ClockWidget'
import { apiCall } from '../../lib/api'

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ session: { access_token: 't' } }) }))
vi.mock('../../lib/api', () => ({ apiCall: vi.fn() }))

const paused = { current_day: 4, day_length_minutes: 1440, next_day_at: null, seconds_left: 3600 }
const steps = [{ step: 'trades', status: 'done', result: { processed: 2, shipsRecovered: 0, errors: ['Transaction t1: oops'] } }]

const show = () => render(<QueryClientProvider client={new QueryClient()}><ClockWidget /></QueryClientProvider>)

beforeEach(() => {
  apiCall.mockReset()
  apiCall.mockResolvedValue({ clock: paused, steps })
})

describe('ClockWidget', () => {
  it('shows the day, the time left, and what ran', async () => {
    show()
    expect(await screen.findByText('Day 4')).not.toBeNull()
    expect(screen.getByText(/Paused, with/).textContent).toBe('Paused, with 1h left in the day')
    expect(screen.getByText(/processed 2, ships recovered 0/)).not.toBeNull()
    expect(screen.getByText('Transaction t1: oops')).not.toBeNull()
  })

  it('runs the next day from the day it shows', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Start day 5 now' }))
    await waitFor(() => expect(apiCall).toHaveBeenCalledWith('/api/admin/clock/run-day', { method: 'POST', body: { day: 4 }, token: 't' }))
  })

  it('sends the day length as a number, and shows errors', async () => {
    show()
    fireEvent.change(await screen.findByLabelText(/Day length/), { target: { value: '5' } })
    apiCall.mockRejectedValueOnce(new Error('Not allowed'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Not allowed')
    expect(apiCall).toHaveBeenCalledWith('/api/admin/clock/day-length', { method: 'PUT', body: { minutes: 5 }, token: 't' })
  })
})
