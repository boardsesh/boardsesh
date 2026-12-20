import { LogbookImportOfferGate } from '../logbook-import/LogbookImportOfferGate';
import { LogbookImportFlagSync } from '../../lib/logbook-import/logbook-import-flag';
import { MoonBoardImportInviteGate } from './MoonBoardImportInviteGate';

/**
 * The once-only import prompts at launch, both null renders. The MoonBoard
 * invite waits for the "bring your logbook" verdict (logbook-offer-session.ts):
 * for a MoonBoard climber the page replaces the invite, and for anyone else
 * one prompt per launch keeps the two apart. With `logbook-import-onboarding`
 * off the logbook gate mounts nothing and the invite runs as before.
 * LogbookImportFlagSync publishes the flag for import telemetry that ends
 * after its screen closed.
 */
export function ImportInviteGates() {
  return (
    <>
      <MoonBoardImportInviteGate />
      <LogbookImportOfferGate />
      <LogbookImportFlagSync />
    </>
  );
}
