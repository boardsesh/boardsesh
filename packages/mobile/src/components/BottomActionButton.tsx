// A bottom action bar's button inside a sheet. Off iOS it is the plain Button;
// on iOS (BottomActionButton.ios.tsx) RN owns the touch so a focused text field
// in the same sheet never steals the tap.
export { Button as BottomActionButton } from './Button';
