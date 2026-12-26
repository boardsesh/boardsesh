// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTickAbsoluteTime } from '@boardsesh/profile-stats';
import { videoLogs } from '../../../lib/climb-videos/video-logs';
import {
  dateTimePickerAndroid,
  firstUpdateVariables,
  makeAscent,
  mutations,
  nativePlatform,
  pickerSelections,
  renderSheet,
  save,
  sheetProps,
  spray,
  toast,
} from './logbook-edit-sheet.fixture';

function expectSavedClimbedAt(isoTimestamp: string | undefined) {
  expect(isoTimestamp).toBeDefined();
  if (!isoTimestamp) {
    return;
  }
  expect(formatTickAbsoluteTime(isoTimestamp, 'YYYY-MM-DD HH:mm')).toBe('2026-01-09 20:15');
}

function expectClimbedAtIso(isoTimestamp: string | undefined, expectedDate: Date) {
  expect(isoTimestamp).toBeDefined();
  if (!isoTimestamp) {
    return;
  }
  expect(isoTimestamp).toBe(expectedDate.toISOString());
}

beforeEach(() => {
  spray.detail = null;
  spray.movable = false;
  nativePlatform.OS = 'ios';
  sheetProps.androidContentSized = undefined;
  pickerSelections.date = new Date(2026, 0, 9, 0, 0, 0, 0);
  pickerSelections.time = new Date(2026, 0, 9, 20, 15, 0, 0);
  dateTimePickerAndroid.open.mockClear();
  mutations.updateMutate.mockReset();
  mutations.deleteMutate.mockReset();
  toast.showToast.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('LogbookEditSheet', () => {
  it.each(['V4', 'V5'])('clears the selected %s chip without editing stars', (grade) => {
    renderSheet();
    if (grade === 'V4') {
      fireEvent.click(screen.getByText(grade));
    }
    fireEvent.click(screen.getByText(grade));
    save();
    expect(firstUpdateVariables().input).toMatchObject({
      difficulty: null,
      difficultyEdited: true,
      qualityEdited: false,
    });
  });

  const project = {
    boardType: 'spray',
    status: 'attempt',
    difficulty: null,
    difficultyName: null,
    consensusDifficulty: null,
    consensusDifficultyName: null,
  } as const;

  it.each(['flash', 'send'])('requires a deliberate grade to convert an ungraded attempt to a %s', (status) => {
    renderSheet(makeAscent(project));
    fireEvent.click(screen.getByTestId(`status-${status}`));
    expect(screen.getByText('mobile.tick.firstAscent')).toBeTruthy();
    save();
    expect(mutations.updateMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('V4'));
    expect(screen.queryByText('mobile.tick.firstAscent')).toBeNull();
    save();
    expect(firstUpdateVariables().input).toMatchObject({ status, difficulty: 18, difficultyEdited: true });
  });

  it('does not treat a withdrawn historical grade as a vote on conversion', () => {
    renderSheet(makeAscent({ ...project, difficulty: 20, difficultyName: 'V5' }));
    fireEvent.click(screen.getByTestId('status-send'));
    save();
    expect(mutations.updateMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('V5'));
    save();
    expect(firstUpdateVariables().input).toMatchObject({ difficulty: 20, difficultyEdited: true });
  });

  it('requires an explicit grade to retry an offline send and hides server-only actions', () => {
    renderSheet(makeAscent({ boardType: 'spray', status: 'send' }), true);
    expect(screen.getByText('mobile.tick.firstAscent')).toBeTruthy();
    expect(screen.queryByLabelText('mobile.tick.deleteRow')).toBeNull();
    expect(screen.queryByLabelText('mobile.logbook.boardPickerLabel')).toBeNull();
    save();
    expect(mutations.updateMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('V5'));
    save();
    expect(firstUpdateVariables().input).toMatchObject({ difficulty: 20, difficultyEdited: true });
  });

  it('asks again when a queued send was rejected after opening the regular editor', () => {
    mutations.updateMutate.mockImplementationOnce(
      (_variables: unknown, handlers: { onError: (error: unknown) => void }) =>
        handlers.onError({ extensions: { code: 'BAD_USER_INPUT', reason: 'SPRAY_CLIMB_GRADE_REQUIRED' } }),
    );
    renderSheet(makeAscent({ ...project, status: 'send' }));
    save();
    expect(screen.getByText('mobile.tick.firstAscent')).toBeTruthy();
    fireEvent.click(screen.getByText('V4'));
    save();
    expect(mutations.updateMutate.mock.calls[1][0].input).toMatchObject({ difficulty: 18, difficultyEdited: true });
  });

  it('asks for a grade if the server has withdrawn the displayed consensus since the last sync', () => {
    mutations.updateMutate.mockImplementationOnce(
      (_variables: unknown, handlers: { onError: (error: unknown) => void }) =>
        handlers.onError({
          response: { errors: [{ extensions: { code: 'BAD_USER_INPUT', reason: 'SPRAY_CLIMB_GRADE_REQUIRED' } }] },
        }),
    );
    renderSheet(makeAscent({ boardType: 'spray', status: 'attempt' }));
    fireEvent.click(screen.getByTestId('status-send'));
    save();
    expect(screen.getByText('mobile.tick.firstAscent')).toBeTruthy();
    fireEvent.click(screen.getByText('V5'));
    save();
    expect(mutations.updateMutate.mock.calls[1][0].input).toMatchObject({ difficulty: 20, difficultyEdited: true });
  });

  it('does not carry the original angle’s grade to an ungraded destination', () => {
    spray.movable = true;
    renderSheet(makeAscent({ boardType: 'spray' }));
    fireEvent.click(screen.getByTestId('angle-option-25'));
    save();
    expect(mutations.updateMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('V5'));
    save();
    expect(firstUpdateVariables().input).toMatchObject({
      angle: 25,
      opinionAngle: 25,
      difficulty: 20,
      difficultyEdited: true,
    });
  });

  it.each(['attempt', 'send'] as const)('allows a note-only edit on an ungraded %s', (status) => {
    renderSheet(makeAscent({ ...project, status }));
    fireEvent.change(screen.getByLabelText('mobile.tick.noteAria'), { target: { value: 'Left foot' } });
    save();
    expect(firstUpdateVariables().input).toMatchObject({ comment: 'Left foot', difficultyEdited: false });
  });

  it.each([
    { difficulty: '6c/V5', ascensionist_count: 0 },
    { difficulty: '', ascensionist_count: 1 },
  ])('allows conversion without a new vote if the angle is already graded or sent', (stats) => {
    spray.detail = { ...stats, uuid: 'climb-1', angle: 40 };
    renderSheet(makeAscent(project));
    fireEvent.click(screen.getByTestId('status-send'));
    save();
    expect(firstUpdateVariables().input).toMatchObject({ status: 'send', difficultyEdited: false });
  });
  it('keeps an untouched board out of the mutation', () => {
    renderSheet(makeAscent({ boardId: 942, boardDisplayName: 'Original' }));
    expect(screen.getByText('Original')).toBeTruthy();
    expect(screen.queryByText('Choose Homewall')).toBeNull();
    expect(screen.queryByText('Choose None')).toBeNull();
    save();
    expect(firstUpdateVariables().input).not.toHaveProperty('boardUuid');
    expect(firstUpdateVariables().input).toMatchObject({ qualityEdited: false, difficultyEdited: false });
  });

  it('stages None locally and clears attribution only on Save', () => {
    renderSheet(makeAscent({ boardId: 942, boardDisplayName: 'Original' }));
    fireEvent.click(screen.getByLabelText('mobile.logbook.boardPickerLabel'));
    fireEvent.click(screen.getByText('Choose None'));
    expect(mutations.updateMutate).not.toHaveBeenCalled();
    expect(screen.getByText('mobile.logbook.boardNone')).toBeTruthy();
    fireEvent.click(screen.getByText('Clear stars'));
    save();
    expect(firstUpdateVariables().input).toMatchObject({
      boardUuid: null,
      quality: null,
      qualityEdited: true,
      difficultyEdited: false,
    });
  });

  it('saves a selected compatible board without changing the angle', () => {
    renderSheet(makeAscent({ angle: 35 }));
    fireEvent.click(screen.getByLabelText('mobile.logbook.boardPickerLabel'));
    fireEvent.click(screen.getByText('Choose Homewall'));
    save();
    expect(firstUpdateVariables().input).toMatchObject({ boardUuid: 'homewall-uuid' });
  });

  it('returning without choosing preserves the existing attribution', () => {
    renderSheet(makeAscent({ boardId: 942, boardDisplayName: 'Original' }));
    fireEvent.click(screen.getByLabelText('mobile.logbook.boardPickerLabel'));
    fireEvent.click(screen.getByText('Back to edit'));
    save();
    expect(firstUpdateVariables().input).not.toHaveProperty('boardUuid');
  });

  it('opts the sheet into Android content-fitting so the form is not lost in a full-screen sheet (#4720)', () => {
    renderSheet();
    expect(sheetProps.androidContentSized).toBe(true);
  });

  it('saves the selected local date and time as an ISO timestamp', () => {
    renderSheet();

    fireEvent.click(screen.getByTestId('picker-date'));
    fireEvent.click(screen.getByTestId('picker-time'));
    save();

    const variables = firstUpdateVariables();

    expect(variables.uuid).toBe('tick-1');
    expectSavedClimbedAt(variables.input.climbedAt);
  });

  it('saves Android date and time picker selections', () => {
    nativePlatform.OS = 'android';
    renderSheet();

    fireEvent.click(screen.getByLabelText('mobile.tick.dateLabel'));
    fireEvent.click(screen.getByLabelText('mobile.tick.timeLabel'));
    save();

    expect(dateTimePickerAndroid.open).toHaveBeenCalledWith(expect.objectContaining({ mode: 'date' }));
    expect(dateTimePickerAndroid.open).toHaveBeenCalledWith(expect.objectContaining({ mode: 'time' }));

    const variables = firstUpdateVariables();

    expect(variables.uuid).toBe('tick-1');
    expectSavedClimbedAt(variables.input.climbedAt);
  });

  it('warns when Android time selection is clamped to now', () => {
    nativePlatform.OS = 'android';
    vi.useFakeTimers();
    const now = new Date(2026, 0, 9, 10, 0, 0, 0);
    vi.setSystemTime(now);
    renderSheet(
      makeAscent({
        climbedAt: new Date(2026, 0, 9, 9, 30, 0, 0).toISOString(),
      }),
    );

    fireEvent.click(screen.getByLabelText('mobile.tick.timeLabel'));

    expect(toast.showToast).toHaveBeenCalledWith('mobile.tick.futureTimeAdjusted', 'warning');
    save();

    const variables = firstUpdateVariables();

    expectClimbedAtIso(variables.input.climbedAt, now);
  });

  it('warns when Android date selection is clamped to now', () => {
    nativePlatform.OS = 'android';
    vi.useFakeTimers();
    const now = new Date(2026, 0, 9, 10, 0, 0, 0);
    vi.setSystemTime(now);
    pickerSelections.date = new Date(2026, 0, 9, 0, 0, 0, 0);
    renderSheet(
      makeAscent({
        climbedAt: new Date(2026, 0, 8, 23, 50, 0, 0).toISOString(),
      }),
    );

    fireEvent.click(screen.getByLabelText('mobile.tick.dateLabel'));

    expect(toast.showToast).toHaveBeenCalledWith('mobile.tick.futureTimeAdjusted', 'warning');
    save();

    const variables = firstUpdateVariables();

    expectClimbedAtIso(variables.input.climbedAt, now);
  });

  it('warns when iOS time selection is clamped to now', () => {
    vi.useFakeTimers();
    const now = new Date(2026, 0, 9, 10, 0, 0, 0);
    vi.setSystemTime(now);
    renderSheet(
      makeAscent({
        climbedAt: new Date(2026, 0, 9, 9, 30, 0, 0).toISOString(),
      }),
    );

    fireEvent.click(screen.getByTestId('picker-time'));

    expect(toast.showToast).toHaveBeenCalledWith('mobile.tick.futureTimeAdjusted', 'warning');
    save();

    const variables = firstUpdateVariables();

    expectClimbedAtIso(variables.input.climbedAt, now);
  });

  it('re-seeds climbed-at when a different ascent opens in the sheet', () => {
    nativePlatform.OS = 'android';
    const firstAscent = makeAscent({
      uuid: 'tick-1',
      climbedAt: new Date(2026, 0, 8, 10, 5, 0, 0).toISOString(),
    });
    const secondAscent = makeAscent({
      uuid: 'tick-2',
      climbedAt: new Date(2026, 1, 3, 7, 45, 0, 0).toISOString(),
    });
    const { rerender } = renderSheet(firstAscent);

    expect(screen.getByText('2026-01-08')).toBeTruthy();
    expect(screen.getByText('10:05')).toBeTruthy();

    rerender(secondAscent);

    expect(screen.getByText('2026-02-03')).toBeTruthy();
    expect(screen.getByText('07:45')).toBeTruthy();
  });

  it('does not send climbed-at when the date and time were not edited', () => {
    renderSheet();

    save();

    const variables = firstUpdateVariables();

    expect(variables.uuid).toBe('tick-1');
    expect(variables.input).not.toHaveProperty('climbedAt');
  });

  it('keeps the tries row mounted but inert when flash is selected', () => {
    renderSheet(makeAscent({ status: 'send', attemptCount: 5 }));
    expect(screen.getByText('mobile.tick.triesLabel')).toBeTruthy();

    fireEvent.click(screen.getByTestId('status-flash'));

    // The row stays put — ~92pt no longer disappears from under the climber's
    // finger — and the flash-is-one-try clamp is shown rather than implied.
    expect(screen.getByText('mobile.tick.triesLabel')).toBeTruthy();
    fireEvent.click(screen.getByText('7'));

    save();

    expect(mutations.updateMutate).toHaveBeenCalledWith(
      {
        uuid: 'tick-1',
        input: expect.objectContaining({
          status: 'flash',
          attemptCount: 1,
        }),
      },
      expect.any(Object),
    );
  });

  it('sets any visible try count in a single tap', () => {
    renderSheet(makeAscent({ status: 'send', attemptCount: 3 }));

    fireEvent.click(screen.getByText('9'));
    save();

    expect(firstUpdateVariables().input.attemptCount).toBe(9);
  });

  it('preserves attempts when flash selection is reverted before saving', () => {
    renderSheet(makeAscent({ status: 'send', attemptCount: 5 }));

    fireEvent.click(screen.getByTestId('status-flash'));
    fireEvent.click(screen.getByTestId('status-send'));
    save();

    expect(firstUpdateVariables().input).not.toHaveProperty('attemptCount');
    expect(firstUpdateVariables().input).not.toHaveProperty('status');
  });

  it('omits the old angle and tick snapshot on a note-only edit', () => {
    renderSheet(makeAscent({ angle: 40 }));
    fireEvent.change(screen.getByLabelText('mobile.tick.noteAria'), { target: { value: 'Left foot' } });
    save();
    expect(firstUpdateVariables().input).toEqual({
      comment: 'Left foot',
      opinionAt: expect.any(String),
      qualityEdited: false,
      difficultyEdited: false,
    });
  });

  it('saves a new angle after the slider is moved', () => {
    renderSheet(makeAscent({ angle: 40 }));

    fireEvent.click(screen.getByTestId('angle-option-25'));
    save();

    const variables = firstUpdateVariables();
    expect(variables.input.angle).toBe(25);
  });

  it('re-seeds angle when a different ascent opens the sheet', () => {
    const firstAscent = makeAscent({ uuid: 'tick-1', angle: 40 });
    const secondAscent = makeAscent({ uuid: 'tick-2', angle: 25 });
    const { rerender } = renderSheet(firstAscent);

    fireEvent.click(screen.getByTestId('angle-option-25'));
    save();
    expect(firstUpdateVariables().input.angle).toBe(25);
    mutations.updateMutate.mockClear();

    rerender(secondAscent);
    save();
    expect(firstUpdateVariables().input).not.toHaveProperty('angle');
  });

  it('shows the angle row on a board with angles to pick', () => {
    renderSheet(makeAscent({ boardType: 'kilter' }));

    expect(screen.getByTestId('tick-row-angle')).toBeTruthy();
  });

  it('has no angle row on a spray wall, whose angle the wall fixes', () => {
    renderSheet(makeAscent({ boardType: 'spray', angle: 40 }));

    expect(screen.queryByTestId('tick-row-angle')).toBeNull();
    expect(screen.queryByText('mobile.tick.angleLabel')).toBeNull();
    // The saved angle is left alone.
    save();
    expect(firstUpdateVariables().input).not.toHaveProperty('angle');
  });

  it('prints a failed save in the top bar instead of a toast the sheet covers', () => {
    mutations.updateMutate.mockImplementation((_variables: unknown, handlers: { onError: () => void }) =>
      handlers.onError(),
    );
    renderSheet();

    save();

    expect(screen.getByText('mobile.logbook.saveError')).toBeTruthy();
    expect(toast.showToast).not.toHaveBeenCalled();
  });

  it('lets go of the videos on the log once it is deleted', async () => {
    const { uuid } = makeAscent();
    videoLogs.learn([{ id: 'video', state: 'READY', logUuid: uuid }]);
    renderSheet();
    fireEvent.click(screen.getByLabelText('mobile.tick.deleteRow'));
    await vi.waitFor(() => expect(mutations.deleteMutate).toHaveBeenCalledOnce());
    expect(videoLogs.logOf('video')).toBe(uuid);
    const [, { onSuccess }] = mutations.deleteMutate.mock.calls[0] as [string, { onSuccess: () => void }];
    act(onSuccess);
    expect(videoLogs.logOf('video')).toBeUndefined();
  });

  it('prints a failed delete in the same slot', async () => {
    mutations.deleteMutate.mockImplementation((_uuid: string, handlers: { onError: () => void }) => handlers.onError());
    renderSheet();

    fireEvent.click(screen.getByLabelText('mobile.tick.deleteRow'));
    await Promise.resolve();

    expect(await screen.findByText('mobile.logbook.deleteError')).toBeTruthy();
    expect(toast.showToast).not.toHaveBeenCalled();
  });
});
