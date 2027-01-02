# Changelog

User-facing changes to Boardsesh, newest first. Auto-generated from the "Release
Notes" section of merged pull requests — do not edit by hand (a CI check rejects
manual changes). See docs/operations/mobile-ota-updates.md.

## 2027-01-02

### New

- The app now opens on Home, with your board, your week and your projects up front. Prefer Climbs? Pick it in Settings › Home. ([#9747](https://github.com/boardsesh/boardsesh/pull/9747))
- Home has more colour: every shelf of climbs now has its own look ([#9757](https://github.com/boardsesh/boardsesh/pull/9757))
  Back to your projects is a shelf you can swipe, with your tries and the last day you were on it
  Trending, New, Climb later and New Verified climbs show up to ten climbs each
- Your board now sits at the top of Home. Tap it to change boards, and get to your week and your projects with less scrolling. ([#9750](https://github.com/boardsesh/boardsesh/pull/9750))

## 2027-01-01

### App update

A new version shipped to the App Store and Play Store.

### New

- Browse recent climbs on public profiles and sign in for older logs. ([#9685](https://github.com/boardsesh/boardsesh/pull/9685))
  When public sharing launches, everyone can see your name on published beta for public climbs, including earlier videos from private accounts. Your log and notes keep their own audience.
- Posting several videos? See which board and audience each one gets ([#9738](https://github.com/boardsesh/boardsesh/pull/9738))
  Leave one video out when you pick a board or who can watch
- Find likely sends, replay finishes and trim your beta videos on Android. ([#9569](https://github.com/boardsesh/boardsesh/pull/9569))
  Left the camera running? Find breaks between tries and choose where to split.
- No saved board? Pick the wall size when you post a video ([#9722](https://github.com/boardsesh/boardsesh/pull/9722))
  Videos show the size of the wall they were filmed on
- The Boardsesh icon now matches your phone's theme on Android 13 and newer ([#9725](https://github.com/boardsesh/boardsesh/pull/9725))

### Fixed

- Trending no longer disappears for your whole board when one of its lists has to wait. ([#9734](https://github.com/boardsesh/boardsesh/pull/9734))
- Tap a climber’s name to follow them from their profile again. ([#9732](https://github.com/boardsesh/boardsesh/pull/9732))
- You can retry disconnecting video storage if your phone couldn’t save the change. ([#9717](https://github.com/boardsesh/boardsesh/pull/9717))
- Fewer freezes when browsing climbs on Android 17. ([#9677](https://github.com/boardsesh/boardsesh/pull/9677))
- Session opens at the top on Android, with your board in view ([#9046](https://github.com/boardsesh/boardsesh/pull/9046))
  Add a workout block and the list scrolls to show it
- Find sends you still want to post on Home, even after restarting Boardsesh. ([#9718](https://github.com/boardsesh/boardsesh/pull/9718))
- Filmed two climbs close together? Pick a different climb for just one video in the group. ([#9719](https://github.com/boardsesh/boardsesh/pull/9719))
- Stop a send check as soon as you start it. ([#9720](https://github.com/boardsesh/boardsesh/pull/9720))
  After downloading an iCloud video, tap Check more to try it again.
- On Android, the Start button on the Session tab is now bright violet and easier to spot ([#9727](https://github.com/boardsesh/boardsesh/pull/9727))
- Find climbs from the day you filmed an older video before your recent climbs. ([#9716](https://github.com/boardsesh/boardsesh/pull/9716))
- Swipe to the next video while your iCloud download keeps going. ([#9715](https://github.com/boardsesh/boardsesh/pull/9715))
- See upload progress and failures for the climb you’re looking at. ([#9714](https://github.com/boardsesh/boardsesh/pull/9714))
- Linking a Tension account now tells you your circuits come across as playlists. ([#9582](https://github.com/boardsesh/boardsesh/pull/9582))
  "Change board" has one name everywhere, and sessions are clearly optional.
- Gym pages and QR posters now tell new climbers how to get back after installing. ([#9581](https://github.com/boardsesh/boardsesh/pull/9581))

## 2026-12-31

### App update

A new version shipped to the App Store and Play Store.

### New

- When you sign up with a password, confirm your email to protect your logbook. Sign in with Apple or Google as usual. ([#9724](https://github.com/boardsesh/boardsesh/pull/9724))
- Posting sends is quicker: watch the video, tap once, next ([#9679](https://github.com/boardsesh/boardsesh/pull/9679))
  Who can watch and which board are on one page before you post
  Not a send after all? Mark it as an attempt from the ⋯ menu
- See every video you just imported in one grid, and tap one to play it ([#9680](https://github.com/boardsesh/boardsesh/pull/9680))
- On Android, you can switch apps while your videos copy when Boardsesh says you can leave. ([#9597](https://github.com/boardsesh/boardsesh/pull/9597))
- Watch climb videos on boardsesh.com, no account needed ([#9454](https://github.com/boardsesh/boardsesh/pull/9454))
  A shared video link plays in any browser
- See what is new on your board, right on Home ([#9658](https://github.com/boardsesh/boardsesh/pull/9658))
- Fresh is really fresh: new climbs from the last 30 days, with 3 or more ascents or by a setter you follow ([#9651](https://github.com/boardsesh/boardsesh/pull/9651))

### Improved

- Clearer Home wording in Spanish, French and Chinese ([#9659](https://github.com/boardsesh/boardsesh/pull/9659))

### Fixed

- Posting a video of an older send picks the board you logged it on, if that log has one. ([#9678](https://github.com/boardsesh/boardsesh/pull/9678))
- Changing the angle in Climbs now updates your session too, so reconnecting keeps the angle you picked. ([#9669](https://github.com/boardsesh/boardsesh/pull/9669))
- The first climb stays below the filter chips when you open Climbs on iPhone. ([#9672](https://github.com/boardsesh/boardsesh/pull/9672))
- MoonBoard climbs with recorded sends no longer show Project just because that angle has no grade. ([#9671](https://github.com/boardsesh/boardsesh/pull/9671))
- Home now uses the same familiar French across your shortcuts. ([#9665](https://github.com/boardsesh/boardsesh/pull/9665))
- See the grade each climber logged in your session history. ([#9670](https://github.com/boardsesh/boardsesh/pull/9670))
- Move from a sheet to the next screen without an extra pause. ([#9667](https://github.com/boardsesh/boardsesh/pull/9667))
- Open a shared unlisted Spraywall again after restarting Boardsesh and its photo and climbs load together. ([#9676](https://github.com/boardsesh/boardsesh/pull/9676))
- Reopen an older climb link and the climb loads again. ([#9666](https://github.com/boardsesh/boardsesh/pull/9666))
- Compare Stōkt’s free wall scans with monthly and yearly subscriptions. ([#9135](https://github.com/boardsesh/boardsesh/pull/9135))
  See updated store ratings and the Woods app version in the guides.

## 2026-12-30

### App update

A new version shipped to the App Store and Play Store.

### New

- See what's on at your gym, right on Home: the lists your gym picked, who climbed today and the next comp. ([#9652](https://github.com/boardsesh/boardsesh/pull/9652))
- Home starts with your crew: the title and the crew filter are gone, and the feed always shows the climbers you follow. ([#9619](https://github.com/boardsesh/boardsesh/pull/9619))
- Your top project's tile on Home now tells you when there's new beta. ([#9653](https://github.com/boardsesh/boardsesh/pull/9653))
  Watch all its new videos and the mark goes away.
- See who in your crew is climbing right now, at the top of Home ([#9646](https://github.com/boardsesh/boardsesh/pull/9646))
  Tap a friend's ring to join their session or watch their new videos
  The board card says how many climbers are in a session on your board
- See your crew's beta videos right on their session cards in Home ([#9638](https://github.com/boardsesh/boardsesh/pull/9638))
  Tap one to play it, then swipe for the rest
  Home no longer jumps when the feed refreshes by itself
- Your top project, Climb later, climbs at your level and your videos, one tap from Home. ([#9642](https://github.com/boardsesh/boardsesh/pull/9642))
- Home shows the videos you're importing. Carry on where you left off, then post your sends. ([#9635](https://github.com/boardsesh/boardsesh/pull/9635))
- See new beta for your projects right on Home. ([#9628](https://github.com/boardsesh/boardsesh/pull/9628))
  When someone posts a video of a climb you haven't sent yet, watch it in one tap.
- Beta videos on Home are bigger, with the grade, climber and likes under each one. ([#9621](https://github.com/boardsesh/boardsesh/pull/9621))
- Home now starts with the board you're on and one Climb button. ([#9623](https://github.com/boardsesh/boardsesh/pull/9623))
- Import a whole session: videos that match your logbook file themselves. ([#9607](https://github.com/boardsesh/boardsesh/pull/9607))
  Answer one question at a time for the rest, with Undo.
- Lost access to an unverified email? Change it on the website and keep your logbook. ([#9601](https://github.com/boardsesh/boardsesh/pull/9601))

### Fixed

- Boards stay put in Select Board while your phone scans, so you tap the one you meant ([#9600](https://github.com/boardsesh/boardsesh/pull/9600))
- Unsent, Sent and your other personal filters no longer show every climb when your sign-in has expired ([#9549](https://github.com/boardsesh/boardsesh/pull/9549))
  Climb later, Liked Climbs and your picks no longer look empty when your sign-in has expired

## 2026-12-29

### App update

A new version shipped to the App Store and Play Store.

### New

- Save your videos while the check for sends is still running ([#9595](https://github.com/boardsesh/boardsesh/pull/9595))
- When the lights are hard to see in a MoonBoard video, check suggested climbs before picking holds by hand. ([#9544](https://github.com/boardsesh/boardsesh/pull/9544))
- The video rules now say that climbers can share your video next to theirs ([#9481](https://github.com/boardsesh/boardsesh/pull/9481))
- Find breaks between tries across long videos on iPhone, then choose which clips to keep. ([#9507](https://github.com/boardsesh/boardsesh/pull/9507))
- Find tries now skips some of the wait before you climb. Tap From start to watch the full clip before you keep it. ([#9526](https://github.com/boardsesh/boardsesh/pull/9526))
- Find a climb from your video without tapping four corners. Check the rings or drag a corner if the board looks off. ([#9523](https://github.com/boardsesh/boardsesh/pull/9523))

### Fixed

- Tap a climb in a wall's history on Android to open it. ([#9599](https://github.com/boardsesh/boardsesh/pull/9599))
- The Spraywall hold editor's menu works on Android again: keep all maybes, hide them, preview or start over ([#9548](https://github.com/boardsesh/boardsesh/pull/9548))
  Cancel works again on Android while you trace or join holds
- 17 missing MoonBoard Masters 2017 and 2019 benchmarks at 25° now show up, and repeat counts on 31 more benchmarks catch up ([#9561](https://github.com/boardsesh/boardsesh/pull/9561))
- Buttons are easier to hit on Android: the mini player, climb rows, top bars, stars, grades and tries all have bigger tap areas. ([#9550](https://github.com/boardsesh/boardsesh/pull/9550))
- Interrupted board downloads can pick up where they left off. ([#9552](https://github.com/boardsesh/boardsesh/pull/9552))
  Favorites and sends are more reliable while boards update.
  Automatic board downloads wait for Wi-Fi on mobile data.
- Lists that fail to load no longer claim you have 0 climbs ([#9553](https://github.com/boardsesh/boardsesh/pull/9553))
- Left the camera running? Your iPhone can replay a quick finish so you can choose Send or Attempt. ([#9508](https://github.com/boardsesh/boardsesh/pull/9508))
- Find your climb when reflections add extra rings to a video scan. ([#9539](https://github.com/boardsesh/boardsesh/pull/9539))
- Denied Bluetooth on Android? Boards now tells you what's missing and takes you to Settings when that's the only way back ([#9511](https://github.com/boardsesh/boardsesh/pull/9511))
- Your session summary opens with your sends, flashes and attempts ([#9512](https://github.com/boardsesh/boardsesh/pull/9512))
  Play last now tells you the climb was added to the end of your queue
- If you change a saved send or its trim while preparing a Reel, Boardsesh asks you to reopen the video before sharing. You can still skip ahead to the next send. ([#9498](https://github.com/boardsesh/boardsesh/pull/9498))

## 2026-12-28

### App update

A new version shipped to the App Store and Play Store.

### New

- Forgot the name of the climb in an old video? Tap the search button, mark the holds that are lit, and find it. ([#9489](https://github.com/boardsesh/boardsesh/pull/9489))
- Scan your gym's poster to see the lists its team picked for newcomers ([#9488](https://github.com/boardsesh/boardsesh/pull/9488))
  Already have the app? Open the gym in it from the gym's web page
- On iPhone, tap Open on a gym's page in Safari and the gym opens in the app. ([#9491](https://github.com/boardsesh/boardsesh/pull/9491))
- Find your gym's page from more places: Your gyms, Home, Climbs and the wall panel ([#9492](https://github.com/boardsesh/boardsesh/pull/9492))
  Your gyms now lists the gyms you follow under the ones you run
- Run a gym? Share it, print its QR poster and learn how to get climbers there from your gym's page ([#9487](https://github.com/boardsesh/boardsesh/pull/9487))
  Your first gym pick now offers to share the gym or print its poster
  Approved gym claims, the claim email and the website's owner checklist point you to your QR poster
- Start Find the sends and lock your iPhone: on iOS 26 it keeps checking your videos ([#9463](https://github.com/boardsesh/boardsesh/pull/9463))
  Get a notification when your videos are checked
- Find more two-hand finishes when you film from further back on iPhone. You still choose which tries were sends. ([#9480](https://github.com/boardsesh/boardsesh/pull/9480))
- Find tries can spot breaks between climbs even when you rest in front of the board. ([#9476](https://github.com/boardsesh/boardsesh/pull/9476))
- Post a beta video on Android 14 or later and leave the app: it keeps uploading, with progress in your notifications ([#9455](https://github.com/boardsesh/boardsesh/pull/9455))
- Compare your try with any climber's video from your photos ([#9457](https://github.com/boardsesh/boardsesh/pull/9457))
- Post a beta video and lock your phone: on iOS 26 it keeps going, with progress on your Lock Screen ([#9453](https://github.com/boardsesh/boardsesh/pull/9453))
  Get a notification when your video is on the climb
- Share any comparison as a video, also with another climber in it ([#9458](https://github.com/boardsesh/boardsesh/pull/9458))
- Open a climb video straight from a shared link ([#9452](https://github.com/boardsesh/boardsesh/pull/9452))
  Watch shared climb videos in the browser app after signing in
- Review your sends for Instagram right after saving videos. Skip any take and check uncertain finishes before sharing. ([#9448](https://github.com/boardsesh/boardsesh/pull/9448))

### Fixed

- If a video check stops, you’ll still see which finish to watch before sharing a logged send. ([#9494](https://github.com/boardsesh/boardsesh/pull/9494))
- When several videos match one send, check the finish before posting the suggested take. ([#9515](https://github.com/boardsesh/boardsesh/pull/9515))
- The header on Android stays the same colour as the page when you scroll ([#9516](https://github.com/boardsesh/boardsesh/pull/9516))
- Left your iPhone recording after a climb? You can now trim away more empty footage while keeping the start. ([#9490](https://github.com/boardsesh/boardsesh/pull/9490))
- On iPhone, short sit-start videos can replay your last reach instead of the setup. ([#9495](https://github.com/boardsesh/boardsesh/pull/9495))
- On iPhone, sit-start videos can replay your last move even if you raised a hand while walking in. ([#9497](https://github.com/boardsesh/boardsesh/pull/9497))
- On iPhone, you can still replay the finish when the camera briefly picks up a second person during a steady reach. You choose the result. ([#9499](https://github.com/boardsesh/boardsesh/pull/9499))
- Review a replacement take or changed clip before posting your sends together. ([#9513](https://github.com/boardsesh/boardsesh/pull/9513))
- Find tries on iPhone can spot a short first try and show both breaks when you rest in view, then walk away between climbs. ([#9496](https://github.com/boardsesh/boardsesh/pull/9496))
- Climb names, grades and buttons stay readable at the largest text sizes ([#9514](https://github.com/boardsesh/boardsesh/pull/9514))
  Flash and Attempt no longer get cut off when your phone uses big text
- Red buttons like Sign out and Stop are easier to read on Android ([#9518](https://github.com/boardsesh/boardsesh/pull/9518))
  Sign out has the same name everywhere
  The rest timer's Sound setting now describes how it works on Android phones
- Find tries can split more videos from Photos, including verified slow-motion clips. Check each try at normal speed before keeping it. ([#9522](https://github.com/boardsesh/boardsesh/pull/9522))
- Saving your last try as an attempt won't mark an earlier video as your send. ([#9484](https://github.com/boardsesh/boardsesh/pull/9484))
- Picked several sends of one climb? Leave out the newest to review the next take. ([#9482](https://github.com/boardsesh/boardsesh/pull/9482))
- Scan a slow-motion climb at normal speed on iPhone. Your Photos trims and muted audio stay in place when you share it. ([#9478](https://github.com/boardsesh/boardsesh/pull/9478))
- If your iPhone pauses a scan, check the interrupted send before sharing. ([#9470](https://github.com/boardsesh/boardsesh/pull/9470))
- When two takes match one log, spot an earlier likely send and label it in one tap. ([#9471](https://github.com/boardsesh/boardsesh/pull/9471))
- When you label or skip a video, jump straight to the next detected finish, even if you watched it earlier. ([#9473](https://github.com/boardsesh/boardsesh/pull/9473))
- If your Reel finishes while you’re away, Instagram waits until you return to Boardsesh. ([#9477](https://github.com/boardsesh/boardsesh/pull/9477))
- The browser app opens again when you're signed in ([#9461](https://github.com/boardsesh/boardsesh/pull/9461))
- Your iPhone can suggest trimming the walk back after a sit start, even if you took the holds before sitting down. ([#9464](https://github.com/boardsesh/boardsesh/pull/9464))
- Before sharing a long climb to Instagram, see how much of the start or finish your Reel leaves out. ([#9456](https://github.com/boardsesh/boardsesh/pull/9456))

## 2026-12-27

### App update

A new version shipped to the App Store and Play Store.

### New

- Select several sends in Your videos and share them to Instagram one at a time. Preview each Reel, skip a clip, or stop whenever you like. ([#9432](https://github.com/boardsesh/boardsesh/pull/9432))
- See every video from a session in one place, right from its recap. ([#9431](https://github.com/boardsesh/boardsesh/pull/9431))
- Tap Post and get back to climbing. Keep Boardsesh open until Your videos says it's posting. Then it goes up by itself. ([#9417](https://github.com/boardsesh/boardsesh/pull/9417))
  See how your posts are doing in Your videos, and fix one that got stuck.
- See which climbs' videos take up space, biggest first. ([#9419](https://github.com/boardsesh/boardsesh/pull/9419))
  Tap a climb in Settings › Videos › Storage to go through its videos.
  Video settings now fit on one short page.
- Share a side-by-side or ghost video of two of your own tries from your iPhone ([#9402](https://github.com/boardsesh/boardsesh/pull/9402))
- Share a comparison of two of your own tries as one video, on Android ([#9403](https://github.com/boardsesh/boardsesh/pull/9403))
- Get all your iCloud videos in one go. Tap Get all over your list instead of opening each video. ([#9397](https://github.com/boardsesh/boardsesh/pull/9397))
  Downloads keep going when you swipe to another video.
- Compare a saved video with another try or with beta, right from the player. ([#9376](https://github.com/boardsesh/boardsesh/pull/9376))
  Wrong climb or log? Fix it from the ⋯ of the video.
  Keep a copy, free up space or export the original without leaving your video.
  Remove a video and see first whether it stays in your photos.
- Sorting new videos now looks and works like watching beta. ([#9357](https://github.com/boardsesh/boardsesh/pull/9357))
  Swipe up for the next video, tap Attempt or Send right under it, and use slow motion, frame steps and loop to check the finish.
- Tick your sends and post them all at once. You only stop at a video that needs a crop, a trim or a log. ([#9401](https://github.com/boardsesh/boardsesh/pull/9401))
- Trim and crop your videos with your fingers: one filmstrip, no more rows of buttons ([#9408](https://github.com/boardsesh/boardsesh/pull/9408))
  Drag to move the crop, pinch to zoom, double-tap to see it all
- See what importing your videos gives you before you start ([#9391](https://github.com/boardsesh/boardsesh/pull/9391))
  Your imported videos land in the list once, already matched to your climbs
  When you can't save yet, the list tells you what's missing
- Videos you post look sharper in the hard moves, and 60 fps videos stay smooth on mobile data too ([#9382](https://github.com/boardsesh/boardsesh/pull/9382))
- Videos you post over Wi-Fi keep more detail ([#9387](https://github.com/boardsesh/boardsesh/pull/9387))
- All your climbing videos in one tidy list: tap to play, hold to select ([#9394](https://github.com/boardsesh/boardsesh/pull/9394))
  Find every video you saved from your Profile, and filter by sends, attempts, posted or angle
- On iPhone, a steady match on a short climb can now bring your video up for review. You still choose Send or Attempt. ([#9375](https://github.com/boardsesh/boardsesh/pull/9375))
- Come back to a session to choose saved sends for Boardsesh. Review the clips together and share individual sends to Instagram if you like. ([#9371](https://github.com/boardsesh/boardsesh/pull/9371))
- Check out the climb in a video, close it, and you're back in the video where you left it ([#9356](https://github.com/boardsesh/boardsesh/pull/9356))
- Post a video in one screen: trim it, crop it, pick the log, done. ([#9370](https://github.com/boardsesh/boardsesh/pull/9370))
  Got a few sends to share? Check them one by one, then post them together.
  Share any of your videos to Instagram with the board on it, posted here or not.
  Trim and crop your saved videos right from the player, and mark them as a send or an attempt.
- Tap any of your videos and it plays, private attempts too. ([#9351](https://github.com/boardsesh/boardsesh/pull/9351))
  In your logbook, swipe up to go from log to log. On a climb, swipe through all your tries on it.
  Tap Edit to change the trim, and you're back in the player when you're done.
- Split a long video into separate tries on iPhone. Check the breaks, choose your clips and keep the original. ([#9346](https://github.com/boardsesh/boardsesh/pull/9346))
- Beta videos fill your screen, with floating buttons instead of a bar ([#9354](https://github.com/boardsesh/boardsesh/pull/9354))
  Tap 1× for slow motion, frame steps and the loop
  Drag sideways anywhere on a video to find the move
  Want every speed on screen? Turn it on in Settings › Videos
- Crop a video before you post it, even one you filmed sideways ([#9352](https://github.com/boardsesh/boardsesh/pull/9352))
- Pick the climb for a video the same way everywhere, with the likeliest ones on top ([#9349](https://github.com/boardsesh/boardsesh/pull/9349))
  Log a send straight from its video in My attempts
- On iPhone, trim the wait before you walk in, even when your landing is off camera. ([#9345](https://github.com/boardsesh/boardsesh/pull/9345))
- Find more quick two-hand finishes in Possible send when reviewing videos on iPhone. ([#9338](https://github.com/boardsesh/boardsesh/pull/9338))
- Compare two tries on the same climb, side by side or one over the other ([#9341](https://github.com/boardsesh/boardsesh/pull/9341))
  Videos you import stay in your Photos, so they don't take up space twice
  Keep your private climbing videos in iCloud Drive, or in a folder you pick on Android
  Import videos no longer covers your logs when you scroll the Logbook

### Improved

- Video screens now say Sort, Post and Your videos everywhere. ([#9433](https://github.com/boardsesh/boardsesh/pull/9433))
- Your profile photo is there as soon as the app opens ([#9116](https://github.com/boardsesh/boardsesh/pull/9116))

### Fixed

- More downloaded videos can now be checked for sends. If a scan skips a video, see why beside the clip. ([#9445](https://github.com/boardsesh/boardsesh/pull/9445))
- On iPhone, see the fall when you drop out of frame and walk back to the camera. ([#9443](https://github.com/boardsesh/boardsesh/pull/9443))
- On iPhone, Watch ending can now replay a low climb even when you stand up as you let go. ([#9405](https://github.com/boardsesh/boardsesh/pull/9405))
- Your iPhone can suggest a trim after a sit start even when you land standing tall. Check the cut before saving it. You can still keep the whole video. ([#9422](https://github.com/boardsesh/boardsesh/pull/9422))
- Choose Post on Wi-Fi when sharing saved sends to keep the uploads off mobile data. ([#9404](https://github.com/boardsesh/boardsesh/pull/9404))
- When a logged send still says Check the finish, you can watch that take before posting the batch. Leave it out if you filmed an earlier try. ([#9420](https://github.com/boardsesh/boardsesh/pull/9420))
- Android lists look cleaner: the small iOS-style arrows at the end of rows are gone ([#9426](https://github.com/boardsesh/boardsesh/pull/9426))
- Get suggested trims even if you marked your sends and attempts before scanning. ([#9435](https://github.com/boardsesh/boardsesh/pull/9435))
- When a video might show a send, check the finish before saving it as a logged attempt. ([#9437](https://github.com/boardsesh/boardsesh/pull/9437))
- When two videos of the same climb have the same start time, you choose which one shows the send. ([#9441](https://github.com/boardsesh/boardsesh/pull/9441))
- Your videos stay readable at the largest text sizes, with climb names in full view. ([#9439](https://github.com/boardsesh/boardsesh/pull/9439))
- Videos without a recording time stay with the session you import them for ([#9434](https://github.com/boardsesh/boardsesh/pull/9434))
  Posting a video without a recording time asks which log it belongs to
- One card for your send, even when it's also on Instagram or TikTok ([#9396](https://github.com/boardsesh/boardsesh/pull/9396))
  Open the reel from the ⋯ menu of the video
- Comparing two tries now calls the one you filmed first "Try 1", and the video screens look more alike. ([#9425](https://github.com/boardsesh/boardsesh/pull/9425))
- Trimming a video is steadier: the small-step arrows stay put while you tap them. ([#9418](https://github.com/boardsesh/boardsesh/pull/9418))
  VoiceOver no longer reads out stray English words when you trim or crop a video.
- Tap another video in a climb's Beta and it plays straight away, without the page behind flashing up first ([#9409](https://github.com/boardsesh/boardsesh/pull/9409))
- Large text no longer crowds out the buttons at the top of a sheet. Hold the title to read it big. ([#9407](https://github.com/boardsesh/boardsesh/pull/9407))
- Videos matched to a send in your logbook stay marked as sends when you import them ([#9390](https://github.com/boardsesh/boardsesh/pull/9390))
- On iPad and an open iPhone Duo, tapping the climb on your own video takes you straight back to it ([#9406](https://github.com/boardsesh/boardsesh/pull/9406))
  Deleting an attempt and pressing Back right away no longer closes the screen under the player
- Videos you saved without signal now find their climb's name ([#9377](https://github.com/boardsesh/boardsesh/pull/9377))
- Tap a climb while watching a video and its drawer opens right over the video. Swipe it away to keep watching where you left off. ([#9399](https://github.com/boardsesh/boardsesh/pull/9399))
- Settings rows on Android are now all the same height, with your current choice on the right ([#9393](https://github.com/boardsesh/boardsesh/pull/9393))
- Deleting an attempt in the player, then leaving, no longer closes the screen under it too ([#9398](https://github.com/boardsesh/boardsesh/pull/9398))
  Videos posted on your earlier logs now show up when you swipe through your logbook
- If your iPhone can’t scan a video, you can retry it while keeping the other results. ([#9392](https://github.com/boardsesh/boardsesh/pull/9392))
- Sharing part of a long video to Instagram no longer shortens your saved video. ([#9389](https://github.com/boardsesh/boardsesh/pull/9389))
- When you post several sends, a video you change while saving a new log now waits for review. Your other sends can still go up. ([#9381](https://github.com/boardsesh/boardsesh/pull/9381))
- Select Board shows it's scanning right away on Android ([#9380](https://github.com/boardsesh/boardsesh/pull/9380))
  Scan again and Browse for now are in view without dragging the sheet up
- On Android, a climb's ⋮ menu opens right next to the button ([#9378](https://github.com/boardsesh/boardsesh/pull/9378))
- Settings icons on Android are full size and easy to read again ([#9388](https://github.com/boardsesh/boardsesh/pull/9388))
- On iPhone, Watch ending can now replay a low fall even after a sit start or a walk back to the phone. ([#9374](https://github.com/boardsesh/boardsesh/pull/9374))
- Session and Profile now match the other tabs on Android, with one background from top to bottom ([#9110](https://github.com/boardsesh/boardsesh/pull/9110))
- When a finish is unclear, choose Send or Attempt before saving. A nearby log can still suggest the climb. ([#9360](https://github.com/boardsesh/boardsesh/pull/9360))
- Fixed an Android crash after leaving Home while your crew's feed was still loading ([#9104](https://github.com/boardsesh/boardsesh/pull/9104))
  Editing a workout on the Session tab responds faster
- The Account menu no longer jumps down just after you open it ([#9115](https://github.com/boardsesh/boardsesh/pull/9115))
- On iPhone and iPad, Put on board retries sooner if your board stops responding during setup. ([#9246](https://github.com/boardsesh/boardsesh/pull/9246))
- Replace a saved video and Boardsesh asks you to review it again before posting. Your other selected sends stay ready. ([#9326](https://github.com/boardsesh/boardsesh/pull/9326))

## 2026-12-26

### App update

A new version shipped to the App Store and Play Store.

### New

- Your favorites are now Climb later, and every climb you hearted is on the list ([#9281](https://github.com/boardsesh/boardsesh/pull/9281))
- Your favorites are now Climb later: one list, one bookmark ([#9282](https://github.com/boardsesh/boardsesh/pull/9282))
  Filter climbs and build workouts from your Climb later list
  Liked Climbs now holds the climbs you gave five stars
- Find more possible sends when the last move is hard to see. You still choose the result before saving. ([#9310](https://github.com/boardsesh/boardsesh/pull/9310))
- Save a climb for later right in the climb player: the bookmark now sits where the heart was ([#9280](https://github.com/boardsesh/boardsesh/pull/9280))
  If you moved or hid the heart, the bookmark is in that spot, on or off as you left it
  Put on board is full width again
- Everything you ever hearted is now on your Climb later list ([#9284](https://github.com/boardsesh/boardsesh/pull/9284))
  Sent climbs stay on the list with a Sent mark, until you take them off
  Take every climb you've sent off Climb later in one go
- Your video now goes on a log. Pick which one when you post, or log the climb right there ([#9296](https://github.com/boardsesh/boardsesh/pull/9296))
  Whoever can see your log can watch its video. Change both in one place
  Posting several videos at once? Each one goes on its own log
  Posted it on the wrong day? Move your video to another log
- Likes and comments on your beta video and on your log are now one and the same ([#9303](https://github.com/boardsesh/boardsesh/pull/9303))
  See likes and comments on every climb in your logbook
  Reply to comments on a log, and remove ones you don't want on yours
- See which climbs in your logbook have a video, and tap the picture to watch ([#9297](https://github.com/boardsesh/boardsesh/pull/9297))
  Your saved attempts show there too, stacked with a number
- Find likely sends on your iPhone and replay the last move. ([#9294](https://github.com/boardsesh/boardsesh/pull/9294))
  Confirm which climb was lit even if you logged it late.
  Choose the sends you want to post together and share individual clips to Instagram.
- Tap a bse.sh link and the climb opens straight in the app ([#9300](https://github.com/boardsesh/boardsesh/pull/9300))
- Import a whole session of videos without waiting for all of them. Your list opens right away, and each video shows up as soon as your phone has it ready. ([#9290](https://github.com/boardsesh/boardsesh/pull/9290))
- After you save imported videos, go straight to each climb's videos, and log a send you forgot with the date and tries already filled in. Saved a video under the wrong climb? Select it in My attempts and tap Change climb. ([#9289](https://github.com/boardsesh/boardsesh/pull/9289))
- Finished a session? Import your videos right from the summary and match them to what you climbed. Older sessions have the same button on their page, and your logbook is tidier: hold a log to attach videos to it. ([#9288](https://github.com/boardsesh/boardsesh/pull/9288))
- See every video of your session at once, sorted by climb. Switch a video between attempt and send with one tap, then save them all together. ([#9286](https://github.com/boardsesh/boardsesh/pull/9286))
- Import a big batch of climbing videos and start reviewing right away. You can close the screen while the rest come in, and try again only the ones that didn't make it. ([#9285](https://github.com/boardsesh/boardsesh/pull/9285))

### Fixed

- Videos from older sessions now find their climbs ([#9340](https://github.com/boardsesh/boardsesh/pull/9340))
  See each climb's name, and whether you logged an attempt or a send, when you pick one
- Find “Mis playlists” in the Spanish menu and “Editar playlist” when you edit your climbs. ([#9307](https://github.com/boardsesh/boardsesh/pull/9307))
- A saved attempt always knows its video was posted, so your logbook doesn't count it twice ([#9329](https://github.com/boardsesh/boardsesh/pull/9329))
- A saved attempt no longer stays "Posted" when signing out stopped its upload ([#9311](https://github.com/boardsesh/boardsesh/pull/9311))
  Your logbook shows the right number of videos on a climb
- If you make a log public while its video is being prepared, the video waits for your OK ([#9324](https://github.com/boardsesh/boardsesh/pull/9324))
- Posting several videos asks you again when more people could watch one than you agreed to ([#9318](https://github.com/boardsesh/boardsesh/pull/9318))
  Change your privacy settings while picking videos, and you choose again who can watch
- Remove a comment from your own log right from Home ([#9312](https://github.com/boardsesh/boardsesh/pull/9312))
- Invitation links on www.boardsesh.com open again ([#9304](https://github.com/boardsesh/boardsesh/pull/9304))

## 2026-12-25

### App update

A new version shipped to the App Store and Play Store.

### New

- Find attempts from different sessions and line up two videos to compare your moves. ([#9223](https://github.com/boardsesh/boardsesh/pull/9223))
- Pick which buttons show beside a beta video, and put them in your own order. ([#9237](https://github.com/boardsesh/boardsesh/pull/9237))
  Anything you hide is still in ⋯.
- Boardsesh remembers which beta videos you've watched. Nobody else can see it. ([#9199](https://github.com/boardsesh/boardsesh/pull/9199))
  Switch it off or clear it in Settings › Videos.
- Watch fresh beta from every climb on your board in one feed ([#9234](https://github.com/boardsesh/boardsesh/pull/9234))
  Each video says why it is there, like a climb you tried or someone you follow
- Comment on beta videos. Type a time like 0:07 and it jumps right there. ([#9229](https://github.com/boardsesh/boardsesh/pull/9229))
  Reply to a comment, and keep watching while you read.
  Report a comment or block its climber, wherever there are comments.
- Like a beta video: tap the heart, or double tap the video. ([#9194](https://github.com/boardsesh/boardsesh/pull/9194))
  When someone likes yours, tap the notice to watch it.
- Tap a notice about a comment and land on it, in the video. ([#9240](https://github.com/boardsesh/boardsesh/pull/9240))
  Pick which video notices you get: likes, comments, and a push for comments.
- Pick up the climbs you saved for later right from Home ([#9201](https://github.com/boardsesh/boardsesh/pull/9201))
  Your three newest saves show there, on whatever board they belong to
  Hide or move the section in Customize Home
- See a send you want to try? Tap the bookmark beside it to save it for later. ([#9203](https://github.com/boardsesh/boardsesh/pull/9203))
  It is on your crew's sessions and new climbs on Home, and in other climbers' logbooks.
- Climbs you saved for later now greet you above the climb list, once a day ([#9192](https://github.com/boardsesh/boardsesh/pull/9192))
  Only climbs that fit your board show up. Hide the row for good with the ✕
- Save a climb for later with one tap in the climb player ([#9211](https://github.com/boardsesh/boardsesh/pull/9211))
  Add a Climb later button to the player or the mini player in View options
- Save any climb for later from its menu, and find it in your Climb later list. ([#9200](https://github.com/boardsesh/boardsesh/pull/9200))
  The list keeps the angle you saw it at, and a climb leaves it once you send it.
- Your points live on your Profile now: tap the Points shelf to see your rung and history ([#9232](https://github.com/boardsesh/boardsesh/pull/9232))
- Start your Instagram video with the board: tap the board sticker, then Before ([#9193](https://github.com/boardsesh/boardsesh/pull/9193))
  Pick how long it shows, from 1 to 5 seconds
- Watch beta at double speed. When you line up two tries, you can now switch to Ghost without leaving, and play the match at any speed from ¼ to 2×. ([#9189](https://github.com/boardsesh/boardsesh/pull/9189))
- Invite your crew with a personal link and see how many climbers join and come back. ([#8934](https://github.com/boardsesh/boardsesh/pull/8934))
  Get a reminder halfway to your next goal, at 80% and when you reach it.
- Report an Instagram or TikTok link on a climb. It's gone for you at once, and we check it. ([#9202](https://github.com/boardsesh/boardsesh/pull/9202))
- Report a climber from the ⋯ on their profile or their video. They won't know it was you. ([#9183](https://github.com/boardsesh/boardsesh/pull/9183))
- Check your match when lining up two tries: play both videos around the move in slow motion, then pick up where you were. ([#9179](https://github.com/boardsesh/boardsesh/pull/9179))
- Large videos go up faster, and they're a better fit for Instagram Reels. ([#9162](https://github.com/boardsesh/boardsesh/pull/9162))
- Share a video from your photos to Boardsesh and pick its climb ([#9126](https://github.com/boardsesh/boardsesh/pull/9126))
  The climb you logged closest to when you filmed it is on top
- Comments with slurs or threats don't get posted any more. Swearing at the crux is still fine. ([#9159](https://github.com/boardsesh/boardsesh/pull/9159))
- Stop on the exact frame when you line up two tries: the filmstrips now slide a few seconds at a time instead of squeezing in the whole video. ([#9168](https://github.com/boardsesh/boardsesh/pull/9168))
- Lining up two tries is easier: mark every move in one go, see them numbered on both videos, and undo a wrong one. ([#9154](https://github.com/boardsesh/boardsesh/pull/9154))

### Improved

- Swipe to the next beta video and it plays right away ([#9212](https://github.com/boardsesh/boardsesh/pull/9212))
  On mobile data, beta videos load less ahead

### Fixed

- Tap Cancel while your Instagram video is being made, and the app stays quick ([#9249](https://github.com/boardsesh/boardsesh/pull/9249))
- If we can't finish your sign-in, we ask you to try again. ([#9255](https://github.com/boardsesh/boardsesh/pull/9255))
- Climbs you published in Boardsesh stay published when you import your Kilter or Tension logbook again ([#9258](https://github.com/boardsesh/boardsesh/pull/9258))
- What you're writing under a comment on the website stays when somebody else comments. ([#9238](https://github.com/boardsesh/boardsesh/pull/9238))
  Long comment threads on the website now show every comment and reply.
- Fresh beta puts new videos up front again when you pull to refresh. ([#9245](https://github.com/boardsesh/boardsesh/pull/9245))
  A video that wouldn't play gets a fresh start when you swipe back to it.
- On iPhone, switching boards stops a connection retry to the previous wall. ([#9244](https://github.com/boardsesh/boardsesh/pull/9244))
- Kilter or Tension logbook file that wouldn't import? If it listed one of your own climbs twice, it now comes in, with every log on that climb. ([#9235](https://github.com/boardsesh/boardsesh/pull/9235))
- Pick a long video for a climb and the Post screen opens right away. It tells you your video is on its way, and you can cancel while you wait. ([#9191](https://github.com/boardsesh/boardsesh/pull/9191))
- On iPhone and iPad, Put on board tries again automatically if the first connection times out. ([#9213](https://github.com/boardsesh/boardsesh/pull/9213))
- Android: the app stays open when you post a large video, or compare two, on a phone with less memory. ([#9181](https://github.com/boardsesh/boardsesh/pull/9181))
- Share a large video to Reels right after posting it, without waiting twice. ([#9152](https://github.com/boardsesh/boardsesh/pull/9152))
  When Boardsesh does have to make your video first, you see how far it is and can cancel.

## 2026-12-24

### App update

A new version shipped to the App Store and Play Store.

### New

- Block a climber from the ⋯ on their profile. You won't see each other's comments or profiles. ([#9120](https://github.com/boardsesh/boardsesh/pull/9120))
  Settings › Privacy has everyone you blocked, with Unblock.
- Your logbook on a climb now shows the whole project, day by day ([#9102](https://github.com/boardsesh/boardsesh/pull/9102))
  Add a note to any old log, not just the newest
- Open your Boardsesh invitation and verify your email on the website, even if you usually climb with the app. ([#9003](https://github.com/boardsesh/boardsesh/pull/9003))
- Like and reply to any climber's log, right from the climb ([#9098](https://github.com/boardsesh/boardsesh/pull/9098))
  See everyone who logged a climb, and who climbs like you
- Say what made it go: add a note to your newest log right from the climb ([#9090](https://github.com/boardsesh/boardsesh/pull/9090))
- Session invites show whose crew you’re joining and where to get Boardsesh. ([#6086](https://github.com/boardsesh/boardsesh/pull/6086))
  Join an open session even when everyone’s phone is asleep.
- New here? Climbs opens on a real board with its most sent climb lit. ([#6080](https://github.com/boardsesh/boardsesh/pull/6080))
  Scroll the top 30, or search a climb by name, before you pick your board.

### Fixed

- Post beta videos of any size, no trimming in Photos first ([#9136](https://github.com/boardsesh/boardsesh/pull/9136))
  Large videos get smaller on your phone before they upload, and you see how far along it is
  You now see when your phone is still getting a video from Photos or iCloud
- Climbs on compatible Kilter boards pick up the setter’s latest holds after the next catalog sync. Drafts stay private until published. ([#9114](https://github.com/boardsesh/boardsesh/pull/9114))
- Reporting a problem on iPhone: tap the reason from a list. No more spinning wheel. ([#9123](https://github.com/boardsesh/boardsesh/pull/9123))
- Tap Mirror to switch the lit holds while the board stays still. ([#9091](https://github.com/boardsesh/boardsesh/pull/9091))
- Importing MoonBoard attempts keeps your newer stars and cleared ratings intact. ([#9099](https://github.com/boardsesh/boardsesh/pull/9099))
- New MoonBoard 2024 problems show up again, with up-to-date grades and repeats ([#9089](https://github.com/boardsesh/boardsesh/pull/9089))
- Your stars and grades stay in sync when you import a MoonBoard logbook. Climbs created in Boardsesh keep their own star ratings after a Kilter sync. ([#9085](https://github.com/boardsesh/boardsesh/pull/9085))
- Your spray wall’s board sheet hides Share and Reset when the wall is hidden. ([#9061](https://github.com/boardsesh/boardsesh/pull/9061))
- Your recaps now include finished MoonBoard V1 and V2 benchmark grades. ([#8815](https://github.com/boardsesh/boardsesh/pull/8815))
- Board downloads check for enough room to finish importing. ([#8672](https://github.com/boardsesh/boardsesh/pull/8672))
  If space runs low, a verified board file can be reused when you retry.
- TalkBack no longer stops on hidden swipe buttons in your climb lists and Logbook ([#9047](https://github.com/boardsesh/boardsesh/pull/9047))
  Benchmark and No matching are now read out in words
- Your year recap and the board look picker close properly again ([#9054](https://github.com/boardsesh/boardsesh/pull/9054))
- See your spray wall’s name in your Logbook and Progress charts. ([#6035](https://github.com/boardsesh/boardsesh/pull/6035))
- Your Garmin finds your sessions after an expired login without pairing again. ([#7890](https://github.com/boardsesh/boardsesh/pull/7890))
- Your queue keeps its order after reconnecting during an app update. ([#7983](https://github.com/boardsesh/boardsesh/pull/7983))
- Climb-name search keeps every letter you type ([#9045](https://github.com/boardsesh/boardsesh/pull/9045))
- Fixed a memory build-up on Android when you leave Climbs before it finishes loading ([#9048](https://github.com/boardsesh/boardsesh/pull/9048))

## 2026-12-23

### Improved

- Your latest stars count once per climb and angle, even on attempts. ([#9040](https://github.com/boardsesh/boardsesh/pull/9040))

### Fixed

- Fixed a memory build-up on Android when you leave a long playlist before it finishes loading ([#9049](https://github.com/boardsesh/boardsesh/pull/9049))
- A new gym logo shows in the gym finder straight away ([#9044](https://github.com/boardsesh/boardsesh/pull/9044))
  Unpinned board types on the gym map stay unpinned after a restart
- If you listed your home board, other climbers now only see roughly where it is ([#9001](https://github.com/boardsesh/boardsesh/pull/9001))
- Your Logbook on Android shows climb names, boards and notes again ([#9027](https://github.com/boardsesh/boardsesh/pull/9027))
  Delete stays hidden until you swipe
- Clock, battery and signal icons are readable again in light theme on Android ([#9028](https://github.com/boardsesh/boardsesh/pull/9028))
- Log ascent and Put on board stay tappable when you lose signal on Android ([#9042](https://github.com/boardsesh/boardsesh/pull/9042))
  The player tells you when you're offline under the list name

## 2026-12-22

### New

- Gym staff can add their gym's logo from the app. It shows on the gym page. ([#8987](https://github.com/boardsesh/boardsesh/pull/8987))

### Fixed

- Gym listings stay up to date when Kilter removes a board. Changes your gym made in Boardsesh are preserved. ([#9000](https://github.com/boardsesh/boardsesh/pull/9000))
- Kilter portal previews show the smallest board and hold sets you need. Boardsesh links keep the setup you shared. ([#8998](https://github.com/boardsesh/boardsesh/pull/8998))
- Find new Kilter and Quantum climbs again. Your logged sends keep their original holds. ([#8984](https://github.com/boardsesh/boardsesh/pull/8984))
- Share a climb and your crew sees the angle, grade and board setup you picked. ([#8986](https://github.com/boardsesh/boardsesh/pull/8986))
- Gym staff now see every list that fits a board when adding gym picks ([#8988](https://github.com/boardsesh/boardsesh/pull/8988))

## 2026-12-21

### App update

A new version shipped to the App Store and Play Store.

### New

- Signed up at the desk? Scan the judge's code and your comp climbs land in your logbook. ([#8978](https://github.com/boardsesh/boardsesh/pull/8978))
  Hosts and judges show the code from the comp's climber list, even after the comp.
- Your gym's wall iPad follows the comp: who's up, who's out, then the podiums ([#8973](https://github.com/boardsesh/boardsesh/pull/8973))
- See your gym's next comp a week out and join it with one tap ([#8945](https://github.com/boardsesh/boardsesh/pull/8945))
  Follow a comp live: who's up, lives left, standings and podiums
  Scan a judge's code to link your entry; your comp climbs land in your logbook
- New at a gym? The gym's starter lists now sit at the top of Climbs. Tap one to start, or tap ✕ to hide them. ([#8929](https://github.com/boardsesh/boardsesh/pull/8929))
  On a gym board, the first tip now just says how to light a climb: tap it, then Put on board.
- Gyms can now pick lists for climbers new to their boards, shown at the top of the gym page ([#8928](https://github.com/boardsesh/boardsesh/pull/8928))
  Not for you? Tap ✕ to hide them for that gym, and bring them back from the ⋯ menu
- Gym staff can pick and order the lists climbers new to your boards see first. ([#8925](https://github.com/boardsesh/boardsesh/pull/8925))
- Share a shorter link to a climb and bring your crew straight to the same board and angle. ([#8913](https://github.com/boardsesh/boardsesh/pull/8913))

### Fixed

- Returning to your board on Android is more reliable after closing a climb. ([#8888](https://github.com/boardsesh/boardsesh/pull/8888))
- Keep your Spraywall’s edited holes, lights and wiring lined up when you adjust the grid after a reset. ([#8933](https://github.com/boardsesh/boardsesh/pull/8933))
- Reset your Spraywall without rebuilding your LED setup and wiring. ([#8746](https://github.com/boardsesh/boardsesh/pull/8746))
- Older beta thumbnails keep showing up in feeds and sessions. ([#8518](https://github.com/boardsesh/boardsesh/pull/8518))
- Up next now marks climbs a swipe skips. You can still tap, move or remove those climbs, and the count matches what you can play. ([#8904](https://github.com/boardsesh/boardsesh/pull/8904))
- Leave a crew session and your connected training app gets your finished workout while your friends keep climbing. ([#8903](https://github.com/boardsesh/boardsesh/pull/8903))
- Fold or resize your Android screen without losing your place in a tab. ([#8901](https://github.com/boardsesh/boardsesh/pull/8901))
- Android retries interrupted board downloads when the server refuses to resume them. If retries run out, the app downloads the board in smaller batches. ([#8883](https://github.com/boardsesh/boardsesh/pull/8883))
- Choose your Reel video first, then copy your climbing caption. ([#8917](https://github.com/boardsesh/boardsesh/pull/8917))
  On iPhone, see how to switch back to Boardsesh for the caption.

## 2026-12-20

### New

- Copy a link in one tap or share a Story or Reel. A larger preview makes the holds easier to see before you post. ([#8906](https://github.com/boardsesh/boardsesh/pull/8906))

### Fixed

- Open a shared climb without interrupting the climb on your wall. ([#8907](https://github.com/boardsesh/boardsesh/pull/8907))
  Preview it at your wall’s angle or find a similar climb that fits.
  See all nearby boards straight away, with your saved board first.
- Switch climbs without a graphics crash on Pixel 5 running Android 14. ([#8912](https://github.com/boardsesh/boardsesh/pull/8912))
- Shared climb links load more reliably while other climbers are searching. ([#8908](https://github.com/boardsesh/boardsesh/pull/8908))
- On an unfolded iPhone Duo, starting a rest keeps the holds in place. ([#8900](https://github.com/boardsesh/boardsesh/pull/8900))
- Your crew’s rest timer keeps the next climb moving when you switch workout stages. ([#8899](https://github.com/boardsesh/boardsesh/pull/8899))
- Retry a timed-out gym save without listing the gym twice. ([#8897](https://github.com/boardsesh/boardsesh/pull/8897))
- If the queue empties while you pick a Quantum color, the picker stays open and explains why nothing lit. ([#8896](https://github.com/boardsesh/boardsesh/pull/8896))
- Downvoting a comment no longer tells its author you liked it. ([#8895](https://github.com/boardsesh/boardsesh/pull/8895))
- If a shared climb takes too long to load, you can try again sooner. ([#8893](https://github.com/boardsesh/boardsesh/pull/8893))
- Join Discord opens the invite in Discord or your browser on iPhone. ([#8898](https://github.com/boardsesh/boardsesh/pull/8898))
- Public climb lists load faster on boards with few logged ascents at your angle. ([#8892](https://github.com/boardsesh/boardsesh/pull/8892))
- When you return to an edit after losing connection, Boardsesh can confirm a save that already went through. ([#8891](https://github.com/boardsesh/boardsesh/pull/8891))
- Log a send more reliably while your board syncs. ([#8878](https://github.com/boardsesh/boardsesh/pull/8878))

## 2026-12-18

### App update

A new version shipped to the App Store and Play Store.

### New

- Filter climbs by rules: Footless, Footless + kickboard, No kickboard and No matching ([#8831](https://github.com/boardsesh/boardsesh/pull/8831))
  Footless also finds campus climbs, and you can pick more than one rule at once
- Scan a friend's board code right from Boardsesh. ([#8209](https://github.com/boardsesh/boardsesh/pull/8209))
- Scan a board code from Add a board to open an invite or join your crew. ([#8839](https://github.com/boardsesh/boardsesh/pull/8839))
  On iPad, the mini player stays visible when you open its menu.
- Share climbs, playlists, profiles and recaps to Instagram Stories and Reels. ([#8834](https://github.com/boardsesh/boardsesh/pull/8834))
  Choose a beta clip and open Instagram with a board or text sticker.
- Choose Only my climbs so your crew’s laps don’t restart your rest. ([#8836](https://github.com/boardsesh/boardsesh/pull/8836))
  Start, pause, resume or reset a rest from the timer sheet.

### Fixed

- Share an Instagram or TikTok link to Boardsesh on Android and pick the climb to attach it to. ([#8847](https://github.com/boardsesh/boardsesh/pull/8847))
- Keep the mini player visible while opening its ⋯ menu. ([#7272](https://github.com/boardsesh/boardsesh/pull/7272))
- Interrupted board downloads on iPhone can recover in more languages. ([#8674](https://github.com/boardsesh/boardsesh/pull/8674))
- Share beta videos over 50 MB to Instagram Reels with your Boardsesh sticker. ([#8846](https://github.com/boardsesh/boardsesh/pull/8846))
- On older iPhones, the active climb has a wider bar with room for its name and controls. Tabs stay readable as you scroll Home. ([#8842](https://github.com/boardsesh/boardsesh/pull/8842))
- Paste a beta link right at the top of Add Beta, or choose a video for Instagram with the caption ready to copy. ([#8841](https://github.com/boardsesh/boardsesh/pull/8841))
- Shared climb links stay available when lots of people open climbs at once. ([#8835](https://github.com/boardsesh/boardsesh/pull/8835))

## 2026-12-17

### Fixed

- Paste the link from Instagram's Copy link button to add your beta video ([#8697](https://github.com/boardsesh/boardsesh/pull/8697))

## 2026-12-16

### App update

A new version shipped to the App Store and Play Store.

### New

- Tap a grade in your benchmark progress to see the benchmarks you still have to send ([#8814](https://github.com/boardsesh/boardsesh/pull/8814))
- See your installed app version in What’s New, plus how your Android app was installed when detectable. ([#8809](https://github.com/boardsesh/boardsesh/pull/8809))
- Your benchmark progress now splits plus grades, so V5 and V5+ each get their own count ([#8813](https://github.com/boardsesh/boardsesh/pull/8813))

### Fixed

- The mirror button on your lock screen now shows a flip, matching the app ([#8577](https://github.com/boardsesh/boardsesh/pull/8577))
- Scroll between the board and logbook without Android restarting during gesture cancellation. ([#8432](https://github.com/boardsesh/boardsesh/pull/8432))
- Boardsesh opens again on iPhones and iPads running iOS 16 or 17. ([#8798](https://github.com/boardsesh/boardsesh/pull/8798))
- Finish your session and keep its recap without the app closing. ([#8821](https://github.com/boardsesh/boardsesh/pull/8821))

## 2026-12-15

### New

- Your Logbook now groups climbs under the session you climbed them in; tap a session to see the whole day ([#8789](https://github.com/boardsesh/boardsesh/pull/8789))
- Your year recap now shows the board you climbed most, with each board's share of your sends. ([#8802](https://github.com/boardsesh/boardsesh/pull/8802))
- Ticks imported from a MoonBoard variant, like "No kickboard", say which version you climbed, including ticks you had already logged in Boardsesh ([#8750](https://github.com/boardsesh/boardsesh/pull/8750))
- MoonBoard problems set without the kickboard now land on their matching climb when you import your logbook ([#8749](https://github.com/boardsesh/boardsesh/pull/8749))
- Your month and year recaps now count the benchmarks you sent for the first time ([#8795](https://github.com/boardsesh/boardsesh/pull/8795))
  See every grade you finished, like every V4 benchmark on your board, with the climbs drawn on the wall
- Your year on the wall, on Home: in December and January, tap to play your recap. ([#8768](https://github.com/boardsesh/boardsesh/pull/8768))
  Home shows one notice at a time, so your feed stays near the top.
- New to Boardsesh? Bring your old Kilter, Tension or MoonBoard logbook before you pick a board. ([#8722](https://github.com/boardsesh/boardsesh/pull/8722))
  Picking your board now has a big button at the bottom of the screen.
- Card buttons now sit on the right, where your thumb already is ([#8747](https://github.com/boardsesh/boardsesh/pull/8747))
- MoonBoard problems now show an estimated grade (≈) at the angle they weren't set at ([#8737](https://github.com/boardsesh/boardsesh/pull/8737))
- Share links for a monthly recap are ready on the web: friends who open one see your month's card, with a link to get Boardsesh. The app starts sharing these links in a coming update. ([#8743](https://github.com/boardsesh/boardsesh/pull/8743))

### Fixed

- Resize newly drawn Spraywall holds without a warning interrupting the editor. ([#8807](https://github.com/boardsesh/boardsesh/pull/8807))
- Fixes made in the Kilter or Tension app keep reaching your Boardsesh logbook after your climbs get grouped into sessions ([#8797](https://github.com/boardsesh/boardsesh/pull/8797))
- More of your MoonBoard logbook comes across, including ticks on older problems. ([#8770](https://github.com/boardsesh/boardsesh/pull/8770))
- Pick a month on your Profile and its recap is that month, even a quiet one ([#8784](https://github.com/boardsesh/boardsesh/pull/8784))
  Short months get a recap you can share too
- One unusual entry no longer stops your MoonBoard logbook from coming over ([#8717](https://github.com/boardsesh/boardsesh/pull/8717))
  Rated attempts, odd attempt counts and climbs you already logged here all import cleanly
  Stars you gave a project on MoonBoard come over as your rating of that climb

## 2026-12-14

### App update

A new version shipped to the Play Store.

### New

- Pick the grade your warm-up ramps up to, or leave it on Automatic ([#8676](https://github.com/boardsesh/boardsesh/pull/8676))
- Add a Set angle block to your workout: warm up at 25°, then train at 40°, and the app asks before it changes your board's angle ([#8677](https://github.com/boardsesh/boardsesh/pull/8677))

### Fixed

- Done, Cancel and Connect buttons now sit in the top bar on the MoonBoard import, crew join and other sheets, where iOS puts them. ([#8685](https://github.com/boardsesh/boardsesh/pull/8685))
  The analytics question on first launch keeps Allow and No thanks together at the bottom of the screen.
- Warm-ups now stay below where your workout starts, so a ladder or pyramid gets a real warm-up ([#8675](https://github.com/boardsesh/boardsesh/pull/8675))
  Warm-up climbs never come out harder than planned, even on boards with few climbs

## 2026-12-13

### New

- Pick up any draft right from the new-climb screen: open My climbs under the tools and tap one. ([#8601](https://github.com/boardsesh/boardsesh/pull/8601))
  Drafts from another board open on that board, at their angle.
- Setting a climb is now two steps: paint the holds, then name it and pick who sees it ([#8594](https://github.com/boardsesh/boardsesh/pull/8594))
  Your climb saves itself as a draft while you set, so closing never loses it
  Pick up any draft from "Continue a draft" when you open a blank board
  Changed your mind? Hide a climb again within 24 hours of publishing
- Your drafts now live in My climbs, from every board, one tap from the Climbs menu ([#8592](https://github.com/boardsesh/boardsesh/pull/8592))
  Open a draft straight into the editor on the right board, or delete it from its menu

### Improved

- Share your sessions to Strava: it's now open to every climber in the app. ([#8665](https://github.com/boardsesh/boardsesh/pull/8665))
- Anyone can now connect Strava while spots last ([#8598](https://github.com/boardsesh/boardsesh/pull/8598))
- Open your Strava activity straight from your recap once it’s ready. With automatic uploads on, you can skip tapping Share. ([#8602](https://github.com/boardsesh/boardsesh/pull/8602))
- See at a glance whether you've sent a climb, its mirror, or both ([#8579](https://github.com/boardsesh/boardsesh/pull/8579))
  The Mirror button shows how you did on the mirror, and the logbook line says which way round you sent it
- The mirror button now shows a flip, so it no longer looks like refresh ([#8576](https://github.com/boardsesh/boardsesh/pull/8576))

### Fixed

- Interrupted board downloads can resume without reopening the app. ([#8671](https://github.com/boardsesh/boardsesh/pull/8671))
- Log a tick while your board downloads with fewer interruptions. ([#8668](https://github.com/boardsesh/boardsesh/pull/8668))
  Interrupted downloads can recover on phones running low on space.
- Help card screenshots keep their phone proportions. ([#8666](https://github.com/boardsesh/boardsesh/pull/8666))
- Retry a board or climb page after a temporary loading error. ([#8589](https://github.com/boardsesh/boardsesh/pull/8589))
- The end of a Boardsesh playlist shows one New benchmarks list for your angle, plus more Boardsesh picks ([#8575](https://github.com/boardsesh/boardsesh/pull/8575))
- When your connection drops after a climb edit, retrying the same save now confirms it without publishing twice. ([#8591](https://github.com/boardsesh/boardsesh/pull/8591))
- Wall history now updates live when someone lights a climb from the Tension app. ([#8588](https://github.com/boardsesh/boardsesh/pull/8588))
- Get app updates without waiting for the other app store. ([#8586](https://github.com/boardsesh/boardsesh/pull/8586))

## 2026-12-12

### New

- See who made a playlist and how many climbers saved it, right on its cover ([#8574](https://github.com/boardsesh/boardsesh/pull/8574))
  Board art on covers now sits straight and see-through, so the climb stands out
  Playlist pages open with the art blended into the top of the screen

### Improved

- See the climb while nearby climbs and beta finish loading. ([#8339](https://github.com/boardsesh/boardsesh/pull/8339))
- Keep the same logbook when you sign in on two phones at once. ([#8497](https://github.com/boardsesh/boardsesh/pull/8497))

## 2026-12-11

### New

- Playlist covers now show the grade range at a glance, with a climb from the list ([#8568](https://github.com/boardsesh/boardsesh/pull/8568))
  Each cover's colours run from its easiest grades to its hardest

### Improved

- Find climbs you haven’t logged in For You. Pick up unfinished climbs in Your Projects. ([#8572](https://github.com/boardsesh/boardsesh/pull/8572))
- New help page: how to report a board or gym, change a board's setup, and delete a gym you added by mistake. ([#8565](https://github.com/boardsesh/boardsesh/pull/8565))

### Fixed

- If your Quantum color can't light the climb, the color sheet stays open and says why. ([#8558](https://github.com/boardsesh/boardsesh/pull/8558))
- Your MoonBoard copy keeps updating after a connection drop. ([#8524](https://github.com/boardsesh/boardsesh/pull/8524))
  Favourites and playlists arrive after a slow copy.

## 2026-12-10

### New

- Choose your Quantum color, then keep lighting each climb you pick. ([#8517](https://github.com/boardsesh/boardsesh/pull/8517))
  Tap to stop driving; hold for your color and layer controls.
- Share Quantum climbs with your crew and see the holds before opening Boardsesh. ([#8516](https://github.com/boardsesh/boardsesh/pull/8516))

### Fixed

- Sends logged on another board save at that board's angle and stay out of today's session ([#8529](https://github.com/boardsesh/boardsesh/pull/8529))
- Simplified Chinese now uses the words you shared with us, from Flash and Beta to 磕线 and 岩友. ([#8538](https://github.com/boardsesh/boardsesh/pull/8538))

## 2026-12-09

### New

- Discover covers show a climb from each playlist, beside its colour ([#8476](https://github.com/boardsesh/boardsesh/pull/8476))
  Boardsesh mixes show three of their climbs side by side
  Your playlists keep their covers when you're offline
- Get a phone alert when someone asks to follow you or climb on your board. Open it to approve or decline. ([#8219](https://github.com/boardsesh/boardsesh/pull/8219))

### Improved

- The spray-wall guide now covers desktop setup with a mouse. ([#8523](https://github.com/boardsesh/boardsesh/pull/8523))

### Fixed

- Your saved playlist covers load again. ([#8526](https://github.com/boardsesh/boardsesh/pull/8526))
- More reliable Boardsesh grades across Kilter and Tension angles, with better uncertainty ranges for unclimbed angles. ([#8511](https://github.com/boardsesh/boardsesh/pull/8511))

## 2026-12-08

### Improved

- Section titles on Home and the board picker are bigger and bolder, so pages are quicker to scan ([#8471](https://github.com/boardsesh/boardsesh/pull/8471))
  Climbers without a profile photo get a quiet grey circle instead of a purple one in dark mode
- The spray wall page now lives in Docs, in your language, next to the full photo and hold guide. ([#8356](https://github.com/boardsesh/boardsesh/pull/8356))

### Fixed

- Playlist covers in Discover show their board instead of a plain colour block ([#8467](https://github.com/boardsesh/boardsesh/pull/8467))

## 2026-12-07

### App update

A new version shipped to the App Store and Play Store.

### Improved

- Strava pilot: share your sends and save a session card that shows your board, its name and gym, and your top send of the day. Pick square or Story size. ([#8386](https://github.com/boardsesh/boardsesh/pull/8386))
- Manage your gym from its page and finish the missing setup. ([#8271](https://github.com/boardsesh/boardsesh/pull/8271))

### Fixed

- Keep switching climbs and tabs without the app freezing. ([#8433](https://github.com/boardsesh/boardsesh/pull/8433))
- Drag Android Filters smoothly without the sheet jumping around. ([#8464](https://github.com/boardsesh/boardsesh/pull/8464))
- Build plans: the logo upload now tells you the real limit, an SVG up to 2 MB. ([#8459](https://github.com/boardsesh/boardsesh/pull/8459))
- An app workout link that has finished or been removed now says so instead of asking you to retry. ([#8363](https://github.com/boardsesh/boardsesh/pull/8363))

## 2026-12-06

### App update

A new version shipped to the App Store and Play Store.

### New

- Search starts with tiles for your boards, grades and Boardsesh mixes, and puts the best match first. ([#8402](https://github.com/boardsesh/boardsesh/pull/8402))
- Search playlists and climbers across every board, with yours first. ([#8398](https://github.com/boardsesh/boardsesh/pull/8398))
- Share any of your playlists with one tap. The message says what's in it. ([#8397](https://github.com/boardsesh/boardsesh/pull/8397))
- See who made a playlist, save it with one tap, and find every playlist a climber has shared on their profile. ([#8394](https://github.com/boardsesh/boardsesh/pull/8394))
- Discover is easier to scan: your playlists up top, one Boardsesh pick, bigger cards for popular playlists and faces for setters. ([#8403](https://github.com/boardsesh/boardsesh/pull/8403))
- Discover now tells you which board you're browsing, lets you widen to all boards, and lets you hide shelves you don't use. ([#8395](https://github.com/boardsesh/boardsesh/pull/8395))
  A new "Made by Boardsesh" shelf on Discover shows the playlists we rebuild every night for your board.
- MoonBoard, Grasshopper, Decoy, Touchstone and So iLL now get Boardsesh-made playlists: crowd favourites and hidden gems, plus fresh sets where there are enough new climbs. ([#8396](https://github.com/boardsesh/boardsesh/pull/8396))
- Use horizontal or vertical LED strips on your Spraywall. ([#7780](https://github.com/boardsesh/boardsesh/pull/7780))
  Light large holds from their mounting holes, with optional dim white upper indicators.
  Keep pairs and strips together while cutting, reconnecting and undoing cable.
  Keep your zoomed wall view when rotating your phone.
  Keep saved setups and lighting settings reliable across app updates and offline use.

### Fixed

- Developer webhooks: new and changed endpoints start receiving events after they answer a signed verification, and each app gets a fair share of delivery time. ([#8360](https://github.com/boardsesh/boardsesh/pull/8360))
- Playlist links your friends send now open straight in the app on Android. ([#8389](https://github.com/boardsesh/boardsesh/pull/8389))
- New playlists start public so climbers on your board can find them (followers only if your account is private). Change it right under the name before you create it. ([#8390](https://github.com/boardsesh/boardsesh/pull/8390))
- Signing in now shows your playlists on Discover and Home straight away. ([#8404](https://github.com/boardsesh/boardsesh/pull/8404))
- Install Bluetooth firmware through your controller's hotspot while keeping its requests off mobile data. ([#8329](https://github.com/boardsesh/boardsesh/pull/8329))

## 2026-12-05

### App update

A new version shipped to the App Store and Play Store.

### New

- Building a home wall? Get free CNC files for Kilter and Tension Board 2 layouts from the homepage. ([#8269](https://github.com/boardsesh/boardsesh/pull/8269))

### Improved

- Browse public pages with fewer background page downloads. ([#8336](https://github.com/boardsesh/boardsesh/pull/8336))

### Fixed

- Your own queue stays saved when a session you were in can no longer be rejoined. ([#8280](https://github.com/boardsesh/boardsesh/pull/8280))
- Discover only shows playlists that fit your board's layout ([#8392](https://github.com/boardsesh/boardsesh/pull/8392))
- Customize Home shows its whole list and scrolls to the bottom edge, instead of stopping halfway ([#8384](https://github.com/boardsesh/boardsesh/pull/8384))

## 2026-12-04

### New

- Boardsesh forgets your MoonBoard password as soon as your climbs are in ([#8375](https://github.com/boardsesh/boardsesh/pull/8375))

### Fixed

- Climbs you bring over from MoonBoard now reach every phone you use, including one that synced while the import was still running. ([#8378](https://github.com/boardsesh/boardsesh/pull/8378))
- Your MoonBoard climbs and playlists show up as soon as the copy finishes, even if you closed the screen ([#8377](https://github.com/boardsesh/boardsesh/pull/8377))

## 2026-12-03

### New

- Bring your MoonBoard logbook, favorites and lists over: sign in with your MoonBoard login and we copy them into Boardsesh once. Your lists arrive as playlists. You'll be asked once if a MoonBoard is your active board; you can also start any time from Settings › Connected apps. ([#8370](https://github.com/boardsesh/boardsesh/pull/8370))
  The MoonBoard card in Connected apps no longer asks you to email Moon Climbing for your data. Connect your MoonBoard account there instead.
- Your MoonBoard favourites and lists come over with your logbook: favourites stay favourites, lists become private playlists. ([#8371](https://github.com/boardsesh/boardsesh/pull/8371))

### Fixed

- Quantum Board shows up once in your profile board filter ([#8361](https://github.com/boardsesh/boardsesh/pull/8361))

## 2026-12-02

### App update

A new version shipped to the App Store.

### New

- Help pages are easier to read: light by default, with a dark switch that remembers your pick ([#8337](https://github.com/boardsesh/boardsesh/pull/8337))

### Improved

- Gym and climb pages get you to the details sooner on your phone. ([#8343](https://github.com/boardsesh/boardsesh/pull/8343))

### Fixed

- Open Boardsesh while your iPhone Duo is folded. ([#8332](https://github.com/boardsesh/boardsesh/pull/8332))
  Keep the board angle clear of the current climb in the header.

## 2026-12-01

### App update

A new version shipped to the App Store and Play Store.

### New

- Add boards to your gym and update their setup through your connected assistant. ([#8314](https://github.com/boardsesh/boardsesh/pull/8314))
- Installing Bluetooth on a Gledopto controller can now set it to your Spraywall's LED count, so every hold lights. ([#8288](https://github.com/boardsesh/boardsesh/pull/8288))

### Fixed

- Light every LED on your single-strip Spraywall, including strips with 31–60 LEDs. ([#8315](https://github.com/boardsesh/boardsesh/pull/8315))
- Connect a gym assistant with five minutes to finish sign-in. ([#8324](https://github.com/boardsesh/boardsesh/pull/8324))
- Find nearby boards and gyms with approximate location, allowed only while using Boardsesh. ([#8205](https://github.com/boardsesh/boardsesh/pull/8205))
- Tab and climb-action icons appear immediately, even when you start offline. ([#8298](https://github.com/boardsesh/boardsesh/pull/8298))

## 2026-11-30

### Fixed

- Android tab and climb-action icons recover after a temporary loading failure. ([#8291](https://github.com/boardsesh/boardsesh/pull/8291))

## 2026-11-28

### New

- Quantum Board climbs now glow around each hold's real shape. ([#8272](https://github.com/boardsesh/boardsesh/pull/8272))

## 2026-11-27

### New

- With Quantum Board enabled, browse, save and light climbs on XL, L, M and S Fitness. ([#4878](https://github.com/boardsesh/boardsesh/pull/4878))
  Your session's starting phone controls its color while everyone queues and logs.
- Prefer the old tab bar? Turn off Search from the tab bar in the Climbs list's View options. ([#8268](https://github.com/boardsesh/boardsesh/pull/8268))

## 2026-11-26

### New

- Search climbs by name right from the tab bar on iOS 26. You can turn it off in Settings › Climbs & grades. ([#8266](https://github.com/boardsesh/boardsesh/pull/8266))
- Search climbs by name right from the tab bar on iOS 26. You can turn it off in Settings › Climbs & grades. ([#8261](https://github.com/boardsesh/boardsesh/pull/8261))
- Your climb filters now stay put when you change the angle or switch boards ([#8260](https://github.com/boardsesh/boardsesh/pull/8260))
  Changing the angle keeps your climb name search too; switching boards clears just the name
  Recent searches work on every board and angle
- Standing at a friend's home board? Boardsesh spots it over Bluetooth and lets you ask to climb. ([#8210](https://github.com/boardsesh/boardsesh/pull/8210))
- Climb on a friend's home board. When you follow each other, their boards show up under Friends' boards; invite-only ones get an Ask to climb button. ([#8207](https://github.com/boardsesh/boardsesh/pull/8207))
  Owners can say yes right from their notifications.
- Show your home board's QR code so a friend can scan it with their camera, and choose whether your friends can find it. ([#8203](https://github.com/boardsesh/boardsesh/pull/8203))
- Global admins can place unlinked spray walls on the right gym listing, with an explicit check when gym members would gain access. ([#8204](https://github.com/boardsesh/boardsesh/pull/8204))

### Improved

- Generate CNC build packs free for your own non-commercial wall. ([#8263](https://github.com/boardsesh/boardsesh/pull/8263))
  Support Boardsesh with an optional donation; commercial builders can contact partnerships.

### Fixed

- Find beta and nearby climbs on lighter public climb pages. Comments and grade proposals stay in the app. ([#8186](https://github.com/boardsesh/boardsesh/pull/8186))

## 2026-11-25

### New

- Adding a board is now one short flow: say where it is, find your gym on a map or pick your board, then set it up. ([#8182](https://github.com/boardsesh/boardsesh/pull/8182))
  The board setup screen is cleaner: fewer chips, clear rows for layout and size.
- Bluetooth off? The board picker now has a Turn on button, and starts looking for your board as soon as it's on. ([#8175](https://github.com/boardsesh/boardsesh/pull/8175))
  Setting up a board you're standing in front of fills in its serial for you.
- Adding a board at your gym? Find the gym on a map, or search a town, even with location off. ([#8176](https://github.com/boardsesh/boardsesh/pull/8176))
- Boardsesh no longer asks for your location just because you opened a screen. Say "Not now" once and it stays quiet for two weeks, and you can still turn it on any time. ([#8173](https://github.com/boardsesh/boardsesh/pull/8173))
- Adding a board at your gym? Find the one your crew already climbs on, so your sends land in the same place. ([#8157](https://github.com/boardsesh/boardsesh/pull/8157))

### Improved

- Get to your next session faster from the website. ([#8198](https://github.com/boardsesh/boardsesh/pull/8198))
  Your language and privacy choices stay usable while menus load.
- Open the homepage and board guides with less to download. ([#8193](https://github.com/boardsesh/boardsesh/pull/8193))

### Fixed

- Settings arrows now follow your reading direction on iOS. ([#8200](https://github.com/boardsesh/boardsesh/pull/8200))
- Light your spray wall on the first tap after confirming its controller. ([#8168](https://github.com/boardsesh/boardsesh/pull/8168))
- Adding your gym: save with the tick up top, and the map stays put while you type. ([#8195](https://github.com/boardsesh/boardsesh/pull/8195))
- Gym assistants can save gym names and profile changes again. ([#8199](https://github.com/boardsesh/boardsesh/pull/8199))
- See each beta video once, with its climb and filmer intact. ([#8196](https://github.com/boardsesh/boardsesh/pull/8196))
- Sign out from website Settings before the next climber uses your computer. ([#8177](https://github.com/boardsesh/boardsesh/pull/8177))
- Spray wall imports no longer get stuck waiting in the queue ([#8178](https://github.com/boardsesh/boardsesh/pull/8178))
- Shared session and join links show the whole climb in chat previews. ([#8156](https://github.com/boardsesh/boardsesh/pull/8156))

## 2026-11-24

### New

- Follow climbs lit through your board's official app in wall history. ([#7752](https://github.com/boardsesh/boardsesh/pull/7752))
  Browse imported climbs with grades and actions at your selected angle.
- Admins can combine duplicate gym and board listings while keeping your sends. ([#8120](https://github.com/boardsesh/boardsesh/pull/8120))
- Pilot support for managing your gym, boards and TVs from ChatGPT or Claude. ([#8112](https://github.com/boardsesh/boardsesh/pull/8112))
- Your gym’s local time is picked from its map location or public address. Staff can still choose a different time zone. ([#8124](https://github.com/boardsesh/boardsesh/pull/8124))
- See how Boardsesh compares with the Kilter, Aurora, MoonBoard, Woods and spray wall apps, row by row with sources, before your first session. ([#8098](https://github.com/boardsesh/boardsesh/pull/8098))
- Compare your gym’s recorded climbers and sends, then inspect twelve weeks of board activity. See where history is still too short to compare. ([#8087](https://github.com/boardsesh/boardsesh/pull/8087))
- See recorded board activity at your gym, with local dates and verified wall groups. ([#8084](https://github.com/boardsesh/boardsesh/pull/8084))

### Improved

- Get to your next session faster from the website, and zoom in when you need to. ([#8147](https://github.com/boardsesh/boardsesh/pull/8147))
- Gym search previews include saved locations and publicly listed boards. ([#8145](https://github.com/boardsesh/boardsesh/pull/8145))
- See a preview and clear progress when bringing your old Aurora logbook across. File errors stay visible so you can choose another export and try again. ([#8123](https://github.com/boardsesh/boardsesh/pull/8123))
- Refine Spraywall holds without breaking your climbs. ([#8111](https://github.com/boardsesh/boardsesh/pull/8111))
  Removal warnings count each climb once.
  Choose Keep editing to return to your edits before saving.
- See the board clearly on light gym screens, including when the lit climb changes. ([#8115](https://github.com/boardsesh/boardsesh/pull/8115))
- Choose light or dark for each gym screen, with readable logos, climb details and leaderboards. ([#8110](https://github.com/boardsesh/boardsesh/pull/8110))

### Fixed

- See the last seven days of climbs lit on your wall. ([#8142](https://github.com/boardsesh/boardsesh/pull/8142))
- Repair merged gym links and keep your gym profile and photos current through your assistant. ([#8152](https://github.com/boardsesh/boardsesh/pull/8152))
  Choose MoonBoard setups, including Masters 2019 and screw-on feet.
- MoonBoard black holds and grid letters are now easy to see on boardsesh.com ([#8153](https://github.com/boardsesh/boardsesh/pull/8153))
- Ungraded climbs show clean page titles and share previews. ([#8143](https://github.com/boardsesh/boardsesh/pull/8143))
- Open Gym analytics from your gym page without leaving the app. Find reporting time-zone setup above the charts when it is still needed. ([#8119](https://github.com/boardsesh/boardsesh/pull/8119))
- Tapping the climb in the bar above your tabs now slides the player up like any other climb, and fast open-and-close no longer freezes the app ([#8127](https://github.com/boardsesh/boardsesh/pull/8127))
- On iPhone Duo, the Climbs buttons on the side no longer overlap the tab bar. Create a climb lives in the ⋯ menu there. ([#8125](https://github.com/boardsesh/boardsesh/pull/8125))
- Climb actions open beside the three-dot button or your pointer in the browser. ([#8117](https://github.com/boardsesh/boardsesh/pull/8117))
- Climb grades line up at the right edge in your browser. ([#8114](https://github.com/boardsesh/boardsesh/pull/8114))
- Get an email link to your bug report when using Hide My Email. ([#8113](https://github.com/boardsesh/boardsesh/pull/8113))

## 2026-11-23

### New

- Every gym now has its own page in the app: its boards, who runs it, and how to claim it. ([#8053](https://github.com/boardsesh/boardsesh/pull/8053))
  Gym staff can take a climber's board off their gym without deleting it, and see who added each board.
  Every gym shows who runs it, and gym staff can claim their listing from the gym page.
  Removing a board you follow no longer looks like deleting it. Delete now says it's for everyone, and your logged sends stay.
  Can't edit a board or gym? The screen now says who can.
- Gym staff now take a climber's board off their gym's listing instead of deleting it. The climber keeps their board. ([#8051](https://github.com/boardsesh/boardsesh/pull/8051))
  A board a gym took off its listing stays off, even after the next board sync.
- Climbing in German or Italian? Grades now show in Font by default. You can switch back to V-grades in settings. ([#8093](https://github.com/boardsesh/boardsesh/pull/8093))
- Climb, board and playlist pages show the official App Store or Google Play badge on your phone ([#8096](https://github.com/boardsesh/boardsesh/pull/8096))
- On your phone the header no longer repeats the app link while the page's own store badge is showing. ([#8097](https://github.com/boardsesh/boardsesh/pull/8097))
- Get the app straight from the App Store and Google Play badges on boardsesh.com, and scan the QR code on the home page to get it on your phone. ([#8049](https://github.com/boardsesh/boardsesh/pull/8049))
- Buttons on boardsesh.com have cleaner rounded corners. ([#8041](https://github.com/boardsesh/boardsesh/pull/8041))
- Climb pages on the website are easier to read: a darker background, bolder titles and one clear button. ([#8026](https://github.com/boardsesh/boardsesh/pull/8026))

### Improved

- Gym kiosk screens match the new near-black look ([#8068](https://github.com/boardsesh/boardsesh/pull/8068))
- Climbing in Spanish or French? Grades now show in Font by default. You can switch back to V-grades in settings. ([#8088](https://github.com/boardsesh/boardsesh/pull/8088))
- Find public spray walls by name, town or nearby location on the website. ([#8050](https://github.com/boardsesh/boardsesh/pull/8050))

### Fixed

- Browse climbs straight from each board layout. ([#8057](https://github.com/boardsesh/boardsesh/pull/8057))
  Find more climbs around your grade when shared-hold matches run out.
- Open spray-wall climbs from beta links without hitting a missing page. ([#8076](https://github.com/boardsesh/boardsesh/pull/8076))
- Training-app 4x4 workouts show clearer round numbers and name your rest between rounds. ([#7839](https://github.com/boardsesh/boardsesh/pull/7839))
- The climb on the wall now matches the other cards in Board options. ([#7935](https://github.com/boardsesh/boardsesh/pull/7935))
- Browse climbs and log sends with your mouse and keyboard. ([#8018](https://github.com/boardsesh/boardsesh/pull/8018))
  Browser forms open within reach, without dragging to expand them.
- Find climbing venues in the gym directory without personal home walls in the results. ([#8017](https://github.com/boardsesh/boardsesh/pull/8017))
- Find your board by its real layout, then find a wall. ([#7906](https://github.com/boardsesh/boardsesh/pull/7906))
- Choose whether each partner workout block moves on after a fall or waits until you send. ([#7831](https://github.com/boardsesh/boardsesh/pull/7831))
- Climb lists and climb pages on boardsesh.com no longer get stuck on "page not found" after a hiccup ([#8027](https://github.com/boardsesh/boardsesh/pull/8027))

## 2026-11-22

### New

- Clean up your gym's board list with Delete in Manage gym on the website. ([#8007](https://github.com/boardsesh/boardsesh/pull/8007))

### Improved

- See your Spraywall photos in the board picker on web and mobile, including walls ready for review. ([#8014](https://github.com/boardsesh/boardsesh/pull/8014))
- Draw holds back to back and keep progress during longer editing sessions. ([#8009](https://github.com/boardsesh/boardsesh/pull/8009))
- Keep Add holds below your painting tools without shrinking the wall. ([#8006](https://github.com/boardsesh/boardsesh/pull/8006))
- Keep your climb and hold edits safe through restarts, account changes and interrupted saves. ([#8005](https://github.com/boardsesh/boardsesh/pull/8005))
- Add missing Spraywall holds while setting without losing your climb. ([#8002](https://github.com/boardsesh/boardsesh/pull/8002))
  Pick up unfinished hold edits after locking or restarting your device.

### Fixed

- Large Tension logbook imports can finish without restarting from scratch. If a board import stops, Connected apps shows an error so you can retry. ([#8016](https://github.com/boardsesh/boardsesh/pull/8016))
- Reply to your bug reports without reloading your whole report history. ([#8004](https://github.com/boardsesh/boardsesh/pull/8004))

## 2026-11-21

### New

- Keep track of your bug reports and reply to the Boardsesh crew without leaving the app. ([#7991](https://github.com/boardsesh/boardsesh/pull/7991))

### Fixed

- Board downloads recover more reliably after interrupted connections. ([#7992](https://github.com/boardsesh/boardsesh/pull/7992))
- Bug reports from Sign in with Apple accounts no longer trigger undeliverable acknowledgement emails. ([#7990](https://github.com/boardsesh/boardsesh/pull/7990))
- Keep your queue within reach from the desktop mini-player while browsing any tab. ([#7978](https://github.com/boardsesh/boardsesh/pull/7978))
- Follow a climb to its setter with links you can tap. Buttons stay readable when hovered. ([#7939](https://github.com/boardsesh/boardsesh/pull/7939))
- See your climb's colours in the frosted driving button in your browser. ([#7974](https://github.com/boardsesh/boardsesh/pull/7974))
- Browse climbs with Previous and Next beside Tick when using a mouse. ([#7963](https://github.com/boardsesh/boardsesh/pull/7963))

## 2026-11-20

### App update

A new version shipped to the Play Store.

### Improved

- Share your profile or a gym with your crew. Shared profile and session links open the right screen. ([#7953](https://github.com/boardsesh/boardsesh/pull/7953))
- Open a planned 4×4 with rounds and rests ready to climb. ([#7933](https://github.com/boardsesh/boardsesh/pull/7933))
  Send your round progress back to your training planner.
  Climb without a forced ten-second changeover when rest is off.
  Keep round progress when you resume on another phone.

### Fixed

- Get clear Bluetooth permission help when your browser blocks board connections. ([#7964](https://github.com/boardsesh/boardsesh/pull/7964))
- See when someone else takes the board, with a brief message in the light button. Bluetooth error messages now explain the disconnect and how to try again. ([#7952](https://github.com/boardsesh/boardsesh/pull/7952))
- Find your gym without sharing your location in the browser. ([#7956](https://github.com/boardsesh/boardsesh/pull/7956))
  Sign out directly from your account menu.
  See setup steps when your browser cannot connect to your board.
- Get a clear message when Bluetooth authentication drops your board connection, with your board remembered for another try. ([#7941](https://github.com/boardsesh/boardsesh/pull/7941))
- Find the gym map beside Search and tap filters reliably. ([#7944](https://github.com/boardsesh/boardsesh/pull/7944))
- Read the Chinese spray-wall tool guide without sideways scrolling. ([#7940](https://github.com/boardsesh/boardsesh/pull/7940))
- Install Boardsesh on more Android devices. ([#7931](https://github.com/boardsesh/boardsesh/pull/7931))
- Tap the player's Logbook above your phone's home gesture area. ([#7895](https://github.com/boardsesh/boardsesh/pull/7895))
- See how many climbers logged a send on a spray-wall climb, in your language. ([#7904](https://github.com/boardsesh/boardsesh/pull/7904))
- Choose your privacy settings in a smaller notice that leaves the homepage visible. ([#7881](https://github.com/boardsesh/boardsesh/pull/7881))

## 2026-11-19

### App update

A new version shipped to the App Store and Play Store.

### New

- Help improve Chinese climbing terms from the welcome, Account, or General settings. ([#7927](https://github.com/boardsesh/boardsesh/pull/7927))
- Swiping between climbs keeps your wall still and fades the holds, even without the GPU board. ([#7835](https://github.com/boardsesh/boardsesh/pull/7835))
- Use Boardsesh in Simplified Chinese. ([#7898](https://github.com/boardsesh/boardsesh/pull/7898))
  A Chinese welcome shows how to help improve climbing terms.
- See Boardsesh in action from the homepage. Check your board and bring your logbook before installing. ([#7883](https://github.com/boardsesh/boardsesh/pull/7883))
- Swiping between climbs now fades the wall button's lights in place, following your finger like the board does. ([#7884](https://github.com/boardsesh/boardsesh/pull/7884))
- Plan a board workout with your AI assistant using your climbing history or a training screenshot. Download the local connector from GitHub Releases after it ships. ([#7840](https://github.com/boardsesh/boardsesh/pull/7840))

### Improved

- Bring your session recaps, recorded time and workouts into connected apps. ([#7910](https://github.com/boardsesh/boardsesh/pull/7910))

### Fixed

- Keep your app connection link intact while sign-in finishes loading. ([#7911](https://github.com/boardsesh/boardsesh/pull/7911))
- Share a session recap with your crew straight from its header. ([#7908](https://github.com/boardsesh/boardsesh/pull/7908))
- Use Boardsesh in Simplified Chinese, with Chinese App Store and Google Play listings. ([#7902](https://github.com/boardsesh/boardsesh/pull/7902))
- Connect to your crew's board when a crewmate cancels or loses their connection. ([#7897](https://github.com/boardsesh/boardsesh/pull/7897))
  Keep virtual-wall control while session history catches up.
- Climbs stay visible when your phone takes longer to prepare effects. ([#7893](https://github.com/boardsesh/boardsesh/pull/7893))
- GPU drawing starts only when needed, and the wall button recovers if its glow cannot render. ([#7889](https://github.com/boardsesh/boardsesh/pull/7889))
- Open a shared climb or playlist and get straight to the app. Browse clearer gym listings and find board troubleshooting faster. ([#7882](https://github.com/boardsesh/boardsesh/pull/7882))
- See who runs Boardsesh, how it stays free, and what happens when you link a board account. ([#7879](https://github.com/boardsesh/boardsesh/pull/7879))

## 2026-11-18

### App update

A new version shipped to the App Store and Play Store.

### New

- Turn the last-seconds countdown buzz off, and choose whether your rest shows on the Lock Screen, right from Settings › Timers. ([#7812](https://github.com/boardsesh/boardsesh/pull/7812))
- Your workout builder always offers 4x4, Limit Bouldering and On the Minute, even right after opening the app. ([#7818](https://github.com/boardsesh/boardsesh/pull/7818))
- Pyramids can come back down on the same climbs. Turn on Same climbs down to retrace your way up. ([#7822](https://github.com/boardsesh/boardsesh/pull/7822))
- Secondary buttons read as buttons now, with plain text beside the main violet one ([#7801](https://github.com/boardsesh/boardsesh/pull/7801))
- Back to your projects: climbs you tried and haven't sent yet sit on Home, one tap from the wall ([#7759](https://github.com/boardsesh/boardsesh/pull/7759))

### Improved

- Bring your Kilter or Tension sends to Boardsesh with a guide to linking your account or importing an old Kilter export. ([#7874](https://github.com/boardsesh/boardsesh/pull/7874))
- See how Climbdex and BoardLib helped get Boardsesh off the ground in Acknowledgements. ([#7836](https://github.com/boardsesh/boardsesh/pull/7836))
- Swipe between climbs on Android with fewer accidental scrolls. ([#7813](https://github.com/boardsesh/boardsesh/pull/7813))
- Open a workout from your connected training app and climb it in Boardsesh. ([#7776](https://github.com/boardsesh/boardsesh/pull/7776))
  Keep your connected training app up to date with your logbook.

### Fixed

- Keep browsing when a climb menu's closing animation is interrupted. ([#7843](https://github.com/boardsesh/boardsesh/pull/7843))
- Apps you connect see only the climbs from the workout they sent you, counted on the blocks you climbed them in. ([#7832](https://github.com/boardsesh/boardsesh/pull/7832))
- Workout cards in the feed and on your Sessions list now show the target grade on your board's scale, so a MoonBoard 6A+ workout reads V3, same as the session itself. ([#7821](https://github.com/boardsesh/boardsesh/pull/7821))
- Workouts from your training apps fill up more often: when a grade is thin, Boardsesh picks from the grade next to it, and a V4 block uses both of the board's V4 grades. ([#7824](https://github.com/boardsesh/boardsesh/pull/7824))
  Adding a training app's workout to a session you're already climbing skips climbs already in your queue. If your own workout is waiting for Start, the rest timer waits too.
- With Reduce Motion on, holds fade together when you swipe between climbs. ([#7833](https://github.com/boardsesh/boardsesh/pull/7833))
- A climb you logged during a workout now lands on the right block, even when it saves after the session ends. ([#7819](https://github.com/boardsesh/boardsesh/pull/7819))
- Resume a partner workout after restarting Boardsesh, with your progress and timer intact. ([#7823](https://github.com/boardsesh/boardsesh/pull/7823))
  Crew workouts keep your private notes and board name to you.

## 2026-11-17

### App update

A new version shipped to the App Store and Play Store.

### New

- Home now opens with your session and climbs at your level, unsent ([#7754](https://github.com/boardsesh/boardsesh/pull/7754))
  The Session card shows your last workout, one tap from starting again
- See your week on Home: the days you climbed, your sends, and how many weeks you've kept it going ([#7714](https://github.com/boardsesh/boardsesh/pull/7714))
  New personal bests show up on Home, one tap from the climb
- Swiping between climbs, holds both climbs share now dim and return with the rest ([#7740](https://github.com/boardsesh/boardsesh/pull/7740))
- New GPU acceleration switch in Settings > Board. Turn it off if the board flickers or stutters on your phone. ([#7744](https://github.com/boardsesh/boardsesh/pull/7744))
- Swiping to the next climb now swaps only the holds that change, just like your wall. ([#7725](https://github.com/boardsesh/boardsesh/pull/7725))
- Spraywall "maybe" holds stand out in mint, clear of every grade colour ([#7721](https://github.com/boardsesh/boardsesh/pull/7721))
- A brighter, richer violet across the app, with selected items easier to spot ([#7711](https://github.com/boardsesh/boardsesh/pull/7711))
- Set your Spraywall's LED brightness once for everyone at the wall. ([#7454](https://github.com/boardsesh/boardsesh/pull/7454))
  Your Spraywall's LEDs can switch off by themselves after 15 minutes to 2 hours.
  Find your Spraywall's WLED controller on your Wi-Fi in one tap.
  Until every phone at a Spraywall has this update, a phone without it resets the brightness and cancels auto-off whenever it lights a climb.

### Improved

- Lit holds draw straight from the GPU, without a slower image first ([#7746](https://github.com/boardsesh/boardsesh/pull/7746))

### Fixed

- Shorter, clearer tips when you start out: each one says what to tap and what you get. ([#7757](https://github.com/boardsesh/boardsesh/pull/7757))
- Closing the player with a swipe no longer makes your climb list jump in size ([#7755](https://github.com/boardsesh/boardsesh/pull/7755))
- Lit holds show again on the Aura board look on some Android phones, including the Galaxy S26 Ultra. ([#7753](https://github.com/boardsesh/boardsesh/pull/7753))
- Swiping to the next climb fades its holds in smoothly, without the mid-fade stutter ([#7742](https://github.com/boardsesh/boardsesh/pull/7742))
- Flicking back and forth through climbs no longer flashes the wall at full brightness ([#7750](https://github.com/boardsesh/boardsesh/pull/7750))
  Flick back mid-swipe and the wall fades straight back to your climb
  Flick past a climb and it stays dim on the wall as you go by
- Swiping between climbs on Android no longer stutters mid-fade while the next climb loads ([#7739](https://github.com/boardsesh/boardsesh/pull/7739))
- Swiping between climbs lands smoothly, and the name and grade stay in step. ([#7720](https://github.com/boardsesh/boardsesh/pull/7720))
  VoiceOver reads each climb's name and grade as you swipe.
- The board no longer flickers smaller after you swipe to a climb with a long name. ([#7716](https://github.com/boardsesh/boardsesh/pull/7716))
- The board holds its size when you swipe between climbs. ([#7708](https://github.com/boardsesh/boardsesh/pull/7708))
- Signing out no longer fails now and then while another phone opens the app. ([#7703](https://github.com/boardsesh/boardsesh/pull/7703))
- Your board keeps the right holds lit through fast swipes. ([#7644](https://github.com/boardsesh/boardsesh/pull/7644))

## 2026-11-16

### New

- Selected options across the app share one look: a soft purple wash, the same as the climb you're on ([#7677](https://github.com/boardsesh/boardsesh/pull/7677))
- The Boards sheet lists your gym's walls together, with the one you're on marked ([#7643](https://github.com/boardsesh/boardsesh/pull/7643))
  Your boards is a quick list, so every board you own is one tap away
  Walking into another gym? The board in front of you is offered first
- Text follows your iPhone's Larger Text setting the way Apple's own apps do ([#7635](https://github.com/boardsesh/boardsesh/pull/7635))
- The browser app now reloads when your account changes in another tab, so you never see someone else's logbook. ([#7632](https://github.com/boardsesh/boardsesh/pull/7632))
- On boardsesh.com, switching accounts in one tab now refreshes your other tabs, so they never show the last account's data. ([#7634](https://github.com/boardsesh/boardsesh/pull/7634))
- Cleaner screens on iOS 26: the grey band behind the top bar is gone ([#7603](https://github.com/boardsesh/boardsesh/pull/7603))
- The Boards list finds the board in front of you on its own ([#7580](https://github.com/boardsesh/boardsesh/pull/7580))
  Add a board or a Spraywall from the + at the top of Boards
  Walls at your gym sit right under the one you're on

### Improved

- A new profile photo now saves even if you leave Edit profile before it finishes. ([#7672](https://github.com/boardsesh/boardsesh/pull/7672))
- A half-written comment is still there when you reopen the comments sheet. ([#7671](https://github.com/boardsesh/boardsesh/pull/7671))

### Fixed

- Session recaps keep grades and climb names clear of navigation controls. ([#7628](https://github.com/boardsesh/boardsesh/pull/7628))
- Deleting your own climb from a list works again. ([#7599](https://github.com/boardsesh/boardsesh/pull/7599))
  A name change, vote or report now finishes even if you leave the screen straight away.
  A profile save with a new photo is still cancelled if you leave before it finishes.
- Your set climbs get their own My climbs playlist in Discover. Pin it, play it, and find new saves straight away. ([#7602](https://github.com/boardsesh/boardsesh/pull/7602))
- Dismiss the bottom-bar hint by tapping its text or the larger ×. ([#7601](https://github.com/boardsesh/boardsesh/pull/7601))
- The Climbs list no longer goes blank after you pick a grade ([#7570](https://github.com/boardsesh/boardsesh/pull/7570))
- Your wall's hold photos appear when Android opens the bundled app offline. ([#7573](https://github.com/boardsesh/boardsesh/pull/7573))
- Board previews load more reliably, and browser climb lists support vertical touch scrolling. ([#7571](https://github.com/boardsesh/boardsesh/pull/7571))

## 2026-11-15

### App update

A new version shipped to the App Store and Play Store.

### New

- Android climbers get a steady wall with softer climb transitions and an expanding glow when setting holds. ([#7556](https://github.com/boardsesh/boardsesh/pull/7556))
- Browse climbs on a steady wall with softer swipe transitions. ([#7542](https://github.com/boardsesh/boardsesh/pull/7542))
  Set holds with brief lighting feedback, and zoom across the full board area.
- Your wall’s lights now breathe and glide between climbs on Android 13+. ([#7541](https://github.com/boardsesh/boardsesh/pull/7541))

### Fixed

- Comment drafts stay with the thread where you typed them. ([#7554](https://github.com/boardsesh/boardsesh/pull/7554))
- See the highlighted climb's name, grade and send status on Home session cards again. ([#7538](https://github.com/boardsesh/boardsesh/pull/7538))
- Your selected board stays selected when an earlier angle save finishes. ([#7539](https://github.com/boardsesh/boardsesh/pull/7539))

## 2026-11-13

### App update

A new version shipped to the App Store and Play Store.

### New

- Your Android lock screen card now glows with your climb's colours. ([#7352](https://github.com/boardsesh/boardsesh/pull/7352))
- Preview a home-wall panel layout before buying its CNC build pack. ([#5236](https://github.com/boardsesh/boardsesh/pull/5236))
- Try Bluetooth setup with clearly labeled beta firmware on a compatible WLED controller. ([#7472](https://github.com/boardsesh/boardsesh/pull/7472))
- Choose Bluetooth for a Spraywall with a compatible WLED controller. ([#7468](https://github.com/boardsesh/boardsesh/pull/7468))

### Improved

- Old web import links now open your board accounts in the app. ([#7491](https://github.com/boardsesh/boardsesh/pull/7491))
- Climb pages use less data when you open a shared link. ([#7479](https://github.com/boardsesh/boardsesh/pull/7479))
- The help pages are easier to read, with big app screenshots beside each step ([#7269](https://github.com/boardsesh/boardsesh/pull/7269))

### Fixed

- Change your board angle from a larger, easier-to-read button in the Climbs toolbar on Android and browser. ([#7353](https://github.com/boardsesh/boardsesh/pull/7353))
- A calmer tick sheet on Android: angle and date tuck away until you need them ([#7347](https://github.com/boardsesh/boardsesh/pull/7347))

## 2026-11-12

### Improved

- The help guides are shorter and explain what driving the wall means and where a swipe takes you ([#7264](https://github.com/boardsesh/boardsesh/pull/7264))

## 2026-11-11

### App update

A new version shipped to the App Store and Play Store.

### New

- Holes and LEDs follow your finger while you set up your Spraywall's lights. ([#7377](https://github.com/boardsesh/boardsesh/pull/7377))
  Fix which LEDs light a hold when the photo gets it wrong.
  Map the cable by lighting each LED and tapping it on the photo.
  See your Spraywall light up while you create a route.
- Sign in on the website with your email in any capitals. ([#7426](https://github.com/boardsesh/boardsesh/pull/7426))
- Share previews now carry the Boardsesh icon, and links to the site show the logo again ([#7417](https://github.com/boardsesh/boardsesh/pull/7417))

### Improved

- Connect your Spraywall to WLED and mark holes on a zoomable wall photo. ([#7341](https://github.com/boardsesh/boardsesh/pull/7341))
  Lay out LEDs and cable, including skipped lights.
  Test holes or holds, then illuminate routes with their hold colors.
  Set it up once and every climber at the wall can light it.

### Fixed

- Android Filters opens halfway, uses native controls, and keeps your grade rail. ([#7318](https://github.com/boardsesh/boardsesh/pull/7318))
- Deleted or reset accounts now sign out cleanly on your other devices instead of looking signed in. ([#7422](https://github.com/boardsesh/boardsesh/pull/7422))

## 2026-11-10

### New

- Shared climbs now show the full grade in search results and small previews ([#7410](https://github.com/boardsesh/boardsesh/pull/7410))
- Shared playlists, profiles, setters, sessions, gyms and boards now show a real lit climb in chat previews ([#7389](https://github.com/boardsesh/boardsesh/pull/7389))
  Invite links show who you'd be climbing with and on which board
- Verified climbs get their own quick filter, right after Grade ([#7388](https://github.com/boardsesh/boardsesh/pull/7388))
  Combine Verified with Liked or My drafts; other boards call it Benchmarks
- Links to Boardsesh pages now show a lit board in chat and social previews ([#7383](https://github.com/boardsesh/boardsesh/pull/7383))
- Kilter climbs now carry Kilter's own Verified mark ([#7359](https://github.com/boardsesh/boardsesh/pull/7359))
  Find them in Filter under Collection, or use Verified only in a workout

### Fixed

- Error, warning and success messages on boardsesh.com are readable again. A failed sign-in now tells you what went wrong. ([#7391](https://github.com/boardsesh/boardsesh/pull/7391))
- Fewer failed loads in the app when Boardsesh is busy. ([#7381](https://github.com/boardsesh/boardsesh/pull/7381))

## 2026-11-09

### New

- Follow playlists and setters with one tap on a smaller icon ([#7344](https://github.com/boardsesh/boardsesh/pull/7344))
  Share any public playlist or setter with your crew

### Fixed

- Email verification links now bring you back to Boardsesh instead of a dead page. ([#7362](https://github.com/boardsesh/boardsesh/pull/7362))
- Old sessions stop working after account deletion. Sign-in recovers when a connection outage clears. ([#7350](https://github.com/boardsesh/boardsesh/pull/7350))

## 2026-11-08

### New

- A new neutral near-black dark theme on Android, and a cleaner, less purple light mode. ([#7333](https://github.com/boardsesh/boardsesh/pull/7333))
- The Climbs screen on Android gives your list more room ([#7330](https://github.com/boardsesh/boardsesh/pull/7330))
  A slimmer header, with the climb on the wall right in the top bar, thumbnail and all
  Create a climb now lives in the ⋮ menu on Android phones
- On Android, the tab bar tucks away while you scroll climbs, so you see more of the list. Scroll up to get it back. ([#7328](https://github.com/boardsesh/boardsesh/pull/7328))

### Fixed

- Sheets on Android now match the app's colours instead of your wallpaper. ([#7332](https://github.com/boardsesh/boardsesh/pull/7332))
- New Kilter climbs can finish syncing across board layouts. ([#7334](https://github.com/boardsesh/boardsesh/pull/7334))

## 2026-11-07

### New

- The Android tab bar is slimmer, so you see more climbs. ([#7325](https://github.com/boardsesh/boardsesh/pull/7325))
- On Android, the climb you're on now sits in a floating card with the same controls as iPhone. ([#7326](https://github.com/boardsesh/boardsesh/pull/7326))

### Fixed

- Add screenshots while typing reports or test notes, and close drafts without getting stuck. ([#7314](https://github.com/boardsesh/boardsesh/pull/7314))
- Open climbs quickly on Android while keeping the sheet motion. ([#7317](https://github.com/boardsesh/boardsesh/pull/7317))

## 2026-11-05

### New

- Get a key for your Spraywall's projector or display without picking a Kilter or Tension board. ([#7276](https://github.com/boardsesh/boardsesh/pull/7276))

### Improved

- Got a laser or LED box that lights climbs over the internet? Turn on "Lit by a wall device" in Edit board and your crew can put climbs up without Bluetooth ([#7271](https://github.com/boardsesh/boardsesh/pull/7271))

### Fixed

- The board angle stays on the Climbs header, next to your avatar ([#7295](https://github.com/boardsesh/boardsesh/pull/7295))
  The climb on the wall shows its name, grade and who lit it; swipe it left to hide it
  New climb is in the ⋯ menu on Climbs
- Keep finding nearby gyms when the Android map won't load, with a larger list and a map retry. ([#7292](https://github.com/boardsesh/boardsesh/pull/7292))

## 2026-11-03

### App update

A new version shipped to the App Store and Play Store.

### New

- Privacy choices on the website now covers ad measurement with Meta and Reddit, and you can switch it off there anytime. ([#7258](https://github.com/boardsesh/boardsesh/pull/7258))

### Improved

- Laser and LED add-ons can now light your private spray walls using your controller key ([#7263](https://github.com/boardsesh/boardsesh/pull/7263))
- Put a climb Up next straight from the player, including on fixed-angle walls. ([#7255](https://github.com/boardsesh/boardsesh/pull/7255))
  Choose Play next instead of Angle in the player's button settings.
- The help pages are easier to read, with clearer guide cards and framed app screenshots ([#7262](https://github.com/boardsesh/boardsesh/pull/7262))
- The support banner on boardsesh.com now says every contribution helps, once off or monthly. ([#7267](https://github.com/boardsesh/boardsesh/pull/7267))
- With VoiceOver or TalkBack on, Undo after clearing your queue waits 80 seconds and your screen reader lands right on it. ([#7244](https://github.com/boardsesh/boardsesh/pull/7244))
- When someone takes the board while you drive, your phone tells you who ([#7234](https://github.com/boardsesh/boardsesh/pull/7234))
  A board that drops mid-drive now says so, beside the climb
- With a queue going, the player tells you where your next swipe goes: "Up next · 2 of 4 · then Projects". ([#7239](https://github.com/boardsesh/boardsesh/pull/7239))
  Your first swipe through search results or a playlist says how many climbs wait in Up next.
  A light tick when a swipe leaves your queue and picks your list back up.
  At the end of a list, "Back to your queue" names the climb it takes you back to.
  Screen readers hear which list Next and Previous walk, in the player and the mini player.
- Can't find your board? Tips show 5 seconds into the scan while it keeps looking. ([#7233](https://github.com/boardsesh/boardsesh/pull/7233))
  Browse for now closes the board picker so you can keep picking climbs.
  The Bluetooth scan on the Boards tab shows the same tips.
- Your queue now shows what's on, what's up next, and the list your swipes carry on with ([#7238](https://github.com/boardsesh/boardsesh/pull/7238))
  Popular climbs on your board sit in their own section, apart from your list

### Fixed

- Long climb names scroll again in the player. ([#7254](https://github.com/boardsesh/boardsesh/pull/7254))
- Said no to Bluetooth by mistake on Android? Tap Try again and get asked once more. ([#6073](https://github.com/boardsesh/boardsesh/pull/6073))
- Grade charts on your profile and session pages show full grades like V10, never "V…" ([#7231](https://github.com/boardsesh/boardsesh/pull/7231))
- Tap any lightbulb while you drive the wall and it just stops driving. Your board stays connected; tap again to disconnect. ([#7252](https://github.com/boardsesh/boardsesh/pull/7252))
- Playlists you delete stay deleted, even ones synced from Kilter. ([#7249](https://github.com/boardsesh/boardsesh/pull/7249))
- Play next on a climb you already did now really comes up next, even mid-list. ([#7251](https://github.com/boardsesh/boardsesh/pull/7251))
  Climb still skipped from an older version? Tap Play next on it once more.
- Tap Next or Previous on your Lock Screen as your drive runs out, and the board stays connected. ([#7242](https://github.com/boardsesh/boardsesh/pull/7242))
- Climbs opened from your Logbook, the home feed, or a notification now show their real matching and feet rules on Woods. Tapping a notification for a no-match climb shows its ⊘ again, and Logbook and session rows now show campus, any-feet and no-kickboard badges. ([#5257](https://github.com/boardsesh/boardsesh/pull/5257))

## 2026-11-02

### App update

A new version shipped to the App Store and Play Store.

### Improved

- Learn preview browsing and Put on board from fresh Help clips. ([#7232](https://github.com/boardsesh/boardsesh/pull/7232))
- Clear your queue from the ⋯ menu in the queue. ([#7228](https://github.com/boardsesh/boardsesh/pull/7228))
- A climb you open from a link or notification while the app starts stays in the mini player. ([#7222](https://github.com/boardsesh/boardsesh/pull/7222))
- In a crew session, your drive starts only once your own wall lights, not a crewmate's. ([#7221](https://github.com/boardsesh/boardsesh/pull/7221))
- Hung up the board by mistake? Tap the bulb again within 10 minutes to reconnect, no board list. ([#7224](https://github.com/boardsesh/boardsesh/pull/7224))
  Kilter boxes that show up as plain "Kilter Board" are remembered now, so the next tap reconnects.
- Always drive the wall keeps you driving the wall: every climb you pick lights while you're connected. ([#7218](https://github.com/boardsesh/boardsesh/pull/7218))
  It replaces the two lighting switches. If you had either on, it's on for you.
  A MoonBoard now stops driving like any board: after your Stop driving after time (45 seconds to start with), and in a crew only with In a session too on.
  If you had changed the MoonBoard's own timer, your Stop driving after choice applies now.
- The mini player's bulb shows a ring that empties as your drive runs out. ([#7213](https://github.com/boardsesh/boardsesh/pull/7213))
  On the Lock Screen and in the Dynamic Island, the draining ring alone shows the time left.
- The climb on the wall now stays at the top of Climbs for an hour after it's lit, even when it's your own pick. ([#7216](https://github.com/boardsesh/boardsesh/pull/7216))
  Tap × to hide it. It stays hidden until a different climb goes up.
- Help pages now explain browsing before lighting and how long Put on board keeps lighting. ([#7207](https://github.com/boardsesh/boardsesh/pull/7207))
  Settings › Board links straight to how driving the wall works.
  Replay walkthrough brings back the card about previews and the frosted button.
- Hold a climb or tap ⋯ for the same menu, with the climb lifted above the list. ([#7205](https://github.com/boardsesh/boardsesh/pull/7205))
- Your Lock Screen and notification show how long picks keep lighting the wall. ([#7203](https://github.com/boardsesh/boardsesh/pull/7203))
  Next and Previous on the Lock Screen keep the countdown going.
  Driving the wall shows a full amber bulb, so you know every pick lights.
- Browse climbs without lighting the wall: a tap shows the climb, Put on board lights it. ([#7188](https://github.com/boardsesh/boardsesh/pull/7188))
  Put on board drives the wall: every climb you pick lights until 45 s after the last one. A MoonBoard drives until you stop.
  Choose when driving stops in Settings › Board, and whether Bluetooth lets go when it does.
  The mini player keeps the climb you last opened.
  Swipe the button left to drive the wall for the whole session.
- The support page button now reads "Support us". ([#7204](https://github.com/boardsesh/boardsesh/pull/7204))

### Fixed

- On Android, a board that misses your first Connect tap now gets a second try on its own. ([#4153](https://github.com/boardsesh/boardsesh/pull/4153))
  When the app moves you to another board and can't reach it, the message now says so.
- Swiping keeps going past the end of your queue again. ([#7230](https://github.com/boardsesh/boardsesh/pull/7230))
  Swipe back after your queue and you retrace it, climb by climb.
- Tap the glowing bulb on your Lock Screen to stop driving the wall ([#7214](https://github.com/boardsesh/boardsesh/pull/7214))
  Tap to reconnect on the Lock Screen gets your board back, or tells you why it couldn't
- Swiping to the next climb works even while its holds are still loading. ([#7210](https://github.com/boardsesh/boardsesh/pull/7210))
- Your MoonBoard and older Kilter boxes show up in the board list again. ([#7202](https://github.com/boardsesh/boardsesh/pull/7202))
  Boards you haven't connected to before are listed too.

## 2026-11-01

### New

- Log your sends with a bigger Tick, and share climbs straight from the drawer. ([#7193](https://github.com/boardsesh/boardsesh/pull/7193))
  Swipe between climbs, or bring Previous and Next back in View options.
  Log earlier climbs from Queue without losing your place.
- The board button frosts only while your swipes light climbs. ([#7170](https://github.com/boardsesh/boardsesh/pull/7170))

### Fixed

- Support Boardsesh stays open when you tap it from Account on iPhone. ([#7199](https://github.com/boardsesh/boardsesh/pull/7199))

## 2026-10-31

### Improved

- Clearer help for the wall button ([#7177](https://github.com/boardsesh/boardsesh/pull/7177))
  Learn when changing climbs lights the wall, how to start driving, and how to stop without disconnecting.
- Save climbs, sends and grades on your spray wall offline. ([#6911](https://github.com/boardsesh/boardsesh/pull/6911))
  Try your crew's drafts on walls you can access.

### Fixed

- Busy-wall questions name whoever put the climb up, even when someone else queued it. ([#7179](https://github.com/boardsesh/boardsesh/pull/7179))
- Italian climbers can read draft save messages and support choices in Italian. ([#7178](https://github.com/boardsesh/boardsesh/pull/7178))
- Your board’s controls carry the climb’s hold colours, including before you connect. Walls without lights keep their current colours. ([#7175](https://github.com/boardsesh/boardsesh/pull/7175))
- See when a climb was last on the wall, and swipe its capsule away. ([#7169](https://github.com/boardsesh/boardsesh/pull/7169))
  Your climb's hold colours now fill its capsule while you hold the board.
- On a US iPhone, Acknowledgements now links straight to the Boardsesh support page ([#7172](https://github.com/boardsesh/boardsesh/pull/7172))
- Scroll climbs and your logbook without accidentally opening row actions. ([#7161](https://github.com/boardsesh/boardsesh/pull/7161))
- Scroll climbs and your logbook without accidentally opening row actions. ([#7165](https://github.com/boardsesh/boardsesh/pull/7165))
- Pick a board from the player without the screen flashing blank. ([#7159](https://github.com/boardsesh/boardsesh/pull/7159))
- Opening Boardsesh for the first time from a shared link no longer crashes after the privacy prompt ([#7153](https://github.com/boardsesh/boardsesh/pull/7153))
- The player no longer shows when a climb was last on the wall, so the controls stay uncluttered. ([#7157](https://github.com/boardsesh/boardsesh/pull/7157))

## 2026-10-30

### App update

A new version shipped to the App Store and Play Store.

### New

- Swipe the board button left to drive the wall: every climb you pick lights up, even in a crew session. ([#7138](https://github.com/boardsesh/boardsesh/pull/7138))
  The board button now says what it does: Put on board, Disconnect board. Tap "You are driving the wall" to go back to browsing.
- Your climbing calendar now shows months and weekdays, and tapping a day shows how many climbs you logged ([#7112](https://github.com/boardsesh/boardsesh/pull/7112))

### Improved

- At a gym with several boards, your first connection shows the board you picked. Search for any board still finds the rest. ([#7152](https://github.com/boardsesh/boardsesh/pull/7152))
  Calendar and board editing show the missing Italian labels.
- On Android, the notification's bulb shows "Connecting…" while it looks for your board ([#7099](https://github.com/boardsesh/boardsesh/pull/7099))
  With no saved board, the bulb opens Boardsesh so you can pick your board
- Your Live Activity bulb only reconnects a board paired successfully in the app. ([#7143](https://github.com/boardsesh/boardsesh/pull/7143))
- Rename your gym's boards and correct their settings from gym management. Boardsesh admins can also find registered boards in one searchable list. ([#7123](https://github.com/boardsesh/boardsesh/pull/7123))
- When a busy wall asks, Put mine up takes you straight to your climb's board. ([#7133](https://github.com/boardsesh/boardsesh/pull/7133))
- At a gym with several boards, a climb from another board shows "Put on Kilter" (or MoonBoard, Tension): one tap takes you there and lights it. ([#7117](https://github.com/boardsesh/boardsesh/pull/7117))
  Coming back to a board you already used reconnects without the board list.

### Fixed

- See recent climbing on your board, even without starting a session. ([#6617](https://github.com/boardsesh/boardsesh/pull/6617))
- Alone at the board, Put on board always gets you driving again ([#7146](https://github.com/boardsesh/boardsesh/pull/7146))
  Putting a climb up from search results keeps your place in the list
  On Android, swiping the wall button near the screen edge no longer closes the player
- Rapid avatar taps open one Account menu. ([#7132](https://github.com/boardsesh/boardsesh/pull/7132))
- Scrolling climb lists no longer stops and slides a row open halfway through ([#7108](https://github.com/boardsesh/boardsesh/pull/7108))
- Keep your wall feed updating after a connection failure, without switching boards. ([#7089](https://github.com/boardsesh/boardsesh/pull/7089))
- The tab underline on your Android profile now fits the tab name ([#7110](https://github.com/boardsesh/boardsesh/pull/7110))

## 2026-10-29

### App update

A new version shipped to the App Store and Play Store.

### New

- On an unfolded iPhone Duo, the mini player is a slim capsule and your heart and share buttons stay in view. ([#7094](https://github.com/boardsesh/boardsesh/pull/7094))
- On iPad, Wall display is one tap away on the mini player. ([#7092](https://github.com/boardsesh/boardsesh/pull/7092))
- On iPad, the mini player's ⋯ has quick Playlist and Share buttons right next to the bar. ([#7090](https://github.com/boardsesh/boardsesh/pull/7090))
- On iPad the mini player works like Music's: skip on the left, log on the right, and ⋯ for everything else. ([#7086](https://github.com/boardsesh/boardsesh/pull/7086))
- Every Android tab now says where you are at the top, with your board or feed right under the title ([#6946](https://github.com/boardsesh/boardsesh/pull/6946))
  The top bar stays flat until you scroll, then shades in so the list reads cleanly underneath
- On a big iPad screen, the Climbs list shows two columns with bigger climb pictures, so you can see the holds before you tap ([#7054](https://github.com/boardsesh/boardsesh/pull/7054))
  Prefer one column? Switch it in Climb list settings
- Log every go of a 4x4 straight from the mini player: tap Fell or Sent without opening the climb ([#6995](https://github.com/boardsesh/boardsesh/pull/6995))

### Improved

- Share climbs with frosted hold colours and clearer climb details. ([#7105](https://github.com/boardsesh/boardsesh/pull/7105))
- On iPad in landscape with the bulb chosen, Put on the wall always sits fully on screen. ([#7073](https://github.com/boardsesh/boardsesh/pull/7073))
- Finding your board over Bluetooth works right after the app updates, no restart needed ([#7036](https://github.com/boardsesh/boardsesh/pull/7036))
- When the climber driving the wall turns off all its lights, the rest of the crew stops seeing that climb as on the wall. ([#7045](https://github.com/boardsesh/boardsesh/pull/7045))
  When your crew picks a climb your board can't light, nobody watching your board sees the previous climb as still on the wall.
- The Android notification's bulb now stops searching for a board that's off, tells you, and is ready for another tap ([#7088](https://github.com/boardsesh/boardsesh/pull/7088))
- The Android session notification no longer shows a black box or the previous climb's board. ([#7084](https://github.com/boardsesh/boardsesh/pull/7084))
- Opening your iPhone Duo with a climb up now shows it beside your tabs, not covering them ([#7071](https://github.com/boardsesh/boardsesh/pull/7071))
- At a gym with several boards, Connect now finds the board your climb is on, so a MoonBoard climb connects to the MoonBoard. ([#7077](https://github.com/boardsesh/boardsesh/pull/7077))
- A crewmate's workout now saves with the session, even when they leave early ([#7075](https://github.com/boardsesh/boardsesh/pull/7075))
- Switching between one and two columns on iPad keeps you on the climb you were reading ([#7070](https://github.com/boardsesh/boardsesh/pull/7070))

### Fixed

- Browse climbs without a refresh spinner appearing between goes. ([#7118](https://github.com/boardsesh/boardsesh/pull/7118))
- One big button under your climb says what the wall is doing and does it: Connect board, Put on the wall, You have the board ([#7017](https://github.com/boardsesh/boardsesh/pull/7017))
  When your swipes drive the board, the button glows with the colours of the climb's holds
  See who has the board at a glance: their face sits on the button
  In a crew, if someone puts a climb up while you browse, you choose to keep theirs or put yours up, without anything covering your buttons
  Nothing covers the climb any more
  Prefer the old lightbulb? Switch back in View options › Board control
- Filter chips on Android line up with the search bar and scroll all the way to the screen edge ([#7111](https://github.com/boardsesh/boardsesh/pull/7111))
- With VoiceOver on, the bar at the bottom opens the full player, and VoiceOver can now read the board and its buttons. ([#7098](https://github.com/boardsesh/boardsesh/pull/7098))
- Climb thumbnails on iPad stay put when you close the player ([#7096](https://github.com/boardsesh/boardsesh/pull/7096))
- Friends who join your session on your home wall see and light your wall, not a copy. ([#7049](https://github.com/boardsesh/boardsesh/pull/7049))
- Your mini player is now a slim capsule, centred under your climbs, on iPad and on an unfolded iPhone Duo. ([#7083](https://github.com/boardsesh/boardsesh/pull/7083))
- Scrolling climb lists feels steadier: rows no longer slide open while you scroll ([#7080](https://github.com/boardsesh/boardsesh/pull/7080))
- The Android session notification shows your climb's board again instead of a black box. ([#7040](https://github.com/boardsesh/boardsesh/pull/7040))
- Delete several logbook entries in a row without waiting ([#7044](https://github.com/boardsesh/boardsesh/pull/7044))
  Clear a whole day of entries for a climb with Delete all
- Mirror from the Live Activity now works on gym walls, too. ([#7051](https://github.com/boardsesh/boardsesh/pull/7051))
- On iPad, Log ascent opens with the climb's grade in view, not V0 ([#7072](https://github.com/boardsesh/boardsesh/pull/7072))
- Un-liking your last climb offline now shows 0 climbs on your Liked list. ([#7033](https://github.com/boardsesh/boardsesh/pull/7033))
- Previous and Next in the Android notification now light the whole climb on your MoonBoard ([#7034](https://github.com/boardsesh/boardsesh/pull/7034))
- The player bar on iPad sits centred, with its buttons evenly spaced ([#7053](https://github.com/boardsesh/boardsesh/pull/7053))
- Italian: if Sessions or Progress can't load, the error message now reads in Italian instead of English. ([#7032](https://github.com/boardsesh/boardsesh/pull/7032))
- Joining a crew's session at a gym puts you on the same wall, with its history. ([#7037](https://github.com/boardsesh/boardsesh/pull/7037))
- Your crew sees your name and photo when you host a session from an iPhone ([#7035](https://github.com/boardsesh/boardsesh/pull/7035))
- The last climb in a list stays clear of the bottom bar when it pops back up ([#7006](https://github.com/boardsesh/boardsesh/pull/7006))
  On iPad and iPhone Duo, the rest timer sits right above your current climb
  The Session screen hides the rest timer until it starts counting, so Start no longer sits on a waiting timer

## 2026-10-28

### New

- When something won't load, the screen now tells you what failed and whether it's our server, with a clear Try again button. ([#7021](https://github.com/boardsesh/boardsesh/pull/7021))
- Finish a workout and your session summary shows it block by block: every rep of your 4x4, what you sent, what you tried. Your session page and feed card show it too. ([#7002](https://github.com/boardsesh/boardsesh/pull/7002))
- Pick which buttons sit on the mini player (next, previous, mirror, favorite, queue, share, angle) and their order, in View options or Settings. ([#6952](https://github.com/boardsesh/boardsesh/pull/6952))
- Flip a climb from the mini player on Tension, Decoy and Woods boards ([#6967](https://github.com/boardsesh/boardsesh/pull/6967))
- Stand your iPhone Duo half open on a table and the board sits above the fold, with your tick and next buttons below it. ([#6992](https://github.com/boardsesh/boardsesh/pull/6992))
- On iPhone Duo, the mini player now has your heart, angle and share, so the player's buttons stay in reach ([#6961](https://github.com/boardsesh/boardsesh/pull/6961))
- Browse three board previews on one Waveshare using its buttons. ([#6989](https://github.com/boardsesh/boardsesh/pull/6989))
  Reconnect to compatible MoonBoard controllers that advertise a serial number.
- Find Boardsesh in Italian on the App Store and Google Play. ([#6973](https://github.com/boardsesh/boardsesh/pull/6973))
  Open Wall display from the Climbs menu on iPad.
- Share your gym with the crew by link while keeping it out of search and maps. ([#6985](https://github.com/boardsesh/boardsesh/pull/6985))

### Fixed

- Recognize your spray wall by its thumbnail in the quick switcher. ([#6969](https://github.com/boardsesh/boardsesh/pull/6969))
- The mini player's lightbulb stays beside the tick as the bar expands. ([#7012](https://github.com/boardsesh/boardsesh/pull/7012))
  Your tick keeps its normal color, even on climbs you've sent.
- Your saved MoonBoard keeps its own history with a serial-less controller. A Tension climb stops claiming it is lit when you switch to MoonBoard. ([#7011](https://github.com/boardsesh/boardsesh/pull/7011))
- Log mirrored climbs correctly from actions and queue history. ([#7007](https://github.com/boardsesh/boardsesh/pull/7007))
  Replay a queued climb with its saved mirror direction.
- Your saved MoonBoard keeps its own wall history when its controller has no serial. ([#7005](https://github.com/boardsesh/boardsesh/pull/7005))
- Next no longer brings back a climb you already did earlier in the session ([#6996](https://github.com/boardsesh/boardsesh/pull/6996))
- Connecting through the lightbulb finds the correct saved board before connecting. ([#6998](https://github.com/boardsesh/boardsesh/pull/6998))
  Waveshare QA fixtures now load their gym and advertise all three boards.
- Selected tabs and violet links are easier to read in dark mode on Android ([#6988](https://github.com/boardsesh/boardsesh/pull/6988))
- Your profile picture in the top bar is a proper circle again on Android ([#6987](https://github.com/boardsesh/boardsesh/pull/6987))

## 2026-10-27

### App update

A new version shipped to the App Store and Play Store.

### New

- Skip to the next climb from the bar above the tabs, without opening the climb ([#6951](https://github.com/boardsesh/boardsesh/pull/6951))
- See at a glance whether the climb is lit on the wall: a badge on the board says On the wall, Preview, or Not on the wall ([#6954](https://github.com/boardsesh/boardsesh/pull/6954))
  Put on the wall works before you've connected: one tap finds your board and lights the climb
  The bulb now says Connect or On, so you know what it does
- Add your gym from the directory and link boards already on Boardsesh. ([#6970](https://github.com/boardsesh/boardsesh/pull/6970))
- Boardsesh now speaks Italian: pick Italiano in Settings › General › Language ([#6971](https://github.com/boardsesh/boardsesh/pull/6971))
  Phones set to Italian open the app in Italian, including the Lock Screen controls
- The climb at the top of your list now shows its grade and sends, with the face of whoever put it up ([#6948](https://github.com/boardsesh/boardsesh/pull/6948))
  Tap "You have the board" to let go of the board; hold it for board controls

### Fixed

- Android buttons, switches and filter chips now stay Boardsesh violet whatever your wallpaper colour ([#6945](https://github.com/boardsesh/boardsesh/pull/6945))
- Your session summary shows every climb you logged, even when you end right after your last tick. ([#6962](https://github.com/boardsesh/boardsesh/pull/6962))
- The wall sheet now says "1 climber" and "1 send" instead of "1 climbers" ([#6966](https://github.com/boardsesh/boardsesh/pull/6966))
- Prepare your workout without leaving Workout, then tap Start workout when you're ready to climb. ([#6964](https://github.com/boardsesh/boardsesh/pull/6964))
- Preview Bluetooth climbs on the Waveshare without setting up WiFi. ([#6950](https://github.com/boardsesh/boardsesh/pull/6950))
  See a larger board preview with highlights that leave hold shapes visible.

## 2026-10-26

### App update

A new version shipped to the App Store and Play Store.

### New

- On iPad, header buttons sit neatly beside the sidebar and tab bar. ([#6913](https://github.com/boardsesh/boardsesh/pull/6913))
- On iPad in landscape, the board sits beside your Up next list, logbook and beta ([#6914](https://github.com/boardsesh/boardsesh/pull/6914))
- Mount an iPad at your board and open Wall display: the climb on the wall, full screen and big enough to read from the mat ([#6916](https://github.com/boardsesh/boardsesh/pull/6916))
  Find it in the Climbs ⋯ menu or the board sheet; tap the screen to bring back Exit
- On iPad, climbs get the whole screen: the current climb sits in a mini player at the bottom, and tapping it opens the board full screen, like Music. ([#6912](https://github.com/boardsesh/boardsesh/pull/6912))
- On iPhone Duo, your notifications, add and history buttons sit in the side bar next to your tabs. ([#6905](https://github.com/boardsesh/boardsesh/pull/6905))
- Open your iPhone Duo and the board sits beside your list, with the current climb on one half and everything else on the other. ([#6904](https://github.com/boardsesh/boardsesh/pull/6904))
  Build a workout on an open Duo and see the planned climbs next to your blocks.
- See at a glance that you're connected to the board, even when the bottom bar is tucked away ([#6888](https://github.com/boardsesh/boardsesh/pull/6888))
  Climbs shows "You have the board" at the top while you hold it; tap it for board controls
- On iPhone, Filters now looks and feels like iOS Settings, and opens at half height so you can watch your list change. ([#6887](https://github.com/boardsesh/boardsesh/pull/6887))
  Pick which quick filters show above your climbs, and their order, in Settings › Climbs & grades › Quick filters.
- Climbs now sits at the right end of the tab bar. Tap it again to open Filters and search by climb name. ([#6866](https://github.com/boardsesh/boardsesh/pull/6866))
- A crew 4x4 stays on one climb through your reps and moves the wall once when the set rest ends. ([#6829](https://github.com/boardsesh/boardsesh/pull/6829))
- Rests now show over the board: see what's next and skip the wait. Finish a workout and get a recap of your sends, tries and skips. ([#6835](https://github.com/boardsesh/boardsesh/pull/6835))

### Improved

- Your lock-screen Live Activity now follows the queue's Up next list, so it shows the right climb after you finish one. ([#6771](https://github.com/boardsesh/boardsesh/pull/6771))
- The Lock Screen card no longer says your session ended when it just lost signal. It keeps your climb and rest clock and asks you to open Boardsesh to refresh ([#6841](https://github.com/boardsesh/boardsesh/pull/6841))

### Fixed

- Your profile no longer says you've sent 0 climbs when your totals are still loading or didn't come through. ([#6944](https://github.com/boardsesh/boardsesh/pull/6944))
- Swipe down to close the climb player again. ([#6910](https://github.com/boardsesh/boardsesh/pull/6910))
- Keep Bluetooth reconnects on the saved board you selected after reopening. ([#6894](https://github.com/boardsesh/boardsesh/pull/6894))
- Old climb links now land on the current climb URL. ([#6892](https://github.com/boardsesh/boardsesh/pull/6892))
- Boardsesh fits the iPhone Duo's closed screen: nothing hides behind the side tab bar. ([#6900](https://github.com/boardsesh/boardsesh/pull/6900))
- Lit holds stay visible when you open or edit a climb. ([#6899](https://github.com/boardsesh/boardsesh/pull/6899))
- Choose another saved board's controller and confirm which wall you're connecting to. ([#6883](https://github.com/boardsesh/boardsesh/pull/6883))
- Following a setter no longer sends a follow request to someone else who happens to use the same name on another board. ([#6764](https://github.com/boardsesh/boardsesh/pull/6764))
- See who set a climb, even when their account is private: their name and avatar now show on new-climb feeds and alerts ([#6550](https://github.com/boardsesh/boardsesh/pull/6550))
- Your climb's logbook updates as soon as you edit or delete an ascent. ([#6878](https://github.com/boardsesh/boardsesh/pull/6878))
- Your pinned playlists stay with the account and board you're using. ([#6879](https://github.com/boardsesh/boardsesh/pull/6879))
- Playlists recover after a brief connection drop followed by a short server wait. ([#6869](https://github.com/boardsesh/boardsesh/pull/6869))
- The grade-by-angle chart now fills in for climbs from older saved queues on boards you've downloaded. ([#6839](https://github.com/boardsesh/boardsesh/pull/6839))
- Dragging a climb in your crew's queue now moves the climb you dragged, even if a crewmate changed the queue a moment before ([#6842](https://github.com/boardsesh/boardsesh/pull/6842))
- Google sign-in on Android now tells you when Boardsesh is slow to answer, instead of blaming your connection. ([#6843](https://github.com/boardsesh/boardsesh/pull/6843))
- MoonBoard and Woods climb lists on boardsesh.com now show new climbs and grade changes usually within 15 minutes (at most about 30 on quiet pages) instead of up to a day. ([#6845](https://github.com/boardsesh/boardsesh/pull/6845))
- The Bluetooth picker's signal bars now follow you as you walk toward a board, so you can tell two boards with the same name apart. ([#6844](https://github.com/boardsesh/boardsesh/pull/6844))
- Climbs you logged under an older copy of a climb now count in Five Stars, Most Repeated and Projects. ([#6846](https://github.com/boardsesh/boardsesh/pull/6846))
  Your logbook cards now show the same number as the list when you open it.
- Older climbs load their holds sooner after the app trims its saved board images. ([#6847](https://github.com/boardsesh/boardsesh/pull/6847))
- If the app hits an unexpected error, the "Something went wrong" screen is now readable instead of showing blank text on a black background. ([#6849](https://github.com/boardsesh/boardsesh/pull/6849))
- Segmented pickers in sheets no longer get squashed when the keyboard is open. ([#6850](https://github.com/boardsesh/boardsesh/pull/6850))
- Report climb now says how many more characters you need before Send turns on. ([#6851](https://github.com/boardsesh/boardsesh/pull/6851))
- Setter pages keep loading, with their climbs listed, even when board links can't be looked up. ([#6853](https://github.com/boardsesh/boardsesh/pull/6853))
- Un-liking a climb now takes it off your Liked list, so playing the list no longer starts a one-climb queue. ([#6854](https://github.com/boardsesh/boardsesh/pull/6854))
- Text fields now show a violet cursor and selection instead of the stock teal (Android) and blue (iPhone). ([#6855](https://github.com/boardsesh/boardsesh/pull/6855))
- The browser app keeps your settings when you come back to Safari. ([#6856](https://github.com/boardsesh/boardsesh/pull/6856))
- Opening a day's sends on the web no longer shows like and comment buttons that don't work. Like and comment from the feed card instead. ([#6838](https://github.com/boardsesh/boardsesh/pull/6838))
- Playlists on Android now show the top bar at the top of the screen, with the back arrow where you expect it. ([#6840](https://github.com/boardsesh/boardsesh/pull/6840))
- VoiceOver and TalkBack stay on the climb's title when you swipe to the next climb ([#6863](https://github.com/boardsesh/boardsesh/pull/6863))
- On Android, the hold editor shows its bottom bar and hold count again, so you can add holds by hand ([#6861](https://github.com/boardsesh/boardsesh/pull/6861))

## 2026-10-25

### App update

A new version shipped to the App Store and Play Store.

### New

- The climb you're on stays put when you reorder or clear your queue. ([#6769](https://github.com/boardsesh/boardsesh/pull/6769))
  Play next on a climb from History puts it first in Up next.
  Undo brings back your History exactly as it was.
- Your queue plays first. Add a climb to Up next and it comes before the list picks back up. ([#6798](https://github.com/boardsesh/boardsesh/pull/6798))
  After your queued climbs, the list continues from where you left it.
- Print a poster for your Spraywall or board from Share link. Climbers scan it and land straight on your wall. ([#6805](https://github.com/boardsesh/boardsesh/pull/6805))
- Share Boardsesh with your crew: About now has a QR code they can scan to grab the app ([#6823](https://github.com/boardsesh/boardsesh/pull/6823))
- 4x4 workouts now stay on one climb for every rep in a set, then rest, then move on. Set the reps, sets and both rests when you build it. ([#6783](https://github.com/boardsesh/boardsesh/pull/6783))
- Scanned a Spraywall's code without the app? You now get a straight link to the App Store or Google Play, and an Open button if you have it. ([#6784](https://github.com/boardsesh/boardsesh/pull/6784))
- Swipe a climb in any list to play it next. ([#6776](https://github.com/boardsesh/boardsesh/pull/6776))
  Queue menus now say Play next and Play last, so you know where a climb lands.
- Print a poster for your Spraywall: a QR code climbers scan to open the wall in Boardsesh. Pick a photo poster, a plain one, or a sheet of four cards. ([#6795](https://github.com/boardsesh/boardsesh/pull/6795))
- Tapping a climb in a playlist now plays from that playlist and keeps your queue as it is. ([#6702](https://github.com/boardsesh/boardsesh/pull/6702))
  A Play button on the playlist header starts the whole list.
  New setting to load a tapped playlist into your queue instead.
  The lighting switches now say what they do: light on tap, light on swipe.
  A preview says "Preview, not lit" so you know it isn't on the wall, and in a crew, "Only you see this".
- See what's Up next without leaving the list you're walking. ([#6716](https://github.com/boardsesh/boardsesh/pull/6716))
  The queue button shows how many climbs are lined up.
- Workouts fill a short grade from the nearest grade, and say which rows came from a nearby grade. ([#6759](https://github.com/boardsesh/boardsesh/pull/6759))
- The rest timer follows whoever holds the board in a crew, so everyone sees the same clock and the wall moves once per beat. ([#6757](https://github.com/boardsesh/boardsesh/pull/6757))
  A line under the timer says who is pacing the wall.
  Change the rest length or cadence from any phone in the crew, and everyone's timer follows.
- Your paired Rogue gym timer now restarts when the queue moves you on, and on every beat of a fixed window. ([#6761](https://github.com/boardsesh/boardsesh/pull/6761))
  In a fixed window, logging a climb leaves the gym timer running, so the window holds.
  A climb restarts it only when you just logged it on this phone. One dated more than a minute back, or picked back up from your session when you reopen the app or switch the rest timer on, leaves it running.
  Pair a gym timer to any of your boards from Settings › Timers.
- Tap a climb in your logbook, sessions, profile, similar climbs or board history, and swipes stay on that list. ([#6700](https://github.com/boardsesh/boardsesh/pull/6700))
  Light problems when tapping the list now applies to every list.
- Log a fall or a send in one tap during limit, 4x4 and on-the-minute workout blocks. Fell and Sent sit where the small buttons were and start your rest straight away. ([#6758](https://github.com/boardsesh/boardsesh/pull/6758))
- Your workout now shows which round you're in, how long your rest has left and what's up next. Finish a workout and see how many you sent, tried and skipped. ([#6756](https://github.com/boardsesh/boardsesh/pull/6756))
- Add a warm-up after your last block and it eases you off, stepping down from where the block ended. ([#6750](https://github.com/boardsesh/boardsesh/pull/6750))
- Your rest timer now follows the workout you're running. 4x4 rests 0:10 between climbs and 0:30 between rounds, Limit Bouldering rests 3:00 after each send, and On the Minute starts a new climb every beat. ([#6729](https://github.com/boardsesh/boardsesh/pull/6729))
- Fill a workout block from climbs you've sent or liked. Pick Sent or Liked under Climb bias and the block draws only from your own logbook and hearts, whatever their ascents or rating. ([#6755](https://github.com/boardsesh/boardsesh/pull/6755))
  Attempted works as before and keeps your Min ascents and Min rating.
- Hear the rest run out: a soft tick in the last seconds and a clear tone when it ends, even with your phone on silent. Your music dips for a moment and comes right back. ([#6732](https://github.com/boardsesh/boardsesh/pull/6732))
- Workouts now pick climbs you haven't sent first, and only fall back to ones you have when a grade runs short, marked as sent. New "Skip what I've sent", "Skip what I've tried" and "Benchmarks only" switches in a block's Climb filters, and Benchmarks only now finds the real benchmarks on Kilter. ([#6749](https://github.com/boardsesh/boardsesh/pull/6749))

### Fixed

- Previous goes back to the queued climb you just played, even after you swiped up and down the list. ([#6834](https://github.com/boardsesh/boardsesh/pull/6834))
- Climbs is back in the tab bar with its name, and search sits at the top of the list. Tap Climbs again to start typing. ([#6827](https://github.com/boardsesh/boardsesh/pull/6827))
- A send you logged offline can no longer end up on someone else's account when they sign in on your phone. ([#6825](https://github.com/boardsesh/boardsesh/pull/6825))
  Climbs from setters you follow show under Following right after you sign in, no restart needed.
- Signing in on a shared phone no longer shows the last climber's offline boards. ([#6821](https://github.com/boardsesh/boardsesh/pull/6821))
- Joining a gym's always-on session no longer says everyone there sees your name and sends ([#6822](https://github.com/boardsesh/boardsesh/pull/6822))
- The wall no longer jumps back to the last climb when the app reconnects mid-session. ([#6814](https://github.com/boardsesh/boardsesh/pull/6814))
- Opening a day's group of sends no longer shows an edit pencil or like and comment buttons that fail. Like and comment from the feed card instead. ([#6782](https://github.com/boardsesh/boardsesh/pull/6782))
- Opening a Woods climb link with the wrong board size now takes you to the size the climb fits, and a broken board link shows a not-found page instead of an error. ([#6789](https://github.com/boardsesh/boardsesh/pull/6789))
- On Android, the Custom look preview, Climb list preview and presets, and Garmin pairing code now show up. ([#6781](https://github.com/boardsesh/boardsesh/pull/6781))
- Woods climbs in your session feed now show the holds for the board size they were set on. ([#6785](https://github.com/boardsesh/boardsesh/pull/6785))
- Woods climb lists on boardsesh.com pick up new grades and new climbs faster. ([#6786](https://github.com/boardsesh/boardsesh/pull/6786))
- Smart list counts match the climbs you can scroll to, and long lists no longer repeat or skip a climb. ([#6787](https://github.com/boardsesh/boardsesh/pull/6787))
- Climbs in an older saved queue now show their Boardsesh grade and crowd stats in the player, including the header numbers. ([#6796](https://github.com/boardsesh/boardsesh/pull/6796))
- Climbs you queue from your logbook or a session now keep their no-match symbol on your crew's phones. ([#6802](https://github.com/boardsesh/boardsesh/pull/6802))
- Friends who open your unlisted Spraywall's link in a browser now see the wall photo. ([#6804](https://github.com/boardsesh/boardsesh/pull/6804))
  A wall's flattened or hold-only look now shows on its web pages too.
- Undo and "Light this" put a climb back on the wall the way it was lit, mirrored or not ([#6810](https://github.com/boardsesh/boardsesh/pull/6810))
  Flipping a lit climb now shows up in the board's history
- Spray wall photo alerts and live send counts come back after you turn Offline mode off. ([#6788](https://github.com/boardsesh/boardsesh/pull/6788))
- Every board a gym lists now shows when you open that gym in Find a gym, even boards without their own map pin. ([#6791](https://github.com/boardsesh/boardsesh/pull/6791))
- Attempt and Flash now match in height when you log a tick. ([#6793](https://github.com/boardsesh/boardsesh/pull/6793))
- Get out of an empty climb search by removing one filter while keeping your board and angle. ([#6743](https://github.com/boardsesh/boardsesh/pull/6743))
- On Android with the largest text size, the list name and "Preview, not lit" at the top of the player no longer run into the drag handle ([#6775](https://github.com/boardsesh/boardsesh/pull/6775))
- Swiping through a long logbook stays quick, and a mirrored send opens mirrored ([#6768](https://github.com/boardsesh/boardsesh/pull/6768))
- Workouts keep the sends and stars under the climb name; your stage and round sit at the top of the player ([#6763](https://github.com/boardsesh/boardsesh/pull/6763))
- After turning Offline mode off, your crew session reconnects properly, so confirming a climb on the wall works again. ([#6765](https://github.com/boardsesh/boardsesh/pull/6765))
- The rest timer sheet names your cool-down correctly. ([#6762](https://github.com/boardsesh/boardsesh/pull/6762))
- Pausing an "Every N" rest timer shows the time left in the current window instead of a negative number. ([#6760](https://github.com/boardsesh/boardsesh/pull/6760))

## 2026-10-24

### New

- Set your rest length, rest cadence and auto-advance in Settings › Timers, without opening a session first. ([#6733](https://github.com/boardsesh/boardsesh/pull/6733))
  Choose whether the last seconds of a rest count down.
- Ladders can start at your top grade and step down. ([#6744](https://github.com/boardsesh/boardsesh/pull/6744))
- The rest timer turns violet for the last three seconds, so you can see the rest ending from across the room ([#6730](https://github.com/boardsesh/boardsesh/pull/6730))
- The player now shows which list you're climbing from, and swipes stay on that list. ([#6671](https://github.com/boardsesh/boardsesh/pull/6671))
  At the end of a list, you choose: stop there or keep going with your queue.
  Long playlists and searches keep going past 250 climbs.
  Closing a climb takes you back to the list you came from.
  The queue sheet now labels History, Up next and Suggestions.
  Playlists highlight the climb you're on, like search results do.

### Improved

- In a crew, only the climber connected to the wall can switch on "Move to the next climb" in the rest timer. Everyone else sees why it's off. ([#6723](https://github.com/boardsesh/boardsesh/pull/6723))

### Fixed

- Sends and stars are back under the climb name in the player ([#6746](https://github.com/boardsesh/boardsesh/pull/6746))
  The list you're playing from now sits at the top of the player, and long list names no longer hide your place in it
- Climbs without a real benchmark grade no longer show the benchmark mark in your logbook, and the Benchmarks filter skips them. ([#6751](https://github.com/boardsesh/boardsesh/pull/6751))
- The Lock Screen rest countdown now matches the rest timer in the app. ([#6728](https://github.com/boardsesh/boardsesh/pull/6728))
- Logging a send and offline sync keep working on Android right after the app installs an update. ([#6710](https://github.com/boardsesh/boardsesh/pull/6710))
- Workout previews now pick climbs by the grade you see. With Boardsesh grades on, a V5 block shows V5 climbs, not a mix of V4+ and V5. ([#6720](https://github.com/boardsesh/boardsesh/pull/6720))
- Flick quickly between climbs in either direction while keeping the holds visible. ([#6526](https://github.com/boardsesh/boardsesh/pull/6526))
- Start playlist on a very long playlist now starts cleanly from the climb you tapped, with a note when the queue is trimmed to 500. ([#6695](https://github.com/boardsesh/boardsesh/pull/6695))
- Keep your chosen profile photo ready to retry when an upload fails. ([#6714](https://github.com/boardsesh/boardsesh/pull/6714))
- See your sends and flashes in playlists before opening each climb. ([#6715](https://github.com/boardsesh/boardsesh/pull/6715))
- Keep tick notes and action buttons above the iOS keyboard, including on iPad. ([#6696](https://github.com/boardsesh/boardsesh/pull/6696))
- Disabled buttons now look disabled in iOS View options. ([#6712](https://github.com/boardsesh/boardsesh/pull/6712))
- Reach every climb-view section switch when using larger text. ([#6713](https://github.com/boardsesh/boardsesh/pull/6713))
- Downloaded boards and your logbook keep syncing while you scroll climbs, instead of stalling until the next try. ([#6698](https://github.com/boardsesh/boardsesh/pull/6698))
- A failed Bluetooth connection no longer leaves your board hidden from scans. ([#6608](https://github.com/boardsesh/boardsesh/pull/6608))
- Your saved sends, hearts and owned playlists stay with you offline. Keep browsing downloaded playlist climbs, then reconnect to refresh your history and counts. ([#6682](https://github.com/boardsesh/boardsesh/pull/6682))
- Your imported sends show up on the You page as soon as a board's first sync finishes. ([#6688](https://github.com/boardsesh/boardsesh/pull/6688))
- On Android, pick your Kilter or Tension JSON export straight from Google Drive ([#6685](https://github.com/boardsesh/boardsesh/pull/6685))
  Pick the wrong file for an import and the app tells you which file it needs
- Reporting a climb as junk now says it is a vote to hide it, and that it disappears for everyone once enough climbers agree. ([#6678](https://github.com/boardsesh/boardsesh/pull/6678))

## 2026-10-23

### New

- Sort and filter your Liked Climbs, Five Stars and Projects lists ([#6662](https://github.com/boardsesh/boardsesh/pull/6662))
  Sort a setter's climbs by difficulty, rating or shuffle them
  Filter a playlist by setter, hold type or board region
- Give each block its own climb filters: a hard project block, then an easy volume block on anything ([#6650](https://github.com/boardsesh/boardsesh/pull/6650))
  Blocks you don't touch keep their climbs while you edit another
- Sort any playlist by difficulty, newest added, rating or shuffle it ([#6655](https://github.com/boardsesh/boardsesh/pull/6655))
  Filter a playlist by grade, progress and more, just like the climb list
- Add another block mid-session: pick a type and grade, and it joins the end of your queue ([#6649](https://github.com/boardsesh/boardsesh/pull/6649))
  Turn any session into a workout from the session tab, no restart needed
- Build a session out of blocks: warm up, then a pyramid, then volume ([#6648](https://github.com/boardsesh/boardsesh/pull/6648))
  Every block works the same way, and a warm-up can go anywhere in the session

### Fixed

- Choose community leaders for MoonBoard, Decoy, Touchstone, Grasshopper, So iLL, and Woods. ([#6672](https://github.com/boardsesh/boardsesh/pull/6672))
- Board downloads finish without downloading the same catalogue twice. ([#6663](https://github.com/boardsesh/boardsesh/pull/6663))
  Hide download progress and keep climbing; another download brings it back.
  Retry an unfinished download from My Boards.

## 2026-10-22

### App update

A new version shipped to the App Store and Play Store.

### New

- Generated workouts now show which part you're on, like "Warm-up · 2 of 5" ([#6647](https://github.com/boardsesh/boardsesh/pull/6647))
  A workout card on the session tab tracks how many climbs are left in each block

### Fixed

- Boardsesh now asks for Bluetooth when you first look for your board, not at launch. ([#6577](https://github.com/boardsesh/boardsesh/pull/6577))
- Closing a climb no longer freezes the app when someone else takes over the board ([#6629](https://github.com/boardsesh/boardsesh/pull/6629))

## 2026-10-21

### New

- Make Home yours: show your board, your session, your playlists and fresh beta, in the order you like ([#6546](https://github.com/boardsesh/boardsesh/pull/6546))
  Settings has a Home page, and Focused shows just your board, session and playlists
- See a MoonBoard climb's holds by coordinate below the board. Turn on Active holds in View options. ([#6544](https://github.com/boardsesh/boardsesh/pull/6544))

### Fixed

- Log a send at a different angle: expand the log sheet and slide to the angle you climbed it at ([#6628](https://github.com/boardsesh/boardsesh/pull/6628))
- The app opens faster: it waits at most 5 seconds for a new version instead of 10 ([#6627](https://github.com/boardsesh/boardsesh/pull/6627))
  A fresh install now tells you it's installing the latest update
- Your board angle is back in the Climbs toolbar, one tap to change. ([#6624](https://github.com/boardsesh/boardsesh/pull/6624))
  Android: the Angle chip is back at the start of the filter row.
- Android Board look presets and Climb view previews stay visible. ([#6605](https://github.com/boardsesh/boardsesh/pull/6605))

## 2026-10-20

### Fixed

- Settings on Android groups its options into clearly separate cards ([#6618](https://github.com/boardsesh/boardsesh/pull/6618))
- Session notifications can recover after a failed climb update. ([#6601](https://github.com/boardsesh/boardsesh/pull/6601))
- See a clear error when a preview cannot return to production. ([#6606](https://github.com/boardsesh/boardsesh/pull/6606))
- Your analytics choice now syncs when you sign in on the browser. ([#6607](https://github.com/boardsesh/boardsesh/pull/6607))

## 2026-10-19

### App update

A new version shipped to the Play Store.

### New

- Previewing a climb is calmer: tap the face up top to go back to what's on the wall ([#6583](https://github.com/boardsesh/boardsesh/pull/6583))
  Put on the wall now sits right in your action row, and no longer hides under the buttons
  When a crewmate lights the wall while you're looking around, the app tells you who

### Fixed

- Climbing with friends? Everyone in your session now sees each other's names and sends, even private accounts. ([#6589](https://github.com/boardsesh/boardsesh/pull/6589))
  Climbing now and nearby sessions still keep you anonymous if you chose that.

## 2026-10-18

### App update

A new version shipped to the App Store.

### New

- The board scan now finds MoonBoards and newer Kilter boxes, closest first. ([#6574](https://github.com/boardsesh/boardsesh/pull/6574))
  Found a board we don't know yet? Pick it from your gym or set it up as your own.
- Your rest timer now counts down on the Lock Screen and in the Dynamic Island ([#6537](https://github.com/boardsesh/boardsesh/pull/6537))
  Android: the session notification shows your rest countdown too
  Turn it off any time with "Show on Lock Screen" in the rest timer
  The Lock Screen card now speaks Spanish, French and German
  Tension and Font grades keep their colour on the Lock Screen
- Rerun a recent search in one tap: your last 10 searches now sit as chips in Filters. ([#6542](https://github.com/boardsesh/boardsesh/pull/6542))
  Don't use the Recent chip? Unpin it there to free up your filter row. Your searches stay saved.
- You'll now hear about comments on your sessions, climbs, playlists, boards and gyms, and when someone reports one of your climbs. ([#6557](https://github.com/boardsesh/boardsesh/pull/6557))
- Choose whether Boardsesh opens on Climbs or Home: Settings › General › Open the app on. ([#6536](https://github.com/boardsesh/boardsesh/pull/6536))
- MoonBoard row numbers and column letters are easy to read in dark mode ([#6541](https://github.com/boardsesh/boardsesh/pull/6541))
  Prefer a clean board? Turn them off in Settings › Board
- Put what's below the climb in your own order: ⋯ → View options, then the arrows ([#6543](https://github.com/boardsesh/boardsesh/pull/6543))
  Collapsed sections now tell you what's inside: video counts, the busiest angle, the closest match
  Choose your player buttons and put them above the board: ⋯ → View options → Buttons
  Mirror and Change angle stay one tap away in ⋯ when their buttons are off
  Restore defaults brings back the standard view in one tap

### Fixed

- Playlist headers show their colour cleanly, without the blurred strip under the status bar ([#6525](https://github.com/boardsesh/boardsesh/pull/6525))
- Bluetooth scan lists each private board in range as its own row ([#6552](https://github.com/boardsesh/boardsesh/pull/6552))
- The Bluetooth picker remembers a private board you connected to while signed in ([#6553](https://github.com/boardsesh/boardsesh/pull/6553))
- Downloaded boards stay downloaded: the app no longer re-downloads every board about once a week. ([#6560](https://github.com/boardsesh/boardsesh/pull/6560))
- Similar climbs with no matches now say "None found" in the collapsed header ([#6567](https://github.com/boardsesh/boardsesh/pull/6567))
- Long climb names in the "On the wall" pill now end in "…" instead of sliding under the header buttons ([#6527](https://github.com/boardsesh/boardsesh/pull/6527))

## 2026-10-17

### New

- Keep board history one tap away, with more room to browse. ([#6523](https://github.com/boardsesh/boardsesh/pull/6523))
  Change angle, tune your climb list and switch boards from ⋯.

## 2026-10-16

### New

- Find your hearted climbs under Climbs → Collection → Liked. ([#6077](https://github.com/boardsesh/boardsesh/pull/6077))
- The privacy policy now explains how spray wall photos help train hold finding, and how to switch that off. ([#6211](https://github.com/boardsesh/boardsesh/pull/6211))
- New spray walls have a "Help train hold finding" switch, so your wall can teach the app to spot holds. Walls you already have start with it off. ([#6212](https://github.com/boardsesh/boardsesh/pull/6212))
- Add a spray wall from its photo, then name it at the end. ([#6495](https://github.com/boardsesh/boardsesh/pull/6495))
  Swipe through your wall's backgrounds and hold-lighting previews.
  Preview just your marked holds while tracing to spot anything missed.

### Improved

- Follow your board download through grades and finishing, wherever you browse. ([#6368](https://github.com/boardsesh/boardsesh/pull/6368))
  Grades start downloading sooner, and waiting boards stay visible as your queue changes.

### Fixed

- Other editors can't move your spray wall listing to a gym they don't manage. ([#6521](https://github.com/boardsesh/boardsesh/pull/6521))
- Backing out of Sign in with Apple closes the sheet without opening browser sign-in. ([#4547](https://github.com/boardsesh/boardsesh/pull/4547))
- Your Spraywall has the same name in English, Spanish, French and German. ([#6195](https://github.com/boardsesh/boardsesh/pull/6195))
- See the first climb with Grade open, even when using compact rows. ([#6520](https://github.com/boardsesh/boardsesh/pull/6520))
- Reach every playlist when adding a climb, even with larger text. ([#6517](https://github.com/boardsesh/boardsesh/pull/6517))
  Keep form fields and session notes above the keyboard.
- Open your playlists straight from your profile menu. ([#6515](https://github.com/boardsesh/boardsesh/pull/6515))
- Tap anywhere on the climb drawer’s menu button to open climb actions. ([#6516](https://github.com/boardsesh/boardsesh/pull/6516))
- Your saved queue comes back with the right climb details and grades. ([#6453](https://github.com/boardsesh/boardsesh/pull/6453))
- New spray walls start with Link only, ready to share with your crew. ([#6514](https://github.com/boardsesh/boardsesh/pull/6514))
- Pick tries, stars and grade as soon as Log ascent opens. ([#6507](https://github.com/boardsesh/boardsesh/pull/6507))
  Expand to change Date/Time; your selections stay put when collapsing.
  Blocked Flash/Send buttons keep their violet colour.
- Filter chips above the climbs list have a bit more breathing room on Android ([#6509](https://github.com/boardsesh/boardsesh/pull/6509))
- The PR test list no longer shuffles a few seconds after it opens ([#6510](https://github.com/boardsesh/boardsesh/pull/6510))
- Sign out from your Account menu on iPhone without getting stuck. ([#6506](https://github.com/boardsesh/boardsesh/pull/6506))

## 2026-10-14

### App update

A new version shipped to the App Store and Play Store.

### New

- Settings is down to six pages with familiar names: General, Privacy, Account, Connected apps, Board, and Climbs & grades. ([#6477](https://github.com/boardsesh/boardsesh/pull/6477))
  Every privacy switch is on one Privacy page, and follow requests get their own list.
  Settings text is easier to read in dark mode.
  My gyms and Moderation moved to your avatar menu.
- Choose your update track and test PR previews from What’s New. ([#6476](https://github.com/boardsesh/boardsesh/pull/6476))
  See when you received an early rollout; bug reports include your release.

### Improved

- More room for feedback titles on iPhone, with tick buttons and close controls. ([#6447](https://github.com/boardsesh/boardsesh/pull/6447))

### Fixed

- Every published climb is open to everyone again, whatever its setter's account privacy; drafts stay yours alone. ([#6355](https://github.com/boardsesh/boardsesh/pull/6355))
  Climbs you set to Only me or Followers are public now. Save a climb as a draft to keep it to yourself.
  Setting a climb no longer asks who can see it.
  Published climbs show who set them, even with a private account. Your ticks, sessions and comments stay private.
- Your climb list stops reloading for every queued send or heart. ([#6452](https://github.com/boardsesh/boardsesh/pull/6452))
- Your climb list stays steady while followed setters load. ([#6450](https://github.com/boardsesh/boardsesh/pull/6450))
- See your crew's avatars beside the climbs they queue. ([#6465](https://github.com/boardsesh/boardsesh/pull/6465))
- Choose climb ratings and open Advanced in logbook filters again on iOS. ([#6372](https://github.com/boardsesh/boardsesh/pull/6372))
- Scroll climbs with floating grey filters and compact glass grade buttons. The filter icon shows how many filters are active. ([#6449](https://github.com/boardsesh/boardsesh/pull/6449))

## 2026-10-13

### New

- Filter your Logbook with the same quick buttons as the climbs list, and pin the ones you use. ([#6363](https://github.com/boardsesh/boardsesh/pull/6363))
  Logbook filters now cover sort order, board, your stars, setter, angle range and dates like "this month".
  Collapsing your Progress board list brings the overview fully into view.
  Floating controls stay steady when you lift your finger.
- The climb view's ••• menu now sits in the top corner and opens a proper native menu ([#6425](https://github.com/boardsesh/boardsesh/pull/6425))
  Your queue is one tap away next to the skip buttons; the heart moves to the row below
  View options now live in Settings → Climb view and the ••• menu

### Improved

- Board images stay ready as you switch views. ([#6434](https://github.com/boardsesh/boardsesh/pull/6434))

### Fixed

- Other climbers' offline downloads no longer include your drafts ([#6432](https://github.com/boardsesh/boardsesh/pull/6432))
- Open the grade picker without your climb list jumping. ([#6433](https://github.com/boardsesh/boardsesh/pull/6433))
- See your sends, attempts, and grades as you browse, even offline. ([#6370](https://github.com/boardsesh/boardsesh/pull/6370))
- Offline boards carry every published climb again, and drafts stay with whoever set them. ([#6339](https://github.com/boardsesh/boardsesh/pull/6339))

## 2026-10-12

### New

- Long-press a climb for a much bigger look at the holds; scroll the menu for more actions. ([#6424](https://github.com/boardsesh/boardsesh/pull/6424))
- Share your board's link; friends tap Join for access, with no approval round trip ([#6390](https://github.com/boardsesh/boardsesh/pull/6390))
  Reset the link any time; people who already joined keep access
- Workout previews now show how many climbs you'll get and at which grades ([#6380](https://github.com/boardsesh/boardsesh/pull/6380))
  If there aren't enough climbs to fill the plan, the preview tells you before you start
  Shuffle a generated workout for new climbs at the same grades
  Warm-up, build-up, top grade and cool-down are labelled in the preview
- Stay anonymous on gym walls while your sends still count. ([#6362](https://github.com/boardsesh/boardsesh/pull/6362))
  Your approved private-board crew sees your name after your wall action.

### Improved

- See who lit the current climb from the Climbs header. ([#6422](https://github.com/boardsesh/boardsesh/pull/6422))
- Read session settings clearly, even with larger text. ([#6371](https://github.com/boardsesh/boardsesh/pull/6371))
- Outside the selected privacy regions, the app opens without an analytics question. ([#6358](https://github.com/boardsesh/boardsesh/pull/6358))
  Privacy choices still lets you switch analytics off whenever you want.
  In the selected regions, Allow and No thanks appear before analytics starts.
- Open climbs reliably after account privacy updates. ([#6399](https://github.com/boardsesh/boardsesh/pull/6399))
  Keep browsing without notification retries draining your battery.
- See climb artwork as the player opens after scrolling. Opening another climb while closing the player keeps your selection. ([#6383](https://github.com/boardsesh/boardsesh/pull/6383))
- Choose what each climb in your list shows from the new Climb list screen. ([#6369](https://github.com/boardsesh/boardsesh/pull/6369))
  Hide the board picture to fit more climbs, or try quick setups for names, text or everything.
  See your sends and tries on each climb with My progress.

### Fixed

- Your new home board is public by default; your address stays hidden until you share it ([#6344](https://github.com/boardsesh/boardsesh/pull/6344))
  A board with a hidden address at a public gym shows the gym's location instead
  If your own gym is public, the app warns you and links to its settings
- Pin, edit and delete on your own playlists are visible again on older iPhones and with Reduce Transparency on ([#5795](https://github.com/boardsesh/boardsesh/pull/5795))
- Bluetooth Quickstart remembers which matching board is yours. ([#5531](https://github.com/boardsesh/boardsesh/pull/5531))
- Shuffle pauses while your session starts. ([#6420](https://github.com/boardsesh/boardsesh/pull/6420))
- Climbs open on the first tap after you reconnect ([#6411](https://github.com/boardsesh/boardsesh/pull/6411))
  Downloaded boards stay put when you come back online
- Friends can open your unlisted board link and see the wall. ([#6375](https://github.com/boardsesh/boardsesh/pull/6375))
  Your unlisted board stays out of search and public gym screens.
- Delete your account and your analytics profile goes with it. ([#6359](https://github.com/boardsesh/boardsesh/pull/6359))
  Saying no to analytics no longer changes which features you see.
- Comments and the staff list on a private gym stay with the people who can see the gym ([#6410](https://github.com/boardsesh/boardsesh/pull/6410))
- Comments on an unlisted board stay off other climbers' feeds; the link still opens the thread ([#6404](https://github.com/boardsesh/boardsesh/pull/6404))
  Session cards feature the clip you attached to the send
- The eye buttons are gone from the climb list and the climb view. Choose what shows in Settings, or from ••• → View options in the climb view. ([#6401](https://github.com/boardsesh/boardsesh/pull/6401))
- Open climbs reliably when your tap lingers a moment. ([#6405](https://github.com/boardsesh/boardsesh/pull/6405))
- You always see comments and likes on your own sends ([#6356](https://github.com/boardsesh/boardsesh/pull/6356))
  Grade proposals show their reasoning to everyone
  Replies stay readable after a climber deletes their account
  Privacy lives in Settings, with no setup screen
- Your filters stay applied when you swipe back to your climbs. Matching counts sit beneath the Filters title, leaving more room to choose. ([#6389](https://github.com/boardsesh/boardsesh/pull/6389))
- Your sends show up for your followers again, even on a friend's private board ([#6345](https://github.com/boardsesh/boardsesh/pull/6345))
  A private session link still works for the people you send it to
  Friends climbing live show in Climbing now even on a wall you can't see; the wall stays unnamed
  Sessions get an "Anyone with the link" choice: off the live lists, but your link still works
  Comments on a link-only session stay with your crew, out of the public comment feed
- Your analytics choice sticks: saying yes on one device no longer gets undone by an older no on another. ([#6342](https://github.com/boardsesh/boardsesh/pull/6342))
  Signing in on a shared phone asks for your own analytics choice instead of borrowing someone else's.
- Following someone or renaming your board no longer makes everyone's app reload ([#6346](https://github.com/boardsesh/boardsesh/pull/6346))
  Your climb list stays on screen when the app reconnects

## 2026-10-11

### App update

A new version shipped to the App Store and Play Store.

### New

- Find community playlists at your grade: pick a grade range and see only the lists that sit inside it ([#6357](https://github.com/boardsesh/boardsesh/pull/6357))
  See playlists from the climbers you follow with the new Following filter
  Every community playlist shows its grade range, like V3–V5
- See the grade range of a community playlist, like V3–V5, right on its card ([#6353](https://github.com/boardsesh/boardsesh/pull/6353))
- The filter chips now float over the list as you scroll, instead of sitting on a solid band. ([#6338](https://github.com/boardsesh/boardsesh/pull/6338))
- The grade picker is a clean row under the filters: tap Grade to open it and it stays open while you climb. ([#6336](https://github.com/boardsesh/boardsesh/pull/6336))
  Touch and hold a second grade to make a range without racing the double tap.
  V0 is one chip instead of three.
- Your screen stays on while a board downloads, so it finishes without you babysitting it ([#6319](https://github.com/boardsesh/boardsesh/pull/6319))

### Improved

- Swiping between climbs is smoother: the next climb's holds are there as it slides in, and a quick swipe is no longer ignored while the last one finishes. ([#6348](https://github.com/boardsesh/boardsesh/pull/6348))
- Boards download faster for offline use, with about a quarter less to download ([#6323](https://github.com/boardsesh/boardsesh/pull/6323))
- The climb list on a downloaded board loads each page of climbs almost instantly, so fast scrolling no longer runs into a wait. ([#6313](https://github.com/boardsesh/boardsesh/pull/6313))
  Opening the app on a downloaded board shows your climbs sooner.
- Climb thumbnails show their holds straight away as you scroll ([#6301](https://github.com/boardsesh/boardsesh/pull/6301))
  The climb list keeps loading as you scroll, instead of stopping at the end
  Opening a climb shows the board and its holds together
- The climb list stops reloading itself over and over after you open the app. ([#6309](https://github.com/boardsesh/boardsesh/pull/6309))
  Scrolling down right after launch keeps loading climbs.

### Fixed

- A board you keep offline that stopped updating now syncs again. ([#6316](https://github.com/boardsesh/boardsesh/pull/6316))
- Connect to your picked wall without waiting behind stale board choices. ([#6361](https://github.com/boardsesh/boardsesh/pull/6361))
- Session invites keep the wall you chose if a join is delayed. ([#4597](https://github.com/boardsesh/boardsesh/pull/4597))
- Keep your ticks on the wall they belong to, even when you log from a mixed queue. ([#5627](https://github.com/boardsesh/boardsesh/pull/5627))
  Correct a tick's wall from your logbook, or choose None.
- Connecting your phone to a board keeps you on the right wall instead of jumping to someone else's board ([#4187](https://github.com/boardsesh/boardsesh/pull/4187))
  Older sends in a wall's history show who lit them again, even for climbers who never set a name
- After you change a filter, the list starts at the top result again instead of hiding it under the header. ([#6327](https://github.com/boardsesh/boardsesh/pull/6327))
- The grade picker on the climb list opens where you can tap it again. ([#6326](https://github.com/boardsesh/boardsesh/pull/6326))

## 2026-10-10

### App update

A new version shipped to the Play Store.

### New

- Learn to photograph your spray wall, mark missed holds, and update it later without surprises for your climbs. ([#6140](https://github.com/boardsesh/boardsesh/pull/6140))
- Choose whether to share analytics, and change your choice anytime. ([#6257](https://github.com/boardsesh/boardsesh/pull/6257))
  Keep climbing with basic crash and performance diagnostics when analytics is off.

### Improved

- Choose what sits below your climb, or hide it all for a drawer that stays still. ([#6279](https://github.com/boardsesh/boardsesh/pull/6279))
  Swipe between climbs with less accidental vertical scrolling.
- Sheets now feel at home on iPhone, from filters to tick logging. Climber logs is easier to scan, with Close on the left. ([#6284](https://github.com/boardsesh/boardsesh/pull/6284))
- Resume offline downloads after Boardsesh reloads. ([#6292](https://github.com/boardsesh/boardsesh/pull/6292))

### Fixed

- Opening Boardsesh no longer throws you into a blank Safari tab ([#6300](https://github.com/boardsesh/boardsesh/pull/6300))
- Private spray-wall climbs keep their threads and activity details private. Session totals still count every send, while named activity shows climbs you can see. Threads for deleted climbs are hidden. ([#6127](https://github.com/boardsesh/boardsesh/pull/6127))
- Pop-up messages no longer hide behind the tab bar or float too high ([#6214](https://github.com/boardsesh/boardsesh/pull/6214))
- Keep update checks from restarting onto a preview you've already left. ([#6282](https://github.com/boardsesh/boardsesh/pull/6282))
- Get back to your climbs when offline downloads stall. ([#6286](https://github.com/boardsesh/boardsesh/pull/6286))
  Browse online while downloads recover, and retry errors without being stuck in the queue.

## 2026-10-09

### Improved

- Climbs keep loading when sync updates overlap. ([#6275](https://github.com/boardsesh/boardsesh/pull/6275))

### Fixed

- Notification badges, activity feeds and session votes load correctly while respecting your privacy settings. ([#6272](https://github.com/boardsesh/boardsesh/pull/6272))

## 2026-10-08

### New

- Choose who sees your climbing: everyone, approved followers, or just you. ([#6254](https://github.com/boardsesh/boardsesh/pull/6254))
  Control who joins your sessions and sees your home board or location.
  Review your privacy choices once after upgrading, then change them anytime.
- Slide through board looks with a live preview. ([#6263](https://github.com/boardsesh/boardsesh/pull/6263))
  Choose your spray wall’s background and hold lighting in two steps.
- See when each climb in the wall's history was lit, including climbs displayed via Kilter ([#6260](https://github.com/boardsesh/boardsesh/pull/6260))
- Read comments and controls at your preferred text size, keep your place while browsing, and undo queue or logbook changes. Create climbs in a focused editor, reach board holds with VoiceOver, and use anchored pickers on iPad. Attempt and Send stay tappable while writing an ascent comment. Keep the familiar climb reaction menu. ([#6253](https://github.com/boardsesh/boardsesh/pull/6253))
- iPhones on iOS 18 get the standard iOS tab bar ([#6249](https://github.com/boardsesh/boardsesh/pull/6249))
  Unvisited tabs wait to load their feeds until you open them
- Save for a new climb now sits top right, out of the tool row ([#6240](https://github.com/boardsesh/boardsesh/pull/6240))
- Spray wall photos keep every pixel of a 24 MP phone shot, so holds stay crisp when you zoom right in to mark them ([#6221](https://github.com/boardsesh/boardsesh/pull/6221))
- See every look for your spray wall before you pick one ([#6215](https://github.com/boardsesh/boardsesh/pull/6215))
  Photo, Wall only and Holds only now show as previews of your own wall, right in the add-a-wall flow
- Adding a spray wall is calmer: Next and Back sit in the top bar and the keyboard no longer covers fields ([#6219](https://github.com/boardsesh/boardsesh/pull/6219))
  Save, Apply and Continue buttons now sit at the top of forms and onboarding
- Save, Submit and Cancel now sit at the top of sheets and stay put when the keyboard opens ([#6216](https://github.com/boardsesh/boardsesh/pull/6216))

### Fixed

- Find your logbook filters beside search, with day and location headings that stay readable. ([#6266](https://github.com/boardsesh/boardsesh/pull/6266))
- A cleaner session screen, with one title and clearer Stop controls. ([#6265](https://github.com/boardsesh/boardsesh/pull/6265))
  Add your recap and see your Apple Health save status clearly.
- Get cleaner headers, a centered current climb, and one playlist title. ([#6262](https://github.com/boardsesh/boardsesh/pull/6262))
  Build climbs with a centered name and hold-list controls in the menu.
  Write tick comments from the collapsed sheet, then tap Done to close the keyboard.
- Your climbing records stand out sooner on your iPhone profile. ([#6264](https://github.com/boardsesh/boardsesh/pull/6264))
- Keep your full warm-up even at your board's easiest grades. ([#6255](https://github.com/boardsesh/boardsesh/pull/6255))
- Cleaner Spanish wording in climb search ([#6259](https://github.com/boardsesh/boardsesh/pull/6259))
- Buttons are sized like the rest of iOS and Android, with labels that no longer look oversized ([#6247](https://github.com/boardsesh/boardsesh/pull/6247))
  Numbers like angles and grades no longer jitter while they change
- Cleared the queue by mistake? Tap Undo to bring it back ([#6246](https://github.com/boardsesh/boardsesh/pull/6246))
  Fewer buzzes: the phone only vibrates for things you did
  VoiceOver now reads out confirmations and errors
- Buttons at the top of sheets and screens look the same everywhere, with a checkmark to save on iPhone ([#6243](https://github.com/boardsesh/boardsesh/pull/6243))
  Buttons and their labels are sized like the rest of iOS and Android
- VoiceOver and TalkBack can now reach every button, including hidden long-press actions ([#6244](https://github.com/boardsesh/boardsesh/pull/6244))
- The Log ascent buttons and sheet fields now stay fully above the keyboard ([#6241](https://github.com/boardsesh/boardsesh/pull/6241))
- Filter, angle and board pickers keep their buttons at the top and no longer leave a gap at the bottom ([#6220](https://github.com/boardsesh/boardsesh/pull/6220))

## 2026-10-07

### New

- See your spray wall photo's place in the queue and keep track in My Boards. ([#5950](https://github.com/boardsesh/boardsesh/pull/5950))
  Get a notification when your photo is ready to review, including resets.
- Set climbs on your spray wall without grading them. The first ascent sets the grade, and the crew's grades move it from there. ([#6201](https://github.com/boardsesh/boardsesh/pull/6201))
  Climbs nobody has graded yet show a Project tag.
- Zoom in on your spray wall's holds and the photo fills the whole screen ([#6204](https://github.com/boardsesh/boardsesh/pull/6204))
- Delete a climb you set on your spray wall, as long as nobody has logged it yet ([#6197](https://github.com/boardsesh/boardsesh/pull/6197))
- Stripped your spray wall? Reset it: take a new photo, mark the holds, and the old wall is archived with every climb and send. ([#6190](https://github.com/boardsesh/boardsesh/pull/6190))
  Swap a hold that climbs use and those climbs get flagged, ready to remix onto the wall as it is now.
  Fix a spray climb for 24 hours after you publish it, the same as on every other board.
- Spray wall climbs are simpler: one version of each climb, no edit history to dig through. ([#6180](https://github.com/boardsesh/boardsesh/pull/6180))
- Jump the MoonBoard angle straight to 25° or 40° with one tap ([#6189](https://github.com/boardsesh/boardsesh/pull/6189))
- Show your spray wall straightened and cropped, or just the holds on a clean board ([#6179](https://github.com/boardsesh/boardsesh/pull/6179))
  See right away if your wall photo is straight-on enough to flatten
- Import your MoonBoard logbook from Moon's newer exports, now matched by problem name ([#6187](https://github.com/boardsesh/boardsesh/pull/6187))
  Logs from the 25° board keep their angle, and your comments come along too

### Fixed

- An old claim can’t take over a merged gym after ownership changes. ([#4586](https://github.com/boardsesh/boardsesh/pull/4586))
- Grade pickers no longer show "V0 V0 V0": each chip names the grade it stands for. ([#6203](https://github.com/boardsesh/boardsesh/pull/6203))
- Hold outlines finish themselves when you draw back to where you started ([#6202](https://github.com/boardsesh/boardsesh/pull/6202))
- Saving a climb with no name now tells you "Name it to save" instead of just jumping to the field. ([#6194](https://github.com/boardsesh/boardsesh/pull/6194))
- Sends synced from Kilter now show the grade you gave them, not the setter's grade ([#6186](https://github.com/boardsesh/boardsesh/pull/6186))
- MoonBoard grades now match the MoonBoard app: 6A shows as V2, and the easy grades read V1 to V4 ([#6188](https://github.com/boardsesh/boardsesh/pull/6188))

## 2026-10-06

### App update

A new version shipped to the App Store and Play Store.

### New

- Wall owners can put a missing hold back from the climb editor: tap its dashed ring, place it, publish, and it slots back into the climb ([#6175](https://github.com/boardsesh/boardsesh/pull/6175))
- Climbs that lost holds in a wall reset now open in the editor for their setter, with a dashed ring where each missing hold was ([#6174](https://github.com/boardsesh/boardsesh/pull/6174))
  Tap a ring to swap in a hold nearby; the hold that replaced it on the wall is offered first
- Touch up a hold's outline with a brush: paint to add, erase to trim. ([#6173](https://github.com/boardsesh/boardsesh/pull/6173))
- Edit your spray wall faster on iPad with keyboard shortcuts: ⌘Z to undo, Delete to switch off, [ and ] to step through holds. ([#6171](https://github.com/boardsesh/boardsesh/pull/6171))
  Double-tap your Apple Pencil to swap between marking and adding holds; squeeze a Pencil Pro for a tool palette.
- Crop and rotate your spray wall photo before it uploads, so the wall fills the frame. ([#6160](https://github.com/boardsesh/boardsesh/pull/6160))
- On iPad, Apple Pencil marks holds on your spray wall: tap to switch one, draw round any the scan missed. Fingers pick holds and move around. ([#6167](https://github.com/boardsesh/boardsesh/pull/6167))
  iPad gets a side toolbar you can drag to either edge, and a card for the hold you picked.
- Resetting your spray wall? Mark it a full reset and the old set leaves the list, still in your logbook. ([#6166](https://github.com/boardsesh/boardsesh/pull/6166))
  The Holds filter's new "All" brings retired climbs back.
- When you draw, place or move a hold, a magnifier above your finger shows exactly where it lands. ([#6168](https://github.com/boardsesh/boardsesh/pull/6168))
- Zoom deep into your spray wall photo and holds stay sharp while you mark them ([#6162](https://github.com/boardsesh/boardsesh/pull/6162))
- Not sure how to photograph your spray wall? The photo step now links to a short video guide ([#6141](https://github.com/boardsesh/boardsesh/pull/6141))
- The hold heatmap moved to the hold filter: pick holds with the heat showing where climbs go ([#6144](https://github.com/boardsesh/boardsesh/pull/6144))
- Get the app straight from a climb page, a climb list or the gym directory on boardsesh.com ([#6083](https://github.com/boardsesh/boardsesh/pull/6083))
  iPhone Safari now offers to open the page you're on in the app
- Choose whether anyone who climbs on your spray wall can edit published climbs. ([#6121](https://github.com/boardsesh/boardsesh/pull/6121))

### Fixed

- Slide to pick a brush size, and zoom in for finer touch-ups ([#6176](https://github.com/boardsesh/boardsesh/pull/6176))
- Share your unlisted spray wall and friends without the app can open the link in a browser ([#6165](https://github.com/boardsesh/boardsesh/pull/6165))
- Press and hold with a stylus adds a hold again in Split View and on Android ([#6172](https://github.com/boardsesh/boardsesh/pull/6172))
- Adding a spray wall no longer gets stuck on "Setting your wall up" ([#6158](https://github.com/boardsesh/boardsesh/pull/6158))
- Spray walls drop the buttons that only made sense on LED boards: no kickboard rule, no Bluetooth bulb while setting, and no Benchmarks or Routes filters ([#6151](https://github.com/boardsesh/boardsesh/pull/6151))
  Your own drafts no longer offer Share or Report
- Sharing a climb from your spray wall now sends a link your crew can open on the web ([#6148](https://github.com/boardsesh/boardsesh/pull/6148))
- Adding a spray wall is clearer: pick Private, Link only or Public in one place, and an offline upload tells you why it failed ([#6153](https://github.com/boardsesh/boardsesh/pull/6153))
  Reset the wall has a close button, and Resume is the big button again
  Board picker tiles show their full names, and a shared link to a deleted wall says the wall is gone
- Lost holds after a reset? Edit the climb onto the holds still on the wall. ([#6149](https://github.com/boardsesh/boardsesh/pull/6149))
- Data export now says it's unavailable up front instead of offering a button that can't work ([#6138](https://github.com/boardsesh/boardsesh/pull/6138))
- Read spray-wall hold counts in every language, reach Publish, and keep portrait Look previews above their page dots. ([#6123](https://github.com/boardsesh/boardsesh/pull/6123))
- Spray walls load again on the 2.6.0 beta, and you can create new ones. ([#6142](https://github.com/boardsesh/boardsesh/pull/6142))
- Delete your account even if you created a spray wall. Your walls and photos go away; other climbers keep their logged sends. ([#6115](https://github.com/boardsesh/boardsesh/pull/6115))
- Writes to spray walls you can't see are now refused at the server — private walls' climbs no longer accept strangers' proposals, reports, or log ticks, and a draft's or private wall's climb details stop leaking into other people's activity feeds. ([#6118](https://github.com/boardsesh/boardsesh/pull/6118))

## 2026-10-05

### App update

A new version shipped to the App Store and Play Store.

### New

- Your logbook shows when a tick was on an earlier version of a climb ([#6132](https://github.com/boardsesh/boardsesh/pull/6132))
  A spray climb's sends and stars start again when its holds change
- Using Boardsesh in your phone's browser? There's now a link to get the app from the App Store or Google Play. ([#6069](https://github.com/boardsesh/boardsesh/pull/6069))

### Improved

- Updates download faster, so the newest version is ready sooner when you open the app. ([#6091](https://github.com/boardsesh/boardsesh/pull/6091))
- [x] none ([#6085](https://github.com/boardsesh/boardsesh/pull/6085))

### Fixed

- Keep editing your spray wall when you cancel a leave prompt. ([#6114](https://github.com/boardsesh/boardsesh/pull/6114))
- See the reset summary and framing warning above your wall photo. ([#6116](https://github.com/boardsesh/boardsesh/pull/6116))
- Read climb names beside lost-holds labels, and refresh downloaded climbs after publishing a reset. ([#6122](https://github.com/boardsesh/boardsesh/pull/6122))
- Tap or hold still in Draw to add a circle around a small hold. ([#6125](https://github.com/boardsesh/boardsesh/pull/6125))
- Leave spray-wall setup from its header, reach photo controls, and choose a Look even when its preview cannot load. ([#6120](https://github.com/boardsesh/boardsesh/pull/6120))
- Signing out or deleting a spray wall clears its cached photos and hold previews. Downloads finishing afterward cannot bring those previews back. ([#6128](https://github.com/boardsesh/boardsesh/pull/6128))
- Photographing a wall no longer closes the app on devices with no camera ([#6108](https://github.com/boardsesh/boardsesh/pull/6108))
- Scan a gym poster with your iPhone and land on that gym's page, not the app's Home tab. ([#6068](https://github.com/boardsesh/boardsesh/pull/6068))
- Your new climbs appear immediately on downloaded spray walls, without restarting the app. ([#6088](https://github.com/boardsesh/boardsesh/pull/6088))
- Downloaded wall photos and hold rings return after an offline restart. Going online refreshes the wall without another restart. ([#6084](https://github.com/boardsesh/boardsesh/pull/6084))
- Your browser queue stays cleared after removing a wall, and new queued climbs survive a quick switch. ([#6093](https://github.com/boardsesh/boardsesh/pull/6093))
- French and German wall-photo reset messages use the right wording. ([#6095](https://github.com/boardsesh/boardsesh/pull/6095))
- Your spray wall shows the right photo after throwing away a reset. ([#6065](https://github.com/boardsesh/boardsesh/pull/6065))
  Opening a reset keeps your published climbs on their current wall.
- Keep hold edits and new wall photos in their own workflows. ([#6072](https://github.com/boardsesh/boardsesh/pull/6072))
  Resume or discard unfinished photos without replacing your chosen photo.
- Tap a shared climb before signing in and it opens once you're in. ([#6074](https://github.com/boardsesh/boardsesh/pull/6074))
- Log, queue and favourite your spray climbs after holds come off the wall. ([#6063](https://github.com/boardsesh/boardsesh/pull/6063))
- Your board picker shows walls ready to climb. Resume unfinished walls in Add a wall, and close an editor when its wall photo cannot load. ([#6082](https://github.com/boardsesh/boardsesh/pull/6082))
- Shared climb links now open straight in the Android app ([#6066](https://github.com/boardsesh/boardsesh/pull/6066))
  Tap a link from a mate and the climb is on your screen, ready to light up
- Delete your spray wall without its last climb lingering on the bar. ([#6067](https://github.com/boardsesh/boardsesh/pull/6067))
- Read spray-wall editing actions clearly in light mode, including Cancel and reporting. ([#6081](https://github.com/boardsesh/boardsesh/pull/6081))
- Your new unlisted or public wall has its share link as soon as you publish it. ([#6076](https://github.com/boardsesh/boardsesh/pull/6076))
- Browse and search downloaded climbs after relaunching offline, including spray walls. ([#6079](https://github.com/boardsesh/boardsesh/pull/6079))
- Keep unfinished wall photos separate from hold edits. ([#6070](https://github.com/boardsesh/boardsesh/pull/6070))
- Logs, notes and beta on a private spray wall no longer show up on session cards for climbers who cannot see the wall ([#6036](https://github.com/boardsesh/boardsesh/pull/6036))

## 2026-10-04

### App update

A new version shipped to the App Store and Play Store.

### New

- The app now grabs the latest version as it opens, so you start every session on current fixes ([#6009](https://github.com/boardsesh/boardsesh/pull/6009))
  New installs sign in on the newest version instead of the one that shipped to the store
- Queue a playlist after your current climbs, including playlists from setters. ([#4731](https://github.com/boardsesh/boardsesh/pull/4731))
- Save your climbing history to Files or share it straight from Boardsesh. ([#5909](https://github.com/boardsesh/boardsesh/pull/5909))
- See how everyone got on with a climb, with the people you follow always first. ([#5975](https://github.com/boardsesh/boardsesh/pull/5975))
  Open "See all logs" on any climb for the newest log from every climber, with filters for your angle, notes and sends.
- See how a climb went for the people you follow. ([#5974](https://github.com/boardsesh/boardsesh/pull/5974))
  Open a climb and scroll down: their notes and any grade they disagree on sit right under your Logbook, and everyone else who sent it is one line of names.
- Your logbook on a climb is now a few plain lines: where you stand, your tries, sends and sessions, then each day with what you did. ([#5970](https://github.com/boardsesh/boardsesh/pull/5970))
  Long projects keep the drawer quick: the newest sessions show first and "See full logbook" opens the rest.
  A climb you have logged no longer says "No tries yet" when you have no signal.

### Improved

- Your logbook on a climb shows up right away when you open it ([#5999](https://github.com/boardsesh/boardsesh/pull/5999))
  Other climbers' logs are ready sooner when you scroll down to them

### Fixed

- While your wall loads after the hold scan, your photo stays on screen with a line saying what's happening ([#6030](https://github.com/boardsesh/boardsesh/pull/6030))
  If your wall can't load, you get a Try again button instead of an endless spinner
- Notes and suggestions on a climb you deleted from a private wall no longer show up for other climbers ([#6034](https://github.com/boardsesh/boardsesh/pull/6034))
- Pick a wall photo, profile picture or feedback screenshot without sharing your whole photo library. ([#6028](https://github.com/boardsesh/boardsesh/pull/6028))
- The photo permission prompt now says what your photo is for: profile picture, wall photo or feedback screenshot. ([#6026](https://github.com/boardsesh/boardsesh/pull/6026))
- All four corner rings stay on screen while you mark your spray wall. ([#6029](https://github.com/boardsesh/boardsesh/pull/6029))
  The area you marked is outlined between the rings.
- Downloaded spray walls leave your device when their owner makes them private or removes your access. Your ticks and other board downloads stay with you. ([#5992](https://github.com/boardsesh/boardsesh/pull/5992))
- Pan a zoomed-in climb without the play drawer sliding away. ([#4593](https://github.com/boardsesh/boardsesh/pull/4593))
- New climbs on a spray wall are published when you tap Save, so they show up in the wall's list straight away. ([#5972](https://github.com/boardsesh/boardsesh/pull/5972))
  Tap Save without a grade and the editor takes you to the grade picker.
  Drafts now carry a Draft chip in lists, the play view and the bottom bar.
- Close a climb and return to the playlist you were browsing. ([#5927](https://github.com/boardsesh/boardsesh/pull/5927))
  Generated playlist names and climb counts have room to show.
- Your crew now follows Next and Previous from Android's session notification. ([#5928](https://github.com/boardsesh/boardsesh/pull/5928))

## 2026-10-03

### App update

A new version shipped to the App Store and Play Store.

### New

- On a spray wall, the setter and the wall's editors can now edit a climb at any time. ([#5973](https://github.com/boardsesh/boardsesh/pull/5973))
  Every edit is kept. Open a climb and scroll to Revisions to see earlier versions, on the wall photo they were set on.
- Report a spray wall from its Details sheet. ([#5953](https://github.com/boardsesh/boardsesh/pull/5953))
  Spray walls are ready without turning on a feature flag.
- Set how much the rest of your spray wall dims around the lit holds. ([#5944](https://github.com/boardsesh/boardsesh/pull/5944))
- Spray walls now show the look their creator picked for the photo. ([#5941](https://github.com/boardsesh/boardsesh/pull/5941))
  Prefer your own look? Turn on Use my look on spray walls in Board look.
  Adding a spray wall no longer gets stuck when its look can't be saved.
- When you create a spray wall, you can now preview how its holds light up and pick a look before you publish it. ([#5937](https://github.com/boardsesh/boardsesh/pull/5937))
- New board look: Aura Outline puts a solid outline around each lit hold, with a tight glow. ([#5936](https://github.com/boardsesh/boardsesh/pull/5936))

### Improved

- Board images stay put during browser updates, and the app follows light or dark appearance changes more reliably. ([#5890](https://github.com/boardsesh/boardsesh/pull/5890))

### Fixed

- The Logbook line on a climb updates as soon as you log a tick ([#5963](https://github.com/boardsesh/boardsesh/pull/5963))
  Scrolling a climb no longer runs text under the clock
  The Download button under Similar Climbs fits its card
- Open your crew’s spray-wall links straight in Boardsesh on Android. ([#5949](https://github.com/boardsesh/boardsesh/pull/5949))
  Add your spray wall without enabling a feature flag.
- Edit your spray wall's holds, replace its photo, and share it from the board sheet. ([#5962](https://github.com/boardsesh/boardsesh/pull/5962))
  Spray walls are available by default.
- Find gyms and boards without losing your results when searches need to wait. ([#5948](https://github.com/boardsesh/boardsesh/pull/5948))
- Aura Outline keeps a big hold's glow off the holds around it. ([#5945](https://github.com/boardsesh/boardsesh/pull/5945))
- Keep your offline logbook available when storage reconnects during recovery. ([#5946](https://github.com/boardsesh/boardsesh/pull/5946))
- Keep offline sends and board downloads reliable while navigating and switching accounts. ([#5895](https://github.com/boardsesh/boardsesh/pull/5895))
- Empty beta-thumbnail downloads no longer become blank pictures in the feed. ([#4273](https://github.com/boardsesh/boardsesh/pull/4273))
  Broken images served through the backend proxy show a fallback instead of an empty image.
- Playlist sync now explains when another Boardsesh account owns a circuit and shows how to recover. ([#4094](https://github.com/boardsesh/boardsesh/pull/4094))

## 2026-10-02

### Fixed

- See which Woods climbs you've sent original, mirrored, or both. ([#5926](https://github.com/boardsesh/boardsesh/pull/5926))
- Keep your Android session going while downloaded boards update in the background. ([#5933](https://github.com/boardsesh/boardsesh/pull/5933))

## 2026-10-01

### Fixed

- Hold a climb in Android's queue to open reactions and Play next. ([#5930](https://github.com/boardsesh/boardsesh/pull/5930))

## 2026-09-30

### New

- See Boardsesh in action at the top of boardsesh.com: a one-minute tour of lighting climbs, sharing a queue and logging sends. ([#5908](https://github.com/boardsesh/boardsesh/pull/5908))
- Add holds the scan missed: tap +, then draw round a hold or tap its corners ([#5910](https://github.com/boardsesh/boardsesh/pull/5910))
  Zoom in twice as far when reviewing your spray wall's holds
- Watch your wall get scanned for holds, then see them sweep in ([#5902](https://github.com/boardsesh/boardsesh/pull/5902))
  First-time tips show you how to fix holds, then get out of the way
- Adding a spray wall is now tap and go: we mark the holds, you fix our mistakes ([#5898](https://github.com/boardsesh/boardsesh/pull/5898))
  Tap a ring to switch a hold off or on, tap bare wall to add one
  Press and hold a hold to resize it, trace its shape, or join two together
  One Publish button, no more save-then-done-then-add
- Download your climbing history from Settings, across every board. ([#5893](https://github.com/boardsesh/boardsesh/pull/5893))
  Keep a Boardsesh archive or download Aurora JSON where available.

### Fixed

- A spray wall you finish later now keeps the visibility you picked when you started it. ([#5796](https://github.com/boardsesh/boardsesh/pull/5796))

## 2026-09-29

### Fixed

- Fixed: the lightbulb button in Create a climb now opens the Bluetooth device picker again. ([#5872](https://github.com/boardsesh/boardsesh/pull/5872))

## 2026-09-28

### New

- Your linked Kilter and Tension logbooks now sync around the clock ([#5879](https://github.com/boardsesh/boardsesh/pull/5879))
  MoonBoard gyms show up on the map on their own

## 2026-09-27

### New

- Link your Kilter or Tension account and your logbook starts syncing right away ([#5873](https://github.com/boardsesh/boardsesh/pull/5873))
  Tap Sync now on a linked board to pull your latest sends

## 2026-09-26

### New

- Hold heatmap redesigned. Used holds are shaded violet inside their own shapes, and they are ranked so the hot holds stand out. ([#5813](https://github.com/boardsesh/boardsesh/pull/5813))
  Three modes: Climbs, Starts & finishes, and Grade.
  On the create board, the heatmap follows your brush.
  The flame now stays put while you browse.
- The grade you gave a climb is now the grade you see on it, and the one it sorts and filters by. The crowd's number sits underneath when the two disagree. ([#5143](https://github.com/boardsesh/boardsesh/pull/5143))
  Grade a climb you haven't sent yet — handy on boards where everything reads sandbagged.

### Improved

- Old MoonBoard climb links now show that climb's grades, ascents, similar climbs and beta ([#5835](https://github.com/boardsesh/boardsesh/pull/5835))
- Your You page stops reloading your whole logbook every time you switch back to it. New ticks still show up the moment you open it. ([#5837](https://github.com/boardsesh/boardsesh/pull/5837))
  Grade-by-angle bars on a climb load instantly on boards you've downloaded, even with no signal.
- Grade-filtered climb lists load faster, most of all on big boards ([#5840](https://github.com/boardsesh/boardsesh/pull/5840))
- Pick Staging or Production from the preview list when testing an update. ([#5823](https://github.com/boardsesh/boardsesh/pull/5823))
- MoonBoard boards stop re-downloading every grade each week, so syncing is faster and uses less data ([#5830](https://github.com/boardsesh/boardsesh/pull/5830))
- The create and hold-filter boards no longer draw dots on every hold; tap the holds themselves ([#5809](https://github.com/boardsesh/boardsesh/pull/5809))

### Fixed

- Fine-tune your rest timer in 5-second steps instead of 15 — dial in exactly the rest you want. ([#5802](https://github.com/boardsesh/boardsesh/pull/5802))
- Popular boards stay listed while we ship updates, instead of disappearing for a few minutes ([#5818](https://github.com/boardsesh/boardsesh/pull/5818))
- Settings has a back button again, so you can always get out ([#5806](https://github.com/boardsesh/boardsesh/pull/5806))
- The current climb bar no longer covers the hold-type buttons when you search by holds ([#5807](https://github.com/boardsesh/boardsesh/pull/5807))

## 2026-09-25

### New

- Find a gym by the exact wall you want: pick a board, then its layout, size and angle. ([#5745](https://github.com/boardsesh/boardsesh/pull/5745))
- Similar climbs now come from your downloaded board, so they work with no signal ([#5768](https://github.com/boardsesh/boardsesh/pull/5768))
  On a board you haven't downloaded, one tap downloads it and switches similar climbs on
  Hold heatmap: see which holds get used most on your downloaded board, filtered the way your climb list is; on the create board too
- Similar climbs on climb pages load faster ([#5766](https://github.com/boardsesh/boardsesh/pull/5766))

### Improved

- Hold heatmaps are moving into the app, where they run on your downloaded board. ([#5763](https://github.com/boardsesh/boardsesh/pull/5763))

### Fixed

- Two Kilter-built LED boxes in one gym now each get their own row when you connect, so you can pick the wall you're at. ([#5790](https://github.com/boardsesh/boardsesh/pull/5790))
- A climb pulled in from another angle now tells you which angle its grade and sends come from — in the list and in the climb header, not just the screen-reader label ([#5792](https://github.com/boardsesh/boardsesh/pull/5792))
- The Attempt and Flash buttons stay lined up while you type a note ([#5774](https://github.com/boardsesh/boardsesh/pull/5774))
- Tap connect and the board sheet opens right away while it looks for your saved board ([#5783](https://github.com/boardsesh/boardsesh/pull/5783))
  Board off or out of range? Tap "Search for any board" to skip the wait
- Your note stays in view above the keyboard when you log or edit a tick ([#5772](https://github.com/boardsesh/boardsesh/pull/5772))
- The rest-length slider now spans the full card, so it's easy to drag between sets. ([#5771](https://github.com/boardsesh/boardsesh/pull/5771))
  Set up a fixed window like "Every 3:00" straight from the session card. Logging attempts or sends won't restart it.
- Find any setter by name in the setter filter, even a two-letter one ([#5781](https://github.com/boardsesh/boardsesh/pull/5781))
- Your crew sees live session changes across devices again. ([#5784](https://github.com/boardsesh/boardsesh/pull/5784))
- Search finds a climb by its full name, apostrophes and dashes included ([#5778](https://github.com/boardsesh/boardsesh/pull/5778))
- If Boardsesh updates while you have it open in your browser, the page now reloads itself instead of getting stuck on an error. ([#5782](https://github.com/boardsesh/boardsesh/pull/5782))
- Settings opens on top of whatever you're doing and closes back to it, instead of taking over the You tab ([#5760](https://github.com/boardsesh/boardsesh/pull/5760))
  Tapping You always lands on your profile now, even after a trip through Settings
- The grade filter now matches the Boardsesh grades you see on each climb. ([#5759](https://github.com/boardsesh/boardsesh/pull/5759))
- Spanish send button now reads "Encadenado", matching the wording used everywhere else a send shows up in the app. ([#5751](https://github.com/boardsesh/boardsesh/pull/5751))
- Sign in to Kilter now asks for your email, not a username — matching how you actually log into the Kilter app. ([#5754](https://github.com/boardsesh/boardsesh/pull/5754))
- Translated pages on iPhone Safari can recover from a login-page hiccup, so you can get back to your account. ([#5755](https://github.com/boardsesh/boardsesh/pull/5755))
- Search and sheet notes keep working when you tap away in the browser. ([#5756](https://github.com/boardsesh/boardsesh/pull/5756))

## 2026-09-23

### New

- Shared climb links now show the board, the grade, the name and the setter instead of a dark empty card ([#5695](https://github.com/boardsesh/boardsesh/pull/5695))

### Fixed

- Woods lists now show climbs for the angle you're on. Flip on "Other angles" in filters to see the rest. ([#5667](https://github.com/boardsesh/boardsesh/pull/5667))
- Sharing a climb now gets the preview picture ready before the link leaves your phone, so it shows up straight away instead of after a few seconds of blank. ([#5749](https://github.com/boardsesh/boardsesh/pull/5749))
- Decoy climbs now show the board in link previews instead of a broken image ([#5693](https://github.com/boardsesh/boardsesh/pull/5693))
- Swipe through every compatible climb in your playlist again. ([#5689](https://github.com/boardsesh/boardsesh/pull/5689))

## 2026-09-22

### App update

A new version shipped to the App Store and Play Store.

### New

- When enabled, first-run can help you link your board account after picking a board. Bring available sends into your logbook, or choose Not now and keep climbing. ([#5235](https://github.com/boardsesh/boardsesh/pull/5235))

### Fixed

- Choose whether PR previews open when Boardsesh starts. ([#5684](https://github.com/boardsesh/boardsesh/pull/5684))
- iOS: clearer heads-up when your board won't connect — points you at what's actually wrong (move closer, try again) instead of a generic error. ([#5354](https://github.com/boardsesh/boardsesh/pull/5354))
- Link your board account with clearer instructions and correctly spelled board names. ([#5231](https://github.com/boardsesh/boardsesh/pull/5231))

## 2026-09-21

### New

- No board yet? Climbs now takes you straight to yours with Find my board. ([#5678](https://github.com/boardsesh/boardsesh/pull/5678))
  Setting up your own Kilter or Tension board starts with the most-used layout and size picked.
  Finding boards near you says when location is off or nothing is within 20 km, and what to do next.
  The Bluetooth scan tells you up front that MoonBoards don't show up there yet.
  New on iOS 26? A one-time tip shows you how to get back to your climbs.
- New here? Boardsesh now asks where you climb right after sign-up, then takes you to your board's climbs ([#5677](https://github.com/boardsesh/boardsesh/pull/5677))
  Pick your gym's board nearby or on the map, set up your home wall, or scan for the board in front of you
- Sign in with Apple or Google right from the top of the screen ([#5674](https://github.com/boardsesh/boardsesh/pull/5674))
  Signing up asks for your password once
- Long-press any climb and hit "Play next" to slot it right behind the one on the wall — no more waiting out the whole queue while the crew rests. ([#4712](https://github.com/boardsesh/boardsesh/pull/4712))

### Fixed

- Session climbs that need to load their hold details now become current after loading when you're climbing solo. Preview actions and browsing with your crew still leave the current climb alone. ([#5634](https://github.com/boardsesh/boardsesh/pull/5634))
- Find gyms around a town, including nearby suburbs, without sharing your location. ([#5629](https://github.com/boardsesh/boardsesh/pull/5629))
- Lose signal or hit server trouble and a banner now tells you, with how many changes are waiting to go out ([#5675](https://github.com/boardsesh/boardsesh/pull/5675))
  If some of your sends got stuck in an earlier outage, you get one note saying they're on their way
- Bluetooth blocked for Boardsesh? The app now says so and takes you straight to Settings. ([#5676](https://github.com/boardsesh/boardsesh/pull/5676))
  No boards in the picker? Tap Scan again instead of starting over.
  Android now asks about notifications after your board connects, not before you scan.
- Boards you pick nearby or on the gym map now stay in Your boards, so you won't have to find them again. ([#5673](https://github.com/boardsesh/boardsesh/pull/5673))
  If the board you climb on was missing from Your boards, it's back the next time you open the app.
- Open a climb's actions with VoiceOver or TalkBack even when its quick-actions button is hidden. ([#5218](https://github.com/boardsesh/boardsesh/pull/5218))
  Hear the climb row's existing grade and status labels alongside its name.
- Fixed: the Profile, Discover, and Climbs tabs no longer get stuck on a screen you opened from another tab (Settings, My Playlists, a setter's profile) — tapping back always returns you to that tab's own home. ([#5670](https://github.com/boardsesh/boardsesh/pull/5670))
- Tall and Wide are back as their own one-tap filter chips on the Climbs screen ([#5661](https://github.com/boardsesh/boardsesh/pull/5661))
  On iPhone, long-press Tall or Wide to lock it, so Reset keeps it on
- Open a playlist link that was deleted or made private and you now get a proper "not found" page instead of an empty one. ([#5639](https://github.com/boardsesh/boardsesh/pull/5639))
  Playlists you share now show their name and board in the link preview, rather than the same generic line every playlist had.
- Get a clear explanation when your board cannot open the climb creator. ([#5632](https://github.com/boardsesh/boardsesh/pull/5632))
- Favorites and follows now stick. A single unlucky moment of database contention used to strand one for good — the heart stayed filled while the server never heard about it. ([#4567](https://github.com/boardsesh/boardsesh/pull/4567))
  Anything already stuck from that bug is sent on the next launch.
- Sessions you log on your own board now show up under that board on Home, instead of vanishing into a feed shared with every other wall like it. ([#5239](https://github.com/boardsesh/boardsesh/pull/5239))
- See the latest climb displayed through Kilter in Now on the Wall. ([#5669](https://github.com/boardsesh/boardsesh/pull/5669))
- Return to your board’s climbs without choosing it again. ([#5644](https://github.com/boardsesh/boardsesh/pull/5644))
  Open straight into your last board’s climbs, with Session controls a tap away.
  Tap Start to begin your session and jump straight into climbs without a settings flash.
- App Store 2.5.0 can receive compatible previews and app updates again. ([#5646](https://github.com/boardsesh/boardsesh/pull/5646))

## 2026-09-20

### New

- The help guides on boardsesh.com now show short clips of the gestures they describe, and the copy was rewritten and fact-checked against the app. ([#5600](https://github.com/boardsesh/boardsesh/pull/5600))

## 2026-09-19

### App update

A new version shipped to the App Store and Play Store.

### New

- Help pages that actually show you the app — seven guides covering the long-press menu, playlists, sessions, filters, your logbook, beta videos and getting the board connected. ([#5599](https://github.com/boardsesh/boardsesh/pull/5599))
  Find the things you have been asking for: previewing a climb without lighting the wall, taking a climb out of a playlist, editing a send you already logged, and following the setters you like.
- The playlists page is now about what the community climbs. It opens with sets we rebuild every night from what people are sending, then the playlists climbers have saved most — instead of a sign-in prompt and whichever list happened to have the most climbs dumped in it. ([#5592](https://github.com/boardsesh/boardsesh/pull/5592))
- Playlists are now sorted by how many climbers actually saved them, instead of which one has the most climbs in it. A 600-climb dump of everything someone ever liked no longer outranks a playlist people use. ([#5591](https://github.com/boardsesh/boardsesh/pull/5591))
- About now tells you why Boardsesh exists, who builds it and where it's going — instead of repeating the front page back at you. ([#5596](https://github.com/boardsesh/boardsesh/pull/5596))
- The Fresh beta row on the home page scrolls properly now, with a slim scrollbar so you can tell there is more to swipe through. ([#5593](https://github.com/boardsesh/boardsesh/pull/5593))
  Board cards on the home page stopped carrying a blank third line, and a board named after its gym shows its location instead of saying the name twice.
- The home page now tells you how many climbers are actually using Boardsesh — how many people lit a climb on a real board in the last month, and how many climbs that was. ([#5597](https://github.com/boardsesh/boardsesh/pull/5597))
- Get hold suggestions for your spray wall without running the model on your phone. ([#5587](https://github.com/boardsesh/boardsesh/pull/5587))
  Leave a wall scan and return to its progress, or retry a failed scan.
- The home page is shorter and repeats itself less. The app buttons now appear once at the top and once at the bottom instead of three times, and the gym search sends you straight to the full directory rather than teasing four gyms first. ([#5584](https://github.com/boardsesh/boardsesh/pull/5584))
- See how your crew shares a queue, check what's on the wall, and find a board nearby. App previews now match your phone. ([#5578](https://github.com/boardsesh/boardsesh/pull/5578))
- All your boards, one climbing history. ([#5579](https://github.com/boardsesh/boardsesh/pull/5579))
  See each board’s sends on your profile, keep board names beside logged climbs, and find your session’s hardest send at a glance.
- Find your next board night from the refreshed Boardsesh website. ([#5572](https://github.com/boardsesh/boardsesh/pull/5572))
  Browse gyms on a dark map, spot claimed listings, and see the app before installing.
  Preview boards at your gym and open that same board in the app.
- The homepage now has a real gym search: type a town or tap your location and find the walls near you that run a Kilter, Tension or MoonBoard. ([#5570](https://github.com/boardsesh/boardsesh/pull/5570))

### Improved

- Buttons in the "something went wrong" and "no results" panels on the gyms page are now big enough to hit comfortably on a phone. ([#5590](https://github.com/boardsesh/boardsesh/pull/5590))
- The three feature cards on the home page now have a visible edge, like every other card on the site. They used to blend into the background, especially at the bottom of each card. ([#5589](https://github.com/boardsesh/boardsesh/pull/5589))
- Section headings are now the same size, weight and spacing on every page. Previously a few were subtly different, and at some window widths two headings on the same page rendered at different sizes. ([#5588](https://github.com/boardsesh/boardsesh/pull/5588))
- The app buttons are now the same size as each other wherever they appear, and the main button on the home page is bigger. Smaller buttons across the site also got taller, so they're easier to hit with a thumb. ([#5585](https://github.com/boardsesh/boardsesh/pull/5585))

### Fixed

- Stuck on something? Help now points you straight at Discord, where people actually answer. And the section about what the app does now gives you the app — it used to hand you the browser version, which can't light up holds. ([#5595](https://github.com/boardsesh/boardsesh/pull/5595))
- The gym directory stops shouting "Is this your gym?" at you on every single listing — it asks once, at the bottom, where it belongs. ([#5594](https://github.com/boardsesh/boardsesh/pull/5594))
  Gym rows line up: board chips sit on one baseline whether a gym listed its address or not.
  Page buttons are big enough to hit on a phone, and the pager fits on one row again.
- Buttons, filters and page controls now have a visible edge. Previously their outline was faint enough to disappear against the dark background, which made it hard to tell what was tappable — especially outdoors or on a dim phone screen. ([#5583](https://github.com/boardsesh/boardsesh/pull/5583))

## 2026-09-18

### New

- The home page uses the whole screen now, instead of a narrow column of cards down the middle. ([#5561](https://github.com/boardsesh/boardsesh/pull/5561))
- Switch boards without briefly seeing your previous board’s workout climbs. ([#5330](https://github.com/boardsesh/boardsesh/pull/5330))
- The gym finder and gym pages now read properly in the dark: cards you can actually see, a filter row that shows what you picked, and a real answer when a search comes up empty. ([#5563](https://github.com/boardsesh/boardsesh/pull/5563))
- The Support page now shows you how to chip in without scrolling, and lists the ways to help that cost nothing. ([#5557](https://github.com/boardsesh/boardsesh/pull/5557))
- A setter's new climbs from one day now arrive as a single card you swipe through ([#5537](https://github.com/boardsesh/boardsesh/pull/5537))
  Tapping a new climb opens it straight in the play drawer instead of a stuck loading screen
  New-climb cards line up with the rest of the feed, with the setter's avatar and a colour-coded grade

### Improved

- See recent climbs displayed through Kilter alongside your board history. ([#5540](https://github.com/boardsesh/boardsesh/pull/5540))
  Older board history loads when you open the presence sheet.

### Fixed

- MoonBoard sends affected by the angle bug now show the angle you climbed. ([#5554](https://github.com/boardsesh/boardsesh/pull/5554))
- Fixed a glitchy hexagon-shaped shadow around the lit bulb icon on Android when connected to a board ([#5538](https://github.com/boardsesh/boardsesh/pull/5538))
- MoonBoard sends now stay at the angle you climbed. ([#5541](https://github.com/boardsesh/boardsesh/pull/5541))

## 2026-09-17

### New

- Swipe playlist climbs into your queue or another playlist. ([#5529](https://github.com/boardsesh/boardsesh/pull/5529))
  Find climbs from setters you follow in Discover for your active board.
- The Acknowledgements screen now points at boardsesh.com/support if you want to chip in and keep Boardsesh free. ([#5523](https://github.com/boardsesh/boardsesh/pull/5523))
- Follow setters you love, even without a Boardsesh account. ([#5527](https://github.com/boardsesh/boardsesh/pull/5527))
  Find their climbs faster and catch their new problems in your Crew feed.
  Tap a setter to climb through their newest problems.

### Improved

- Load your Crew feed and scroll to older climbs faster. ([#5528](https://github.com/boardsesh/boardsesh/pull/5528))

## 2026-09-16

### App update

A new version shipped to the App Store.

### New

- Chip in for the server bills: a new support page explains what Boardsesh costs to run and how to help, through GitHub Sponsors or a one-off donation. ([#5521](https://github.com/boardsesh/boardsesh/pull/5521))
- See who's climbing right now on Home and jump into their session. ([#5518](https://github.com/boardsesh/boardsesh/pull/5518))
  The board sheet shows sessions happening on that wall, ready to join.
  Keep a session to yourself: turn off "Show this session live" when you start.
- Share a climb from your spray wall and the link opens a real page: your wall photo with the holds lit up. ([#5499](https://github.com/boardsesh/boardsesh/pull/5499))
  Shared links unfurl with a picture of the wall in chats and feeds, for walls you have made public.
  Private walls stay private. A link to one just doesn't open, for anyone.
- The app now tells you a wall's limits up front instead of after you hit them: ten walls each, 1,500 holds on a wall, fifty resets. If a wall of yours ever gets taken out of everyone else's view, you'll see why on it — it stays yours, your climbs stay on it, and nothing is deleted. Delete a wall yourself and its photos come off our disks a month later. ([#5498](https://github.com/boardsesh/boardsesh/pull/5498))
- Reset your spray wall from your phone: take a new photo, mark the corners, and check what the app thinks came off before anything changes. ([#5492](https://github.com/boardsesh/boardsesh/pull/5492))
  Every ring is yours to argue with — put a hold back, reject a false one, or say "same hold, moved here".
  Climbs that lost holds stay in your list with a badge instead of vanishing, and there's a new Holds filter when you only want the intact ones.
  Opened a climb that lost holds? One tap to remix it, and the editor opens with only the holds still on the wall — the missing ones are gone from the copy, not carried into it.
- Photograph your spray wall, let the app find the holds, fix what it missed, and start setting. Name the wall, mark its corners if you shot it off-square, and it lands in your boards ready for the first climb. Behind a flag while we roll it out. ([#5484](https://github.com/boardsesh/boardsesh/pull/5484))

### Improved

- The filter sheet and the Help page now explain why Kilter's app shows more climbs than Boardsesh: it counts each climb once per angle. ([#5506](https://github.com/boardsesh/boardsesh/pull/5506))

### Fixed

- MoonBoard climbs now get a Boardsesh grade estimate at every angle, ([#5465](https://github.com/boardsesh/boardsesh/pull/5465))
  including angles beyond the board's usual 25°/40°.
  Filtering by grade range now works at angles nobody's climbed yet, instead
  of coming back empty.
- A few dozen Kilter climbs that had gone missing from search are back, including eight that Kilter had filed under the wrong board layout. ([#5507](https://github.com/boardsesh/boardsesh/pull/5507))
- Board art on the web now fills in once a slow load finishes, instead of leaving you with rings. ([#5502](https://github.com/boardsesh/boardsesh/pull/5502))

## 2026-09-15

### Improved

- The browser app opens far faster the first time, and shows the Boardsesh logo while it loads instead of a black screen. ([#5467](https://github.com/boardsesh/boardsesh/pull/5467))

### Fixed

- Mirror a climb from the lock screen and the wall flips with it, straight away. ([#5391](https://github.com/boardsesh/boardsesh/pull/5391))
- Boardsesh is far less likely to crash when iOS puts it to sleep or an update restarts it. If your session ever vanished for no reason, usually right after opening the app or with a board connected over Bluetooth, this is the fix. ([#5361](https://github.com/boardsesh/boardsesh/pull/5361))
- The Climbs tab no longer crashes when you pick a board ([#5459](https://github.com/boardsesh/boardsesh/pull/5459))

## 2026-09-14

### New

- Your gym's other boards now sit right in the wall sheet — tap one and your climbs, grades and queue follow you across the room. ([#5424](https://github.com/boardsesh/boardsesh/pull/5424))
  Queue climbs from both boards at once. When the next one is on the other board, Boardsesh offers to move you instead of skipping it.
  Two boards at one gym no longer show up under the same name.
  Fixed: lit holds could be wrong when your queue mixed boards of different sizes.
  One-off after this update: the first Bluetooth connect to a board goes through the device picker again, then remembers it as usual.

### Fixed

- Offline storage no longer stops working mid-session on Android. Your ticks, saved climbs and downloaded boards keep loading instead of going blank until you force-quit. ([#5411](https://github.com/boardsesh/boardsesh/pull/5411))
- The climb list's scrollbar now stays visible on Android instead of vanishing behind the filter bar while you scroll. ([#5455](https://github.com/boardsesh/boardsesh/pull/5455))
- Every Woods climb shows up in the list now, whatever angle it was set at. One graded at a different angle shows that grade with the angle beside it, instead of a blank. ([#5413](https://github.com/boardsesh/boardsesh/pull/5413))
- Smoother, rounder highlight behind your selected tab on Android. ([#5422](https://github.com/boardsesh/boardsesh/pull/5422))
- Fixed unreadable switch labels in dark mode when creating a route or board on Android ([#5417](https://github.com/boardsesh/boardsesh/pull/5417))
- See who's setting on your board while you're offline — the setter filter now works without a signal, same as the rest of climb search. ([#5419](https://github.com/boardsesh/boardsesh/pull/5419))
- Pick setters and jump straight to their climbs with one tap ([#5421](https://github.com/boardsesh/boardsesh/pull/5421))
  Changing filters keeps your climb list on screen while new results load

## 2026-09-13

### Improved

- [x] This change is internal-only and needs no release note. ([#5376](https://github.com/boardsesh/boardsesh/pull/5376))

### Fixed

- Fixed a shrunken, off-centre spinner on Android loading buttons (like "Check for updates" on What's New). ([#5416](https://github.com/boardsesh/boardsesh/pull/5416))

## 2026-09-12

### Fixed

- Swiping between climbs now stays on the list you picked from, even after you log a send. ([#5408](https://github.com/boardsesh/boardsesh/pull/5408))
- Swiping stays on the list you are browsing, so you stop landing on climbs you filtered out ([#5409](https://github.com/boardsesh/boardsesh/pull/5409))
  The climb counter now matches the climbs you can actually swipe to

## 2026-09-11

### New

- Run boulders on the minute: time your rest after every send, and let Boardsesh ([#5386](https://github.com/boardsesh/boardsesh/pull/5386))
  light the next climb when it's up
  Pick your own rest length, pause it, or let the beat run on its own clock
  Turn it on from the Record tab, before a session or during one
- Route playback now reads in seconds a frame instead of `1×` / `1.5×`, so a pace means the same thing on every route. ([#5387](https://github.com/boardsesh/boardsesh/pull/5387))
  Slow a route right down to a minute a frame for endurance laps — in the play drawer and the creator alike.

### Fixed

- Every setter for your board now shows up in the setter filter, whatever angle you're on ([#5406](https://github.com/boardsesh/boardsesh/pull/5406))

## 2026-09-09

### Fixed

- Playlist counts and similar climbs stop failing at busy moments. When several people hit the app at once, the database could run out of shared memory mid-query and whole sections would come back empty — your logbook, your playlist cards, the similar-climbs list. That class of failure is gone. ([#5369](https://github.com/boardsesh/boardsesh/pull/5369))
- Uploads and images can't take your session down with them any more. A photo that ([#5368](https://github.com/boardsesh/boardsesh/pull/5368))
  failed to finish uploading, or a hiccup fetching an avatar or beta thumbnail,
  used to knock out the server everyone in your party was connected to. Now a bad
  upload is just a bad upload, a slow image gives up instead of spinning forever,
  and we actually get told when image storage is having a bad day.
- Climb pages now say when beta or similar climbs didn't load, instead of pretending there are none — and similar climbs load themselves in a moment later. ([#5367](https://github.com/boardsesh/boardsesh/pull/5367))
- Offline search, climb details and your logbook no longer go blank after the app reloads ([#5371](https://github.com/boardsesh/boardsesh/pull/5371))
  itself. When local storage can't come up, the app now falls back to the network cleanly
  instead of serving a dead connection until you restart.
- Sends that never made it off your phone are being sent again. A network blip could quietly bin a send you'd logged, and it stayed binned. If that happened to you, the app now finds those sends, puts them back in the queue, and tells you how many are on their way — so you don't have to log them a second time. ([#5357](https://github.com/boardsesh/boardsesh/pull/5357))
- Rolling an app update back and then forward again no longer signs you out, or back in after you signed out. ([#5350](https://github.com/boardsesh/boardsesh/pull/5350))
- Downloading a board for offline no longer crashes the app on iPhone or iPad. A transfer that used to die at the finish line — taking the whole 100 MB with it — now lands, and the board is ready to browse. ([#5356](https://github.com/boardsesh/boardsesh/pull/5356))
- Start the app while a board is still downloading and offline mode used to switch itself off until you force-quit — your ticks went straight to the network and offline search came up empty. Now the app waits the download out and offline storage comes back on its own. ([#5355](https://github.com/boardsesh/boardsesh/pull/5355))
- Your downloaded boards stop going stale. A busy moment in the local database used to kill the whole sync in one go, so climbs, stats and grades you had already asked for sat half-downloaded until the next attempt hit the same wall — with nothing on screen to tell you. Sync now waits out the busy moment and carries on. ([#5360](https://github.com/boardsesh/boardsesh/pull/5360))
- Switch boards and keep swiping through climbs for the board you're on. ([#5125](https://github.com/boardsesh/boardsesh/pull/5125))
  When queue history includes another board, skip those climbs with a notice.
- Fixed a crash that killed the app a few seconds after opening, straight back to your home screen, before you'd even picked a board. Your on-device climb data now stays open for the whole session instead of being closed out from under whatever the app was reading. ([#5358](https://github.com/boardsesh/boardsesh/pull/5358))
- The send you log in the gym stops vanishing when the network wobbles. A tick queued while your phone ([#5344](https://github.com/boardsesh/boardsesh/pull/5344))
  is on a flaky connection now waits for signal and syncs when it comes back, instead of being written
  off on its first failed attempt and buried in Sync issues for you to find.
- Like counts and your own likes keep loading as you scroll deep into the Home feed and your Sessions list. Past about the fourth page they used to stop showing up entirely. ([#4123](https://github.com/boardsesh/boardsesh/pull/4123))

## 2026-09-08

### App update

A new version shipped to the App Store and Play Store.

### New

- With crew browsing enabled, explore climbs without changing anyone's wall; put yours up when you're ready. ([#4765](https://github.com/boardsesh/boardsesh/pull/4765))
  Solo swipes light climbs again after an angle change or a crew session ends.
  Tapping through filtered results opens and highlights the climb you selected.
- MoonBoard problems now show a rough "≈" grade estimate at the angle nobody's climbed yet, worked out from the same problem's grade at its other angle ([#5286](https://github.com/boardsesh/boardsesh/pull/5286))
- Mirror your climb from the Lock Screen or Android notification, then pick up the same mirrored climb in the app. ([#5313](https://github.com/boardsesh/boardsesh/pull/5313))
- Take turns on walls without LEDs. Your crew and gym screen follow the climb you put up. ([#4762](https://github.com/boardsesh/boardsesh/pull/4762))
  Share a personal wall without lights, keep your chosen angle, and log named-wall sessions from your watch.
- Holds draw faster: the board renderer no longer shares a line with the rest of the app ([#5210](https://github.com/boardsesh/boardsesh/pull/5210))
- Drive your Woods Board from the lock screen: Previous and Next now light the wall straight from the Live Activity and Dynamic Island ([#5247](https://github.com/boardsesh/boardsesh/pull/5247))
  The Live Activity climb image now follows your board look — classic stays classic
- Find "Light the hold above" for MoonBoard in Settings → Board lighting, not just the Bluetooth menu ([#5280](https://github.com/boardsesh/boardsesh/pull/5280))

### Improved

- New sponsors and contributors now show up automatically in Acknowledgements. ([#5348](https://github.com/boardsesh/boardsesh/pull/5348))
  About is cleaner, with What's New in one place.
- Your feedback draft stays ready when you reopen it, without slowing browsing. ([#5328](https://github.com/boardsesh/boardsesh/pull/5328))

### Fixed

- Open climbs with a steady board image and no scrollbar. ([#5342](https://github.com/boardsesh/boardsesh/pull/5342))
- Your hearts follow the climb across angles. ([#5341](https://github.com/boardsesh/boardsesh/pull/5341))
- Party sessions no longer drop out from under you. A hiccup fetching a beta ([#5343](https://github.com/boardsesh/boardsesh/pull/5343))
  thumbnail or an avatar used to take down the server everyone in the session was
  connected to — mid-climb, mid-queue. Now a bad image read is just a bad image
  read: your session, the kiosk board and your notifications keep running.
- Put a previewed climb on the wall through your session mate's connection, without a “Connection failed” error. ([#5123](https://github.com/boardsesh/boardsesh/pull/5123))
- Offline search and your logbook stop coming up empty after the app reloads itself ([#5336](https://github.com/boardsesh/boardsesh/pull/5336))
- Staying signed in now survives a locked phone. If the app woke up in the background — refreshing your session, reconnecting to a party, updating a Live Activity — it could quietly fail to read your login and bounce you to the sign-in screen. Anyone who installed before mid-July was stuck in that loop for good; now iOS can reach your credentials once the phone has been unlocked since its last restart, and if the app happens to wake while the phone is still locked it tries again the moment you open it. ([#4127](https://github.com/boardsesh/boardsesh/pull/4127))
- See fresh beta that matches the board and layout you chose. ([#5283](https://github.com/boardsesh/boardsesh/pull/5283))
- Return from a climb to your list without thumbnails flashing. ([#5334](https://github.com/boardsesh/boardsesh/pull/5334))
- Fewer duplicate MoonBoard search results, with your ticks and favourites kept. ([#5262](https://github.com/boardsesh/boardsesh/pull/5262))
- Swipe the player closed in one continuous motion, without the pause after lifting your finger. ([#5322](https://github.com/boardsesh/boardsesh/pull/5322))
- Your Android board sheet now keeps its dark surface, and the Play Store gallery opens with a lit Tension board. ([#5321](https://github.com/boardsesh/boardsesh/pull/5321))
- Your board stays dark until you ask for it. If you walked off without disconnecting, the app no longer lights up your last climb when you wander back into range days later. The lightbulb, the widget, and mid-climb reconnects still light it instantly. ([#4551](https://github.com/boardsesh/boardsesh/pull/4551))
  </content>
  </invoke>
- Close climb search without a PR preview sheet popping up. ([#5310](https://github.com/boardsesh/boardsesh/pull/5310))
- Keep downloaded climbs up to date after app updates. ([#5284](https://github.com/boardsesh/boardsesh/pull/5284))
- Get password-reset and verification emails when you need them. ([#5311](https://github.com/boardsesh/boardsesh/pull/5311))
- Flip a climb on a Woods board and the wall now flips with it ([#5237](https://github.com/boardsesh/boardsesh/pull/5237))
  Flipping a climb no longer un-flips itself when the board re-lights
- Attach screenshots to bug reports and PR feedback, and update your profile photo again. ([#5281](https://github.com/boardsesh/boardsesh/pull/5281))

## 2026-09-07

### New

- Your climbing history groups climbs into sessions, with breaks over eight hours starting a new one. ([#5194](https://github.com/boardsesh/boardsesh/pull/5194))
- Thousands more MoonBoard problems, with fresh grades and repeat counts across all seven boards ([#5250](https://github.com/boardsesh/boardsesh/pull/5250))
  Beta videos now show on MoonBoard climbs — see how other climbers did it before you pull on
  Problems the setter has pulled down no longer clutter MoonBoard search
- Report a junk climb from its menu and the crew votes to hide it ([#5188](https://github.com/boardsesh/boardsesh/pull/5188))
  New Moderation feed under More: vote on reports and grade changes, or decide them if you are a community leader
  Hidden climbs say why in their Community section, and setters hear when their climb gets reported

### Fixed

- Board setup switches now respond when you tap them directly on Android. ([#5269](https://github.com/boardsesh/boardsesh/pull/5269))
- Fresh beta links show their thumbnail when you browse climbs. ([#5256](https://github.com/boardsesh/boardsesh/pull/5256))
- Woods climbs show their real matching and feet rules everywhere you open them — playlists, favourites, a setter's climbs, your own climbs and similar climbs. ([#5244](https://github.com/boardsesh/boardsesh/pull/5244))
  No-match climbs get their ⊘ back in those lists on every board.
- The no-matching symbol now shows on every Kilter and Tension climb that calls for it, not ([#5243](https://github.com/boardsesh/boardsesh/pull/5243))
  just the ones whose notes lead with the rule — about 1,100 more on the Tension Board 2
  Spray alone.
- Fixed the Attempt and Send buttons in the tick sheet: they now fill the row evenly instead of floating at odd sizes ([#4226](https://github.com/boardsesh/boardsesh/pull/4226))

## 2026-09-06

### New

- Tap any notification and it now goes somewhere — comments and likes open the thread they're about ([#5192](https://github.com/boardsesh/boardsesh/pull/5192))
  New-climb notifications show the climb on the board, with the setter's face in the corner
  "Sarah and 4 others followed you" opens the whole list, so you can follow back in one go
- The next few climbs in your queue are drawn ahead of time, so swiping to them is instant ([#5211](https://github.com/boardsesh/boardsesh/pull/5211))
- Your boards now lead with the one you're on, then the boards you use most ([#5179](https://github.com/boardsesh/boardsesh/pull/5179))
  Pin a board to keep it at the front, however long it's been
- Set the seconds each move is lit, and it sticks. Routes used to play back at one fixed speed no matter what you picked. ([#5195](https://github.com/boardsesh/boardsesh/pull/5195))
  Routes are something you turn on now, from the ⋯ menu. Build one from the first frame instead of hunting for a hidden button.
  Frames live in one strip under the board — tap any move to jump to it, then + or − right beside it to add or drop one.
  More board on screen while you set, on every phone. Small screens gained the most.
  The frame you are on is easier to pick out in the dark, and the card has an edge again.
  Want one move held longer? Add the same frame twice.
- Find a PR to test by title or number instead of scrolling the whole list ([#5202](https://github.com/boardsesh/boardsesh/pull/5202))
  Sent a PR that isn't listed? Tap to re-check, and it tells you straight when there's no preview for your build
- Attach screenshots to a bug report — up to four, straight from your camera roll ([#5197](https://github.com/boardsesh/boardsesh/pull/5197))
  Testing a preview build? Your QA verdict can carry screenshots too
- Setter pages now load with the climbs already on them, and a setter's page shows only work they've actually published. ([#4577](https://github.com/boardsesh/boardsesh/pull/4577))
- Favourited climbs now show a heart in the climb list, so you can spot your saved projects while scrolling ([#5153](https://github.com/boardsesh/boardsesh/pull/5153))
- MoonBoard climbs can now be found on Google. Every MoonBoard layout with problems on it goes into the sitemap, so a search for a problem by name can land on it directly instead of only ever reaching Kilter and Tension. ([#4578](https://github.com/boardsesh/boardsesh/pull/4578))

### Fixed

- Send a Woods problem at a new angle and it shows up in the library at that angle with the grade you gave it ([#5212](https://github.com/boardsesh/boardsesh/pull/5212))
  Kilter and Tension climbs get a grade at angles nobody had logged before, from the first send
  The climb list refreshes right after you log a send, on downloaded boards too
- The workout picker on the session start screen now shows you there's more to it: the scroll bar flashes when you land on the screen, the next workout tile is cut off at the edge instead of the row looking complete, and a flick settles on a tile boundary. On iPad the tiles size to the pane they're in rather than the whole window. ([#4570](https://github.com/boardsesh/boardsesh/pull/4570))
- Tapping a notification about a new climb now opens that climb ([#5199](https://github.com/boardsesh/boardsesh/pull/5199))
  Marking a notification read no longer clears a different one
- Keep climbing through server hiccups: the app now tells you when it's us, not you, and keeps your sends safe until we're back. ([#5215](https://github.com/boardsesh/boardsesh/pull/5215))
  Downloaded boards open instantly when the server is out of reach, and queued sends sync on their own the moment it is back.
  Going somewhere with bad wifi? Flip on Offline mode in More → Offline and the app stops waiting on the server: downloaded boards, search and logging keep working, and your sends sync the moment you turn it off.
- Holds show up faster when your phone is in Low Power Mode or the climbs list is filling in ([#5208](https://github.com/boardsesh/boardsesh/pull/5208))
  The board you open no longer waits behind thumbnails you already scrolled past
- Mirror your Woods board climbs — toggle Mirror in the play drawer to light and log a mirrored send, same as Tension. ([#5205](https://github.com/boardsesh/boardsesh/pull/5205))
- Woods: the climb creator only offers holds that are really on your wall — no more tapping bare plywood. ([#5204](https://github.com/boardsesh/boardsesh/pull/5204))
- Long climb summaries no longer squash the Logbook heading into a column of single letters ([#5191](https://github.com/boardsesh/boardsesh/pull/5191))
- Routes now light up properly on the wall — the whole route, not a scrambled mix of moves. ([#4761](https://github.com/boardsesh/boardsesh/pull/4761))
  Play your route in the climb creator before you publish it, with the same transport and speed control the play drawer has.
  The creator's play button was never a play button. It's now a queue glyph that says "Put it on the wall", and it tells you why it's greyed out.
  The creator now shows a route strip under the board from the first frame, so you can see how to build and play a route.
- Following a setter now shows the right button: if you already follow them, it says Following instead of asking you to follow again. ([#5184](https://github.com/boardsesh/boardsesh/pull/5184))
  The follower count no longer drifts when the page loads on a bad connection.
- Fixed the Climbs tab going dead after opening a playlist mid-session — no more force-quitting to get your search back. ([#5158](https://github.com/boardsesh/boardsesh/pull/5158))
- Tapping holds in the climb creator now picks the hold you actually touched ([#4571](https://github.com/boardsesh/boardsesh/pull/4571))
  Before, at full-board zoom a handful of screw-ons grabbed every tap and the whole board felt offset — on a Kilter original, 9 out of 10 bolt-on centres were inside a screw-on's hit circle, so bolt-ons were basically unselectable unless you pinched in first
  Dense clusters are still tight at full-board zoom, so pinch in when you're going for one specific hold
- Mobile: route and circuit thumbnails in the climb list now show every hold in the route, not just the first frame. ([#4291](https://github.com/boardsesh/boardsesh/pull/4291))
- See the five most recent senders right below the climber who lit the wall. ([#4160](https://github.com/boardsesh/boardsesh/pull/4160))
- Swiping between climbs now follows the list you opened the climb from, even after switching boards ([#5154](https://github.com/boardsesh/boardsesh/pull/5154))
  Open a climb from the queue and swipes walk the queue again
- The playlist start prompt now says what starting does, not just what it clears ([#5156](https://github.com/boardsesh/boardsesh/pull/5156))
- Your Sessions tab now shows every day you climbed, even the days you never pressed Start. ([#5152](https://github.com/boardsesh/boardsesh/pull/5152))
  Climbs you tick from the climbs list, a playlist or the board now land in the session you're running.
- Pinch-zoom and panning on the board now work smoothly while you're building a climb on Android. ([#5107](https://github.com/boardsesh/boardsesh/pull/5107))
- Testing a PR preview, leaving one, and filing a verdict now show up in your language. ([#5150](https://github.com/boardsesh/boardsesh/pull/5150))

## 2026-09-05

### New

- Previews that are still building now show up in the PR list, so you know one is on the way instead of staring at an empty screen ([#5147](https://github.com/boardsesh/boardsesh/pull/5147))
  PR rows carry their GitHub labels, including a `backend` flag when the preview needs a server update to test properly
- See matching and feet rules before you climb on Woods. ([#5142](https://github.com/boardsesh/boardsesh/pull/5142))
  Set and remix Woods problems on either board size. Your remix keeps the original climb’s rules.
- Building a climb now looks like climbing one. The create board lights your holds with ([#4978](https://github.com/boardsesh/boardsesh/pull/4978))
  the same glow you see in the play view, so what you paint is what you get — and the
  wall behind them stays unwashed, so the next hold you want is still easy to find.
- Boards look the same everywhere now — shared links, the website and gym kiosks all draw the Aura glow you see in the app. ([#5117](https://github.com/boardsesh/boardsesh/pull/5117))
  Kiosk screens light the hold's own shape instead of a ring around it.
- Test a PR preview straight from the menu — open the drawer or More → Previews to see what's ready to try ([#5126](https://github.com/boardsesh/boardsesh/pull/5126))
  The preview list now tells you why it's empty instead of showing nothing at all

### Fixed

- Setting a climb now shows your board look exactly as you configured it — no more fill sneaking in if you only turned on Glow. ([#5148](https://github.com/boardsesh/boardsesh/pull/5148))
- Zoom into the board to set a climb and the "Reset zoom" button no longer sits on your holds — it's a small button in the bottom right now, closer to your thumb. It shows its label for a moment each time you zoom, then gets out of the way. ([#5141](https://github.com/boardsesh/boardsesh/pull/5141))
  The zone filter and outline editor got that button too; before, zooming in there left you no way back out.
  Zoom snaps back on its own when you switch frames or start a new climb.
  The create sheet no longer jumps when you place your first hold.
- Clearer hold outlines on Woods and Tension Board 2. ([#5140](https://github.com/boardsesh/boardsesh/pull/5140))
  Woods holds get a little more Aura glow.
- Fixed unreadable dark-on-dark text in Settings menus and forms when using the app in dark mode on a light-mode phone ([#5124](https://github.com/boardsesh/boardsesh/pull/5124))
- A climb from your other board now shows on that board, holds and all, instead of a blank wall — with a one-tap switch to go there. ([#5102](https://github.com/boardsesh/boardsesh/pull/5102))
  Queue rows, the "On the wall" capsule and the Android session notification each draw their climb on the board it belongs to.

## 2026-09-02

### New

- Contract evidence: `postgres18-workflow-contract.test.sh` 27/27 covered, image smoke negatives abort `setup` pre-restore, drift suite 9/9. The prepared rename patch this PR used to regenerate no longer exists — #5060 landed the rename on main and this branch was rebased across it. ([#4706](https://github.com/boardsesh/boardsesh/pull/4706))
- Find a gym with a Kilter, Tension or MoonBoard from any page — it is in the nav, the footer and the homepage now ([#5070](https://github.com/boardsesh/boardsesh/pull/5070))
- New board look: Modern Classic keeps the circles you know and adds Aura's quietened wall behind them ([#5058](https://github.com/boardsesh/boardsesh/pull/5058))
  The board look picker is easier to read — bigger previews, no small print, and you can change your pick anytime
  MoonBoard hand holds now light up cyan, so they stand out from the board's own blue holds

### Fixed

- Fixed a sign-in error that showed "HTTP 504" instead of a readable message, and ([#5052](https://github.com/boardsesh/boardsesh/pull/5052))
  stopped Boardsesh dropping requests mid-flight when the server restarts — so a
  log-in that lands during a deploy now goes through instead of failing.
- Climb pages are readable again — real headings, spacing and a breadcrumb back to the board. ([#5071](https://github.com/boardsesh/boardsesh/pull/5071))
  Send counts finally speak Spanish, French and German instead of falling back to English.

## 2026-09-01

### App update

A new version shipped to the App Store and Play Store.

### New

- Your board look has a name: Aura. The presets are Aura, Aura Subtle, Aura Bold and Max contrast, so it's clearer what each one is a version of. ([#5024](https://github.com/boardsesh/boardsesh/pull/5024))
  Glow style is gone from Board look. Every Aura preset already used the better glow, so there was nothing worth choosing between.
  Getting asked which look you want, then force-quitting, no longer counts as an answer. The app asks again next time you open it.
- MoonBoard holds now glow right to their edge, matching every other board ([#4995](https://github.com/boardsesh/boardsesh/pull/4995))
- Lit holds now glow right to their edge — the dark ring between a hold and its glow is gone ([#4992](https://github.com/boardsesh/boardsesh/pull/4992))
  Wide holds keep their full shape — no more straight-edged bites where a neighbour was close
- Gym boards on the map show the layout, hold sets and angle the gym actually set, instead of a default guess ([#4877](https://github.com/boardsesh/boardsesh/pull/4877))
  Gyms with more than one board now list each one separately

### Fixed

- The Live badge in the play drawer now only shows when a board is actually connected — yours or a session mate's ([#4872](https://github.com/boardsesh/boardsesh/pull/4872))
  Climb name and grade hold still while you swipe between climbs instead of nudging up and down
- Get a clear next step when your sign-in provider withholds your email. ([#4993](https://github.com/boardsesh/boardsesh/pull/4993))
- The board picker names the board you are actually connecting to, instead of someone else's board that happens to share a serial number ([#4867](https://github.com/boardsesh/boardsesh/pull/4867))
- Where two different-coloured holds sit close together, their glows now melt into each other smoothly — no more hard edges between the colours. ([#4980](https://github.com/boardsesh/boardsesh/pull/4980))

## 2026-08-31

### App update

A new version shipped to the App Store and Play Store.

### New

- Meet Boardsesh Aura, the new board glow: light that behaves like light — neighbouring holds' glows melt together, colours blend cleanly where they meet, and every climb reads at a glance. It's on for everyone; the old flat glow lives on under Board look → Custom → Glow style. ([#4972](https://github.com/boardsesh/boardsesh/pull/4972))
- Pick your board look now shows your wall big enough to actually judge. Each look ([#4967](https://github.com/boardsesh/boardsesh/pull/4967))
  fills the screen, edge to edge, with a hint of the next one either side — swipe
  through them and the one you land on is the one the button applies, by name.
  Board look is easier to get around too. Picking a look is the whole first screen
  — your board, drawn each way — with everything you can tune one tap away under
  Custom look or Accessibility, each showing what you've got set.
  Resetting your board look no longer clears the hold colours and shapes you set
  yourself. Those have their own reset, on the screen that shows them.
  Fixed: turning on role glyphs, tuning a look, then trying a preset no longer
  loses the glyph setting when you come back.
- Pick how your board looks — Boardsesh, Subtle, High contrast, or the classic markers — with a live preview of each on your own wall. ([#4960](https://github.com/boardsesh/boardsesh/pull/4960))
  Lit holds now glow in their own shape by default. Not for you? Switch back to the classic markers any time under More → Board look.
  Board look now previews every preset on your board, in your own hold colours.
- See estimated grades at unclimbed wall angles, clearly marked with `≈` and hollow chart diamonds. ([#4638](https://github.com/boardsesh/boardsesh/pull/4638))

### Fixed

- Climb and log Grasshopper problems at the real -5° slab setting. ([#4820](https://github.com/boardsesh/boardsesh/pull/4820))
- See the angle on Grasshopper's -5° slab setting in the session notification. ([#4973](https://github.com/boardsesh/boardsesh/pull/4973))
- Tapping a hold in the climb editor now paints it directly with your selected role. Tap the same hold again to cycle through the other roles, and the cycle skips roles that are already full (two starts, two finishes, or feet on a campus climb). ([#4888](https://github.com/boardsesh/boardsesh/pull/4888))
- Lit holds are back to the clean outlined look from the last build. ([#4890](https://github.com/boardsesh/boardsesh/pull/4890))

## 2026-08-30

### App update

A new version shipped to the App Store and Play Store.

### New

- Woods boards now show real hold outlines in the Boardsesh board look — every hold glows its actual shape instead of a plain circle. ([#4865](https://github.com/boardsesh/boardsesh/pull/4865))
- Board previews now load without waiting on the old image-function cold start. ([#4821](https://github.com/boardsesh/boardsesh/pull/4821))
- On boards with LED ring data, lit holds now light up from their LED base plate, ([#4869](https://github.com/boardsesh/boardsesh/pull/4869))
  with the glow radiating off the rim — the hold itself stays readable inside.
- Your work in the climb creator is kept on your phone now, in every mode — editing a draft, remixing a climb, or picking up after you've already saved once. Kill the app mid-build and it's all still there when you come back. ([#4770](https://github.com/boardsesh/boardsesh/pull/4770))
  A line under the Save button always tells you where your climb is: on this phone, in your account, or waiting on edits you haven't saved yet.
  The trash button clears holds and nothing else. Starting a fresh climb is its own button, and it asks first if the one you're on isn't saved anywhere.
  Undo stays put on the row instead of sliding off once a climb has more than one frame.
  Publishing now asks for a start and a finish hold. Drafts save with whatever you've got.
- One Boards page instead of two. "Change board" and "My Boards" were the same list with different buttons — now it's one place to switch, edit, and clear out boards. ([#4736](https://github.com/boardsesh/boardsesh/pull/4736))
  Every board in "Your boards" says whether it's yours or one you follow, and the board you're on now reads "Active" instead of a bare tick.
  Tap Edit to delete a board you own or stop following someone else's, straight from the card. Swiping a row to delete is gone — the Edit button replaces it.

### Improved

- Downloading a big board no longer takes the app's database hostage. The import now works in short bursts and hands the database back after every one, so logging a send or favouriting a climb while a Kilter or Tension board comes down waits on one burst instead of the whole import. ([#4728](https://github.com/boardsesh/boardsesh/pull/4728))
  The download bar moves during the import too, instead of sitting on a spinner with nothing to show for the last stretch.

### Fixed

- On Android, the tick sheet now opens at the height of the form instead of a near-full sheet with a slab of empty space under the buttons. ([#4881](https://github.com/boardsesh/boardsesh/pull/4881))
- Connecting over Bluetooth identifies your board correctly instead of naming someone else's Kilter board ([#4864](https://github.com/boardsesh/boardsesh/pull/4864))
  You can register a Kilter and a Tension controller that share a serial number without one being rejected as a duplicate

## 2026-08-29

### New

- Woods boards stop glowing in dark mode — the white wall drops away and the holds sit ([#4778](https://github.com/boardsesh/boardsesh/pull/4778))
  straight on the dark background, in the app and on the site.

### Fixed

- Filter the gym map by Woods and MoonBoard boards for real — picking Woods now offers Original plus the 8×10 and 12×12 sizes instead of an empty row ([#4775](https://github.com/boardsesh/boardsesh/pull/4775))
- Filter Woods climbs by board region — draw a box on the wall and keep only the climbs that stay inside it, or the ones that reach into it ([#4777](https://github.com/boardsesh/boardsesh/pull/4777))
  Search Woods climbs by hold, including the bottom row that used to be ignored
- The new Boardsesh board look now works in TestFlight on iPhone and iPad. ([#4851](https://github.com/boardsesh/boardsesh/pull/4851))
  Long dev QA notes no longer block the Board look controls.
- Email sign-in now works when your account email contains uppercase letters. ([#4846](https://github.com/boardsesh/boardsesh/pull/4846))
  The old Android split-screen sign-in warning is gone.

## 2026-08-28

### App update

A new version shipped to the App Store and Play Store.

### New

- Pick how your board is drawn: glowing hold silhouettes or classic rings, with presets, glow controls, and colour-vision palettes under More → Board look. ([#4843](https://github.com/boardsesh/boardsesh/pull/4843))

### Fixed

- Fixed the TestFlight build crashing the moment you opened it. ([#4848](https://github.com/boardsesh/boardsesh/pull/4848))

## 2026-08-27

### New

- Tap a hold in the climb editor to cycle through its role (hand, start, finish, foot) instead of needing a long press to change it once it's set. ([#4830](https://github.com/boardsesh/boardsesh/pull/4830))
- Tag climbs as "no kickboard" or "campus" (no feet) right in the climb editor, alongside no-matching. ([#4831](https://github.com/boardsesh/boardsesh/pull/4831))

## 2026-08-26

### Fixed

- Read toast messages clearly in light and dark mode. ([#4815](https://github.com/boardsesh/boardsesh/pull/4815))
- Board images now refresh when we improve the renderer, instead of showing you last month's version for up to a year. ([#4780](https://github.com/boardsesh/boardsesh/pull/4780))
  Every board photo, hold overlay and share card on the site now carries a version stamp, so a fix to how holds are drawn reaches you on the next page load.
- Gym TVs and website embeds light up straight away — no login check standing between the screen and the wall. ([#4589](https://github.com/boardsesh/boardsesh/pull/4589))
- Starting a big playlist no longer dies on one dropped page: a flaky page retries on its own, and backing out of a playlist actually cancels the load. ([#4713](https://github.com/boardsesh/boardsesh/pull/4713))
- Kilter playlists that got cloned when you re-linked your account are merged back into one. Your edited version is the one that survives, with its pins and follows intact. ([#4747](https://github.com/boardsesh/boardsesh/pull/4747))
- Similar climbs, climb details, board-presence live sends, playlists, and the setter filter now all work on boards set to a negative tilt ([#4677](https://github.com/boardsesh/boardsesh/pull/4677))

## 2026-08-25

### New

- Woods Board owners can add their 12×12 or 8×10 board and browse 5,400+ climbs ([#3306](https://github.com/boardsesh/boardsesh/pull/3306))
  Light up any Woods climb over Bluetooth straight from the play view
  Grades, setters and angles come straight from the Woods app, so the problem you are projecting is the one you will find here
- Play back routes up to 5x slower (down to 0.1x) ([#4708](https://github.com/boardsesh/boardsesh/pull/4708))
- The queue now shows who put each climb up while you're in a session with your crew. ([#4727](https://github.com/boardsesh/boardsesh/pull/4727))
  A small face sits on every row someone else added — upcoming, current, and the ones you've already worked through. Your own adds stay clean.

### Improved

- Say thanks to xprem, the update server that gets fixes to your phone without an app store wait ([#4784](https://github.com/boardsesh/boardsesh/pull/4784))
- Tapping and swiping through climbs in a shared session puts them on the wall again, the way it did before the last update. ([#4745](https://github.com/boardsesh/boardsesh/pull/4745))

### Fixed

- Room for real beta when you log a send: the note box opens two lines tall and grows to hold a full paragraph, so what you're writing stays on screen instead of scrolling out of sight. ([#4718](https://github.com/boardsesh/boardsesh/pull/4718))
- Re-linking your Kilter account no longer clones every playlist you already had — your existing lists get linked back up instead of sprouting a stale twin at the top of the list. ([#4746](https://github.com/boardsesh/boardsesh/pull/4746))
  Playlists you've edited in Boardsesh keep your version. Kilter's older copy no longer overwrites them.

## 2026-08-23

### New

- Browsing with your crew is now free: in a session with more than one climber, swiping and tapping around never touches the queue or the wall. One button — "Put on the wall" — makes the change, and if someone just lit a climb, the app checks before taking it. ([#4683](https://github.com/boardsesh/boardsesh/pull/4683))
  Changing the angle mid-browse keeps your spot instead of kicking you back to the live climb.

### Fixed

- Fixed the Send/Save button being cut off below the screen when logging or editing a tick on Android ([#4684](https://github.com/boardsesh/boardsesh/pull/4684))
  Fixed note text appearing cut in half when typing a note on Android
- Climbers with very large Kilter histories now sync completely instead of giving up partway. ([#4690](https://github.com/boardsesh/boardsesh/pull/4690))
- Your Kilter ratings, ticks and circuits sync again — a bad rating could jam the whole sync, and for some climbers it had been stuck for over a month. ([#4686](https://github.com/boardsesh/boardsesh/pull/4686))

## 2026-08-22

### New

- The play view now shows at a glance whether the climb on your screen is the one lit on the wall — a pill in the header reads "On the wall", "Live", or "Browsing". ([#4666](https://github.com/boardsesh/boardsesh/pull/4666))
  Previewing a climb got cleaner: a proper "Put on the wall" button replaces the old orange banner, and the board art gets the space back.

### Fixed

- Ending a session is now a labelled button — "Stop" if you started it, "Leave" if you joined — instead of a bare flag icon. ([#4660](https://github.com/boardsesh/boardsesh/pull/4660))
- Shared climb links open the climb again instead of a not-found page, on the web and in the app. Every MoonBoard link was affected, and so were about 48,000 Kilter climbs. ([#4576](https://github.com/boardsesh/boardsesh/pull/4576))
  MoonBoard links now light exactly the hold sets named in the URL. Masters 2017 and Masters 2019 links were quietly dropping Screw-on Feet, and a single-hold-set link lit the whole layout.

## 2026-08-21

### New

- Added two settings to control when the board lights up automatically: on swipe between climbs, and on tapping a climb in a list (both on by default). When off, the climb opens as a preview you can light with one tap. ([#4640](https://github.com/boardsesh/boardsesh/pull/4640))

### Fixed

- Fixed the long-press climb preview showing a see-through board on Android ([#4639](https://github.com/boardsesh/boardsesh/pull/4639))
- Scrolling by touch (finger drag) now works everywhere in the browser app — climbs list, queue, and logbook. It was completely stuck before if you weren't using a mouse wheel or trackpad. ([#4641](https://github.com/boardsesh/boardsesh/pull/4641))

## 2026-08-20

### New

- Find a climb on Google, tap through, and you see the climb — board, grade, community stats and beta — before anyone asks you to sign in. ([#4605](https://github.com/boardsesh/boardsesh/pull/4605))
  Sign in from there and you land straight back on the climb you came for.

### Fixed

- Tell your boards apart in the picker: cards now show the gym or location under the name, fall back ([#4541](https://github.com/boardsesh/boardsesh/pull/4541))
  to the layout and size, and add the size, angle or serial when two boards would otherwise read the
  same
  Long board names get two lines instead of being cut off mid-word
- Your circuits keep syncing when a circuit lists the same climb twice — one repeat used to quietly stall every sync for that board account, ticks included. ([#4285](https://github.com/boardsesh/boardsesh/pull/4285))
  Importing an Aurora export no longer drops a circuit that names the same climb more than once.
- The Kilter 12 x 14 now reads "Commercial" instead of "Commerical" in the board picker and in board links. ([#4610](https://github.com/boardsesh/boardsesh/pull/4610))
  Links you shared before the fix still open the same board.
- A climb picked during a busy party session no longer goes missing for the rest of the crew when the app is pacing itself — including a climb you'd cleared off your queue earlier in the session and queued back up. ([#4289](https://github.com/boardsesh/boardsesh/pull/4289))
- Hold shape, marker size and brush thickness now work in the browser app — picking a shape or ([#4587](https://github.com/boardsesh/boardsesh/pull/4587))
  resizing your markers no longer wipes the holds off every climb.
  Brush thickness actually changes how thick the outlines are drawn.
- Gym embeds and kiosk screens no longer sit blank when the backend is slow — a cold render gives up after 3 seconds and shows the retry screen, which reloads itself. ([#4627](https://github.com/boardsesh/boardsesh/pull/4627))
- Sharing a reel into Boardsesh shows the wall for every climb again, so you can spot the right send ([#4620](https://github.com/boardsesh/boardsesh/pull/4620))
  instead of reading down a list of names.
- Managing your own playlist works again on Android: the ⋯ menu's edit row now actually opens edit mode, so you can reorder and pull climbs out. ([#4621](https://github.com/boardsesh/boardsesh/pull/4621))
  Rename a playlist, change its colour or icon straight from the ⋯ menu — no more hunting for the cog.
  Empty playlist? There's a button that takes you to the climbs list instead of a dead end.

## 2026-08-19

### New

- Setter's notes now show up on a climb — the description whoever set it wrote in the create form, right under your logbook in the play drawer and on the climb's web page. ([#4540](https://github.com/boardsesh/boardsesh/pull/4540))
- The gym directory is open to everyone now — browse every gym with a board at /gyms, or filter to just Kilter, Tension or MoonBoard. ([#4534](https://github.com/boardsesh/boardsesh/pull/4534))

### Fixed

- The zoom reset button in the Play drawer says "Reset zoom" again instead of showing raw code ([#4543](https://github.com/boardsesh/boardsesh/pull/4543))
  The gym directory wall finder now has a proper "Clear" on its filter row, and the ascents feed shows its Mirrored and Benchmark tags and who set the climb
- Pages now always render in the language you asked for, even when the site is busy serving several languages at once ([#4545](https://github.com/boardsesh/boardsesh/pull/4545))
- Fixed the gyms map crashing in the browser when location access is blocked — you'll now see a note pointing you to the search box instead. ([#4546](https://github.com/boardsesh/boardsesh/pull/4546))
- Log a tick while a board is downloading and it sticks — the app now waits its turn for the database instead of quietly dropping the send. ([#4557](https://github.com/boardsesh/boardsesh/pull/4557))
- Adding a climb to a playlist from another board now fails cleanly instead of ([#4304](https://github.com/boardsesh/boardsesh/pull/4304))
  leaving a ghost entry you can't tap off again.
- Dragging a climb in a playlist now drops it exactly where you let go, even when the playlist holds a climb the catalog has lost track of. ([#4294](https://github.com/boardsesh/boardsesh/pull/4294))
- Queues you share with your crew stop losing climbs: when someone adds a climb while you're activating a playlist or reseeding the queue, their climb now sticks around instead of vanishing. ([#4296](https://github.com/boardsesh/boardsesh/pull/4296))
- Signing in with Google or Apple on the web now brings you back to Boardsesh instead of dumping you on a dead localhost page. ([#4264](https://github.com/boardsesh/boardsesh/pull/4264))
- Downloading a board for offline use no longer drops out partway through the grade sync when the servers are busy. ([#4538](https://github.com/boardsesh/boardsesh/pull/4538))
  Your logbook and stats load reliably during peak hours instead of erroring out.
- Fixed the Save button getting pushed off-screen when editing a multi-frame route/circuit in the climb editor ([#4530](https://github.com/boardsesh/boardsesh/pull/4530))

## 2026-08-16

### New

- Your Progress tab now shows how this period's sends stack up against the last one — flip between "vs. last period" and "vs. same time last year" to see your trend. ([#4482](https://github.com/boardsesh/boardsesh/pull/4482))
- Print a QR poster for your gym straight from the manage console — one page, A4 or Letter, in English, Spanish, French or German. ([#4516](https://github.com/boardsesh/boardsesh/pull/4516))
- Find the boards near you — the gym directory now has a map and a "use my location" search, with a city search to fall back on if you'd rather not share it. ([#4517](https://github.com/boardsesh/boardsesh/pull/4517))
- Claimed a gym? Your page now says it's under review, and we email you either way once we've looked at it — approved or not. ([#4515](https://github.com/boardsesh/boardsesh/pull/4515))
- Scan a gym's QR code and the app knows which poster or kiosk sent you — so gyms can finally see what their signage is actually doing. ([#4510](https://github.com/boardsesh/boardsesh/pull/4510))
- Owners can put a real photo of their wall on their gym page — upload it from the manage console and it becomes the header image and the preview when someone shares the link. ([#4509](https://github.com/boardsesh/boardsesh/pull/4509))
- Own a gym? You can start a claim straight from its page now, without signing in first — log in when prompted and you'll land right back where you were, ready to claim it. ([#4506](https://github.com/boardsesh/boardsesh/pull/4506))
- Gyms can post their opening hours, and the page shows the date the owner last confirmed them — so you know the hours are current before you drive over. ([#4502](https://github.com/boardsesh/boardsesh/pull/4502))

## 2026-08-15

### New

- En español, un gimnasio ahora es un rocódromo en toda la app — una sola palabra en cada pantalla, en vez de dos. ([#4500](https://github.com/boardsesh/boardsesh/pull/4500))
- Popular climbs that resolve to a stable board setup start showing up in Google under the same link the page itself uses. ([#4483](https://github.com/boardsesh/boardsesh/pull/4483))
  Search results say something useful: setter, grade, stars and the board a climb lives on, instead of a bare title.
  Star ratings only show where the number behind them is honest — a climb whose ratings haven't been converted to the 5-star scale ships without one rather than with a wrong one.
- Boardsesh pages are easier to find from search — every board setup and public playlist now tells search engines where to look. Gym and setter pages are wired up and land next. ([#4464](https://github.com/boardsesh/boardsesh/pull/4464))
- Expo web now starts dark and uses the roomy tablet layout on desktop. ([#4471](https://github.com/boardsesh/boardsesh/pull/4471))
  Open a climb without losing the full action bar, queue, logbook, beta, community, or similar climbs.

### Improved

- Settings on the web now keeps what only the web can do — your ESP32 board controller, and setting a password if you signed in with Google or Apple. Your profile, connected apps and account deletion live in the app, and the page links you straight there. ([#4491](https://github.com/boardsesh/boardsesh/pull/4491))
- Notifications live in the app now — who followed you, who commented, whose proposal landed. The old web page hands you straight over. ([#4490](https://github.com/boardsesh/boardsesh/pull/4490))
- Climb and board pages now stay up when the database is slow, and stop turning a bad moment into a "page not found". ([#4481](https://github.com/boardsesh/boardsesh/pull/4481))
  MoonBoard board pages load from cache instead of running a fresh search every time.
- Your feed, your stats and your profile live in the app now. Share links you've already sent keep working — www still opens every session, join link and climb page. ([#4479](https://github.com/boardsesh/boardsesh/pull/4479))
- Installing the browser app now works. Open `app.boardsesh.com` in Chrome or Safari and you'll get the "Add to Home Screen" prompt, launching straight into the app instead of a browser tab. ([#4480](https://github.com/boardsesh/boardsesh/pull/4480))
- The website is now the fast front door — browse and share climbs there, and do your climbing in the app. ([#4467](https://github.com/boardsesh/boardsesh/pull/4467))
- Board pages slim down to the essentials — browsing and climbing live in the app now. ([#4448](https://github.com/boardsesh/boardsesh/pull/4448))
  Every old board link still works: liked climbs, logbooks and playlists send you to the right place, and creating or remixing a climb opens the app on the board you were already looking at.
  Importing MoonBoard screenshots moved to its own page — pick your board and drop the shots in.

### Fixed

- [x] This change is internal-only and needs no release note. ([#4484](https://github.com/boardsesh/boardsesh/pull/4484))
- Download several boards for offline use without getting stuck after the snapshot finishes. ([#4469](https://github.com/boardsesh/boardsesh/pull/4469))
  Pocketing your phone now resumes the download cleanly, and a slower fallback shows real progress instead of an interrupted spinner.
- Similar climbs and offline board stats keep loading during busy sessions. ([#4468](https://github.com/boardsesh/boardsesh/pull/4468))
- Keep every climber's sends and sessions together when the same wall was registered more than once ([#3422](https://github.com/boardsesh/boardsesh/pull/3422))
  Saved walls now switch to the surviving board automatically after a merge
  When a wall is already on Boardsesh, join the existing board or deliberately create a separate one
- Grouped notifications open climbs with the correct board layout and angle, even across back-to-back releases. ([#4455](https://github.com/boardsesh/boardsesh/pull/4455))
- Claiming a gym with your work email now auto-approves only when the gym's owner is the one who put that website on the listing. Anything else gets a quick human check first, so nobody can hand themselves the keys by editing the website field. ([#4058](https://github.com/boardsesh/boardsesh/pull/4058))
  Fixes #3431
- Offline board downloads recover automatically and keep bulk catalog updates on the fast CDN download instead of crawling through hundreds of 500-climb batches. ([#4456](https://github.com/boardsesh/boardsesh/pull/4456))

## 2026-08-14

### New

- Notifications now live in the app — see who liked your sends and follows your climbing without opening the website. ([#4432](https://github.com/boardsesh/boardsesh/pull/4432))
- Climb pages load fast and clean — see the problem, the grades, and one tap into the app to climb it. ([#4430](https://github.com/boardsesh/boardsesh/pull/4430))
  Every climb on your board is now one page away, and findable in search.
- Build routes and circuits, not just single-frame boulders — duplicate a frame, edit the copy, and step through your sequence as you build it. ([#4422](https://github.com/boardsesh/boardsesh/pull/4422))
  Forking or editing an existing route no longer collapses it into one frame.
- Climb lists are real links now — open a climb in a new tab, share it straight from the list, or land on it from a search. ([#4421](https://github.com/boardsesh/boardsesh/pull/4421))
- We now measure how fast every board download actually runs, so we can chase the slow ones instead of guessing, and we check each downloaded board is complete before using it. ([#4405](https://github.com/boardsesh/boardsesh/pull/4405))
  Faster download paths for iPhone are behind a switch we'll turn on once we've timed them on real phones.
- Set up any MoonBoard at more than the usual 25° and 40° — grade and log it there like any other angle, on web or in the app. *(Rolling out gradually — ask if you don't see it yet.)* ([#4419](https://github.com/boardsesh/boardsesh/pull/4419))

### Improved

- Session share pages load lighter — the climb list and comments, without the whole queue stack. ([#4423](https://github.com/boardsesh/boardsesh/pull/4423))
  Every climb in a shared sesh is a real link, pointing at the board it was actually climbed on. Paste one to a mate or open it in a new tab.
- The homepage board rail is real links now — open any board in a new tab or straight from search. ([#4424](https://github.com/boardsesh/boardsesh/pull/4424))
  Playlists open in the app with one tap.

### Fixed

- Editing a board's or gym's location saves cleanly on self-hosted setups without PostGIS, instead of erroring out on a save that already went through. ([#4269](https://github.com/boardsesh/boardsesh/pull/4269))
- Moving the last board off an auto-generated gym listing now folds that listing into your gym instead of leaving an empty duplicate in gym search — old links still land on the right place. ([#4277](https://github.com/boardsesh/boardsesh/pull/4277))
  The Boards tab tells you when a board is the last one on its listing, and asks before it merges.
- Switching a board off and straight back on no longer leaves it stuck on "waiting to download" — the download starts again as soon as the old copy finishes clearing out. ([#4450](https://github.com/boardsesh/boardsesh/pull/4450))
- The playlists page shows loading placeholders and gives you somewhere to go when it is empty. ([#4431](https://github.com/boardsesh/boardsesh/pull/4431))
- Fixed: holds can be tapped again when creating or editing a climb on Android. ([#4425](https://github.com/boardsesh/boardsesh/pull/4425))
- Clearing one board out of storage no longer stops your other boards downloading — remove a wall you're done with and the rest keep coming down. ([#4404](https://github.com/boardsesh/boardsesh/pull/4404))
- Log a send while your phone's storage is tied up — mid board download, or right after you clear a board out — and it no longer disappears. Boardsesh retries the save, queues it for the next sync if the storage is still busy, and if it truly can't stash it offline it tells you plainly, in your own language, instead of swallowing the send. ([#4402](https://github.com/boardsesh/boardsesh/pull/4402))
- Feed thumbnails now open the board the send actually happened on. ([#4417](https://github.com/boardsesh/boardsesh/pull/4417))

## 2026-08-13

### New

- Paste a Boardsesh climb link into the app and it opens the climb — the long board URLs the web app hands out now work in the app itself, including localized links and boards like a 12x12 Kilter without a kickboard that previously couldn't be linked at all. Deep links to downloaded boards now open offline too, and a link opened with no signal picks itself up when the connection returns. On the web side, sharing, forking, or switching to that 12x12-without-kickboard now keeps you on the right wall instead of its look-alike. ([#3823](https://github.com/boardsesh/boardsesh/pull/3823))

### Fixed

- MoonBoard sends now land on the angle the problem is graded at, so your send turns up on the page everyone else is looking at instead of vanishing into an angle nobody browses ([#4054](https://github.com/boardsesh/boardsesh/pull/4054))
  The trade: the send lands on the problem's canonical angle, so it stops reading as ticked at the angle your board was physically set to. It still counts, it still shows in your logbook — it just lives at the angle the problem is graded at
  Your recommended climbs stop handing you MoonBoard problems you've already done. A send filed at the angle your board sat at read as unsent to the recommender, so the same problem kept coming back around
  Cleared out the ghost entries that wrong-angle sends had been leaving in MoonBoard search results
  Fixes #3529
- Lock your phone mid-download and the board keeps downloading. Before, the transfer was thrown away the moment the app went in your pocket and started again from zero next time you opened it — on a slow connection the big Kilter board could never finish. ([#4400](https://github.com/boardsesh/boardsesh/pull/4400))

## 2026-08-12

### New

- Your board cards now show at a glance which ones are on your phone, and tapping the download icon grabs one right there. ([#4344](https://github.com/boardsesh/boardsesh/pull/4344))
- When you're out of signal and the board you're on isn't downloaded, the empty screen now offers to grab it — it starts the moment you're back online. ([#4343](https://github.com/boardsesh/boardsesh/pull/4343))
- Finish a session at a board you haven't downloaded yet and Boardsesh now offers to keep the whole catalog on your phone — one tap, and every climb is there next time the gym wifi isn't. ([#4342](https://github.com/boardsesh/boardsesh/pull/4342))
- Boards stuck on the slow download now have a button to try the fast one again, and tell you how big it is before you commit. On mobile data, a board won't quietly start a big download on its own. ([#4333](https://github.com/boardsesh/boardsesh/pull/4333))
- Logging out now asks first, and tells you what it clears — the boards you downloaded, your offline logbook, and any sends still waiting to sync, including the ones that already failed to send. The Log out button in the side menu used to do all that on the first tap with no warning at all. The downloaded boards actually come off the phone now instead of sitting there invisible, and the space comes back. A dropped connection that signs you out on its own leaves your downloads alone. ([#4328](https://github.com/boardsesh/boardsesh/pull/4328))
- Watch your board actually come down. Enabling a board offline now shows the megabytes, a percentage and whether it's downloading or unpacking, instead of a spinner that looked like the app had hung. Kilter takes about three minutes on a good connection — now you can see it happening. ([#4355](https://github.com/boardsesh/boardsesh/pull/4355))

### Improved

- Kilter and Tension downloads finish much faster — Boardsesh grades now arrive with the catalog instead of being fetched a page at a time. Boards you already downloaded pick them up on the next sync too. ([#4347](https://github.com/boardsesh/boardsesh/pull/4347))
- Downloading a board no longer starts over when you lock your phone — a finished download is kept and picked up on the next sync instead of being thrown away. ([#4345](https://github.com/boardsesh/boardsesh/pull/4345))

### Fixed

- Share previews for setters, profiles, playlists and sessions can now be picked up by search engines, which they were silently blocked from before. Boards you've shared as unlisted stay out of search results, and filtered climb lists no longer compete with the clean board page for ranking. ([#4167](https://github.com/boardsesh/boardsesh/pull/4167))
- Removing a downloaded board could fail to hand its space back while the app was busy reading, and stop with a database error instead of just leaving the file a little larger. It now waits for the app to finish and reclaims the space properly. ([#4357](https://github.com/boardsesh/boardsesh/pull/4357))
  Downloads that get interrupted — by locking your phone, or by removing another board mid-download — are now recorded instead of vanishing, so we can see how often a board download stops short and why.
- A phone that's out of space no longer burns battery re-drawing board art it can't save — Boardsesh backs off, frees what it can, and keeps the wall photo on screen. ([#4339](https://github.com/boardsesh/boardsesh/pull/4339))
- Board art no longer piles up during a long session — Boardsesh trims it as you browse instead of only at app start. Removing a downloaded board now clears the art it drew for that board, too. ([#4338](https://github.com/boardsesh/boardsesh/pull/4338))
- Offline board downloads now survive a launch with no signal. The app used to check with our servers whether offline mode was switched on for you, and if that check never came back, offline mode switched itself off. Now it stays on unless we deliberately turn it off, so a send logged in a basement gym still gets saved and syncs when you're back on data. ([#4323](https://github.com/boardsesh/boardsesh/pull/4323))
- Tapping "Download" on a board right after opening the app used to do nothing at all if the app was still finishing its local setup — the download quietly never started. Now the tap is held and the download begins the moment storage is ready. Offline data also stops being written against a half-built database on a busy launch, so a board you downloaded shows up as downloaded instead of vanishing. ([#4324](https://github.com/boardsesh/boardsesh/pull/4324))
- A dropped connection while downloading a board no longer condemns it to the slow download path. Boards that got stuck partway through the slow crawl now finish on the fast one by themselves. ([#4326](https://github.com/boardsesh/boardsesh/pull/4326))
- Manage Storage now shows what the board art and photos on your phone actually take up, with a Clear cached images button for when you need the space back. Boardsesh also stops letting downloaded photos pile up without a ceiling, and cleans up board downloads that got interrupted halfway. ([#4334](https://github.com/boardsesh/boardsesh/pull/4334))
- Sharing a phone? Your sends stay yours. The offline database now records who's signed in and checks it before serving anything from your logbook — so if a sign-out ever gets interrupted, the next climber sees their own ticks, not yours. ([#4351](https://github.com/boardsesh/boardsesh/pull/4351))
- Your playlists, likes and logbook now refresh on their own once a background sync lands new rows, instead of waiting for you to pull-to-refresh or reopen the screen. ([#4350](https://github.com/boardsesh/boardsesh/pull/4350))
- Screens that need a connection now say so instead of showing an endless spinner or an empty list. Your progress, sessions, logbook, playlists, gyms and the activity feed all tell you when there's no signal — and remind you that boards you've downloaded still browse, search and log fine. ([#4354](https://github.com/boardsesh/boardsesh/pull/4354))
- Downloaded boards keep their "Your boards" and "Following" sections when you ([#4309](https://github.com/boardsesh/boardsesh/pull/4309))
  open My Boards with no signal.
  JS-only, no native deps, no fingerprint movement — rides OTA.

## 2026-08-11

### New

- Claim a gym that's auto-approved and you'll get a "Set up your gym" ([#4270](https://github.com/boardsesh/boardsesh/pull/4270))
  button straight from the confirmation screen — no more hunting for the
  setup page yourself.
- Talk beta on public playlists — every playlist now has a discussion thread, shared with the web app. ([#4245](https://github.com/boardsesh/boardsesh/pull/4245))
  Signed out? You can still read the thread; sign in to join it.
- Queue climbs from more than one board in the same session. Tap a climb that's set on ([#4250](https://github.com/boardsesh/boardsesh/pull/4250))
  another board and you get the choice: add it anyway, switch over to that board, or
  back out.
- Filter the climb list by the stars you gave: set a minimum, or show only the climbs you've rated ([#4255](https://github.com/boardsesh/boardsesh/pull/4255))
  Works offline on a downloaded board, and re-rating a climb updates what the filter shows

### Fixed

- Fixed dark-mode MoonBoard playlist tiles showing the light-mode board art ([#4282](https://github.com/boardsesh/boardsesh/pull/4282))
  (near-black coordinate lettering) instead of the readable dark variant.
- MoonBoard setter search now shows setters and counts, matching Kilter/Tension. ([#4286](https://github.com/boardsesh/boardsesh/pull/4286))
- Android phones on version 11 or older now get a clear "Location is switched off" message with a one-tap fix when Bluetooth scanning finds nothing, instead of being told to check their board. ([#4283](https://github.com/boardsesh/boardsesh/pull/4283))
- Grasshopper climbs now light up on the browser app instead of showing a blank board. Outlines draw at the standard thickness for now. ([#4261](https://github.com/boardsesh/boardsesh/pull/4261))
- Admin access scoped to a single board no longer opens the site-wide admin tools; those pages now say plainly that they need full admin access instead of loading a page where nothing works. ([#4266](https://github.com/boardsesh/boardsesh/pull/4266))
- Open the app offline and your board downloads stay on the fast path — two launches without signal no longer drop a board to the slow catalog crawl. ([#4259](https://github.com/boardsesh/boardsesh/pull/4259))
- Add to playlist now only shows playlists for the board you're climbing on ([#4268](https://github.com/boardsesh/boardsesh/pull/4268))
- MoonBoard problems keep their grade in the new-climbs feed and in setter notifications, even when the problem isn't pinned to one wall angle. ([#4243](https://github.com/boardsesh/boardsesh/pull/4243))
- Your logbook now draws each climb on the board you actually climbed it on, instead of the biggest board in the layout. ([#4249](https://github.com/boardsesh/boardsesh/pull/4249))
  Climbs on Kilter Orbit, Spire, JUUL, BKB, Decoy, Touchstone and Grasshopper walls finally show a thumbnail on the web.
- Record tab now shows a different badge color when a session is live vs. when a board is just connected, and a quick tap-back-to-session button shows up on your other tabs while you're mid-session. ([#4247](https://github.com/boardsesh/boardsesh/pull/4247))
- Board leaderboards now only count ticks actually logged on that board's setup — a tick whose layout, size, or hold sets don't match the board it names is kept in your logbook but left off that board's stats. ([#4263](https://github.com/boardsesh/boardsesh/pull/4263))
- Your playlist cards load their counts again instead of failing under load. ([#4262](https://github.com/boardsesh/boardsesh/pull/4262))

## 2026-08-10

### New

- Tuck the beta-video row away when you don't want it — tap the heading on the home feed, a climb, a session, or a profile and it folds. Fold it once and it stays folded everywhere until you open it back up. ([#4233](https://github.com/boardsesh/boardsesh/pull/4233))
- Added optional auto-disconnect setting: ([#4130](https://github.com/boardsesh/boardsesh/pull/4130))
  - Let other climbers take over your board automatically after a configurable idle period.
  - Keep the last climb lit while you browse, then reconnect when you’re ready.
- Claim an unclaimed gym and it's yours on the spot, no waiting for a review ([#4230](https://github.com/boardsesh/boardsesh/pull/4230))

### Fixed

- The lightbulb now spins while Boardsesh writes a climb to your wall, so you know your tap landed. ([#4156](https://github.com/boardsesh/boardsesh/pull/4156))
- Logging climbs offline no longer goes quiet for the rest of the session when the app starts up mid-cleanup. Offline storage now recovers on its own instead of staying switched off until you restart. ([#4121](https://github.com/boardsesh/boardsesh/pull/4121))
  Closes #4104
- Fixed the play drawer on Android opening to an empty purple screen — your climb, the board, and the ([#4210](https://github.com/boardsesh/boardsesh/pull/4210))
  controls are back.
- Custom hold colours now keep up with your finger on Android. ([#4157](https://github.com/boardsesh/boardsesh/pull/4157))
- Editing or deleting an ascent imported more than once now sticks instead of revealing hidden copies. ([#4115](https://github.com/boardsesh/boardsesh/pull/4115))
- Climb grades and ratings stay accurate when an upstream board sends empty, invalid, or detached stats. ([#4095](https://github.com/boardsesh/boardsesh/pull/4095))
- Fixed a bug where a failed avatar upload could wipe your profile picture for good — your old picture now stays put until the new one is safely saved. ([#4212](https://github.com/boardsesh/boardsesh/pull/4212))
  If your profile picture ever can't load, you'll see your initials instead of a blank gray circle.
- The tick sheet is laid out for your thumb now — tries and stars sit where your hand already is, and date and time share one line up top ([#4215](https://github.com/boardsesh/boardsesh/pull/4215))
  Fixed the Send button being cut off on smaller phones

## 2026-08-09

### Fixed

- Grade charts on a climb now read properly on a phone: angles no longer clip, low-graded climbs sit clear of the axis, and every French grade gets its own line ([#4222](https://github.com/boardsesh/boardsesh/pull/4222))
  Turning on both grade formats no longer smears the grades over each other

## 2026-08-08

### Fixed

- Changing a board's setup no longer gets blocked just because you own the same setup somewhere else — the app asks you to confirm instead. ([#4216](https://github.com/boardsesh/boardsesh/pull/4216))
  Climbs logged from the classic board pages now land on the right board when you own more than one with the same setup — and if you're in a session, on the wall that session is running on.
  The app now speaks German on the boards screens it was missing it on.

## 2026-08-07

### New

- Downloading a board for offline just got a lot lighter. The big boards drop from about 270 MB to about 100 MB, so your first download over a gym's wifi finishes noticeably sooner and eats far less data. ([#3819](https://github.com/boardsesh/boardsesh/pull/3819))

### Fixed

- See when an offline board is retrying its fast download or falling back to the slower sync. ([#4150](https://github.com/boardsesh/boardsesh/pull/4150))
- Private board links now keep working when you are signed in without exposing the board to signed-out visitors. ([#4087](https://github.com/boardsesh/boardsesh/pull/4087))
- Browser board connections now retry one brief GATT failure without making you choose the board again. ([#4155](https://github.com/boardsesh/boardsesh/pull/4155))
- Zoom into a climb in the player, then drag to move around the board — panning works again, not just in the editor. ([#4204](https://github.com/boardsesh/boardsesh/pull/4204))
- Adding a second board with the same setup at a different gym now works — you'll be asked whether it's a new wall or the one you already have ([#4174](https://github.com/boardsesh/boardsesh/pull/4174))
  New boards land under the right gym on the map, and you can pick that gym while adding them
  Board creation tells you when something goes wrong instead of quietly doing nothing

## 2026-08-05

### App update

A new version shipped to the App Store and Play Store.

### Fixed

- Fixed the Warm-up and Climb Bias pickers not responding to taps on Android ([#4203](https://github.com/boardsesh/boardsesh/pull/4203))

## 2026-08-04

### Fixed

- Fixed a crash that could take the app down when the now-playing bar appeared while a sheet was opening or closing ([#4198](https://github.com/boardsesh/boardsesh/pull/4198))
- Tailscale dev servers now hydrate correctly — no more blank white pages when connecting over the tailnet. ([#4192](https://github.com/boardsesh/boardsesh/pull/4192))
- Fixed a crash opening the Record tab in the browser app ([#4199](https://github.com/boardsesh/boardsesh/pull/4199))
- Bug reports get through now, whatever board you're on — a board with lots of hold sets used to make the report vanish ([#4195](https://github.com/boardsesh/boardsesh/pull/4195))
  The "couldn't send" message no longer claims we saved your report when we didn't
- Tap through None, Standard, and Extended warm-up again when building a workout on Android ([#4196](https://github.com/boardsesh/boardsesh/pull/4196))

## 2026-08-03

### App update

A new version shipped to the App Store and Play Store.

### New

- Boardsesh spricht jetzt Deutsch: the App Store and Play listings, the app, and the iOS permission ([#4178](https://github.com/boardsesh/boardsesh/pull/4178))
  prompts all read in German now.
- Boardsesh spricht Deutsch: the whole app is now translated into German. ([#4177](https://github.com/boardsesh/boardsesh/pull/4177))

### Fixed

- The Start button on the Record tab sits above the tab bar again on iOS 26. ([#4183](https://github.com/boardsesh/boardsesh/pull/4183))
  The climb filter sheet's Apply button sits at the bottom of the sheet again, without the dead gap below it.
  Toasts, snackbars, and the last rows of lists stay clear of the tab bar.
- Fixed the app logo briefly resizing itself while the app started up. ([#4185](https://github.com/boardsesh/boardsesh/pull/4185))
- Filter chips on the climbs list and logbook show their full names again instead of cutting off mid-word ([#4184](https://github.com/boardsesh/boardsesh/pull/4184))
- Zeitangaben wie „vor 6 Minuten" erscheinen jetzt in deiner Sprache — bisher waren sie auf Deutsch, Spanisch und Französisch immer englisch. ([#4182](https://github.com/boardsesh/boardsesh/pull/4182))
- Die deutsche App spricht jetzt sauberes Deutsch: das Board ist überall wirklich sächlich. ([#4180](https://github.com/boardsesh/boardsesh/pull/4180))

## 2026-08-02

### App update

A new version shipped to the App Store and Play Store.

### Fixed

- Android Google sign-in now waits for the browser callback when the app resumes instead of failing early. ([#4151](https://github.com/boardsesh/boardsesh/pull/4151))
- Board hold overlays recover instead of erroring when the phone reclaims cache storage mid-render. ([#4114](https://github.com/boardsesh/boardsesh/pull/4114))
- See send counts update as soon as you log a climb, then stay in sync with the crew. ([#4146](https://github.com/boardsesh/boardsesh/pull/4146))
- Keep an iPhone board reconnect from being knocked out by a late Bluetooth failure from the previous attempt. ([#4173](https://github.com/boardsesh/boardsesh/pull/4173))
- Keep controls, lists, and messages tucked above the iOS tab bar without the extra gap. ([#4089](https://github.com/boardsesh/boardsesh/pull/4089))
- Board feeds now stay tied to real wall layouts and hold sets. ([#4149](https://github.com/boardsesh/boardsesh/pull/4149))
- Climb hold overlays now recover when storage pressure clears their cached image, instead of leaving a blank board or stale notification thumbnail. ([#4147](https://github.com/boardsesh/boardsesh/pull/4147))
- Reconnecting to the same board on iPhone no longer lets a late disconnect from the old connection knock the new link offline. ([#4152](https://github.com/boardsesh/boardsesh/pull/4152))
- Keep receiving over-the-air fixes after JavaScript-only dependency updates. ([#4148](https://github.com/boardsesh/boardsesh/pull/4148))
- Remixing or editing a climb now waits for the current board, queue, and player screens to finish closing before the editor opens, preventing stranded sheets and taps that appear to do nothing. ([#4091](https://github.com/boardsesh/boardsesh/pull/4091))
- Board climbs catch up sooner after temporary Aurora sync outages ([#4096](https://github.com/boardsesh/boardsesh/pull/4096))
- Keep empty board angles out of Kilter climb stats after catalog repairs. ([#4109](https://github.com/boardsesh/boardsesh/pull/4109))
- Playlist colours and shared-image emoji now stay consistent across your library, including playlists for 90° walls. ([#4132](https://github.com/boardsesh/boardsesh/pull/4132))
  Playlist collaborators can still read private climbs while owner-only changes stay protected.
- Report a duplicate gym once without sending repeat reports. ([#4138](https://github.com/boardsesh/boardsesh/pull/4138))
- Ticks and favorites waiting to sync now stay queued when a mobile connection drops after response headers, instead of being discarded. ([#4125](https://github.com/boardsesh/boardsesh/pull/4125))

## 2026-08-01

### App update

A new version shipped to the App Store and Play Store.

### Fixed

- Keep climbing from your downloaded boards when you open Boardsesh without a connection. ([#4083](https://github.com/boardsesh/boardsesh/pull/4083))
- Your full Activity and Grade Distribution history stays reachable on narrow screens, even when every week or grade has data. ([#4090](https://github.com/boardsesh/boardsesh/pull/4090))
  Fixes #3778
  Fixes #3050
- Private gyms and boards now stay private to anyone without access — someone who turns up with just a link can no longer see a private gym's name, address or contact details, or pull a private board's name out of a kiosk screen. ([#4086](https://github.com/boardsesh/boardsesh/pull/4086))
- Board hold overlays recover cleanly after an interrupted render instead of staying blank or corrupted. ([#4081](https://github.com/boardsesh/boardsesh/pull/4081))

## 2026-07-31

### App update

A new version shipped to the App Store and Play Store.

### Improved

- Refs #2863 ([#4063](https://github.com/boardsesh/boardsesh/pull/4063))

### Fixed

- Remixing a climb is lighter on your phone: opening the player now lets the climbs behind it release their artwork instead of holding it all in memory, so a long browse-and-remix session is less likely to end with the app disappearing. ([#4078](https://github.com/boardsesh/boardsesh/pull/4078))
  A remix opened from a bad or shared link falls back to your own board instead of dying on a blank screen.
- Your Activity, Grade Distribution, and Flash vs Redpoint charts on the You ([#4074](https://github.com/boardsesh/boardsesh/pull/4074))
  page now stay inside their cards instead of spilling past the edge.
- Boardsesh no longer creates phantom stat rows for angles nobody's climbed on Kilter — the bogus grade-0 and impossible sub-one-star entries some climbs picked up from empty upstream data stop appearing. ([#4070](https://github.com/boardsesh/boardsesh/pull/4070))
  Closes #3522
- Board hold overlays can no longer get stuck showing a corrupted image after a rare mid-save crash — a broken render clears itself out instead of sticking around forever. ([#4073](https://github.com/boardsesh/boardsesh/pull/4073))
- Your V-Points progress line now connects the dots straight instead of curving — no more phantom dips or bumps between weeks making a session look better or worse than it was. ([#4066](https://github.com/boardsesh/boardsesh/pull/4066))
  Closes #3780
- Offline ticks logged while your connection is spotty no longer get stuck waiting behind one bad request — a real server error now clears out of the queue (or retries on its own terms) instead of stalling every other queued tick behind it. ([#4067](https://github.com/boardsesh/boardsesh/pull/4067))
  Closes #4027
- Queue rows and climb rows now respond to VoiceOver and TalkBack. Double-tap a row to play the climb or select it in edit mode, and reach "Log ascent" on a history row or "More actions" on a climb row straight from the row's actions — no more tapping into dead ends. ([#4022](https://github.com/boardsesh/boardsesh/pull/4022))
- Aurora sometimes filed the same ascent two to four times. Your logbook and your send totals now count it once — every real send is still there, nothing was deleted, and a repeat lap on the same climb still shows up as its own send. ([#4061](https://github.com/boardsesh/boardsesh/pull/4061))
  Fixes #3535
- Fixed a data glitch where some Kilter climbs could show an impossible fraction-of-a-star rating. ([#4047](https://github.com/boardsesh/boardsesh/pull/4047))
- MoonBoard playlists now queue up properly — set a climb active and the rest of the playlist lines up behind it ([#4010](https://github.com/boardsesh/boardsesh/pull/4010))
  Add MoonBoard climbs to playlists from the queue and play views, with checkmarks that actually show what's already in
  Removing a playlist's icon or description now sticks when you save
  Playlist climbs keep their grade even at angles nobody's logged yet
- Fixes #3869 ([#4028](https://github.com/boardsesh/boardsesh/pull/4028))
- Pick the app back up after months away and it now rebuilds your ticks, playlists and favourites from the server, instead of quietly hanging on to ones you deleted while you were gone. Your downloaded boards stay put — no surprise re-download — and anything you logged offline still goes up. ([#4048](https://github.com/boardsesh/boardsesh/pull/4048))
- Climbs you queue from the phone now show your name and avatar to everyone in the session instead of landing anonymous — and a phone in the session no longer wipes the "added by" avatars off the climbs your crew queued from the web. ([#4050](https://github.com/boardsesh/boardsesh/pull/4050))
  Fixes #3995
- Fixes #3382 ([#4053](https://github.com/boardsesh/boardsesh/pull/4053))
  Fixes #3383
  #3383 is a near-duplicate of #3382 filed from the same #3372 review — it is the issue the removed `TODO(#3383)` marker named, and the only one of the pair that mentions mobile. Both are closed by this change; if you'd rather keep #3382 as the canonical one, close #3383 as a duplicate instead.
- Fixes #3525 ([#4051](https://github.com/boardsesh/boardsesh/pull/4051))
- Tap the queue too fast and the app now tells you so. Adding, removing, clearing or replacing climbs used to fail silently when the server asked you to slow down — the queue just quietly snapped back. Now you get the same "give it a second" nudge you already get when switching the current climb, and your queue still lands on whatever the server actually has. ([#4019](https://github.com/boardsesh/boardsesh/pull/4019))
- Adding a climb to a playlist no longer errors out when the same climb gets added twice at once — a double-tap, or your phone syncing a queued add while another device adds the same climb, now quietly ends up with one entry instead of a failure. ([#4021](https://github.com/boardsesh/boardsesh/pull/4021))
- Angles with no community rating no longer show an empty row of stars in the angle picker — the rating only appears when there's an actual rating behind it. ([#4024](https://github.com/boardsesh/boardsesh/pull/4024))
  Fixes #3784
- The Logbook's filter button on iOS now shows a clean filter icon instead of a chopped-off "F…". ([#4026](https://github.com/boardsesh/boardsesh/pull/4026))
  Fixes #3782
- Narrow searches no longer cut off early. If a filter turned up 35 climbs but the list stopped at 21 and said "no more climbs", the missing ones were projects with no logged ascents — they're back in the list now, ranked after the climbs people have sent. ([#4043](https://github.com/boardsesh/boardsesh/pull/4043))
  Fixes #1971
- Fixes #3524 ([#4044](https://github.com/boardsesh/boardsesh/pull/4044))
- Kiosk displays now clear a board's queue preview the moment you flip that board to private or delete it, instead of leaving the last climb on screen. ([#4046](https://github.com/boardsesh/boardsesh/pull/4046))
  Fixes #3649
- The ascent counts above the Flash vs Redpoint bars on your Progress tab no longer get chopped off. When the bars are too narrow for a three-digit count, the number now stands on end so you can still read it. ([#4031](https://github.com/boardsesh/boardsesh/pull/4031))
  Fixes #3779
- When someone ends a session you're in, you now get a plain "session ended" note instead of a red sync error. ([#4032](https://github.com/boardsesh/boardsesh/pull/4032))
- Fixes #3538 ([#4033](https://github.com/boardsesh/boardsesh/pull/4033))
- Fixes #2863 ([#4039](https://github.com/boardsesh/boardsesh/pull/4039))
- Fixed a rare glitch where hold markers could go missing on a climb if your phone ([#4041](https://github.com/boardsesh/boardsesh/pull/4041))
  was low on storage — the app now rebuilds its overlay cache and redraws them.
  Fixes #3182
- Boardsesh now tells you why the board picker is empty on Android instead of blaming your board — if Android is hiding Bluetooth results until Location is allowed, you get a one-tap way to fix it. ([#3980](https://github.com/boardsesh/boardsesh/pull/3980))
- MoonBoard playlists work on the wall again: light up a climb from a playlist and swiping left/right now walks the rest of the circuit instead of stranding you on one climb. ([#3997](https://github.com/boardsesh/boardsesh/pull/3997))
  If adding a climb to a playlist fails, you'll now hear about it — even if you've already swiped the sheet away — and the message names the playlist.
- Fixes #3527 ([#4030](https://github.com/boardsesh/boardsesh/pull/4030))

## 2026-07-30

### App update

A new version shipped to the App Store and Play Store.

### Fixed

- Your board no longer shows as connected when the connection actually died on the first send — you get told to move closer and try again instead of tapping into a dark wall. ([#3998](https://github.com/boardsesh/boardsesh/pull/3998))
  If the first send after connecting doesn't land, the next climb you pick actually gets written to the wall, and your crew no longer sees it as lit when it isn't.
- Connecting to a board no longer needs Location permission on Android 12 and newer. ([#3981](https://github.com/boardsesh/boardsesh/pull/3981))
- Pick climbs back to back in a party session and none of them go missing. A quick double-pick now lands right ([#4005](https://github.com/boardsesh/boardsesh/pull/4005))
  after the current climb for the whole crew instead of at the bottom, and a climb you picked while the app was
  throttling still reaches them rather than vanishing.
- Switch boards with no signal — the picker now lists the boards you've downloaded instead of claiming you have none. ([#4004](https://github.com/boardsesh/boardsesh/pull/4004))
  My Boards works offline too, so you can see what's downloaded from inside the gym dead zone.
  No more "Could not follow" error when you pick a downloaded board offline.
- The filter sheet's Reset button now actually resets everything — including any ([#3999](https://github.com/boardsesh/boardsesh/pull/3999))
  climb name you'd typed in. And you can type or clear a climb name right there
  in the sheet, front and center, so you don't have to hunt for the search bar
  separately.
  Closes #3606.
- Starting a session on older iPhones and on iPad in Split View: the "Start" button no longer hides under the floating climb bar, so you can actually tap it instead of hitting the log-ascent tick by mistake. ([#3974](https://github.com/boardsesh/boardsesh/pull/3974))
- Animated climbs play back the way their setter drew them — routes and circuits were leaving holds lit long after the move was done, and one 19-frame Kilter problem lit 157 holds at its peak instead of 27. ([#3986](https://github.com/boardsesh/boardsesh/pull/3986))
  Climbs with a pause frame no longer skip the pause and cut the animation short; the frame counter now matches what's on the wall.
  Climb cards on the web and shared climb images show the whole route for a multi-frame climb instead of a half-finished snapshot. (The mobile app's own thumbnails still draw the opening frame only — its renderer never read past the first comma. Tracked in #3988.)
- Sign up with Apple or Google now stays in the sign-up flow when your device switches to browser sign-in. ([#3984](https://github.com/boardsesh/boardsesh/pull/3984))

## 2026-07-27

### App update

A new version shipped to the App Store and Play Store.

### New

- Open a preview build straight from its pull request — tap the link, confirm, and the app restarts on it. ([#3935](https://github.com/boardsesh/boardsesh/pull/3935))
- Android tablets get the full wall layout: browse climbs and light them in two panes side by side, with a live "on the wall" column — built for a tablet bolted to the gym wall. ([#3613](https://github.com/boardsesh/boardsesh/pull/3613))
  The tablet layout now follows Material 3 on Android, with a navigation rail down the side instead of the phone's bottom tabs.

### Fixed

- Sign in with Apple or Google from Boardsesh in your browser, with failed or cancelled attempts returning you to the app so you can try again. ([#3968](https://github.com/boardsesh/boardsesh/pull/3968))
- Open a climb you've already sent and the tick sheet no longer flashes up a green **Flash** button before your logbook loads — so a repeat can't get filed as a first-go send you never did. ([#3965](https://github.com/boardsesh/boardsesh/pull/3965))
  Logging an ascent on the web form no longer refuses a send that took one try. A redpoint that finally goes first go is a send, and now it saves like one.

## 2026-07-26

### New

- Spot boards that belong to your gym but slipped onto another listing or a merged one, and attach them to your gym in one tap. ([#3843](https://github.com/boardsesh/boardsesh/pull/3843))
- See what your crew's saying about your gym, and reply, right from the manage console. ([#3842](https://github.com/boardsesh/boardsesh/pull/3842))

### Fixed

- Followers stop getting the same "new climbs from &lt;setter&gt;" alert twice after a deploy. ([#3957](https://github.com/boardsesh/boardsesh/pull/3957))
  Your board stops showing a sync error for a sync that actually worked.
- Your logbook keeps syncing even when one old ascent is broken beyond repair — Boardsesh sets that one aside and carries on instead of quietly freezing every send, attempt and circuit behind it. ([#3960](https://github.com/boardsesh/boardsesh/pull/3960))
- Animated multi-frame climbs now show up instead of quietly going missing — around 40 on the two layouts we measured, and every new one from here on. ([#3951](https://github.com/boardsesh/boardsesh/pull/3951))
- Your playlists are yours. If someone else connects the same board account, their sync can no longer rename, empty, or delete the circuits you've synced — and if two accounts are already tangled together, neither can overwrite the other. ([#3931](https://github.com/boardsesh/boardsesh/pull/3931))
  When your circuits can't sync because another Boardsesh account is connected to the same board login, the board card says so in your language, instead of leaving you with an empty playlist list. It reads as a heads-up, not a broken account — your sends and ratings are still coming through.
- Backend correctness fix with no user-facing note yet. The race this closes is real and user-visible in party mode, but `setQueue` can still overwrite a concurrent add (#3933), so a "shared queues are reliable now" note would overclaim. The changelog entry belongs with #3933, once the guarantee actually holds end to end. ([#3932](https://github.com/boardsesh/boardsesh/pull/3932))
- Long-press a climb on Android and the action menu now floats above the wall properly instead of melting into the background ([#3941](https://github.com/boardsesh/boardsesh/pull/3941))
  Screen readers announce the tap-anywhere-to-close area as a close button, not as the climb
- The Edit button now shows up on your own climbs while they're sitting in the queue, not just in search ([#3958](https://github.com/boardsesh/boardsesh/pull/3958))
  Drafts keep their draft state through the queue, so you can jump straight back in and keep working
  Mirrored climbs stay mirrored when you preview them, and no-match tags stop vanishing after a queue sync
- Pick a climb while the wall is busy and it now reaches your crew's queue instead of only yours. Rattle off a fast burst of picks and the last one can still go missing — that half is tracked in #3936. ([#3934](https://github.com/boardsesh/boardsesh/pull/3934))
  Swipe onto the next playlist climb during a throttled session and the crew gets it too, not just you.
  Drop a climb right after picking it and it stays dropped — no phantom re-add landing on everyone's queue seconds later.
- iPad and iPhone: board art no longer piles up in memory without limit, so a long day on the wall won't end in a crash. ([#3944](https://github.com/boardsesh/boardsesh/pull/3944))
  Wall displays: the kiosk board now renders each climb at the size it's actually shown instead of full resolution.
- Log a redpoint that finally goes first try this session and it saves as **one try**, not two. ([#3939](https://github.com/boardsesh/boardsesh/pull/3939))
  The tries picker showed 1 while your logbook quietly stored 2 for any climb you'd been on before — so first-go sends were padding your session attempts and your try counts.
  The **+** button now moves the number that actually gets saved, and if you over-count a flash you can drop it back to 1 instead of being stuck on Send.
  Ticks logged before this fix still carry the extra try — you can correct any of them from the logbook edit sheet.
- [x] none (internal analytics hygiene, no user-facing change) ([#3930](https://github.com/boardsesh/boardsesh/pull/3930))
- Join your own session from a second phone and you can now just leave it — ending the session for everyone is a separate, deliberate step. ([#3956](https://github.com/boardsesh/boardsesh/pull/3956))
  Leave someone else's session without being offered a button that kills it for the whole crew.
  Your crew sees you drop out straight away instead of waiting a minute for the connection to time out.
- MoonBoard walls are readable in dark mode again — hold numbers, letters and the black holds all show up instead of disappearing into the background. ([#3961](https://github.com/boardsesh/boardsesh/pull/3961))
- The tick next to the grade on the now-playing bar sits level with the text instead of floating above it. Same for the checkmarks in playlists, filters, and settings. ([#3038](https://github.com/boardsesh/boardsesh/pull/3038))

## 2026-07-25

### Fixed

- Remix or edit a climb straight from the player without ending up with two stacked drawers — it closes the player and drops you into the create screen, pre-filled, with no leftover black panel over your search. ([#3337](https://github.com/boardsesh/boardsesh/pull/3337))
  A climb you just set now carries its board with it, so the rest of your crew sees it on the right wall.
- Switching boulders in a session no longer throws you back to the previous climb. If you and your crew are flicking through problems fast enough for the server to ask you to slow down, you now get a quiet "Too many changes too fast. Give it a sec." instead of the alarming "Queue was out of sync. Refreshed from your crew." — and your climb stays put. ([#2791](https://github.com/boardsesh/boardsesh/pull/2791))
- Start a generated session and your board stays lit on the climb you're working. The session queues up behind it, and anything you'd already lined up stays in the queue — nothing gets wiped. ([#3224](https://github.com/boardsesh/boardsesh/pull/3224))
- Tapping the ✓ on a past climb in the queue now just logs the ascent — it no longer also jumps you into that climb and closes the queue. ([#3915](https://github.com/boardsesh/boardsesh/pull/3915))
- Pick an angle mid-session and it sticks — reconnecting no longer snaps the wall back to the old angle while your change is still syncing to the crew. ([#3917](https://github.com/boardsesh/boardsesh/pull/3917))
- Fixed your gym's details getting overwritten by our board-location sync. Once you or a moderator edit, claim, or remove a gym or board, those changes stick, and the sync won't reshape or resurrect them on its next run. ([#3845](https://github.com/boardsesh/boardsesh/pull/3845))
- Your queue no longer vanishes if starting a session hiccups — a flaky connection while you tap Start keeps every climb you lined up, and your crew still sees it once you're back online. ([#3896](https://github.com/boardsesh/boardsesh/pull/3896))
- Logging ticks while a board download runs no longer errors out — offline saves go through even mid-sync. ([#3887](https://github.com/boardsesh/boardsesh/pull/3887))
  Browsing your downloaded boards stays smooth while a sync, board removal, or storage cleanup is happening in the background.
- In signed-in party sessions, who's leading and your own presence now heal correctly after a dropped update — no more stale leader badge or ghosted-self until someone reshuffles the crew. ([#3911](https://github.com/boardsesh/boardsesh/pull/3911))
- Your downloaded boards now open with no signal — even from a cold start, and even when the wifi's lying to you. Grab every climb for your board at home, then walk into a dead-zone gym (airplane mode, or that captive-portal wifi that connects but never loads) and go straight to your list. (For testers on the offline-downloads flag.) ([#3898](https://github.com/boardsesh/boardsesh/pull/3898))
- Logged a send at the wrong angle? Edit the send and set the angle — it now sticks, and your stats move with it. ([#3893](https://github.com/boardsesh/boardsesh/pull/3893))
  If you attached a beta video to that send, it now follows the angle fix too, so it opens at the angle you actually climbed.
- Scrolling the queue no longer snags when your thumb drifts right — only a deliberate left swipe reveals Delete. ([#3908](https://github.com/boardsesh/boardsesh/pull/3908))
- Reordering the queue works again — grab the handle and drag; long-press anywhere else on a climb still opens reactions. ([#3890](https://github.com/boardsesh/boardsesh/pull/3890))
- Party mode: when someone lands on a climb a crewmate just added, everyone's wall and queue now catch up to it on their own — no more staying stuck on the last boulder until you swipe again. ([#3894](https://github.com/boardsesh/boardsesh/pull/3894))
- Your crew list stays honest — who's in the session, who's leading, always current. If a network blip drops an update mid-session, your view now re-syncs itself instead of showing a stale or ghost climber until you rejoin. ([#3907](https://github.com/boardsesh/boardsesh/pull/3907))
- iPad: steadier marathon sessions — board art no longer piles up in memory as you hop between tabs, so a long day of browsing won't end in a crash. ([#3867](https://github.com/boardsesh/boardsesh/pull/3867))
- [x] none (internal analytics hygiene, no user-facing change) ([#3895](https://github.com/boardsesh/boardsesh/pull/3895))
- Swiping a queued climb left to remove it now works even when your thumb wanders a little — no more accidentally opening the climb instead. ([#3900](https://github.com/boardsesh/boardsesh/pull/3900))
- The climb list now refreshes right away after saving, editing, or publishing a climb, deleting a draft, or favoriting a climb ([#3901](https://github.com/boardsesh/boardsesh/pull/3901))
- Your 8am flash no longer shows up as an afternoon send — logbook times in the per-climb history now match your phone's clock. ([#3904](https://github.com/boardsesh/boardsesh/pull/3904))
- Your setter tab isn't shy anymore — your own climbs show on your profile now. ([#3903](https://github.com/boardsesh/boardsesh/pull/3903))

## 2026-07-24

### New

- See two listings of your gym? Report a duplicate right from the gym page and we'll get them merged. ([#3847](https://github.com/boardsesh/boardsesh/pull/3847))
- Staff you add to your gym now see it in My Gyms, and get a heads-up the moment they're handed the keys. ([#3844](https://github.com/boardsesh/boardsesh/pull/3844))
  Assigning roles is clearer: a quick note on what admins, editors, and members can each do.

### Improved

- Shared climbs unfurl instantly in chats — the preview is ready before your link lands ([#3834](https://github.com/boardsesh/boardsesh/pull/3834))

### Fixed

- Fixed a case where getting back on your climb after a mate queued one for a different wall left the board dark until you re-tapped the lightbulb ([#3456](https://github.com/boardsesh/boardsesh/pull/3456))
- Grasshopper board climbs are easier to see — hold markers, especially the ([#3745](https://github.com/boardsesh/boardsesh/pull/3745))
  blue ones, now render brighter and with a bolder outline against the board's
  darker photo. Tension, Decoy, Touchstone, So-iLL, and MoonBoard hold colors
  get the same brightness correction as a side effect; Kilter is unchanged.
- Party queues no longer vanish when one climb in the list has an old-style id — the rest of your queue keeps syncing instead of the whole thing getting stuck. ([#3879](https://github.com/boardsesh/boardsesh/pull/3879))
- Picking a climb no longer switches the wall off while the climb is still syncing — the holds light up as soon as it's ready, no more jumping to another climb and back. ([#3870](https://github.com/boardsesh/boardsesh/pull/3870))
- MoonBoard on iPhone: when the board drops mid-session, the bulb now goes dark right away — one tap reconnects you to the same board, no more digging through the device list. ([#3807](https://github.com/boardsesh/boardsesh/pull/3807))
- In a party session your phone now follows the crew's route playback live — play, pause, and speed changes from other phones show up instead of freezing. ([#3873](https://github.com/boardsesh/boardsesh/pull/3873))
- Logbook sync no longer gets stuck for good when one old attempt has a broken date — Boardsesh skips that one attempt and keeps syncing the rest of your sends. ([#3872](https://github.com/boardsesh/boardsesh/pull/3872))
  Fixes #3520
- Queue climbs your crew adds now fill in their name, grade, and thumbnail on your phone instead of getting stuck on "Unknown Climb" — even when the climb wasn't already cached on your device. ([#3763](https://github.com/boardsesh/boardsesh/pull/3763))
- Climb search no longer randomly comes up empty on busy filters. ([#3865](https://github.com/boardsesh/boardsesh/pull/3865))
- Fixed a rare crash when the app was sent to the background mid-sync. ([#3755](https://github.com/boardsesh/boardsesh/pull/3755))
- Bug reports in the admin panel are now readable in dark mode ([#3826](https://github.com/boardsesh/boardsesh/pull/3826))
- Fixed a blank fine-tuning panel when building a session on iPhone — the workout builder's Tuning controls show up again ([#3855](https://github.com/boardsesh/boardsesh/pull/3855))
- The board now relights every climb as you swipe or tap through your queue on the web app — not just the first one. ([#3853](https://github.com/boardsesh/boardsesh/pull/3853))

## 2026-07-22

### New

- One gym, one page — we're merging duplicate gym listings, and your follows, boards, and kiosks ride along to the surviving page. If a merge shifts a kiosk's address, we flag it so the gym can reprint that wall's install QR. ([#3699](https://github.com/boardsesh/boardsesh/pull/3699))
- The play screen now opens onto your own history with this climb — a quick line of sends and attempts, right where you can see it before you scroll. ([#3840](https://github.com/boardsesh/boardsesh/pull/3840))
  Working a project? It reads "12 attempts, no send yet" so you know exactly how many times you've thrown yourself at it. Tap it and the full logbook glides into view.

## 2026-07-21

### New

- Shared climb cards are easier to read in chat previews — hold rings are thicker at small sizes ([#3832](https://github.com/boardsesh/boardsesh/pull/3832))
- Shared climb links now show their preview card instantly on Facebook, WhatsApp, Slack and friends ([#3830](https://github.com/boardsesh/boardsesh/pull/3830))
- The long-press menu leads with Log a tick, Add to playlist, and Share as buttons — your go-to actions in one tap. ([#3828](https://github.com/boardsesh/boardsesh/pull/3828))
  The climb title now sits above the board, and every action fits on one screen — no scrolling.
  Long-press board art is crisp now, matching the play view.
  The ⋮ quick-actions button shows on every climb by default; hide it in More → Display if you'd rather long-press.
- Still on the old Boardsesh app? It now points you straight at the rebuilt one — your logbook, sessions, and crew come with you. ([#3822](https://github.com/boardsesh/boardsesh/pull/3822))
- Long-press a climb and the preview fills the screen up top — big enough to read the beta at a glance. ([#3827](https://github.com/boardsesh/boardsesh/pull/3827))
  New ⋯ button on every climb, plus a first-run tip, so quick actions (queue, tick, playlists, share) are easy to find — no more guessing you have to long-press.
  Tap "Add to playlist" and the preview glides down to make room, then back up when you're done.
  The action list now shows it scrolls when there's more below.

### Improved

- Shared climb links unfurl fast and reliably — old-format links now land on the climb, not the board list ([#3833](https://github.com/boardsesh/boardsesh/pull/3833))

## 2026-07-20

### New

- Your gym console now opens on an Overview — every setup step, your public page, and a paste-anywhere embed are one tap away. ([#3722](https://github.com/boardsesh/boardsesh/pull/3722))
  Edit your gym's profile (name, address, website, visibility) right in the console instead of hunting for the sheet.
  On your public gym page, quick prompts point you straight to whatever's still missing — boards, a TV wall, or your branding.
- Light up your board straight from the browser — the Bluetooth control now works on app.boardsesh.com in Chrome and other Web Bluetooth browsers. ([#3812](https://github.com/boardsesh/boardsesh/pull/3812))
- Make the filter row yours — pin the shortcuts you actually reach for and drop the ones you don't. ([#3802](https://github.com/boardsesh/boardsesh/pull/3802))
  Now pinnable too: Sort, Grade accuracy, Climb type, and Beta videos.
  Collection is one clean picker — Any, Benchmarks, or My drafts — and Tall/Wide live together under a single Shape shortcut.

### Improved

- The app shows the Boardsesh splash right away on the web instead of a blank white screen while it signs you in. ([#3813](https://github.com/boardsesh/boardsesh/pull/3813))
- Signed-in pages load a little quicker — the app no longer re-checks your profile from the database on every request. ([#3815](https://github.com/boardsesh/boardsesh/pull/3815))
- The home feed loads faster on a cold start — fewer requests before your crew's sends show up. ([#3810](https://github.com/boardsesh/boardsesh/pull/3810))

### Fixed

- Buttons at the bottom of the board sheet and other panels no longer hide behind Android's on-screen navigation bar. ([#3771](https://github.com/boardsesh/boardsesh/pull/3771))
- Android: faster, more reliable Bluetooth — your board turns up quicker when you go to connect ([#3811](https://github.com/boardsesh/boardsesh/pull/3811))
- Android: your board shows up in the Bluetooth list again when you reconnect — no more empty picker ([#3806](https://github.com/boardsesh/boardsesh/pull/3806))

## 2026-07-19

### New

- Boardsesh now runs in your browser: the same app you use on your phone — queue, play view, board LEDs over Web Bluetooth, offline thumbnails — at boardsesh.com/app, rolling out gradually. If anything feels off, add `?classic=1` to any link to hop back to the classic site. ([#3775](https://github.com/boardsesh/boardsesh/pull/3775))

## 2026-07-18

### New

- Reorganized the climbs filter panel into clear sections you can scan at a glance — no more digging through "Refine" and "Advanced" ([#3769](https://github.com/boardsesh/boardsesh/pull/3769))
  Filter for your projects, sends, or untried climbs right at the top under Progress

## 2026-07-17

### App update

A new version shipped to the Play Store.

### New

- Stuck on the error screen? A new "Check for a fix" button grabs the latest update and reloads the app on the spot ([#3759](https://github.com/boardsesh/boardsesh/pull/3759))
- Signing in is smoother: your password manager can finally autofill Boardsesh, and login errors show up right in the form instead of a vanishing popup. ([#3734](https://github.com/boardsesh/boardsesh/pull/3734))
- Forms got a full redesign: clear labels that never clip, sensible widths on tablets, grouped sections, and character counters where they help. ([#3703](https://github.com/boardsesh/boardsesh/pull/3703))
  Logging an ascent now tells you when something goes wrong instead of failing silently.

### Improved

- Filter for your projects — show only the climbs you've tried but haven't sent yet ([#3753](https://github.com/boardsesh/boardsesh/pull/3753))
  Cleaner filters: pick where you're at on a climb (not tried, projects, sent) in one tap, with benchmarks on their own
- The Home feed scrolls smoother — flinging through your crew's sessions drops fewer frames, especially on Android. ([#3727](https://github.com/boardsesh/boardsesh/pull/3727))
- The home screen's community beta clips and boards show up faster on phones and patchy signal — the first thumbnail loads right away instead of waiting on the rest of the page to wake up. ([#3730](https://github.com/boardsesh/boardsesh/pull/3730))

### Fixed

- Your MoonBoard 2024 logbook imports now stay attached to the listed climb, even when older duplicate rows exist. ([#3751](https://github.com/boardsesh/boardsesh/pull/3751))
- Your MoonBoard 2024 logbook now imports — sends on the 2024 board match up instead of getting dropped as unknown problems. ([#3749](https://github.com/boardsesh/boardsesh/pull/3749))
- If you use light mode, the app no longer flashes dark while it loads. ([#3735](https://github.com/boardsesh/boardsesh/pull/3735))
  New here? The app now matches your device's light/dark setting from the first screen.
- Beta videos and similar climbs now swipe sideways in the climb drawer on Android — flick through the whole strip, not just the first couple. ([#3746](https://github.com/boardsesh/boardsesh/pull/3746))
- Queue climbs your crew adds now fill in their name, grade, and thumbnail on your phone instead of getting stuck on "Unknown Climb" — even when the climb wasn't already cached on your device. ([#3742](https://github.com/boardsesh/boardsesh/pull/3742))
- Change your board angle mid-session and the queue keeps up: the climb you're on and everything coming up show grades, stars, and sends for the angle the wall is actually set to. ([#3741](https://github.com/boardsesh/boardsesh/pull/3741))
  Climbs you've already sent stay pinned to the angle you climbed them at, with a "Sent at N°" tag when that differs from the wall's current angle.
- Removing a vote or like on a session now works every time — it used to get silently rejected. ([#3744](https://github.com/boardsesh/boardsesh/pull/3744))
- Fixed a crash on Android when opening the gym/board map — a build missing the Google Maps configuration now shows the gym list instead of closing the app. ([#3726](https://github.com/boardsesh/boardsesh/pull/3726))
- Send a climb and the board takes an extra second to light up? The bulb keeps waiting instead of flashing a false miss — a slow-but-good confirm now shows as lit. ([#3731](https://github.com/boardsesh/boardsesh/pull/3731))
- The climb list holds still while it loads — no more rows jumping around as thumbnails and grades settle in. ([#3728](https://github.com/boardsesh/boardsesh/pull/3728))
- "Classics Only" now actually filters your search to curator-flagged benchmark climbs, instead of doing nothing. ([#3736](https://github.com/boardsesh/boardsesh/pull/3736))
- Tapping "Turn off all lights" now tells you when the board dropped mid-clear instead of going quiet. ([#3737](https://github.com/boardsesh/boardsesh/pull/3737))
- Gym pages no longer hide their last few rows behind the queue or tab bar — the comments, links, and manage settings all clear the bottom. ([#3721](https://github.com/boardsesh/boardsesh/pull/3721))
- The homepage gym card no longer flickers between states while it figures out whose gym is whose. ([#3714](https://github.com/boardsesh/boardsesh/pull/3714))

## 2026-07-16

### New

- Adding your gym? We'll show you if it's already on Boardsesh so you can claim it instead of starting from scratch. ([#3701](https://github.com/boardsesh/boardsesh/pull/3701))
  The gym form now has a map — drop a pin or search an address so your crew can find the wall.
- Your kiosk TVs now check in — see at a glance which screens are live and which need a nudge, straight from the Kiosks tab. ([#3685](https://github.com/boardsesh/boardsesh/pull/3685))
- Free up space from Manage storage: see what each downloaded board takes up and clear the ones you're not climbing on. ([#3630](https://github.com/boardsesh/boardsesh/pull/3630))
- Refreshed Boardsesh's look on the web to match the app — new icon everywhere: browser tab, home screen install, and the header. ([#3711](https://github.com/boardsesh/boardsesh/pull/3711))
  Claude-Session: https://claude.ai/code/session_018jnud1ULod9FZ2BfTgFiih
- Dark mode forms finally look like they belong: input fields sit on the same violet surfaces as the rest of the app, with a clear violet focus ring — no more glaring white boxes. ([#3700](https://github.com/boardsesh/boardsesh/pull/3700))
  Autofill no longer flashes your login fields white in dark mode, and iPads stop zooming when you tap a field.
- Own a gym? Your gym now greets you on the homepage — jump straight to managing its boards or your public page. ([#3697](https://github.com/boardsesh/boardsesh/pull/3697))
  Climb somewhere with boards? Find your gym from the homepage and pull up its boards and crew.
- After a duplicate-gym cleanup, old gym links and printed kiosk QR codes now land on the right gym instead of a dead page. ([#3669](https://github.com/boardsesh/boardsesh/pull/3669))
- Gym owners get an Insights tab — see how many climbers hit your boards this week, the climbs everyone's projecting, and your busiest nights, all with a week-over-week read on whether the wall's picking up. ([#3681](https://github.com/boardsesh/boardsesh/pull/3681))
- Boardsesh on the web gets a fresh look — the same violet **Velvet Send** style as the app, in light and dark. ([#3678](https://github.com/boardsesh/boardsesh/pull/3678))
  Keyboard climbers get visible focus rings everywhere.
  Your profile card's grade spread shows as a colourful donut instead of a flat bar.
- Your gyms are one tap away — open the menu and hit **My gyms** to jump straight into managing kiosks, boards, and your crew. ([#3675](https://github.com/boardsesh/boardsesh/pull/3675))
- Gym pages are real pages now — tap a gym's name anywhere to see its walls, follow it, claim it, and join the conversation. ([#3670](https://github.com/boardsesh/boardsesh/pull/3670))
- Your gyms are one tap away — open the menu and hit **My gyms** to jump straight into managing kiosks, boards, and your crew. ([#3668](https://github.com/boardsesh/boardsesh/pull/3668))
- Your gyms now live in the More tab — jump straight to a gym, tweak its details, and fire up the TV kiosk from the web console. ([#3674](https://github.com/boardsesh/boardsesh/pull/3674))
- Report a bug from the app and we'll turn it into a tracked issue, not a lost chat message. ([#3307](https://github.com/boardsesh/boardsesh/pull/3307))
  Tick "Can we contact you?" and we'll email you the link so you can follow the fix.
- Leave a recap when you end your session — how it went, what you almost sent. It shows on your session page. ([#3654](https://github.com/boardsesh/boardsesh/pull/3654))
  Skipped the recap? Add or edit it from the session summary afterwards.
- Your gym's wall screen can now show a scannable code on every board — climbers scan it to get Boardsesh, and their sends light up the screen. ([#3656](https://github.com/boardsesh/boardsesh/pull/3656))
- Gym owners: make the TV yours — upload your logo and set your colours, with a live preview of exactly what the kiosk will show. ([#3637](https://github.com/boardsesh/boardsesh/pull/3637))
  Build your TV layout in the new kiosk editor: pick up to four walls, reorder them, and toggle the leaderboard with a session, 24-hour, week, or month ranking.
  Watch your edits live — the editor preview is the real kiosk, showing what's lit on your walls as it happens.
  Grab a copy-paste embed code for any public board or your gym leaderboard and drop the live view straight into your own website.
- Every gym now has a public page — logo, boards, and a one-tap link to the live wall. ([#3635](https://github.com/boardsesh/boardsesh/pull/3635))
  Gym owners get a manage hub to link boards and manage their crew (kiosk and branding setup arrive with the editor update).
- Gyms can now embed a live board view and a gym leaderboard straight into their own website — paste one iframe snippet and visitors see what's lit on the wall and who's been sending, powered by Boardsesh. ([#3636](https://github.com/boardsesh/boardsesh/pull/3636))
- Put your gym's walls on a TV: `/kiosk/your-gym` shows what's lit on every board, live, with your gym's logo and colours ([#3634](https://github.com/boardsesh/boardsesh/pull/3634))
  Run up to four boards on one screen — the layout adapts as you add walls
  Add a leaderboard rail to see who's crushing this session, the last 24 hours, this week, or this month
  The TV takes care of itself: stays awake, reconnects, and picks up your kiosk edits on its own

### Improved

- Smoother scrolling through your logbook and a snappier You tab ([#3718](https://github.com/boardsesh/boardsesh/pull/3718))
- **Android: instant tab switching.** Hopping between Home, Climbs, and You no longer rebuilds the screen every time — the app keeps each tab ready, so switching is immediate instead of stuttering on the charts-heavy You tab. ([#3688](https://github.com/boardsesh/boardsesh/pull/3688))
- MoonBoard heatmaps, hold search, and area filters now work from the board's real hold placements. ([#3658](https://github.com/boardsesh/boardsesh/pull/3658))

### Fixed

- Fixed a rare Android crash that could close the app during a climbing session while the ongoing session notification updated. ([#3723](https://github.com/boardsesh/boardsesh/pull/3723))
- Hold heatmaps keep loading even when the busiest boards are getting hammered — no more failed heatmap loads under heavy search traffic. ([#3694](https://github.com/boardsesh/boardsesh/pull/3694))
- Fixed: your Settings display name now shows everywhere right away — no more getting stuck with your auto-generated handle in the menu after you change it. ([#3719](https://github.com/boardsesh/boardsesh/pull/3719))
- Bug reports now default to letting us follow up with you — flip the switch off if you'd rather we didn't. ([#3712](https://github.com/boardsesh/boardsesh/pull/3712))
- Party sessions ride out a mid-action reconnect cleanly: queueing or switching a climb right as your connection blips no longer throws an error. ([#3693](https://github.com/boardsesh/boardsesh/pull/3693))
  A crew member who drops and rejoins won't flicker out of the roster, and the session won't be left without a leader.
- Google sign-in on Android now recovers through the browser instead of dead-ending when the native sign-in hits a configuration error. ([#3709](https://github.com/boardsesh/boardsesh/pull/3709))
  Fixes #3100
- Fixed a rare crash on the climb list when a browser translate extension (like Chrome's auto-translate) was switched on. ([#3707](https://github.com/boardsesh/boardsesh/pull/3707))
- Fixed a bug where the setter filter on the climb list could crash the page if search results failed to load. ([#3706](https://github.com/boardsesh/boardsesh/pull/3706))
- No more spurious "Queue sync error" when a party session you were in has ended or moved on — the app quietly drops the stale session instead. ([#3710](https://github.com/boardsesh/boardsesh/pull/3710))
- Importing your Tension Board history now keeps attempts as attempts. Projects you tried but didn't send no longer show up as sends, so your send count and stats stay honest. ([#3692](https://github.com/boardsesh/boardsesh/pull/3692))
  Already imported before this fix? Just re-import your history — the mislabeled sends get corrected in place.
- Party mode: when someone else lights up a climb, it now slots in right after the current climb instead of getting bumped to the bottom of the queue — everyone's up-next order stays put. ([#3691](https://github.com/boardsesh/boardsesh/pull/3691))
- Embed widgets now show proper titles and descriptions again — the live board and gym-leaderboard embeds were briefly rendering placeholder text instead of real metadata. ([#3704](https://github.com/boardsesh/boardsesh/pull/3704))
- Fixed a rare bug where logging a tick right as a party session wrapped up could silently fail to save — your tick is saved every time now, even if the session link can't be kept. ([#3686](https://github.com/boardsesh/boardsesh/pull/3686))
- Reconnecting to your board mid-session is quieter now — tap the lightbulb and it slips back onto the same box instead of throwing the board picker at you every few climbs, and it remembers your board across app restarts. ([#3687](https://github.com/boardsesh/boardsesh/pull/3687))
- Party queues now ride out rate limits. If the app buffers a burst of queue changes while you're offline and replays them the moment you reconnect, they land smoothly with a brief "catching up" note instead of a raw "Rate limit exceeded" error — and a change that's still being throttled is kept and retried instead of lost. ([#3690](https://github.com/boardsesh/boardsesh/pull/3690))
- Changing your display name or avatar saves reliably again. ([#3679](https://github.com/boardsesh/boardsesh/pull/3679))
  And if a save ever does hiccup, you'll get a plain "couldn't save, try again" instead of a wall of database text.
- Sign in with Apple and Google now go through reliably on the latest iOS — no more bouncing straight back to the login screen. ([#3684](https://github.com/boardsesh/boardsesh/pull/3684))
- Party sessions pick back up cleanly when you come back to the app — locking your phone mid-session no longer throws a phantom sync error. ([#3680](https://github.com/boardsesh/boardsesh/pull/3680))
- When a board won't connect on Android, you now get the real reason — Bluetooth off, board not found, or a connection that dropped — instead of a blanket "unknown error". ([#3653](https://github.com/boardsesh/boardsesh/pull/3653))

## 2026-07-15

### New

- See how big a board is before you download it — no more surprise 270 MB on cellular ([#3625](https://github.com/boardsesh/boardsesh/pull/3625))
- Find a new wall and it drops straight into your boards, ready to pull down for offline. ([#3622](https://github.com/boardsesh/boardsesh/pull/3622))
  Turn on "Keep boards offline" in Settings to download every board you use so browsing and logging sends works with no signal.
  Manage your boards the easy way: tap Edit to unfollow or delete, or swipe — the swipe actually catches now.

### Fixed

- Fixes a bug where the app could sign you out or get stuck loading after being backgrounded on a locked iPhone. ([#3612](https://github.com/boardsesh/boardsesh/pull/3612))
- Reorder climbs in a playlist and the new order sticks. ([#3652](https://github.com/boardsesh/boardsesh/pull/3652))
- Downloading a board for offline use now completes in seconds instead of minutes — the app grabs a pre-built copy of the catalog instead of crawling it climb by climb. (This fixes the fast path so it actually kicks in.) ([#3618](https://github.com/boardsesh/boardsesh/pull/3618))

## 2026-07-14

### New

- Shuffle the list — a new **Random** sort mixes up your climbs so you're not stuck scrolling the same popular sends every session. Tap it again for a fresh shuffle. ([#3601](https://github.com/boardsesh/boardsesh/pull/3601))

### Fixed

- Log a tick from a climb's long-press menu on the player screen without the tick sheet snapping shut before you can save it. ([#3600](https://github.com/boardsesh/boardsesh/pull/3600))

## 2026-07-11

### Fixed

- Fixed the log-ascent sheet popping back open uninvited after connecting to a board ([#3595](https://github.com/boardsesh/boardsesh/pull/3595))

## 2026-07-09

### App update

A new version shipped to the App Store and Play Store.

### New

- See how hard a climb looks from its holds — every Boardsesh grade now shows a second estimate computed purely from a climb's hold layout, right next to the community grade, so you can compare the two. ([#3592](https://github.com/boardsesh/boardsesh/pull/3592))
- Sharper grades on climbs almost no one has logged yet — the new hold-shape model estimates a grade (with a range) from a climb's holds, so brand-new and rarely-climbed problems show a real number instead of just the setter's guess. ([#3589](https://github.com/boardsesh/boardsesh/pull/3589))
- Hitting a Bluetooth wall? Bug reports now have an "I'm having Bluetooth trouble" toggle — flip it and we'll spot the boards around you so we can work out why yours won't connect. ([#3581](https://github.com/boardsesh/boardsesh/pull/3581))
- Turn on "Show Boardsesh grades" in Settings to see every climb on one cross-board grade, built from real sends across every board. ([#3565](https://github.com/boardsesh/boardsesh/pull/3565))
  The Boardsesh grade section in the play drawer now shows the grade at a glance when collapsed, how confident it is, and how it shifts by wall angle.
  Logged a send without grading it? We'll show the Boardsesh grade — your own grade always stays put when you set one.

### Improved

- Import your MoonBoard CSV logbook into Boardsesh from connected apps, with sends, flashes, attempts, projects, and fails matched at 40 degrees. ([#3571](https://github.com/boardsesh/boardsesh/pull/3571))

### Fixed

- Kilter boards that show up as just "Kilter Board" now light up on the first tap instead of taking a couple of tries. ([#3586](https://github.com/boardsesh/boardsesh/pull/3586))
- Kilter and Tension boards with newer write-only BLE boxes light reliably after the first rescue, without slowing down healthy boards. ([#3580](https://github.com/boardsesh/boardsesh/pull/3580))
- Using an early-2025 Kilter LED box on iPhone? It would connect but the holds stayed dark no matter which climb you picked. Now it lights up like it should — pick a climb and the wall comes on. ([#3577](https://github.com/boardsesh/boardsesh/pull/3577))

## 2026-07-08

### App update

A new version shipped to the App Store and Play Store.

### New

- Your star ratings finally move the needle — rate a climb in Boardsesh and the stars everyone sees shift with it ([#3556](https://github.com/boardsesh/boardsesh/pull/3556))
  Climbs nobody rated before show stars as soon as someone in your crew rates them
  Ticks synced from Kilter now show the stars you gave the climb over there

### Fixed

- Kilter logbook sync no longer stalls for climbers who cleared a star rating ([#3570](https://github.com/boardsesh/boardsesh/pull/3570))
- Kilter star ratings are honest again — climbs that suddenly all looked like 5‑star classics go back to their real ratings ([#3567](https://github.com/boardsesh/boardsesh/pull/3567))
- Your Kilter logbook syncs again — connections that quietly stopped updating now recover on their own, and when something breaks it's recorded instead of pretending everything's fine ([#3557](https://github.com/boardsesh/boardsesh/pull/3557))
  Linking a board account that's already connected to another Boardsesh member now warns you clearly instead of silently sending your ticks to their logbook
  Old Kilter connections from before the new sign-in now say "reconnect to sync" instead of a confusing network error
- Your logbook stops double-counting: if you linked a Kilter or Aurora account, the same send used to show up twice — sometimes hours off. Every send now lands on one tick at the real moment you climbed it ([#3555](https://github.com/boardsesh/boardsesh/pull/3555))
  Sends you delete in the Kilter app disappear here too, and they stop being re-pushed
  Edits you make in Boardsesh survive the next sync instead of being stomped
- Thousands of climbs that had quietly vanished from search are back — including 837 live Kilter climbs and 9,230 climbs hidden from set-filtered searches ([#3553](https://github.com/boardsesh/boardsesh/pull/3553))
  When a board maker pulls or unpublishes a climb, it now disappears from Boardsesh too
  Duplicate MoonBoard problems and stray import copies are merged into one entry, so ticks and stars land on the real climb
- Fixed some iPhones on iOS 26.5 that connected to a board but never lit up climbs. ([#3563](https://github.com/boardsesh/boardsesh/pull/3563))

## 2026-07-07

### App update

A new version shipped to the App Store and Play Store.

### New

- See how hard a climb really is: a new Boardsesh grade in the play drawer, built from every logged send — with a confidence level, and comparable across Kilter and Tension ([#3517](https://github.com/boardsesh/boardsesh/pull/3517))
  Sandbagged at 25°? The Boardsesh grade accounts for the angle you're actually climbing at
  MoonBoard crew: log your Moon sends on Boardsesh to help unlock standardized Moon grades
- Boardsesh frees up memory as soon as you switch away from the app on Android ([#3510](https://github.com/boardsesh/boardsesh/pull/3510))
- Filter for **tall and wide climbs on more boards** — Kilter Original, Tension Board 2, Decoy and Grasshopper now show the Tall/Wide chips, not just the Kilter Homewall. And they work **with no signal**: once you've downloaded a board, tall/wide filtering runs on-device. Flip on a filter that still needs a connection (drafts, beta, zones, holds) while offline and the screen now tells you why, with a tap to clear it, instead of just coming up empty. ([#3498](https://github.com/boardsesh/boardsesh/pull/3498))
- Early testers: download a board in My Boards and keep browsing, logging sends, and saving favorites with no signal — everything queues on your phone and syncs when you're back online. (Rolling out gradually behind a feature flag.) ([#2785](https://github.com/boardsesh/boardsesh/pull/2785))

### Improved

- The play drawer shows your climb the moment it opens, instead of a grey box catching up ([#3509](https://github.com/boardsesh/boardsesh/pull/3509))
  Scrolling, searching, and queueing climbs is smoother, especially on Android

### Fixed

- Ascent counts are honest again: if you synced your Kilter or Tension logbook, your sends were being counted on top of the numbers already in the board's own history — climbs looked more repeated than they are ([#3549](https://github.com/boardsesh/boardsesh/pull/3549))
  Sends you log in Boardsesh still bump the tally instantly
  First-ascent credits on Kilter, Tension, and MoonBoard problems now come from the board itself, not whoever logged them first in Boardsesh
- Star ratings finally read true on every board — Kilter classics that were stuck at 3 stars now show their real 5 ([#3547](https://github.com/boardsesh/boardsesh/pull/3547))
  Low-rated climbs stop getting a free bump: Tension-family averages are back on the same scale as your own tick ratings
  "Unrated" climbs no longer sort as zero stars or drag averages down
- The Boardsesh grade now stays consistent across angles — the same climb can't be graded easier at a steeper angle (fixes inversions like The Enchiridion reading harder at 30° than 35°) ([#3548](https://github.com/boardsesh/boardsesh/pull/3548))
- Fixed over-the-air updates not reaching phones still on the current App Store build ([#3546](https://github.com/boardsesh/boardsesh/pull/3546))
- Adding a beta video from the player's "..." menu works again — the share sheet opens over the player instead of vanishing. ([#3514](https://github.com/boardsesh/boardsesh/pull/3514))
- Your real name and avatar now show up when you start or join a session with your crew — no more `user-3f8a12`. ([#3516](https://github.com/boardsesh/boardsesh/pull/3516))
- Scrolling the climb history list during a session is fixed on Android. ([#3515](https://github.com/boardsesh/boardsesh/pull/3515))
- Downloaded boards now work fully offline: changing the queue angle keeps grades accurate, "plan my session" builds from your downloaded climbs, and wall-panel climbs load without a connection ([#3499](https://github.com/boardsesh/boardsesh/pull/3499))
- Fixed the play drawer sometimes showing the board without the lit holds on Android ([#3512](https://github.com/boardsesh/boardsesh/pull/3512))
- Filter chips on Android now respond after you scroll the climb list, instead of opening the climb hiding underneath ([#3508](https://github.com/boardsesh/boardsesh/pull/3508))

## 2026-07-06

### App update

A new version shipped to the App Store.

### New

- The board angle now sits with your other filters at the top of the climb list instead of taking up its own line — one less row between you and the climbs. ([#3493](https://github.com/boardsesh/boardsesh/pull/3493))
- Own a gym? Claim your listing and keep it accurate — verify with a work email or ask us to review. ([#3409](https://github.com/boardsesh/boardsesh/pull/3409))
  Gym owners and community leaders can now hand a crew member write access to keep a gym's details up to date.

### Fixed

- Empty playlists screen now has a clear "Create playlist" button instead of pointing at a hard-to-spot + ([#3451](https://github.com/boardsesh/boardsesh/pull/3451))
- Fixed a rare crash that could close the app while it was loading climbs. ([#3488](https://github.com/boardsesh/boardsesh/pull/3488))
- Fixed a crash where the app could be killed for using too much memory while browsing boards — most noticeable on older iPhones. ([#3482](https://github.com/boardsesh/boardsesh/pull/3482))

## 2026-07-05

### New

- Pair your gym's workout timer to your board — while you're lit up on the wall, every send starts the clock. ([#3473](https://github.com/boardsesh/boardsesh/pull/3473))
- The home screen now points you straight to the app in the App Store or Google Play. ([#3469](https://github.com/boardsesh/boardsesh/pull/3469))
- On iPad, the On the Wall view now keeps the screen from dimming so the board stays visible for your whole session. ([#3465](https://github.com/boardsesh/boardsesh/pull/3465))

### Fixed

- MoonBoard sends now add to a climb's community repeat count instead of wiping it — so popular benchmarks like Birthday Cake Trail Mix show their real numbers and sort back to the top of the list. ([#3461](https://github.com/boardsesh/boardsesh/pull/3461))
- Adding a climb to a playlist works again — press and hold a climb to add or remove it from your playlists right there, no disappearing sheet. ([#3452](https://github.com/boardsesh/boardsesh/pull/3452))
  Spin up a brand-new playlist in the same spot without it vanishing mid-name.

## 2026-07-04

### App update

A new version shipped to the App Store and Play Store.

### New

- Mount an iPad on the wall and the On the Wall tab now shows what's lit, big and readable from across the gym ([#3457](https://github.com/boardsesh/boardsesh/pull/3457))
  Step back and forward through the wall's history and tap Light this climb to put an accidental change right
- See what's lit on the wall from your iPad — a new On the Wall tab with the current climb, who's crushing it, the session's hardest send, and recent history, in portrait or landscape ([#3453](https://github.com/boardsesh/boardsesh/pull/3453))
  Smaller iPads now open the board history as a sheet, so the browse list keeps the full screen
- MoonBoard search now hides climbs set on holds you don't have — deselect the wooden holds (or any set) you don't own and those climbs drop out of your results. ([#3320](https://github.com/boardsesh/boardsesh/pull/3320))

### Fixed

- Turn off your MoonBoard's lights from the app — the Clear Lights button now works on MoonBoard walls. ([#3455](https://github.com/boardsesh/boardsesh/pull/3455))
- Queued climbs from a different board no longer flash your wall dark — Boardsesh skips them, tells you, and lights the next climb that fits your setup ([#3454](https://github.com/boardsesh/boardsesh/pull/3454))
  In a party session, a mate on a different wall can no longer knock your whole crew's queue off the current climb
- Original (first-generation) MoonBoard LED boxes are easier to find in the board picker ([#3450](https://github.com/boardsesh/boardsesh/pull/3450))
- Gyms with a single board now say "1 board", not "1 boards" — fixed in English, Spanish, and French ([#3449](https://github.com/boardsesh/boardsesh/pull/3449))
- The About, Acknowledgements, Licenses, and gym-edit screens no longer flash a black background when opened from the side menu in light mode ([#3426](https://github.com/boardsesh/boardsesh/pull/3426))
- On iPad, the sidebar highlight no longer flickers off when you move the pointer away from a tab you're navigating with the keyboard. ([#3446](https://github.com/boardsesh/boardsesh/pull/3446))
- French UI now calls your board « la board » everywhere — no more « panneau » or « planche » ([#3440](https://github.com/boardsesh/boardsesh/pull/3440))
- The board picker no longer flashes "Don't see your board?" tips while it's still scanning — they wait until the scan comes up empty. ([#3444](https://github.com/boardsesh/boardsesh/pull/3444))

## 2026-07-03

### New

- Working a climb all session no longer floods your logbook — burns and the send collapse into one row with the day's total tries. Tap-and-hold or swipe still reaches every individual entry. ([#3384](https://github.com/boardsesh/boardsesh/pull/3384))
  Your projects now show alongside your sends by default. Flip back to sends-only anytime with the Show filter — your choice sticks.
  Open any climb you've worked and see your history per angle: total tries, sessions, and sends at 40° vs 45°.
- Outdated board and gym listings can now be fixed by the community — the setups you browse stay accurate as walls get reconfigured. ([#3313](https://github.com/boardsesh/boardsesh/pull/3313))
- Log a climb on a date other than today — backdate a send you forgot to tick, right from the log sheet. ([#3389](https://github.com/boardsesh/boardsesh/pull/3389))
- Requesting your MoonBoard data now sends a formal GDPR request that spells out exactly what Moon owes you — including what happened to any logbook that went missing. The letter lands on your clipboard so it pastes cleanly into your email. ([#3378](https://github.com/boardsesh/boardsesh/pull/3378))
- Your logbook now reads like a climbing diary — day headers with your send count and hardest send of the day, plus which board you were on. ([#3350](https://github.com/boardsesh/boardsesh/pull/3350))
  Rows lead with how it went: flash, send, or project, with your tries, your stars, and your grade next to the community's call.
  Spot beta at a glance — a violet camera marks every climb you have a video for, and a pencil marks your written notes.
  Swipe a logbook entry right to edit, left to delete (with a confirmation).

### Improved

- Leaving a session from the queue bar now just takes you out of the crew's session — it keeps going for everyone else. It only wraps up the whole session (with the recap) when you're the last one on the wall. ([#3375](https://github.com/boardsesh/boardsesh/pull/3375))
- Party mode: picking a climb from your logbook or a playlist while away from the board view now updates the shared queue instantly — no more waiting on the round trip. ([#3372](https://github.com/boardsesh/boardsesh/pull/3372))
- The hold, area, and setter filter pickers get proper navigation headers with a back button. ([#3371](https://github.com/boardsesh/boardsesh/pull/3371))
  Pasting a beta-video link no longer hides the text field behind the keyboard.
  The invite sheet opens at its intended height on Android.

### Fixed

- The "Show climbs" button in the filter now stays put on smaller iPhones — no more scrolling into a button you can't reach. ([#3433](https://github.com/boardsesh/boardsesh/pull/3433))
  Connecting a board? If yours isn't in the list, the picker now tells you why (asleep, connected to another phone, or too far) and flags when the boards nearby are a different type than the one you've got selected.
- French version now speaks climber French: log an « Enchaîné », count your « croix » — no more « envoyer » a climb ([#3438](https://github.com/boardsesh/boardsesh/pull/3438))
- On iPhone, opening one sheet right after another no longer stalls — the second one comes up as soon as the first finishes sliding away, instead of waiting out a fixed half-second. ([#3425](https://github.com/boardsesh/boardsesh/pull/3425))
- Mini MoonBoard now lights the right holds when you drive the wall from the lock screen or Dynamic Island ([#3413](https://github.com/boardsesh/boardsesh/pull/3413))
- Fixed climbs not lighting up on Kilter and Tension boards for iPhones on iOS 26.5 — no more blank board mid-session or connect–disconnect churn while your partner queues the next problem. ([#3365](https://github.com/boardsesh/boardsesh/pull/3365))
  Sending climbs over Bluetooth is faster: LED data now rides bigger Bluetooth packets when your phone and board support them.
- Lock-screen and Dynamic Island controls are more reliable: the session card no longer freezes on the wrong climb after quick navigation, dies after a hiccup starting up, or flips to "Session ended" minutes after you use it ([#3419](https://github.com/boardsesh/boardsesh/pull/3419))
- Party sessions stay in sync on the lock screen: reconnecting after a dead spot no longer freezes the Live Activity, and a crew mate shuffling the queue no longer flips it to the wrong climb ([#3414](https://github.com/boardsesh/boardsesh/pull/3414))
- What's New now only shows real update notes. Robot commit signatures and stray code links can't sneak into the feed anymore. ([#3424](https://github.com/boardsesh/boardsesh/pull/3424))
  The What's New screen also gets its proper background back, so the "you're on this build" chip is readable again instead of gray-on-black.
- The benchmark badge on a grouped ascents header now matches its climbs — a consensus benchmark no longer shows up on the rows but goes missing on the header. ([#3411](https://github.com/boardsesh/boardsesh/pull/3411))
- Star ratings from imported Kilter and Tension logbooks now show what you actually rated them — a climb you called a 3-star classic is 5 stars again, not "mediocre". ([#3397](https://github.com/boardsesh/boardsesh/pull/3397))
- See exactly who's in your session — the crew count no longer balloons with phantom climbers after a shaky connection, so a solo send stops reading as a party. ([#3338](https://github.com/boardsesh/boardsesh/pull/3338))

## 2026-07-02

### New

- Party queues on your phone stay in step with the crew even on flaky gym wifi — dropped or out-of-order updates get caught and quietly resynced instead of drifting silently. ([#3353](https://github.com/boardsesh/boardsesh/pull/3353))
- Scroll back through everything that's been up on the wall — board history no longer stops at the last 50 climbs ([#3354](https://github.com/boardsesh/boardsesh/pull/3354))

### Improved

- Sending a climb to the wall is snappier, and an accidental double-send no longer shows up twice in board history ([#3344](https://github.com/boardsesh/boardsesh/pull/3344))

### Fixed

- Filters work again: the Apply button no longer disappears after using the hold, area, or setter pickers, so your selections stick. ([#3352](https://github.com/boardsesh/boardsesh/pull/3352))
- Your session's queue is now visible only to people who've actually joined — invite links still show who's climbing before you join. ([#3341](https://github.com/boardsesh/boardsesh/pull/3341))
- The shared queue catches up reliably after a dropped connection, even when someone in the party is running a variable-speed playback. ([#3340](https://github.com/boardsesh/boardsesh/pull/3340))
- Board history keeps itself in sync — the wall feed catches up automatically after connection blips and when you come back to the app ([#3343](https://github.com/boardsesh/boardsesh/pull/3343))
  Smoother board history: no more full-list redraws when you reopen the app

## 2026-07-01

### New

- Your logbook now opens to your sends. Bring attempts back from the filters whenever you want. Old bookmarked logbook links open to sends by default too; flip attempts back on if you want both. ([#3334](https://github.com/boardsesh/boardsesh/pull/3334))

## 2026-06-30

### New

- MoonBoard climbers can now request their data and kick off getting it into Boardsesh ([#3333](https://github.com/boardsesh/boardsesh/pull/3333))
- Crash reports now know which preview channel you're running, so beta bugs get sorted out faster. ([#3327](https://github.com/boardsesh/boardsesh/pull/3327))
- Switch between app versions yourself: open **What's New → Try a preview** to jump onto any preview build — or tap **Production** to get back to the stable app. No tester access needed. ([#3324](https://github.com/boardsesh/boardsesh/pull/3324))

### Fixed

- Kilter logbook sync is more reliable — your Kilter sends and attempts keep importing even when a climb was logged more than once. ([#3329](https://github.com/boardsesh/boardsesh/pull/3329))
- Lock the Tall or Wide filter from its chip menu so it sticks when you clear other filters. ([#3322](https://github.com/boardsesh/boardsesh/pull/3322))
- The Tall and Wide filter chips now work — tap to filter to your homewall's shape, long-press to lock it on. ([#3319](https://github.com/boardsesh/boardsesh/pull/3319))
  Tap the Grade chip again (or swipe the grade picker away) to close it.

## 2026-06-29

### App update

A new version shipped to the App Store and Play Store.

### New

- On Android, the tag showing whose climb is on the wall is now a clean "On the wall" status band that fits the app instead of an iOS-style pill. ([#3293](https://github.com/boardsesh/boardsesh/pull/3293))
- Filter the gym map by how many boards a gym has, the board, the layout, and the exact size ([#3317](https://github.com/boardsesh/boardsesh/pull/3317))
  Hunt down a specific wall — like a 16x10 Kilter — instead of scrolling every gym nearby
- Cleaner single-choice filters in the climb-filter sheet — the status and accuracy pickers now use the native iOS/Android selection controls. ([#3280](https://github.com/boardsesh/boardsesh/pull/3280))
- Android: your climb filters now live in a tappable chip row right under the search bar — change grade, popularity, min rating, and what's shown in a single tap, no digging through a menu. ([#3310](https://github.com/boardsesh/boardsesh/pull/3310))
  Long-press the Tall or Wide chip to pin it so it sticks through clears.
- The workout generator's count steppers are easier to use — the number now sits between the − and + buttons, and you can press and hold to fly through the range. ([#3291](https://github.com/boardsesh/boardsesh/pull/3291))
- Buttons across the app now use the real iOS and Android button — so a tap feels native: the system's own press animation, a crisp spinner while something's loading instead of three dots, and delete/disconnect actions that turn the proper system red. Your main violet action button stays bold and solid over busy board art and in dark mode, while quieter buttons pick up iOS 26's Liquid Glass on a calm background. ([#3309](https://github.com/boardsesh/boardsesh/pull/3309))
- Sign-in and profile fields now use your phone's own keyboard, password autofill, and (on iPhone) Strong Password. ([#3284](https://github.com/boardsesh/boardsesh/pull/3284))
- Mini MoonBoard is here — both the 2020 and 2025 Mini boards now show up with the right holds, so you can find problems, build a queue and log your sends on a Mini just like the full-size wall. ([#3287](https://github.com/boardsesh/boardsesh/pull/3287))
- Android: the Home scope switcher now opens a smoother, native dropdown. ([#3279](https://github.com/boardsesh/boardsesh/pull/3279))
- In the logbook, Latest and Hardest are now quick-tap chips at the top — switch how your ticks are sorted without opening the filter sheet. (iOS; the rest of the filters stay one tap away in the sheet.) ([#3265](https://github.com/boardsesh/boardsesh/pull/3265))
- See the grade you gave each climb right in its logbook ([#3274](https://github.com/boardsesh/boardsesh/pull/3274))
  Logbook, community, and similar-climbs sections now stay open if you leave them open
  Long-press a climb's name to copy it
- Find What's New in the user menu now — tap your avatar to see the latest updates, with a badge when there's something fresh. ([#3276](https://github.com/boardsesh/boardsesh/pull/3276))

### Fixed

- Long boulder names read in full again — the climb view and the play bar scroll a long name so nothing gets cut off. ([#3255](https://github.com/boardsesh/boardsesh/pull/3255))
- The board, layout, and size buttons on board setup no longer cut off their labels — they wrap to fit and every option is visible. ([#3292](https://github.com/boardsesh/boardsesh/pull/3292))
- MoonBoard sends now show the board preview in your crew's session feed, just like Kilter and Tension. ([#3286](https://github.com/boardsesh/boardsesh/pull/3286))

## 2026-06-28

### App update

A new version shipped to the App Store and Play Store.

### New

- Your settings now use your phone's own native controls and layout — the More screen looks and moves like the rest of iOS and Android. ([#3261](https://github.com/boardsesh/boardsesh/pull/3261))
- Switches, segmented pickers, and the angle slider now use your phone's own native controls, so they look and move like the rest of iOS and Android. ([#3254](https://github.com/boardsesh/boardsesh/pull/3254))
- See which playlists a climb is in, right from the list. Turn on **Show playlist tags** under More → Display. ([#3260](https://github.com/boardsesh/boardsesh/pull/3260))
- Curious what's coming? Open What's New and tap **Try a preview** to load an upcoming change before it ships — then reset to jump back to the shipped version anytime. ([#3258](https://github.com/boardsesh/boardsesh/pull/3258))
- The current climb's bar now stays on your main tabs and gets out of the way on detail, filter, and settings screens. ([#3253](https://github.com/boardsesh/boardsesh/pull/3253))
- See who's on the wall at a glance — when a crewmate lights up a different climb, their face and the climb show in a capsule up top, and the bottom bar stays your own queue. ([#3247](https://github.com/boardsesh/boardsesh/pull/3247))

### Improved

- Internal CI change — no user-facing or runtime behavior change. Wires the existing mobile dependency-health check into the CI pipeline so native-module drift from the Expo SDK fails the build instead of being opt-in. ([#3248](https://github.com/boardsesh/boardsesh/pull/3248))
- Draft pilot enabling React Compiler auto-memoization; not yet shipped — pending measurement. ([#3239](https://github.com/boardsesh/boardsesh/pull/3239))

### Fixed

- The grade filter button on the climbs screen now just says "Grade" until you pick a range. ([#3264](https://github.com/boardsesh/boardsesh/pull/3264))
- The grade filter now opens where you left off — on your recent grades instead of scrolled all the way back to the easy end. ([#3256](https://github.com/boardsesh/boardsesh/pull/3256))

## 2026-06-27

### App update

A new version shipped to the App Store and Play Store.

### New

- Filter the climb list right where you are — grade, sort, popularity, and your recent filters now sit in a chip row under the title instead of behind a button. ([#3245](https://github.com/boardsesh/boardsesh/pull/3245))
  Home-wall boards get Tall/Wide chips; long-press to lock one so the right climbs always show.
- Internal/ops change — no user-facing behavior change. Adds a non-blocking post-publish health check for production OTA updates and a documented rollback runbook. The health gate ships inert and activates once the `POSTHOG_PERSONAL_API_KEY` repo secret is added to the Production environment. ([#3243](https://github.com/boardsesh/boardsesh/pull/3243))

### Improved

- Internal dependency-hygiene change. No user-facing or runtime behavior change — native module versions are unchanged, only their version *ranges* are tightened to the already-installed versions, plus a new read-only CI check. ([#3237](https://github.com/boardsesh/boardsesh/pull/3237))
- Internal CI/build hygiene — no user-facing change. ([#3238](https://github.com/boardsesh/boardsesh/pull/3238))

### Fixed

- Internal preview-tester tooling hardening — removes a write-capable EAS token from preview builds; the in-app branch switcher now repoints the build at a branch device-locally. No public, user-facing change. ([#3241](https://github.com/boardsesh/boardsesh/pull/3241))
- Playlist creation errors now appear inside the sheet instead of an invisible toast behind it. ([#3240](https://github.com/boardsesh/boardsesh/pull/3240))
- Filter climbs by setter, hold type, or board region again — these pickers were opening to a blank sheet that vanished on its own, and now open full-screen. ([#3236](https://github.com/boardsesh/boardsesh/pull/3236))
  Scroll the whole filter sheet — expanding the Refine or Advanced sections no longer hides options below the fold.
- Party-mode realtime now reconnects after an auth refresh, and queries pause offline and refetch when the connection returns. ([#3242](https://github.com/boardsesh/boardsesh/pull/3242))
- Kilter and Tension boards light up reliably again on iPhone — climbs send to the wall instead of the board connecting but staying dark. ([#3228](https://github.com/boardsesh/boardsesh/pull/3228))

## 2026-06-26

### App update

A new version shipped to the App Store and Play Store.

### New

- Tap any climb in a circuit or playlist and the whole list drops into your queue in order — swipe right or hit back to revisit the boulders above, not just jump to the next one. ([#2773](https://github.com/boardsesh/boardsesh/pull/2773))
  A heads-up before a playlist takes over your queue, so you don't lose climbs you'd lined up.
- Connect your Kilter account with your username and password to pull your sends, attempts, ratings, and circuits into Boardsesh. ([#3170](https://github.com/boardsesh/boardsesh/pull/3170))
  Used the old Kilter app built by Aurora? Import a JSON export or request your data from the new "Kilter (Aurora)" card.
- MoonBoard hold circles are now bigger and easier to read at a glance. ([#3218](https://github.com/boardsesh/boardsesh/pull/3218))
- Thousands more MoonBoard problems, now with real grades, star ratings and send counts — and the Mini 2025 and original 2010 boards join the lineup. Your 25° sessions on the 2016 and 2024 boards finally have their own graded problems too. ([#3214](https://github.com/boardsesh/boardsesh/pull/3214))
- Pick hold colours with a real colour picker — slide lightness, saturation, and hue instead of typing numbers ([#3212](https://github.com/boardsesh/boardsesh/pull/3212))
  Built for colour blindness: a lightness-first picker, plus a toggle to preview your colours through red-green and blue-yellow colour blindness
  New octagon marker shape, so every hold role can have its own distinct shape
  Accessibility hold settings now live on their own page, with a live preview on your board
- Sorting by Hardest now reads top-to-bottom the way you'd expect, and every logbook entry shows both grades — the grade you logged, plus the community consensus beside it when the crowd disagrees (and on climbs you never graded yourself). ([#3202](https://github.com/boardsesh/boardsesh/pull/3202))

### Fixed

- MoonBoard holds now light up on iPhone — connect and your problem shows on the wall. ([#3225](https://github.com/boardsesh/boardsesh/pull/3225))
- Pinch-to-zoom now works first try when setting a climb or filtering holds on Android, instead of taking several tries or swiping the sheet shut ([#3045](https://github.com/boardsesh/boardsesh/pull/3045))
- The Ascents by angle chart now reads clearly when a climb is popular at lots of angles — angle labels stay readable and rarely-climbed angles no longer vanish next to a dominant one. ([#3221](https://github.com/boardsesh/boardsesh/pull/3221))
- The Accessibility settings now make it clear that custom hold colours light up your board, not just the in-app markers — so the feature stops looking like it's missing. ([#3220](https://github.com/boardsesh/boardsesh/pull/3220))
- MoonBoard on iPhone now recovers and re-lights the wall after a flaky Bluetooth moment instead of going dark, and the Dynamic Island climb controls drive a MoonBoard too. ([#3219](https://github.com/boardsesh/boardsesh/pull/3219))
- Fixed an iOS freeze where the app could stop responding to taps after opening and closing sheets (board history, the queue, filters) or after using the sidebar. ([#3211](https://github.com/boardsesh/boardsesh/pull/3211))
- Smoothed out the logbook filter: swipe down or tap outside to close it and your filters and sort apply automatically (no more Apply button), the grade picker opens at the start instead of jumping to the middle, and the Refine and Advanced sections start tucked away so it opens tidy. ([#3201](https://github.com/boardsesh/boardsesh/pull/3201))

## 2026-06-25

### App update

A new version shipped to the App Store and Play Store.

### New

- Logbook search and filters are tucked away while we put the finishing touches on them ([#3200](https://github.com/boardsesh/boardsesh/pull/3200))
- Testers can now flip feature flags on or off right in the app, no new build needed ([#3199](https://github.com/boardsesh/boardsesh/pull/3199))
- Your logbook is searchable again on mobile. Head to You → Logbook to find a climb by name, narrow by grade, angle, date, or sends/attempts, and sort by **Latest** or **Hardest** so your hardest ticks rise to the top. The filter button is amber, so you always know you're searching your logbook, not the whole board. ([#3179](https://github.com/boardsesh/boardsesh/pull/3179))
- The full MoonBoard 2024 catalog is now on Boardsesh — every problem shows its style (footless, footless + kickboard, no-kickboard) as a tag. ([#3151](https://github.com/boardsesh/boardsesh/pull/3151))
- Forgot your password? Now you can reset it — tap "Forgot password?" on the login screen and we'll email you a secure reset link. Works on web and mobile. ([#3185](https://github.com/boardsesh/boardsesh/pull/3185))
- MoonBoard problems now carry their style — footless, footless + kickboard, and no-kickboard show as tags right on the climb, and you can pick one when you set a problem. Benchmarks are now set by the crew that curates them, not anyone with the create screen open. Under the hood, "no matching" is proper climb data now instead of a note buried in the description. ([#3171](https://github.com/boardsesh/boardsesh/pull/3171))

### Fixed

- Flick through climbs in the player without the view accidentally sliding shut mid-swipe. ([#3195](https://github.com/boardsesh/boardsesh/pull/3195))
  On Android, the next climb now lands cleanly at the end of a swipe — no more flash.
- Fixed password reset emails linking to `localhost:3000` instead of `www.boardsesh.com` — the reset link in your inbox will now take you to the right place. ([#3196](https://github.com/boardsesh/boardsesh/pull/3196))
- Tap a climb on a flaky Bluetooth link and the wall now re-lights itself instead of staying dark — no more re-tapping a climb that didn't show up. ([#3186](https://github.com/boardsesh/boardsesh/pull/3186))

## 2026-06-24

### App update

A new version shipped to the Play Store.

### New

- Find a gym by board type ([#3178](https://github.com/boardsesh/boardsesh/pull/3178))
  Filter the map to gyms that have a Kilter, Tension, or MoonBoard.

## 2026-06-23

### New

- Bring your Instagram climbing beta into Boardsesh. On your Instagram profile, run the quick scan, paste it into Import Beta, and Boardsesh shows which of your filmed climbs aren't linked yet. Attach the missing ones in a couple of taps and your videos show up as beta on those climbs for the whole crew. Works with Kilter and Tension. ([#3117](https://github.com/boardsesh/boardsesh/pull/3117))

### Fixed

- Fixed the app freezing on some Android phones (Samsung S24/S25, Pixel) — if you'd changed your phone's display size, the app could open but ignore every tap and swipe. Touch works again. ([#3165](https://github.com/boardsesh/boardsesh/pull/3165))

## 2026-06-22

### App update

A new version shipped to the App Store and Play Store.

### Fixed

- Android: if the sign-in screen won't respond to taps on a newer phone, the login screen now shows how to sign in using split-screen while we fix the freeze. ([#3159](https://github.com/boardsesh/boardsesh/pull/3159))
- Sign-in on recent Android phones no longer leaves the login form unresponsive — you can tap and sign in without the split-screen workaround. ([#3158](https://github.com/boardsesh/boardsesh/pull/3158))
- Android: fixed a freeze on some phones (Pixel 10, Galaxy S24+) where the login screen and climb list stopped responding to taps — the app stays responsive now. ([#3148](https://github.com/boardsesh/boardsesh/pull/3148))

## 2026-06-21

### App update

A new version shipped to the Play Store.

### New

- Stuck at sign-in? Report a bug or jump into Discord without logging in first. ([#3131](https://github.com/boardsesh/boardsesh/pull/3131))
- You can now see at a glance when you're driving the board: the bar lights up when you have control, shows who's driving when a crewmate has it, and lets you connect or open board controls right from the bar — no digging into the climb view. ([#3115](https://github.com/boardsesh/boardsesh/pull/3115))

### Fixed

- Your session stats now count only your own climbs. On the You and profile Sessions tabs, your weekly sends and flashes, grade spread, and hardest send no longer fold in your crew's climbs from group sessions. ([#3140](https://github.com/boardsesh/boardsesh/pull/3140))

## 2026-06-20

### App update

A new version shipped to the App Store and Play Store.

### New

- Beta testers can now switch OTA update channels right in the app to preview a specific build. ([#3068](https://github.com/boardsesh/boardsesh/pull/3068))
- See when a new app version landed — What's New now flags store updates, so you can tell what arrived over the air from what needs an app update. ([#3101](https://github.com/boardsesh/boardsesh/pull/3101))
  Tap "Check for updates" in What's New to grab the latest fixes on the spot.
- See a climber's recent beta videos right on their profile — swipe through the shelf or tap See all for the full grid. ([#3076](https://github.com/boardsesh/boardsesh/pull/3076))
- Drive your board from the Android session notification ([#3073](https://github.com/boardsesh/boardsesh/pull/3073))
  The session notification now shows your current climb with its grade, angle, and your spot in the queue, and draws the board art right on your phone. Previous and Next move the board through your queue without opening the app, and the lightbulb shows when you're connected. When a crewmate takes the board, the card steps back to show what's on the wall.
- The lock-screen Live Activity got a cleaner look and now knows who's on the board. ([#3077](https://github.com/boardsesh/boardsesh/pull/3077))
  When you're connected, the bulb glows and Prev/Next move the wall through your
  queue; when a crewmate takes over, it shows what they're climbing instead. The
  grade shows in its real grade colour up in the corner, and the board thumbnail is
  easier to read at a glance.

### Improved

- Boards open without a hitch on Android — selecting a board no longer briefly freezes the app. ([#3099](https://github.com/boardsesh/boardsesh/pull/3099))

### Fixed

- Find a gym on a full-screen map you can drag to resize, pan to explore new areas, and search by city — board picking right from the map. ([#3118](https://github.com/boardsesh/boardsesh/pull/3118))
- The wall history keeps up with your crew now — sends from friends show up right away, even after your phone's been in your pocket or your signal dropped for a moment. Pull down on the history list any time to refresh it. ([#3111](https://github.com/boardsesh/boardsesh/pull/3111))
- Fixed an Android freeze where the app could stop responding after a couple of minutes — the climb list wouldn't scroll and both bars went dead until you reopened the app. It stays live now. ([#3108](https://github.com/boardsesh/boardsesh/pull/3108))
- Fixed an Android freeze where the top and bottom bars stopped responding right after you picked a climb. ([#3104](https://github.com/boardsesh/boardsesh/pull/3104))
- Sign in with Apple now falls back to a browser sign-in on iPhone when the native prompt can't complete, so you're not locked out. ([#3092](https://github.com/boardsesh/boardsesh/pull/3092))
- Pick a board and keep climbing — fixed an Android freeze that hit right after switching boards. ([#3097](https://github.com/boardsesh/boardsesh/pull/3097))
- Playlist grades now match the wall angle you've dialed in, instead of a climb's most-popular angle ([#3090](https://github.com/boardsesh/boardsesh/pull/3090))

## 2026-06-19

### App update

A new version shipped to the App Store and Play Store.

### New

- See what's new right in the app — a What's New page now lives under Settings, with a "New" dot when there's an update you haven't read yet. ([#3066](https://github.com/boardsesh/boardsesh/pull/3066))

### Fixed

- The board view now renders natively on the newest Android phones that use 16 KB memory pages (Android 15 and later, 64-bit devices). ([#3069](https://github.com/boardsesh/boardsesh/pull/3069))
