// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useBoardBuilder } from '../use-board-builder';

// Kilter layout 1 = "Original"; selecting it auto-picks a default size + all its
// sets, which is the behaviour that lets the per-set toggles stay behind Advanced.
describe('useBoardBuilder', () => {
  it('keeps loaded model angles when the selected model, size, or identical board preset is tapped again', () => {
    const preset = { layoutId: 9101, sizeId: 9201, setIds: [1] };
    const { result } = renderHook(() => useBoardBuilder(null, { initialBoardName: 'quantum', preset: () => preset }));
    act(() => result.current.setCatalogAngleOptions([20, 30, 40]));
    act(() => result.current.setAngle(30));

    for (const reselect of [
      () => result.current.selectLayout(9101),
      () => result.current.selectSize(9201),
      () => result.current.selectBoard('quantum'),
    ]) {
      act(reselect);
      expect(result.current.angles).toEqual([20, 30, 40]);
      expect(result.current.angle).toBe(30);
      expect(result.current.canCreate).toBe(true);
    }
  });

  it('starts a new board public with its location hidden, with or without privacy controls', () => {
    const { result, rerender } = renderHook(({ privacyEnabled }) => useBoardBuilder(null, { privacyEnabled }), {
      initialProps: { privacyEnabled: false },
    });
    act(() => result.current.selectLayout(1));
    expect(result.current.buildCreateInput()).not.toHaveProperty('audience');
    expect(result.current.buildCreateInput()).not.toHaveProperty('locationAudience');
    expect(result.current.buildCreateInput()).toMatchObject({ isPublic: true, isUnlisted: false, hideLocation: true });

    rerender({ privacyEnabled: true });
    expect(result.current.privacyAudience).toBe('public');
    expect(result.current.buildCreateInput()).toMatchObject({
      audience: 'public',
      isPublic: true,
      hideLocation: true,
    });
    // No location choice is sent until the owner makes one: the server keeps it hidden.
    expect(result.current.buildCreateInput()).not.toHaveProperty('locationAudience');

    act(() => result.current.setPrivacyAudience('followers'));
    rerender({ privacyEnabled: true });
    expect(result.current.buildCreateInput()?.audience).toBe('followers');
  });
  it('auto-selects a size and all its sets when a layout is picked, satisfying canCreate', () => {
    const { result } = renderHook(() => useBoardBuilder());
    expect(result.current.canCreate).toBe(false);

    act(() => result.current.selectBoard('kilter'));
    act(() => result.current.selectLayout(1));

    expect(result.current.layoutId).toBe(1);
    expect(result.current.sizeId).not.toBeNull();
    expect(result.current.setIds.length).toBeGreaterThan(0);
    expect(result.current.canCreate).toBe(true);
  });

  // Woods ships one synthetic hold set. If the cascade returned no sets, the
  // builder's `setIds.length > 0` gate would keep Create disabled forever.
  it('auto-selects the single Woods set and defaults to the 12x12 board', () => {
    const { result } = renderHook(() => useBoardBuilder());

    act(() => result.current.selectBoard('woods'));
    act(() => result.current.selectLayout(1));

    expect(result.current.sizeId).toBe(2);
    expect(result.current.setIds).toEqual([1]);
    expect(result.current.canCreate).toBe(true);

    act(() => result.current.selectSize(1));
    expect(result.current.setIds).toEqual([1]);
    expect(result.current.canCreate).toBe(true);
    expect(result.current.buildCreateInput()).toMatchObject({
      boardType: 'woods',
      layoutId: 1,
      sizeId: 1,
      setIds: '1',
    });
  });

  it('selects exact Quantum models and waits for signed catalogue angles', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'quantum', layoutId: 9101, sizeId: 9201, setIds: '1' }),
    );

    expect(result.current.layouts.map((layout) => layout.id)).toEqual([9101, 9104]);
    expect(result.current.angles).toEqual([]);
    expect(result.current.canCreate).toBe(false);
    expect(result.current.buildCreateInput()).toBeNull();

    act(() => result.current.setCatalogAngleOptions([45, 20, 45, Number.NaN, 120]));
    expect(result.current.angles).toEqual([20, 45]);
    expect(result.current.angle).toBe(20);
    expect(result.current.canCreate).toBe(true);

    act(() => result.current.selectLayout(9104));
    expect(result.current.sizeId).toBe(9204);
    expect(result.current.setIds).toEqual([1]);
    expect(result.current.angles).toEqual([]);
    expect(result.current.canCreate).toBe(false);

    act(() => result.current.setCatalogAngleOptions([35]));
    expect(result.current.buildCreateInput()).toMatchObject({
      boardType: 'quantum',
      layoutId: 9104,
      sizeId: 9204,
      setIds: '1',
      angle: 35,
      isAngleAdjustable: true,
    });
  });

  it('preserves a valid Quantum edit angle after catalogue hydration', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'quantum', layoutId: 9101, sizeId: 9203, setIds: '1', angle: 40 }),
    );

    act(() => result.current.setCatalogAngleOptions([20, 40, 50]));

    expect(result.current.angle).toBe(40);
    expect(result.current.buildUpdateInput('quantum-board')).toMatchObject({ angle: 40 });
  });

  it('requires fresh catalog angles when a downloaded edit seed changes models', () => {
    const first = { boardName: 'quantum' as const, layoutId: 9101, sizeId: 9201, setIds: '1', angle: 40 };
    const { result, rerender } = renderHook(({ seed }) => useBoardBuilder(seed), { initialProps: { seed: first } });
    act(() => result.current.setCatalogAngleOptions([20, 40]));
    expect(result.current.canCreate).toBe(true);
    rerender({ seed: { ...first, layoutId: 9104, sizeId: 9204 } });
    expect(result.current.angles).toEqual([]);
    expect(result.current.buildCreateInput()).toBeNull();
    act(() => result.current.setCatalogAngleOptions([25, 50]));
    expect(result.current.angle).toBe(25);
    expect(result.current.buildCreateInput()).toMatchObject({ layoutId: 9104, sizeId: 9204, angle: 25 });
  });

  it('resets downstream selections when the board changes', () => {
    const { result } = renderHook(() => useBoardBuilder());
    act(() => result.current.selectBoard('kilter'));
    act(() => result.current.selectLayout(1));
    expect(result.current.canCreate).toBe(true);

    act(() => result.current.selectBoard('tension'));

    expect(result.current.layoutId).toBeNull();
    expect(result.current.sizeId).toBeNull();
    expect(result.current.setIds).toEqual([]);
    expect(result.current.canCreate).toBe(false);
  });

  // A menu or chip row hands back its ticked option too: re-picking it must
  // keep the setup below it, not reset it.
  describe('re-picking the value already picked', () => {
    function builtKilter() {
      const { result } = renderHook(() => useBoardBuilder());
      act(() => result.current.selectBoard('kilter'));
      act(() => result.current.selectLayout(8));
      const sizeId = result.current.sizes[1]?.id;
      if (sizeId === undefined) {
        throw new Error('Kilter Homewall has no second size');
      }
      act(() => result.current.selectSize(sizeId));
      // A set taken off by hand, which any reset would put back.
      const firstSet = result.current.setIds[0];
      if (firstSet === undefined) {
        throw new Error('no sets');
      }
      act(() => result.current.toggleSet(firstSet));
      return { result, setup: { layoutId: 8, sizeId, setIds: [...result.current.setIds] } };
    }

    it('keeps everything on the same board type', () => {
      const { result, setup } = builtKilter();
      act(() => result.current.selectBoard('kilter'));
      expect(result.current).toMatchObject(setup);
    });

    it('keeps the size and sets on the same layout', () => {
      const { result, setup } = builtKilter();
      act(() => result.current.selectLayout(8));
      expect(result.current).toMatchObject(setup);
    });

    it('keeps the sets on the same size', () => {
      const { result, setup } = builtKilter();
      act(() => result.current.selectSize(setup.sizeId));
      expect(result.current).toMatchObject(setup);
    });

    it('still resets below a real change', () => {
      const { result, setup } = builtKilter();
      act(() => result.current.selectLayout(1));
      expect(result.current.layoutId).toBe(1);
      expect(result.current.setIds).not.toEqual(setup.setIds);
    });
  });

  // #5654, "My own board": the builder opens with a setup chosen, so the
  // preview renders and Save works from the first frame.
  describe('with a preset', () => {
    // Woods only, so a switch to Kilter shows the no-preset path.
    const presetFor = (boardName: string) => (boardName === 'woods' ? { layoutId: 1, sizeId: 1, setIds: [1] } : null);

    it('opens on the first board type with its preset chosen', () => {
      const kilterPreset = { layoutId: 1, sizeId: 10, setIds: [1, 20] };
      const { result } = renderHook(() =>
        useBoardBuilder(null, { preset: (boardName) => (boardName === 'kilter' ? kilterPreset : null) }),
      );

      expect(result.current.boardName).toBe('kilter');
      expect(result.current.layoutId).toBe(1);
      expect(result.current.sizeId).toBe(10);
      expect(result.current.setIds).toEqual([1, 20]);
      expect(result.current.canCreate).toBe(true);
    });

    // The Bluetooth quickstart opens the builder on the type it heard.
    it("opens on the board type it is given, with that type's preset and angle", () => {
      const moonboardPreset = { layoutId: 2, sizeId: 1, setIds: [2, 3, 4] };
      const { result } = renderHook(() =>
        useBoardBuilder(null, {
          initialBoardName: 'moonboard',
          preset: (boardName) => (boardName === 'moonboard' ? moonboardPreset : null),
        }),
      );

      expect(result.current.boardName).toBe('moonboard');
      expect(result.current.layoutId).toBe(2);
      expect(result.current.setIds).toEqual([2, 3, 4]);
      expect(result.current.angle).toBe(40);
      expect(result.current.presetKept).toBe(true);
    });

    it('lets a seed win over the board type it is given', () => {
      const { result } = renderHook(() =>
        useBoardBuilder({ boardName: 'woods', layoutId: 1, sizeId: 2, setIds: '1' }, { initialBoardName: 'moonboard' }),
      );
      expect(result.current.boardName).toBe('woods');
    });

    it('moves to the next board type preset instead of clearing the cascade', () => {
      const { result } = renderHook(() => useBoardBuilder(null, { preset: presetFor }));
      act(() => result.current.selectBoard('woods'));

      expect(result.current.layoutId).toBe(1);
      expect(result.current.sizeId).toBe(1);
      expect(result.current.setIds).toEqual([1]);
      expect(result.current.canCreate).toBe(true);
    });

    it('clears the cascade for a board type with no preset', () => {
      const { result } = renderHook(() => useBoardBuilder(null, { preset: presetFor }));
      act(() => result.current.selectBoard('woods'));
      act(() => result.current.selectBoard('kilter'));

      expect(result.current.layoutId).toBeNull();
      expect(result.current.canCreate).toBe(false);
    });

    // A seed is the climber's own choice (a Popular card, a board being edited).
    it('never overrides a seed', () => {
      const { result } = renderHook(() =>
        useBoardBuilder(
          { boardName: 'woods', layoutId: 1, sizeId: 2, setIds: '1' },
          { preset: () => ({ layoutId: 1, sizeId: 1, setIds: [1] }) },
        ),
      );

      expect(result.current.sizeId).toBe(2);
    });

    // The popular list is not always cached when the builder opens.
    describe('when the preset data lands after the first frame', () => {
      type PresetFn = (boardName: string) => { layoutId: number; sizeId: number; setIds: number[] } | null;
      const noPreset: PresetFn = () => null;
      const kilterPreset = { layoutId: 1, sizeId: 10, setIds: [1, 20] };
      const withKilter: PresetFn = (boardName) => (boardName === 'kilter' ? kilterPreset : null);
      const renderWithPreset = (preset: PresetFn) =>
        renderHook(({ presetOption }) => useBoardBuilder(null, { preset: presetOption }), {
          initialProps: { presetOption: preset },
        });

      it('fills the empty cascade', () => {
        const { result, rerender } = renderWithPreset(noPreset);
        expect(result.current.layoutId).toBeNull();

        rerender({ presetOption: withKilter });

        expect(result.current.layoutId).toBe(1);
        expect(result.current.sizeId).toBe(10);
        expect(result.current.setIds).toEqual([1, 20]);
        expect(result.current.presetKept).toBe(true);
      });

      it('never replaces a layout the climber picked', () => {
        const { result, rerender } = renderWithPreset(noPreset);
        act(() => result.current.selectLayout(8));

        rerender({ presetOption: withKilter });

        expect(result.current.layoutId).toBe(8);
        expect(result.current.presetKept).toBe(false);
      });

      it('never moves a preset already on screen', () => {
        const { result, rerender } = renderWithPreset(withKilter);

        rerender({ presetOption: () => ({ layoutId: 8, sizeId: 17, setIds: [26] }) });

        expect(result.current.layoutId).toBe(1);
        expect(result.current.sizeId).toBe(10);
      });

      it('fills the type the climber switched to while it loaded', () => {
        const { result, rerender } = renderWithPreset(noPreset);
        act(() => result.current.selectBoard('woods'));

        rerender({
          presetOption: (boardName) => (boardName === 'woods' ? { layoutId: 1, sizeId: 2, setIds: [1] } : null),
        });

        expect(result.current.boardName).toBe('woods');
        expect(result.current.sizeId).toBe(2);
      });
    });

    // `Board Created {presetKept}`: whether a board was saved exactly as preset.
    describe('presetKept', () => {
      it('is true for the untouched preset and false once a chip changes it', () => {
        const { result } = renderHook(() => useBoardBuilder(null, { preset: presetFor }));
        act(() => result.current.selectBoard('woods'));
        expect(result.current.presetKept).toBe(true);

        act(() => result.current.selectSize(2));
        expect(result.current.presetKept).toBe(false);
      });

      it('is false without a preset', () => {
        const { result } = renderHook(() => useBoardBuilder());
        act(() => result.current.selectLayout(1));
        expect(result.current.presetKept).toBe(false);
      });

      it('is false for a seed, which is never a preset', () => {
        const { result } = renderHook(() =>
          useBoardBuilder({ boardName: 'woods', layoutId: 1, sizeId: 1, setIds: '1' }, { preset: presetFor }),
        );
        expect(result.current.presetKept).toBe(false);
      });
    });
  });

  it('builds a create input carrying serial + visibility from More options', () => {
    const { result } = renderHook(() => useBoardBuilder());
    act(() => result.current.selectBoard('kilter'));
    act(() => result.current.selectLayout(1));
    act(() => {
      result.current.setSerialNumber('SN-1');
      result.current.setIsPublic(false);
      result.current.setName('Garage');
    });

    const input = result.current.buildCreateInput();
    expect(input).not.toBeNull();
    expect(input?.serialNumber).toBe('SN-1');
    expect(input?.isPublic).toBe(false);
    expect(input?.name).toBe('Garage');
    expect(input?.isOwned).toBe(true);
    // Angle-adjustable defaults on (most home boards tilt).
    expect(input?.isAngleAdjustable).toBe(true);
  });

  it('toggles isAngleAdjustable independently of the default angle', () => {
    const { result } = renderHook(() => useBoardBuilder());
    act(() => result.current.selectBoard('kilter'));
    act(() => result.current.selectLayout(1));
    act(() => result.current.setIsAngleAdjustable(false));
    expect(result.current.buildCreateInput()?.isAngleAdjustable).toBe(false);
  });

  it('defaults hasLeds on and carries it into both inputs', () => {
    const { result } = renderHook(() => useBoardBuilder());
    act(() => result.current.selectBoard('kilter'));
    act(() => result.current.selectLayout(1));

    // Almost every Kilter/Tension wall ships with a light kit, so the create
    // flow must not ask the 99% case to think about it.
    expect(result.current.hasLeds).toBe(true);
    expect(result.current.buildCreateInput()?.hasLeds).toBe(true);
    expect(result.current.buildUpdateInput('board-uuid-1')?.hasLeds).toBe(true);

    act(() => result.current.setHasLeds(false));
    expect(result.current.buildCreateInput()?.hasLeds).toBe(false);
    expect(result.current.buildUpdateInput('board-uuid-1')?.hasLeds).toBe(false);
  });

  it('saves the wall device flag only while the board has LED lights', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1', litByWallDevice: true }),
    );
    expect(result.current.litByWallDevice).toBe(true);
    expect(result.current.buildCreateInput()?.litByWallDevice).toBe(true);
    expect(result.current.buildUpdateInput('board-uuid-1')?.litByWallDevice).toBe(true);

    // The switch hides with the lights, and a hidden switch is left out of the
    // save, so a value set elsewhere is never reset from here...
    act(() => result.current.setHasLeds(false));
    expect(result.current.litByWallDeviceShown).toBe(false);
    expect(result.current.buildUpdateInput('board-uuid-1')?.litByWallDevice).toBeUndefined();
    expect(result.current.buildCreateInput()?.litByWallDevice).toBeUndefined();

    // ...and comes back with them.
    act(() => result.current.setHasLeds(true));
    expect(result.current.buildUpdateInput('board-uuid-1')?.litByWallDevice).toBe(true);
  });

  it('defaults the wall device flag off', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1' }),
    );
    expect(result.current.buildUpdateInput('board-uuid-1')?.litByWallDevice).toBe(false);
    act(() => result.current.setLitByWallDevice(true));
    expect(result.current.buildUpdateInput('board-uuid-1')?.litByWallDevice).toBe(true);
  });

  it('keeps a seeded hasLeds=false across re-renders', () => {
    // A fresh seed object every render, like an unmemoised prop: the meta seeds
    // run once in the useState initialisers, so a re-render can't reset the flag.
    const { result, rerender } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1', hasLeds: false }),
    );
    expect(result.current.hasLeds).toBe(false);

    rerender();

    expect(result.current.hasLeds).toBe(false);
    expect(result.current.buildCreateInput()?.hasLeds).toBe(false);
  });

  // The no-LED toggle is purely additive: it must not hide the serial or the
  // timer. Both are submitted from retained state on every save, so a hidden
  // field would be a silent submit trap — and the Rogue workout timer isn't an
  // LED device in the first place.
  it('still submits the serial and the timer when hasLeds is off', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '20,1',
        hasLeds: false,
        serialNumber: 'SN-9',
        timerName: 'Rogue-1234',
      }),
    );

    const createInput = result.current.buildCreateInput();
    expect(createInput?.hasLeds).toBe(false);
    expect(createInput?.serialNumber).toBe('SN-9');
    expect(createInput?.timerName).toBe('Rogue-1234');

    const updateInput = result.current.buildUpdateInput('board-uuid-1');
    expect(updateInput?.hasLeds).toBe(false);
    expect(updateInput?.serialNumber).toBe('SN-9');
    expect(updateInput?.timerName).toBe('Rogue-1234');
  });

  it('returns a null create input before the config is complete', () => {
    const { result } = renderHook(() => useBoardBuilder());
    expect(result.current.buildCreateInput()).toBeNull();
  });

  it('pre-fills from a seed and normalises set order in the create input', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1' }),
    );
    expect(result.current.boardName).toBe('kilter');
    expect(result.current.layoutId).toBe(1);
    expect(result.current.sizeId).toBe(10);
    expect(result.current.canCreate).toBe(true);
    // Canonical (numeric-sorted) order so a re-ticked set matches an owned board.
    expect(result.current.buildCreateInput()?.setIds).toBe('1,20');
  });

  it('toggleSet removes then re-adds a set', () => {
    const { result } = renderHook(() => useBoardBuilder());
    act(() => result.current.selectBoard('kilter'));
    act(() => result.current.selectLayout(1));
    const first = result.current.setIds[0];
    expect(first).toBeDefined();

    act(() => result.current.toggleSet(first));
    expect(result.current.setIds).not.toContain(first);

    act(() => result.current.toggleSet(first));
    expect(result.current.setIds).toContain(first);
  });

  it('maps captured coords into the create input', () => {
    const { result } = renderHook(() => useBoardBuilder());
    act(() => result.current.selectBoard('kilter'));
    act(() => result.current.selectLayout(1));
    act(() => result.current.setCoords({ latitude: 1.5, longitude: -2.5 }));

    const input = result.current.buildCreateInput();
    expect(input?.latitude).toBe(1.5);
    expect(input?.longitude).toBe(-2.5);
  });

  it('applies the name precedence: typed name → fallbackName → cleaned layout name', () => {
    const { result } = renderHook(() => useBoardBuilder());
    act(() => result.current.selectBoard('kilter'));
    act(() => result.current.selectLayout(1));

    // Blank name + a fallback (e.g. the auto-generated name) → fallback.
    expect(result.current.buildCreateInput("Marco's Kilter")?.name).toBe("Marco's Kilter");
    // Blank name + no fallback → cleaned layout name ("Kilter Board Original" → "Original").
    expect(result.current.buildCreateInput()?.name).toBe('Original');

    // A typed name wins over the fallback.
    act(() => result.current.setName('Garage'));
    expect(result.current.buildCreateInput("Marco's Kilter")?.name).toBe('Garage');
  });

  it('pre-fills the More-options meta from a full (edit) seed', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '20,1',
        name: 'Garage Wall',
        isPublic: false,
        isUnlisted: true,
        isOwned: false,
        isAngleAdjustable: false,
        locationName: 'Garage',
        serialNumber: 'SN-9',
        latitude: 1.5,
        longitude: -2.5,
      }),
    );
    expect(result.current.name).toBe('Garage Wall');
    expect(result.current.isPublic).toBe(false);
    expect(result.current.isUnlisted).toBe(true);
    expect(result.current.isOwned).toBe(false);
    expect(result.current.isAngleAdjustable).toBe(false);
    expect(result.current.locationName).toBe('Garage');
    expect(result.current.serialNumber).toBe('SN-9');
    expect(result.current.coords).toEqual({ latitude: 1.5, longitude: -2.5 });
  });

  it('builds an update input carrying the uuid, meta, and normalised config', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '20,1',
        name: 'Garage',
        isPublic: false,
      }),
    );
    const input = result.current.buildUpdateInput('board-uuid-1');
    expect(input?.boardUuid).toBe('board-uuid-1');
    expect(input?.name).toBe('Garage');
    expect(input?.isPublic).toBe(false);
    // Config is sent (not locked) and numerically normalised.
    expect(input?.layoutId).toBe(1);
    expect(input?.sizeId).toBe(10);
    expect(input?.setIds).toBe('1,20');
  });

  it('omits the config from the update input when locked (board has ticks)', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1' }),
    );
    const input = result.current.buildUpdateInput('board-uuid-1', { lockedConfig: true });
    expect(input?.boardUuid).toBe('board-uuid-1');
    // Editable meta still present...
    expect(input?.name).toBeDefined();
    // ...but the config keys are omitted so the server's tick guard isn't tripped.
    expect(input?.layoutId).toBeUndefined();
    expect(input?.sizeId).toBeUndefined();
    expect(input?.setIds).toBeUndefined();
  });

  it('returns a null update input before the config is complete', () => {
    const { result } = renderHook(() => useBoardBuilder());
    expect(result.current.buildUpdateInput('board-uuid-1')).toBeNull();
  });

  // Without this the form resent the board's own config on every save, the server
  // read that as a config change and ran its duplicate guard — so an owner of two
  // same-config boards could not even rename one of them.
  it('omits the config from the update input when it matches the board on file', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1' }),
    );
    const input = result.current.buildUpdateInput('board-uuid-1', {
      currentConfig: { layoutId: 1, sizeId: 10, setIds: '20,1' },
    });
    expect(input?.name).toBeDefined();
    expect(input?.layoutId).toBeUndefined();
    expect(input?.sizeId).toBeUndefined();
    expect(input?.setIds).toBeUndefined();
  });

  it('treats a reordered stored setIds as unchanged', () => {
    // Stored order is whatever the board was created with, so the comparison has
    // to normalise both sides or every save of an old board looks like a change.
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1' }),
    );
    const input = result.current.buildUpdateInput('board-uuid-1', {
      currentConfig: { layoutId: 1, sizeId: 10, setIds: '1,20' },
    });
    expect(input?.setIds).toBeUndefined();
  });

  it('includes the config when it differs from the board on file', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1' }),
    );
    const input = result.current.buildUpdateInput('board-uuid-1', {
      currentConfig: { layoutId: 1, sizeId: 11, setIds: '20,1' },
    });
    expect(input?.layoutId).toBe(1);
    expect(input?.sizeId).toBe(10);
    expect(input?.setIds).toBe('1,20');
  });

  it('includes the config when no current config is supplied', () => {
    const { result } = renderHook(() =>
      useBoardBuilder({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '20,1' }),
    );
    const input = result.current.buildUpdateInput('board-uuid-1');
    expect(input?.layoutId).toBe(1);
    expect(input?.sizeId).toBe(10);
    expect(input?.setIds).toBe('1,20');
  });
});

