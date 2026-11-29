import { buildDefaultMeetingTitle } from './meeting-title.util';

describe('buildDefaultMeetingTitle', () => {
  it('formats date and time with separators', () => {
    const title = buildDefaultMeetingTitle(new Date(2026, 4, 28, 8, 16));
    expect(title).toBe('Meeting · May 28, 2026 · 8:16 AM');
  });

  it('uses PM for afternoon times', () => {
    const title = buildDefaultMeetingTitle(new Date(2026, 0, 5, 15, 5));
    expect(title).toBe('Meeting · Jan 5, 2026 · 3:05 PM');
  });

  it('defaults to the current date', () => {
    expect(buildDefaultMeetingTitle()).toMatch(/^Meeting · .+ · \d{1,2}:\d{2}\s?(AM|PM)$/);
  });
});
