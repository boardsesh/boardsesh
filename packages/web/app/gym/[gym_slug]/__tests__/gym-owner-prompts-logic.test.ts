import { describe, it, expect } from 'vite-plus/test';
import { ownerPromptHref, ownerPromptsToShow, OWNER_PROMPT_TAB } from '../gym-owner-prompts-logic';

const FULLY_SET_UP = {
  canEdit: true,
  hasBoards: true,
  hasHours: true,
  hasDescription: true,
  hasKiosk: true,
  hasBranding: true,
};

const NOTHING_SET_UP = {
  canEdit: true,
  hasBoards: false,
  hasHours: false,
  hasDescription: false,
  hasKiosk: false,
  hasBranding: false,
};

describe('ownerPromptsToShow', () => {
  it('shows nothing to a non-editor, regardless of content', () => {
    expect(ownerPromptsToShow({ ...NOTHING_SET_UP, canEdit: false })).toEqual([]);
    expect(ownerPromptsToShow({ ...FULLY_SET_UP, canEdit: false })).toEqual([]);
  });

  it('shows every prompt, in order, to an editor whose gym has nothing filled in', () => {
    expect(ownerPromptsToShow(NOTHING_SET_UP)).toEqual(['boards', 'hours', 'description', 'kiosk', 'branding']);
  });

  it('leaves an editor whose gym is fully set up only the share prompt, which has no done state', () => {
    expect(ownerPromptsToShow(FULLY_SET_UP)).toEqual(['share']);
  });

  it('holds the share prompt back until there are boards to find', () => {
    expect(ownerPromptsToShow({ ...FULLY_SET_UP, hasBoards: false })).toEqual(['boards']);
  });

  it('shows the prompts for the missing pieces, then share', () => {
    expect(ownerPromptsToShow({ ...FULLY_SET_UP, hasKiosk: false })).toEqual(['kiosk', 'share']);
    expect(ownerPromptsToShow({ ...FULLY_SET_UP, hasHours: false })).toEqual(['hours', 'share']);
    expect(ownerPromptsToShow({ ...FULLY_SET_UP, hasBoards: false, hasBranding: false })).toEqual([
      'boards',
      'branding',
    ]);
    expect(ownerPromptsToShow({ ...FULLY_SET_UP, hasHours: false, hasDescription: false })).toEqual([
      'hours',
      'description',
      'share',
    ]);
  });
});

describe('ownerPromptHref', () => {
  it('sends the share prompt to the QR poster and the rest into Manage gym', () => {
    expect(ownerPromptHref('crux', 'share')).toBe('/gym/crux/poster');
    expect(ownerPromptHref('crux', 'hours')).toBe('/gym/crux/manage?tab=profile');
  });
});

describe('OWNER_PROMPT_TAB', () => {
  it('sends the hours and description prompts to the profile tab that edits them', () => {
    expect(OWNER_PROMPT_TAB.hours).toBe('profile');
    expect(OWNER_PROMPT_TAB.description).toBe('profile');
  });

  it('leaves the existing prompts on their own tabs', () => {
    expect(OWNER_PROMPT_TAB.boards).toBe('boards');
    expect(OWNER_PROMPT_TAB.kiosk).toBe('kiosks');
    expect(OWNER_PROMPT_TAB.branding).toBe('branding');
  });
});
