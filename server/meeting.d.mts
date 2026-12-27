export type MeetingInput = { transcript: string; meetingId?: string; sourceUrl?: string; title?: string }
export type MeetingRecord = {
  title: string
  meetingId: string
  sourceUrl: string
  transcript: string
  actions: string[]
  summary: string
}
export function normalizeMeeting(input: MeetingInput): MeetingRecord
