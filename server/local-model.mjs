// Only the application decides where to send the prompt and which model to use.
export const model = 'qwen3:4b'
export async function localDraft({ instruction, input, format, request = fetch }) {
  const res = await request('http://127.0.0.1:11434/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
    body: JSON.stringify({
      model,
      think: false,
      stream: false,
      format,
      options: { temperature: 0, num_ctx: 8192, num_predict: 3600 },
      messages: [
        { role: 'system', content: instruction },
        { role: 'user', content: JSON.stringify(input) },
      ],
    }),
  })
  if (!res.ok) throw Error('local inference unavailable')
  const data = await res.json()
  if (data.done_reason === 'length') throw Error('truncated output')
  return JSON.parse(data.message.content)
}
