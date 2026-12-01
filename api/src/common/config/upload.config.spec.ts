import { meetingUploadMaxBytes } from './upload.config';

describe('meetingUploadMaxBytes', () => {
  const MB = 1024 * 1024;
  it('defaults to 500MB when unset/invalid/non-positive', () => {
    expect(meetingUploadMaxBytes(undefined)).toBe(500 * MB);
    expect(meetingUploadMaxBytes('abc')).toBe(500 * MB);
    expect(meetingUploadMaxBytes('0')).toBe(500 * MB);
    expect(meetingUploadMaxBytes('-5')).toBe(500 * MB);
  });
  it('uses the configured megabytes', () => {
    expect(meetingUploadMaxBytes('25')).toBe(25 * MB);
  });
});
