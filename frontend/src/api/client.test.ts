import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, getApprovals, getIncidents, getKillSwitch, getSample, loadScenario } from './client'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('API client requestJson & deduplication', () => {
  it('sends the scenario load body as JSON alongside the actor header', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(new URL(String(input), 'http://localhost'), init)
      expect(request.headers.get('Content-Type')).toBe('application/json')
      expect(request.headers.get('X-Actor')).toBe('operator')
      expect(await request.json()).toEqual({ actor: 'operator' })
      return Response.json({ incident: { scenario: 'A' } })
    })

    await expect(loadScenario('A', 'operator')).resolves.toMatchObject({ scenario: 'A' })
  })

  it('preserves reasoning guardrail blocks in the approval queue', async () => {
    const block = { blocked: true, reason_code: 'MALFORMED_JSON', reason_text: 'Invalid reasoning output' }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      incidents: [{
        id: 'INC-A',
        status: 'NEEDS_REVIEW',
        chain: { outcome: 'refused', guard: 'approval', code: 'APPROVAL_REQUIRED' },
        guardrail_block: block,
      }],
    }))
    await expect(getApprovals()).resolves.toMatchObject([{ incidentId: 'INC-A', guardrailBlock: block }])
  })

  it('throws ApiError instead of SyntaxError on non-JSON 500/502/504 responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<html>502 Bad Gateway</html>', {
        status: 502,
        headers: { 'Content-Type': 'text/html' },
      }),
    )

    await expect(getKillSwitch()).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: '<html>502 Bad Gateway</html>',
    })
  })

  it('throws ApiError with parsed message and code on JSON 500 responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'Database locked', code: 'DB_LOCKED' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await expect(getIncidents()).rejects.toEqual(
      expect.objectContaining({
        status: 500,
        message: 'Database locked',
        code: 'DB_LOCKED',
      }),
    )
    expect(new ApiError(500, 'Database locked')).toBeInstanceOf(Error)
  })

  it('deduplicates concurrent /api/incidents fetches across getIncidents, getApprovals, and getSample', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url === '/api/incidents') {
        return Promise.resolve(
          new Response(JSON.stringify({ incidents: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }
      if (url === '/api/slo') {
        return Promise.resolve(
          new Response(JSON.stringify({ services: { 'payments-api': { objective: 0.999, window_days: 30, budgeting_method: 'occurrences' } } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }
      return Promise.resolve(new Response('{}', { status: 200 }))
    })

    const [incidents, approvals, sample] = await Promise.all([
      getIncidents(),
      getApprovals(),
      getSample(),
    ])

    expect(incidents).toEqual([])
    expect(approvals).toEqual([])
    expect(sample.source).toBe('live')

    const incidentCalls = fetchSpy.mock.calls.filter(([url]) => String(url) === '/api/incidents')
    expect(incidentCalls).toHaveLength(1)
  })
})
