import { useHeaderActions, type HeaderTrailingAction } from '../../hooks/use-header-actions';

/**
 * The header's trailing action, mounted only while it applies. The hook writes
 * what it is given and never clears a slot, so a screen whose action goes away
 * (Schedule once the comp is scheduled) unmounts this and the slot clears.
 */
export function CompHeaderAction(action: HeaderTrailingAction) {
  useHeaderActions({ trailing: action, clearOnUnmount: true });
  return null;
}