// The one unsaved box the In range slot heard: its serial fills the field, is
// said out loud while it stands, and belongs to its own board type.
describe('useBoardBuilder with a heard serial', () => {
  function renderHeard() {
    return renderHook(() => useBoardBuilder(null, { initialBoardName: 'kilter', initialSerialNumber: '751737' }));
  }

  it('opens with the serial filled in and said out loud', () => {
    const { result } = renderHeard();
    expect(result.current.serialNumber).toBe('751737');
    expect(result.current.heardSerial).toBe('751737');
  });

  it('clears it when the board type moves off the one it was heard as', () => {
    const { result } = renderHeard();
    act(() => result.current.selectBoard('tension'));
    expect(result.current.serialNumber).toBe('');
    expect(result.current.heardSerial).toBeNull();
    // Coming back does not bring it back: the climber moved off that box.
    act(() => result.current.selectBoard('kilter'));
    expect(result.current.serialNumber).toBe('');
  });

  it('keeps it on a tap of the same board type', () => {
    const { result } = renderHeard();
    act(() => result.current.selectBoard('kilter'));
    expect(result.current.serialNumber).toBe('751737');
  });

  it('keeps a serial the climber typed over it, on any board type', () => {
    const { result } = renderHeard();
    act(() => result.current.setSerialNumber('999999'));
    expect(result.current.heardSerial).toBeNull();
    act(() => result.current.selectBoard('tension'));
    expect(result.current.serialNumber).toBe('999999');
  });

  it('says nothing without one, and a seed (an edit) never takes it', () => {
    const { result: plain } = renderHook(() => useBoardBuilder(null, { initialBoardName: 'kilter' }));
    expect(plain.current.heardSerial).toBeNull();
    const { result: edit } = renderHook(() =>
      useBoardBuilder(
        { boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1', serialNumber: 'OWN' },
        { initialSerialNumber: '751737' },
      ),
    );
    expect(edit.current.serialNumber).toBe('OWN');
    expect(edit.current.heardSerial).toBeNull();
  });
});
