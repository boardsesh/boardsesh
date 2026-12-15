import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { fireEvent, render, screen } from '@testing-library/react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import { SerialClaimAction } from '../serial-claim-action';

const { upload, encode } = vi.hoisted(() => ({ upload: vi.fn(), encode: vi.fn() }));
vi.mock('@/app/lib/auth/session-guard', () => ({ guardedFetch: upload }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: 'owner-token' }) }));
vi.mock('@/app/lib/backend-url', () => ({ getBackendHttpUrl: () => 'https://test.example' }));
vi.mock('@/app/lib/client-identity', () => ({ webClientIdentityHeaders: () => ({}) }));
vi.mock('../encode-gym-photo', () => ({ encodePhotoThroughCanvas: encode }));
vi.mock('react-i18next', () => ({
  useTranslation: (ns: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
  }),
}));

const board = { name: 'Practice wall', boardType: 'kilter', uuid: 'board-id' } as const;
const button = (name: string) => screen.getByRole('button', { name });
function openClaim() {
  render(<SerialClaimAction board={board} gymUuid="gym-id" disabled={false} />);
  fireEvent.click(button('Claim serial number'));
  expect(screen.getByRole('dialog').textContent).toContain(board.name);
  const input = screen.getByRole('textbox', { name: /Controller serial number/ });
  const enter = (serial: string) => fireEvent.change(input, { target: { value: serial } });
  const attach = (file: File) =>
    fireEvent.change(screen.getByLabelText(/Add a screenshot/), { target: { files: [file] } });
  return { enter, attach, submit: button('Send for review') as HTMLButtonElement };
}

beforeEach(() => {
  vi.resetAllMocks();
  upload.mockResolvedValue({ status: 201, json: async () => ({ status: 'submitted' }) });
  encode.mockResolvedValue(new File(['pixels'], 'pixels.jpg', { type: 'image/jpeg' }));
});

describe('Gym board controller claim', () => {
  it('requires a valid serial and submits the selected board with a re-encoded optional image', async () => {
    const { enter, attach, submit } = openClaim();
    expect(submit.disabled).toBe(true);
    enter('12!');
    expect(submit.disabled).toBe(true);
    enter('  test:123 ');
    const file = new File(['screenshot'], 'private-name.png', { type: 'image/png' });
    attach(file);
    fireEvent.click(submit);
    expect((await screen.findByRole('alert')).textContent).toContain('Sent to Boardsesh for review');
    expect(encode).toHaveBeenCalledWith(file, expect.objectContaining({ outputMimeType: 'image/jpeg' }));
    expect(upload).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledWith(
      'https://test.example/api/board-serial-claims',
      expect.objectContaining({
        method: 'POST',
        headers: { Authorization: 'Bearer owner-token' },
      }),
    );
    const fields: FormData = upload.mock.calls[0][1].body;
    expect(Object.fromEntries(fields)).toEqual({
      serialNumber: 'test:123',
      gymUuid: 'gym-id',
      boardUuid: 'board-id',
      photo: expect.objectContaining({ name: 'controller.jpg', type: 'image/jpeg' }),
    });
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('requires removing an invalid attachment before sending without evidence and reports duplicates', async () => {
    const { enter, attach, submit } = openClaim();
    enter('abcd');
    attach(new File(['svg'], 'proof.svg', { type: 'image/svg+xml' }));
    expect(submit.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('JPG, PNG, or WebP');
    fireEvent.click(button('Remove proof.svg'));
    upload.mockResolvedValueOnce({ status: 409, json: async () => ({ status: 'pending' }) });
    fireEvent.click(submit);
    expect((await screen.findByRole('alert')).textContent).toContain('earlier submission is unchanged');
    expect(upload.mock.calls[0][1].body.has('photo')).toBe(false);
    expect(encode).not.toHaveBeenCalled();
  });

  it('keeps the form available after a failed upload without showing raw server errors', async () => {
    const { enter, submit } = openClaim();
    enter('ABCD');
    upload.mockRejectedValueOnce(new Error('sensitive'));
    fireEvent.click(submit);
    expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t send the claim');
    expect(screen.queryByText(/sensitive/)).toBeNull();
    expect(submit.disabled).toBe(false);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('ABCD');
  });

  it('omits the action for unsupported boards', () => {
    render(<SerialClaimAction board={{ ...board, boardType: 'moonboard' }} gymUuid="gym-id" disabled={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
