/**
 * What the phone allows, read ahead so that nobody has to wait for it when a task ends: at the start and each time the
 * app comes or goes. The phone's own question and its settings both take the app out of front, so an answer there is
 * read too.
 */
export function followNoticePermission(
  read: () => Promise<boolean>,
  onAppChange: (listener: () => void) => () => void,
) {
  let isAllowed = false;
  let latest = 0;
  const look = () => {
    latest += 1;
    const thisLook = latest;
    void read().then((answer) => {
      if (thisLook === latest) {
        isAllowed = answer;
      }
    });
  };
  look();
  return { isAllowed: () => isAllowed, stop: onAppChange(look) };
}
