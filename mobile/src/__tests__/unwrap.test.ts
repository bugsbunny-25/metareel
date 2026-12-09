import { ApiError, unwrap } from '@/api/client';

const res = (status: number, statusText = '') => ({ ok: status >= 200 && status < 300, status, statusText }) as Response;

describe('unwrap', () => {
  it('returns the data', () => {
    expect(unwrap({ data: { id: 1 }, response: res(200) })).toEqual({ id: 1 });
  });

  // openapi-fetch gives no data for a 204; a delete that worked must not throw.
  it('accepts an empty success (204)', () => {
    expect(unwrap({ data: undefined, response: res(204) })).toBeUndefined();
  });

  it('throws on an empty 200 (a captive portal or broken proxy)', () => {
    expect(() => unwrap({ data: undefined, response: res(200, 'OK') })).toThrow(ApiError);
  });

  it("throws the server's message", () => {
    expect(() => unwrap({ error: { error: 'watch not found' }, response: res(404, 'Not Found') })).toThrow(new ApiError(404, 'watch not found'));
  });

  it('throws on an empty failure', () => {
    expect(() => unwrap({ data: undefined, error: undefined, response: res(502, 'Bad Gateway') })).toThrow(ApiError);
  });
});
