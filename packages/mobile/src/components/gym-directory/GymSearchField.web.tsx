import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { placeSuggestionLabel } from '@boardsesh/gym-filters';
import { usePlaceSuggestions } from '../../lib/use-place-suggestions';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import type { GymSearchFieldProps } from './GymSearchField.types';
import { GYM_SUGGESTION_LIMIT, PLACE_SUGGESTION_LIMIT, type GymSuggestion } from './use-gym-name-suggestions';

/** No towns to hand over: one array, so `onSuggestionsChange` only fires on a change. */
const NO_PLACES: readonly PlaceSuggestion[] = [];
const NO_GYMS: readonly GymSuggestion[] = [];

/** One row of the listbox: a matching gym (listed first) or a town. */
type SearchOption =
  | { kind: 'gym'; id: string; label: string; suggestion: GymSuggestion }
  | { kind: 'place'; id: string; label: string; place: PlaceSuggestion };

/**
 * Browser city search uses our gazetteer, independently of GPS permission.
 * `suggestionsPlacement="inline"` draws no listbox: the towns go to
 * `onSuggestionsChange` for the screen to list as rows, and stay open when
 * focus leaves the field (a click on one of those rows blurs it first).
 * The gym map also passes `gymSuggestions`, listed above the towns; then
 * Enter takes the first row shown.
 */
export function GymSearchField({
  text,
  hasSelectedPlace,
  placeholder,
  onChangeText,
  onSubmit,
  onSelectPlace,
  gymSuggestions = NO_GYMS,
  onSelectGym,
  onClear,
  suggestionsPlacement = 'overlay',
  onSuggestionsChange,
}: GymSearchFieldProps) {
  const { t } = useTranslation('boards');
  const { systemColors, brandColors } = useTheme();
  const listId = useId();
  const statusId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const { canSearch, lookup: currentLookup, suggestions } = usePlaceSuggestions(text, hasSelectedPlace);
  const inline = suggestionsPlacement === 'inline';
  const showSuggestions = isOpen && suggestions.length > 0;
  const options: SearchOption[] = inline
    ? []
    : [
        ...(onSelectGym ? gymSuggestions.slice(0, GYM_SUGGESTION_LIMIT) : NO_GYMS).map((suggestion): SearchOption => {
          const { gym, detail } = suggestion;
          return {
            kind: 'gym',
            id: `gym-${gym.uuid}`,
            label: detail ? `${gym.name} · ${detail}` : gym.name,
            suggestion,
          };
        }),
        ...suggestions.slice(0, PLACE_SUGGESTION_LIMIT).map((place): SearchOption => ({
          kind: 'place',
          id: String(place.id),
          label: placeSuggestionLabel(place),
          place,
        })),
      ];
  // Inline towns are the screen's rows: no listbox here to move through.
  const showListbox = isOpen && options.length > 0;
  const activeOption = showListbox ? options[activeIndex] : undefined;
  const inlineSuggestions = inline && showSuggestions ? suggestions : NO_PLACES;
  useEffect(() => {
    if (inline) {
      onSuggestionsChange?.(inlineSuggestions);
    }
  }, [inline, inlineSuggestions, onSuggestionsChange]);
  const fieldLabel = placeholder ?? t('mobile.gyms.searchPlaceholder');

  const chooseOption = (option: SearchOption) => {
    setIsOpen(false);
    setActiveIndex(-1);
    if (option.kind === 'gym') {
      onSelectGym?.(option.suggestion.gym);
    } else {
      onSelectPlace(option.place);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setIsOpen(false);
      setActiveIndex(-1);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length > 0) {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((previous) =>
        event.key === 'ArrowDown' ? (previous + 1) % options.length : (previous <= 0 ? options.length : previous) - 1,
      );
    }
  };

  const foreground = systemColors.label as string;
  const secondary = systemColors.secondaryLabel as string;
  const surface = systemColors.background as string;
  const separator = systemColors.separator as string;
  const accent = brandColors.primary as string;
  const buttonStyle: CSSProperties = {
    background: surface,
    border: `1px solid ${separator}`,
    borderRadius: borderRadius.lg,
    color: foreground,
    cursor: 'pointer',
    font: 'inherit',
    minHeight: 44,
    padding: `${spacing[2]}px ${spacing[3]}px`,
  };
  const resolveStatus = () => {
    if (canSearch && !currentLookup) {
      return t('mobile.gyms.placesLoading');
    }
    if (currentLookup?.status === 'error') {
      return t('mobile.gyms.placesError');
    }
    if (currentLookup && suggestions.length === 0) {
      return t('mobile.gyms.placesEmpty');
    }
    return t('mobile.gyms.placesHint');
  };
  const status = resolveStatus();

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        // The Enter rule (gym map only): with nothing highlighted, the first row shown.
        const chosen = activeOption ?? (onSelectGym && showListbox ? options[0] : undefined);
        if (chosen) {
          chooseOption(chosen);
        } else {
          setIsOpen(false);
          onSubmit();
        }
      }}
      onBlur={(event) => {
        if (!inline && !event.currentTarget.contains(event.relatedTarget)) {
          setIsOpen(false);
        }
      }}
      style={{ width: '100%' }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: spacing[2] }}>
        <input
          ref={inputRef}
          type="search"
          role={inline ? undefined : 'combobox'}
          value={text}
          aria-label={fieldLabel}
          placeholder={fieldLabel}
          aria-autocomplete={inline ? undefined : 'list'}
          aria-expanded={inline ? undefined : showListbox}
          aria-controls={showListbox ? listId : undefined}
          aria-activedescendant={activeOption ? `${listId}-${activeOption.id}` : undefined}
          aria-describedby={statusId}
          autoComplete="off"
          enterKeyHint="search"
          onFocus={() => setIsOpen(true)}
          onChange={(event) => {
            setActiveIndex(-1);
            setIsOpen(true);
            onChangeText(event.currentTarget.value);
          }}
          onKeyDown={handleKeyDown}
          style={{ ...buttonStyle, flex: '1 1 180px', minWidth: 0, cursor: 'text' }}
        />
        {text.length > 0 || hasSelectedPlace ? (
          <button
            type="button"
            style={buttonStyle}
            onClick={() => {
              setIsOpen(false);
              setActiveIndex(-1);
              onClear();
              inputRef.current?.focus();
            }}
          >
            {t('mobile.gyms.clearSearch')}
          </button>
        ) : null}
        <button
          type="button"
          style={buttonStyle}
          onClick={() => {
            setIsOpen(false);
            setActiveIndex(-1);
            onSubmit();
          }}
        >
          {t('mobile.gyms.searchSubmit')}
        </button>
      </div>
      {showListbox ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('mobile.gyms.placesLabel')}
          style={{
            listStyle: 'none',
            margin: `${spacing[1]}px 0`,
            padding: 0,
            maxHeight: 240,
            overflowY: 'auto',
          }}
        >
          {options.map((option, index) => (
            <li key={option.id} role="presentation">
              <button
                id={`${listId}-${option.id}`}
                type="button"
                role="option"
                aria-selected={activeIndex === index}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => chooseOption(option)}
                style={{
                  ...buttonStyle,
                  width: '100%',
                  textAlign: 'left',
                  borderColor: activeIndex === index ? accent : separator,
                }}
              >
                {option.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div id={statusId} role="status" aria-live="polite" style={{ color: secondary, marginTop: spacing[1] }}>
        {status}
      </div>
      <a href="https://www.geonames.org/" target="_blank" rel="noreferrer" style={{ color: accent }}>
        {t('mobile.gyms.placesAttribution')}
      </a>
    </form>
  );
}
