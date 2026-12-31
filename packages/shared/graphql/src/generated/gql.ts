/* eslint-disable */
import * as types from './graphql';
import { TypedDocumentNode as DocumentNode } from '@graphql-typed-document-node/core';

/**
 * Map of all GraphQL operations in the project.
 *
 * This map has several performance disadvantages:
 * 1. It is not tree-shakeable, so it will include all operations in the project.
 * 2. It is not minifiable, so the string of a GraphQL query will be multiple times inside the bundle.
 * 3. It does not support dead code elimination, so it will add unused operations.
 *
 * Therefore it is highly recommended to use the babel or swc plugin for production.
 * Learn more about it here: https://the-guild.dev/graphql/codegen/plugins/presets/preset-client#reducing-bundle-size
 */
type Documents = {
  '\n  query GetAuthenticatedUserId {\n    authenticatedUserId\n  }\n': typeof types.GetAuthenticatedUserIdDocument;
  '\n  query GetDeleteAccountInfo {\n    deleteAccountInfo {\n      publishedClimbCount\n    }\n  }\n': typeof types.GetDeleteAccountInfoDocument;
  '\n  mutation DeleteAccount($input: DeleteAccountInput!) {\n    deleteAccount(input: $input)\n  }\n': typeof types.DeleteAccountDocument;
  '\n  query GetActivityFeed($input: ActivityFeedInput) {\n    activityFeed(input: $input) {\n      items {\n        id\n        type\n        entityType\n        entityId\n        boardUuid\n        actorId\n        actorDisplayName\n        actorAvatarUrl\n        climbName\n        climbUuid\n        boardType\n        layoutId\n        gradeName\n        status\n        angle\n        frames\n        setterUsername\n        commentBody\n        isMirror\n        isBenchmark\n        isNoMatch\n        difficulty\n        difficultyName\n        quality\n        attemptCount\n        comment\n        commentCount\n        createdAt\n      }\n      cursor\n      hasMore\n    }\n  }\n': typeof types.GetActivityFeedDocument;
  '\n  fragment SessionFeedItemFields on SessionFeedItem {\n    sessionId\n    sessionType\n    sessionName\n    ownerUserId\n    participants {\n      userId\n      displayName\n      avatarUrl\n      sends\n      flashes\n      attempts\n    }\n    totalSends\n    totalFlashes\n    totalAttempts\n    tickCount\n    gradeDistribution {\n      grade\n      flash\n      send\n      attempt\n    }\n    boardTypes\n    hardestGrade\n    firstTickAt\n    lastTickAt\n    durationMinutes\n    goal\n    notes\n    upvotes\n    downvotes\n    voteScore\n    commentCount\n    hardestSend {\n      uuid\n      userId\n      climbUuid\n      climbName\n      boardType\n      layoutId\n      renderBoard {\n        layoutId\n        sizeId\n        setIds\n      }\n      angle\n      status\n      attemptCount\n      difficulty\n      difficultyName\n      boardseshDifficulty\n      boardseshConfidence\n      quality\n      isMirror\n      isBenchmark\n      isNoMatch\n      characteristics\n      comment\n      frames\n      setterUsername\n      climbedAt\n    }\n    featuredBeta {\n      tick {\n        uuid\n        userId\n        climbUuid\n        climbName\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        status\n        attemptCount\n        difficulty\n        difficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        quality\n        isMirror\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        frames\n        setterUsername\n        climbedAt\n      }\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n    socialEntityType\n    socialEntityId\n  }\n': typeof types.SessionFeedItemFieldsFragmentDoc;
  '\n  query GetSessionGroupedFeed($input: ActivityFeedInput) {\n    sessionGroupedFeed(input: $input) {\n      sessions {\n        ...SessionFeedItemFields\n      }\n      cursor\n      hasMore\n    }\n  }\n  \n': typeof types.GetSessionGroupedFeedDocument;
  '\n  fragment CrewClimbFields on ActivityFeedItem {\n    id\n    type\n    entityType\n    entityId\n    actorId\n    actorDisplayName\n    actorAvatarUrl\n    climbUuid\n    climbName\n    boardType\n    layoutId\n    setterUsername\n    frames\n    description\n    framesPace\n    angle\n    difficultyName\n    ascensionistCount\n    qualityAverage\n    isBenchmark\n    isNoMatch\n    createdAt\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n': typeof types.CrewClimbFieldsFragmentDoc;
  '\n  query GetCrewFeed($input: CrewFeedInput) {\n    crewFeed(input: $input) {\n      items {\n        __typename\n        ... on CrewSessionItem {\n          id\n          occurredAt\n          session {\n            ...SessionFeedItemFields\n            videos {\n              ...ClimbVideoFields\n              largePosterUrl\n            }\n            videoCount\n          }\n        }\n        ... on CrewClimbItem {\n          id\n          occurredAt\n          climb {\n            ...CrewClimbFields\n          }\n        }\n        ... on CrewClimbGroupItem {\n          id\n          occurredAt\n          totalCount\n          climbs {\n            ...CrewClimbFields\n          }\n        }\n      }\n      cursor\n      hasMore\n    }\n  }\n  \n  \n  \n': typeof types.GetCrewFeedDocument;
  '\n  query GetSessionDetailWithArtwork($sessionId: ID!) {\n    sessionDetail(sessionId: $sessionId) {\n      sessionId\n      artworkScope\n      sessionType\n      sessionName\n      ownerUserId\n      participants {\n        userId\n        displayName\n        avatarUrl\n        sends\n        flashes\n        attempts\n      }\n      totalSends\n      totalFlashes\n      totalAttempts\n      tickCount\n      gradeDistribution {\n        grade\n        flash\n        send\n        attempt\n      }\n      boardTypes\n      hardestGrade\n      firstTickAt\n      lastTickAt\n      durationMinutes\n      goal\n      notes\n      upvotes\n      downvotes\n      voteScore\n      commentCount\n      healthKitWorkoutId\n      ticks {\n        uuid\n        userId\n        climbUuid\n        climbName\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        status\n        attemptCount\n        difficulty\n        difficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        quality\n        isMirror\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        frames\n        setterUsername\n        climbedAt\n        upvotes\n        totalAttempts\n        betaLinks {\n          climbUuid\n          link\n          foreignUsername\n          angle\n          thumbnail\n          isListed\n          createdAt\n          tickUuid\n          # boardId is kept for BetaLinksGqlRow type parity and flows through\n          # dedupeBetaLinks — it is not displayed by the session-detail carousel.\n          boardId\n        }\n      }\n    }\n  }\n': typeof types.GetSessionDetailWithArtworkDocument;
  '\n  query GetSessionLogNames($sessionId: ID!) {\n    sessionDetail(sessionId: $sessionId) {\n      ticks {\n        uuid\n        boardType\n        climbUuid\n        climbName\n        layoutId\n      }\n    }\n  }\n': typeof types.GetSessionLogNamesDocument;
  '\n  mutation SetSessionHealthKitWorkoutId($sessionId: ID!, $workoutId: String!) {\n    setSessionHealthKitWorkoutId(sessionId: $sessionId, workoutId: $workoutId)\n  }\n': typeof types.SetSessionHealthKitWorkoutIdDocument;
  '\n  fragment AnalyticsConsentFields on AnalyticsConsent {\n    analytics\n    version\n    source\n    decidedAt\n  }\n': typeof types.AnalyticsConsentFieldsFragmentDoc;
  '\n  query GetMyAnalyticsConsent {\n    myAnalyticsConsent {\n      ...AnalyticsConsentFields\n    }\n  }\n  \n': typeof types.GetMyAnalyticsConsentDocument;
  '\n  mutation SetAnalyticsConsent($input: SetAnalyticsConsentInput!) {\n    setAnalyticsConsent(input: $input) {\n      ...AnalyticsConsentFields\n    }\n  }\n  \n': typeof types.SetAnalyticsConsentDocument;
  '\n  query GetConsentRegion {\n    consentRegion {\n      countryCode\n      promptRequired\n      globalPrivacyControl\n    }\n  }\n': typeof types.GetConsentRegionDocument;
  '\n  query AppWorkout($id: ID!) {\n    appWorkout(id: $id) {\n      id\n      clientId\n      status\n      title\n      sourceAppName\n      notes\n      spec\n      expiresAt\n      sessionId\n      sessionPlan\n    }\n  }\n': typeof types.AppWorkoutDocument;
  '\n  mutation AttachAppWorkout($workoutId: ID!, $sessionId: ID!) {\n    attachAppWorkout(workoutId: $workoutId, sessionId: $sessionId)\n  }\n': typeof types.AttachAppWorkoutDocument;
  '\n  mutation RecordAppWorkoutPlan($workoutId: ID!, $plan: JSON!) {\n    recordAppWorkoutPlan(workoutId: $workoutId, plan: $plan)\n  }\n': typeof types.RecordAppWorkoutPlanDocument;
  '\n  mutation LeaveSessionAndFinishGuestWorkout($sessionId: ID!) {\n    leaveSession(finishGuestWorkoutIn: $sessionId)\n  }\n': typeof types.LeaveSessionAndFinishGuestWorkoutDocument;
  '\n  mutation ExchangeAppleAdsAttribution($token: String!, $consent: AppleAdsConsentInput!) {\n    exchangeAppleAdsAttribution(token: $token, consent: $consent) {\n      status\n      retryAfterSeconds\n      retryReason\n      attribution {\n        orgId\n        campaignId\n        adGroupId\n        keywordId\n        adId\n        conversionType\n        claimType\n        countryOrRegion\n        supplyPlacement\n      }\n    }\n  }\n': typeof types.ExchangeAppleAdsAttributionDocument;
  '\n  mutation ReportBetaLink($input: ReportBetaLinkInput!) {\n    reportBetaLink(input: $input)\n  }\n': typeof types.ReportBetaLinkDocument;
  '\n  query BetaLinkReports($limit: Int, $cursor: String) {\n    betaLinkReports(limit: $limit, cursor: $cursor) {\n      items {\n        id\n        boardType\n        climbUuid\n        climbName\n        link\n        thumbnail\n        postedBy\n        addedBy {\n          id\n          displayName\n          avatarUrl\n        }\n        isOnClimb\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n      }\n      nextCursor\n      totalCount\n    }\n  }\n': typeof types.BetaLinkReportsDocument;
  '\n  mutation ResolveBetaLinkReports($input: ResolveBetaLinkReportsInput!) {\n    resolveBetaLinkReports(input: $input)\n  }\n': typeof types.ResolveBetaLinkReportsDocument;
  '\n  query BetaLinkTakenOffReason($notificationUuid: ID!) {\n    betaLinkTakenOffReason(notificationUuid: $notificationUuid)\n  }\n': typeof types.BetaLinkTakenOffReasonDocument;
  '\n  query GetBetaLinks($boardType: String!, $climbUuid: String!) {\n    betaLinks(boardType: $boardType, climbUuid: $climbUuid) {\n      climbUuid\n      link\n      foreignUsername\n      angle\n      thumbnail\n      isListed\n      createdAt\n      tickUuid\n      boardId\n    }\n  }\n': typeof types.GetBetaLinksDocument;
  '\n  mutation AttachBetaLink($input: AttachBetaLinkInput!) {\n    attachBetaLink(input: $input)\n  }\n': typeof types.AttachBetaLinkDocument;
  '\n  query GetRecentBetaLinks($limit: Int, $boardType: String, $layoutId: Int) {\n    recentBetaLinks(limit: $limit, boardType: $boardType, layoutId: $layoutId) {\n      climbName\n      boardType\n      layoutId\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n': typeof types.GetRecentBetaLinksDocument;
  '\n  query GetUserBetaLinks($userId: String!, $limit: Int, $offset: Int) {\n    userBetaLinks(userId: $userId, limit: $limit, offset: $offset) {\n      climbName\n      boardType\n      layoutId\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n': typeof types.GetUserBetaLinksDocument;
  '\n  query BetaLinkPreview($link: String!) {\n    betaLinkPreview(link: $link) {\n      link\n      thumbnail\n      username\n      caption\n    }\n  }\n': typeof types.BetaLinkPreviewDocument;
  '\n  query InstagramBetaScan($input: InstagramBetaScanInput!) {\n    instagramBetaScan(input: $input) {\n      scanned\n      parsed\n      missing {\n        shortcode\n        link\n        climbUuid\n        climbName\n        boardType\n        angle\n      }\n      alreadyLinked {\n        shortcode\n        link\n        climbUuid\n        climbName\n        boardType\n        angle\n      }\n      ambiguous {\n        shortcode\n        link\n        parsedName\n        boardType\n        angle\n        candidates {\n          climbUuid\n          name\n          layoutId\n          setterUsername\n        }\n      }\n      unmatched {\n        shortcode\n        link\n        parsedName\n        reason\n      }\n    }\n  }\n': typeof types.InstagramBetaScanDocument;
  '\n  query BoardseshGrade($boardName: String!, $climbUuid: String!, $angle: Int!) {\n    boardseshGrade(boardName: $boardName, climbUuid: $climbUuid, angle: $angle) {\n      localGrade\n      universalGrade\n      contentGrade\n      gradeLow\n      gradeHigh\n      confidence\n      ascensionistCount\n      modelVersion\n      computedAt\n    }\n  }\n': typeof types.BoardseshGradeDocument;
  '\n  query BoardseshGradesForAngles($boardName: String!, $climbUuid: String!) {\n    boardseshGradesForAngles(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      localGrade\n      universalGrade\n      contentGrade\n      gradeLow\n      gradeHigh\n      confidence\n      ascensionistCount\n      modelVersion\n      computedAt\n    }\n  }\n': typeof types.BoardseshGradesForAnglesDocument;
  '\n  query MyClimbLater {\n    myClimbLater {\n      boardType\n      climbUuid\n      angle\n      savedAt\n      isSent\n      savedUuids\n    }\n  }\n': typeof types.MyClimbLaterDocument;
  '\n  mutation AddClimbLater($input: AddClimbLaterInput!) {\n    addClimbLater(input: $input)\n  }\n': typeof types.AddClimbLaterDocument;
  '\n  mutation RemoveClimbLater($input: RemoveClimbLaterInput!) {\n    removeClimbLater(input: $input)\n  }\n': typeof types.RemoveClimbLaterDocument;
  '\n  query ClimbLaterClearPreview {\n    climbLaterClearPreview {\n      climbCount\n      sentCount\n      savedBefore\n    }\n  }\n': typeof types.ClimbLaterClearPreviewDocument;
  '\n  mutation ClearClimbLaterList($input: ClearClimbLaterListInput!) {\n    clearClimbLaterList(input: $input) {\n      removed {\n        boardType\n        climbUuid\n        savedUuids\n      }\n      confirmAgain\n    }\n  }\n': typeof types.ClearClimbLaterListDocument;
  '\n  query GetClimbLogs($input: ClimbLogsInput!) {\n    climbLogs(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n        upvotes\n        userVote\n        commentCount\n        sharedSends\n      }\n      cursor\n      hasMore\n      climberCount\n    }\n  }\n': typeof types.GetClimbLogsDocument;
  '\n  query GetClimbLogsWithoutSocial($input: ClimbLogsInput!) {\n    climbLogs(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n      }\n      cursor\n      hasMore\n    }\n  }\n': typeof types.GetClimbLogsWithoutSocialDocument;
  '\n  query ClimbStatsForAngles($boardName: String!, $climbUuid: ID!) {\n    climbStatsForAngles(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n': typeof types.ClimbStatsForAnglesDocument;
  '\n  subscription ClimbStatsUpdated($boardType: String!, $layoutId: Int!) {\n    climbStatsUpdated(boardType: $boardType, layoutId: $layoutId) {\n      boardType\n      layoutId\n      climbUuid\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n': typeof types.ClimbStatsUpdatedDocument;
  '\n  query ClimbStatsForClimbs($boardName: String!, $climbUuids: [ID!]!) {\n    climbStatsForClimbs(boardName: $boardName, climbUuids: $climbUuids) {\n      climbUuid\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n': typeof types.ClimbStatsForClimbsDocument;
  '\n  query ClimbStatsHistory($boardName: String!, $climbUuid: ID!) {\n    climbStatsHistory(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      createdAt\n    }\n  }\n': typeof types.ClimbStatsHistoryDocument;
  '\n  query ClimbVideoNotificationSettings {\n    climbVideoNotificationSettings {\n      likes\n      comments\n      commentPushes\n    }\n  }\n': typeof types.ClimbVideoNotificationSettingsDocument;
  '\n  mutation SetClimbVideoNotificationSettings($input: ClimbVideoNotificationSettingsInput!) {\n    setClimbVideoNotificationSettings(input: $input) {\n      likes\n      comments\n      commentPushes\n    }\n  }\n': typeof types.SetClimbVideoNotificationSettingsDocument;
  '\n  mutation ReportClimbVideo($id: ID!, $reason: ClimbVideoReportReason!, $note: String) {\n    reportClimbVideo(id: $id, reason: $reason, note: $note)\n  }\n': typeof types.ReportClimbVideoDocument;
  '\n  mutation AppealClimbVideo($id: ID!, $note: String) {\n    appealClimbVideo(id: $id, note: $note)\n  }\n': typeof types.AppealClimbVideoDocument;
  '\n  mutation RemoveClimbVideoFromWall($id: ID!) {\n    removeClimbVideoFromWall(id: $id)\n  }\n': typeof types.RemoveClimbVideoFromWallDocument;
  '\n  query ClimbVideoReports($limit: Int, $cursor: String) {\n    climbVideoReports(limit: $limit, cursor: $cursor) {\n      items {\n        video {\n          ...ClimbVideoFields\n        }\n        playback {\n          hlsUrl\n          mp4Url\n          posterUrl\n          expiresAt\n        }\n        revision\n        waitingSince\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          hidVideo\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        appealNote\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n  \n': typeof types.ClimbVideoReportsDocument;
  '\n  mutation ResolveClimbVideoReports(\n    $id: ID!\n    $decision: ClimbVideoDecision!\n    $revision: Int!\n    $reason: ClimbVideoReportReason\n  ) {\n    resolveClimbVideoReports(id: $id, decision: $decision, revision: $revision, reason: $reason)\n  }\n': typeof types.ResolveClimbVideoReportsDocument;
  '\n  query ClimbVideoPostingStops($limit: Int, $offset: Int) {\n    climbVideoPostingStops(limit: $limit, offset: $offset) {\n      climber {\n        id\n        displayName\n        avatarUrl\n      }\n      stoppedAt\n    }\n  }\n': typeof types.ClimbVideoPostingStopsDocument;
  '\n  mutation SetClimbVideoPosting($userId: ID!, $allowed: Boolean!) {\n    setClimbVideoPosting(userId: $userId, allowed: $allowed)\n  }\n': typeof types.SetClimbVideoPostingDocument;
  '\n  mutation SaveClimbVideoWatches($watches: [ClimbVideoWatchInput!]!, $sentAt: String!) {\n    saveClimbVideoWatches(watches: $watches, sentAt: $sentAt)\n  }\n': typeof types.SaveClimbVideoWatchesDocument;
  '\n  query VideoWatchHistory {\n    videoWatchHistory\n    videoWatchDetail\n  }\n': typeof types.VideoWatchHistoryDocument;
  '\n  mutation SetVideoWatchHistory($enabled: Boolean!) {\n    setVideoWatchHistory(enabled: $enabled)\n  }\n': typeof types.SetVideoWatchHistoryDocument;
  '\n  mutation ClearClimbVideoWatches {\n    clearClimbVideoWatches\n  }\n': typeof types.ClearClimbVideoWatchesDocument;
  '\n  query ClimbVideoAccess {\n    climbVideoAccess {\n      canPost\n      canWatch\n      commentsOpen\n      postingStopped\n      rulesAccepted\n      rulesVersion\n    }\n  }\n': typeof types.ClimbVideoAccessDocument;
  '\n  fragment ClimbVideoFields on ClimbVideo {\n    id\n    boardName\n    climbUuid\n    climbName\n    logUuid\n    layoutId\n    difficulty\n    angle\n    isMirror\n    state\n    failure\n    isMine\n    climber {\n      id\n      displayName\n      avatarUrl\n    }\n    postedAt\n    durationMs\n    width\n    height\n    hasAudio\n    posterUrl\n    removedReason\n    removedUntil\n    appeal\n    board {\n      uuid\n      name\n      gymUuid\n      gymName\n      seenBy\n    }\n    namesLostBoard\n    wallSize {\n      id\n      label\n    }\n    likeCount\n    viewerLiked\n    commentCount\n  }\n': typeof types.ClimbVideoFieldsFragmentDoc;
  '\n  query ClimbVideos($boardName: String!, $climbUuid: String!) {\n    climbVideos(boardName: $boardName, climbUuid: $climbUuid) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n': typeof types.ClimbVideosDocument;
  '\n  query UserVideos($userId: ID!, $limit: Int, $offset: Int) {\n    userVideos(userId: $userId, limit: $limit, offset: $offset) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n': typeof types.UserVideosDocument;
  '\n  query ClimbVideo($id: ID!) {\n    climbVideo(id: $id) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n': typeof types.ClimbVideoDocument;
  '\n  query ClimbVideoFeed($boardName: String!, $layoutId: Int!, $angle: Int!, $first: Int, $after: String) {\n    climbVideoFeed(boardName: $boardName, layoutId: $layoutId, angle: $angle, first: $first, after: $after) {\n      items {\n        reason\n        video {\n          ...ClimbVideoFields\n          linksElsewhere\n        }\n      }\n      endCursor\n      hasMore\n      openForHome\n    }\n  }\n  \n': typeof types.ClimbVideoFeedDocument;
  '\n  query ClimbVideoCounts($climbs: [ClimbVideoCountInput!]!) {\n    climbVideoCounts(climbs: $climbs) {\n      boardName\n      climbUuid\n      count\n      unwatchedCount\n      newSinceCount\n      newest {\n        id\n        postedAt\n      }\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n': typeof types.ClimbVideoCountsDocument;
  '\n  query CrewVideoRings($first: Int) {\n    crewVideoRings(first: $first) {\n      climber {\n        id\n        displayName\n        avatarUrl\n      }\n      latestPostedAt\n      unwatchedCount\n      unwatchedVideoIds\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n': typeof types.CrewVideoRingsDocument;
  '\n  query ClimbVideoPlayback($id: ID!) {\n    climbVideoPlayback(id: $id) {\n      hlsUrl\n      mp4Url\n      posterUrl\n      expiresAt\n    }\n  }\n': typeof types.ClimbVideoPlaybackDocument;
  '\n  query ClimbVideoPlaybacks($ids: [ID!]!) {\n    climbVideoPlaybacks(ids: $ids) {\n      id\n      playback {\n        hlsUrl\n        mp4Url\n        posterUrl\n        expiresAt\n      }\n    }\n  }\n': typeof types.ClimbVideoPlaybacksDocument;
  '\n  mutation PostClimbVideo($input: PostClimbVideoInput!) {\n    postClimbVideo(input: $input) {\n      id\n      state\n      failure\n      partSize\n      urls\n      uploadedParts\n    }\n  }\n': typeof types.PostClimbVideoDocument;
  '\n  mutation AcceptClimbVideoRules($version: Int!) {\n    acceptClimbVideoRules(version: $version)\n  }\n': typeof types.AcceptClimbVideoRulesDocument;
  '\n  mutation DeleteClimbVideo($id: ID!) {\n    deleteClimbVideo(id: $id)\n  }\n': typeof types.DeleteClimbVideoDocument;
  '\n  mutation RemoveCommentFromClimbVideo($commentUuid: ID!) {\n    removeCommentFromClimbVideo(commentUuid: $commentUuid)\n  }\n': typeof types.RemoveCommentFromClimbVideoDocument;
  '\n  query ClimbVideoBoards($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!]) {\n    climbVideoBoards(boardName: $boardName, climbUuid: $climbUuid, alsoBoardUuids: $alsoBoardUuids) {\n      boards {\n        uuid\n        name\n        gymUuid\n        gymName\n        seenBy\n      }\n      loggedOnUuid\n      wallSizes {\n        id\n        label\n      }\n    }\n  }\n': typeof types.ClimbVideoBoardsDocument;
  '\n  query ClimbVideoBoardsForLog($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!], $tickUuid: ID) {\n    climbVideoBoards(\n      boardName: $boardName\n      climbUuid: $climbUuid\n      alsoBoardUuids: $alsoBoardUuids\n      tickUuid: $tickUuid\n    ) {\n      boards {\n        uuid\n        name\n        gymUuid\n        gymName\n        seenBy\n      }\n      loggedOnUuid\n      wallSizes {\n        id\n        label\n      }\n    }\n  }\n': typeof types.ClimbVideoBoardsForLogDocument;
  '\n  mutation SetClimbVideoBoard($id: ID!, $boardUuid: ID) {\n    setClimbVideoBoard(id: $id, boardUuid: $boardUuid) {\n      ...ClimbVideoFields\n    }\n  }\n  \n': typeof types.SetClimbVideoBoardDocument;
  '\n  mutation SetClimbVideoWallSize($id: ID!, $wallSizeId: Int!) {\n    setClimbVideoBoard(id: $id, wallSizeId: $wallSizeId) {\n      ...ClimbVideoFields\n    }\n  }\n  \n': typeof types.SetClimbVideoWallSizeDocument;
  '\n  mutation SetClimbVideoLog($id: ID!, $tickUuid: ID!) {\n    setClimbVideoLog(id: $id, tickUuid: $tickUuid) {\n      ...ClimbVideoFields\n    }\n  }\n  \n': typeof types.SetClimbVideoLogDocument;
  '\n  query LogVideoCounts($tickUuids: [ID!]!) {\n    logExtras(tickUuids: $tickUuids) {\n      tickUuid\n      videoCount\n    }\n  }\n': typeof types.LogVideoCountsDocument;
  '\n  mutation DeleteTickWithVideos($uuid: ID!) {\n    deleteTick(uuid: $uuid, withVideos: true)\n  }\n': typeof types.DeleteTickWithVideosDocument;
  '\n  mutation ReportClimber($userId: ID!, $reason: ClimberReportReason!, $note: String) {\n    reportClimber(userId: $userId, reason: $reason, note: $note)\n  }\n': typeof types.ReportClimberDocument;
  '\n  query ClimberReports($limit: Int, $cursor: String) {\n    climberReports(limit: $limit, cursor: $cursor) {\n      items {\n        climber {\n          id\n          displayName\n          avatarUrl\n        }\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          nameThen\n          pictureChanged\n          createdAt\n          outcome\n          adminNote\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n': typeof types.ClimberReportsDocument;
  '\n  mutation ResolveClimberReports($climberId: ID!, $decision: ClimberReportDecision!, $upTo: ID!, $note: String) {\n    resolveClimberReports(climberId: $climberId, decision: $decision, upTo: $upTo, note: $note)\n  }\n': typeof types.ResolveClimberReportsDocument;
  '\n  mutation ReportComment($commentUuid: ID!, $reason: CommentReportReason!, $note: String) {\n    reportComment(commentUuid: $commentUuid, reason: $reason, note: $note)\n  }\n': typeof types.ReportCommentDocument;
  '\n  query CommentReports($limit: Int, $cursor: String) {\n    commentReports(limit: $limit, cursor: $cursor) {\n      items {\n        commentUuid\n        entityType\n        entityId\n        author {\n          id\n          displayName\n          avatarUrl\n        }\n        body\n        repliesTo\n        commentedAt\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          bodyThen\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n': typeof types.CommentReportsDocument;
  '\n  mutation ResolveCommentReports($commentUuid: ID!, $decision: CommentReportDecision!, $upTo: ID!) {\n    resolveCommentReports(commentUuid: $commentUuid, decision: $decision, upTo: $upTo)\n  }\n': typeof types.ResolveCommentReportsDocument;
  '\n  query GetGlobalCommentFeed($input: GlobalCommentFeedInput) {\n    globalCommentFeed(input: $input) {\n      comments {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        entityType\n        entityId\n        parentCommentUuid\n        body\n        isDeleted\n        replyCount\n        upvotes\n        downvotes\n        voteScore\n        userVote\n        createdAt\n        updatedAt\n      }\n      totalCount\n      hasMore\n      cursor\n    }\n  }\n': typeof types.GetGlobalCommentFeedDocument;
  '\n  query GetComments($input: CommentsInput!) {\n    comments(input: $input) {\n      comments {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        entityType\n        entityId\n        parentCommentUuid\n        body\n        isDeleted\n        replyCount\n        upvotes\n        downvotes\n        voteScore\n        userVote\n        createdAt\n        updatedAt\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetCommentsDocument;
  '\n  query GetVoteSummary($entityType: SocialEntityType!, $entityId: String!) {\n    voteSummary(entityType: $entityType, entityId: $entityId) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n': typeof types.GetVoteSummaryDocument;
  '\n  query GetBulkVoteSummaries($input: BulkVoteSummaryInput!) {\n    bulkVoteSummaries(input: $input) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n': typeof types.GetBulkVoteSummariesDocument;
  '\n  mutation AddComment($input: AddCommentInput!) {\n    addComment(input: $input) {\n      uuid\n      userId\n      userDisplayName\n      userAvatarUrl\n      entityType\n      entityId\n      parentCommentUuid\n      body\n      isDeleted\n      replyCount\n      upvotes\n      downvotes\n      voteScore\n      userVote\n      createdAt\n      updatedAt\n    }\n  }\n': typeof types.AddCommentDocument;
  '\n  mutation UpdateComment($input: UpdateCommentInput!) {\n    updateComment(input: $input) {\n      uuid\n      userId\n      userDisplayName\n      userAvatarUrl\n      entityType\n      entityId\n      parentCommentUuid\n      body\n      isDeleted\n      replyCount\n      upvotes\n      downvotes\n      voteScore\n      userVote\n      createdAt\n      updatedAt\n    }\n  }\n': typeof types.UpdateCommentDocument;
  '\n  mutation DeleteComment($commentUuid: ID!) {\n    deleteComment(commentUuid: $commentUuid)\n  }\n': typeof types.DeleteCommentDocument;
  '\n  mutation Vote($input: VoteInput!) {\n    vote(input: $input) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n': typeof types.VoteDocument;
  '\n  query GetBoardUpcomingComp($boardUuid: ID!) {\n    boardUpcomingComp(boardUuid: $boardUuid) {\n      uuid\n      gymUuid\n      boardUuid\n      name\n      startsAt\n      status\n      registrationUrl\n      categoryCount\n    }\n  }\n': typeof types.GetBoardUpcomingCompDocument;
  '\n  query GetPublicComp($compUuid: ID!) {\n    comp(compUuid: $compUuid) {\n      uuid\n      gymUuid\n      boardUuid\n      boardName\n      name\n      description\n      registrationUrl\n      startsAt\n      status\n      categories {\n        uuid\n        name\n        angle\n        lives\n        format\n        status\n        position\n        plannedStartAt\n        divisions {\n          uuid\n          name\n          startRungPosition\n          position\n        }\n        revealedRungs {\n          uuid\n          position\n          climbUuid\n          mirrored\n          gradeLabel\n          state\n          climbName\n          frames\n        }\n        entrants {\n          uuid\n          divisionUuid\n          screenName\n          runningOrder\n          status\n        }\n      }\n    }\n  }\n': typeof types.GetPublicCompDocument;
  '\n  query GetMyConnectedApps {\n    myConnectedApps {\n      apps {\n        connectionId\n        name\n        publisherName\n        scopes\n        connectedAt\n        lastUsedAt\n        suspended\n      }\n      partnerAppsEnabled\n    }\n  }\n': typeof types.GetMyConnectedAppsDocument;
  '\n  query GetPartnerAppsEnabled {\n    partnerAppsEnabled\n  }\n': typeof types.GetPartnerAppsEnabledDocument;
  '\n  mutation DisconnectApp($connectionId: ID!) {\n    disconnectApp(connectionId: $connectionId)\n  }\n': typeof types.DisconnectAppDocument;
  '\n  query GetMyContributionStanding {\n    myContributionStanding {\n      lifetimePoints\n      climbingPoints\n      settingPoints\n      helpPoints\n      communityPoints\n      pointsThisMonth\n      rung\n      rungFloor\n      nextRungAt\n      shownOnProfile\n    }\n  }\n': typeof types.GetMyContributionStandingDocument;
  '\n  query GetMyContributionHistory($first: Int, $after: String) {\n    myContributionHistory(first: $first, after: $after) {\n      groups {\n        period\n        periodKind\n        kind\n        climb {\n          uuid\n          boardType\n          name\n          frames\n          layoutId\n        }\n        unreadableClimb\n        boardType\n        angle\n        count\n        points\n        revoked\n        revokeReason\n      }\n      cursor\n      hasMore\n    }\n  }\n': typeof types.GetMyContributionHistoryDocument;
  '\n  mutation CreateSession($input: CreateSessionInput!) {\n    createSession(input: $input) {\n      id\n      name\n      boardPath\n      goal\n      isPublic\n      isPermanent\n      color\n      startedAt\n    }\n  }\n': typeof types.CreateSessionDocument;
  '\n  mutation AddFavorite($input: AddFavoriteInput!) {\n    addFavorite(input: $input)\n  }\n': typeof types.AddFavoriteDocument;
  '\n  mutation RemoveFavorite($input: RemoveFavoriteInput!) {\n    removeFavorite(input: $input)\n  }\n': typeof types.RemoveFavoriteDocument;
  '\n  query UserFavoritesCounts {\n    userFavoritesCounts {\n      boardName\n      count\n    }\n  }\n': typeof types.UserFavoritesCountsDocument;
  '\n  query UserActiveBoards {\n    userActiveBoards\n  }\n': typeof types.UserActiveBoardsDocument;
  '\n  query GetUserFavoriteClimbs($input: GetUserFavoriteClimbsInput!) {\n    userFavoriteClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetUserFavoriteClimbsDocument;
  '\n  mutation SubmitAppFeedback($input: SubmitAppFeedbackInput!) {\n    submitAppFeedback(input: $input)\n  }\n': typeof types.SubmitAppFeedbackDocument;
  '\n  query AdminAppFeedback($input: AdminAppFeedbackInput) {\n    adminAppFeedback(input: $input) {\n      reports {\n        id\n        source\n        rating\n        comment\n        platform\n        appVersion\n        boardName\n        angle\n        contactConsent\n        createdAt\n        lastMessageAt\n        lastMessagePreview\n        needsReply\n        status\n        resolvedAt\n        resolvedBy\n        githubIssueNumber\n        githubIssueUrl\n        releaseContext {\n          channel\n          branch\n          updateId\n          runtimeVersion\n          isEmbeddedLaunch\n          automaticCanary\n          canaryCheckedAt\n        }\n        reporter {\n          userId\n          email\n          name\n        }\n        context {\n          climbUuid\n          climbName\n          difficulty\n          sessionId\n          sessionName\n          url\n          userAgent\n          diagnostics {\n            schemaVersion\n            reportId\n            launchId\n            previousLaunchId\n            nativeStartupId\n            lastUserOperationId\n            posthogDistinctId\n            posthogSessionId\n            easClientId\n            otaUpdateId\n            otaBranch\n            otaRuntimeVersion\n            previousLaunchCrashed\n            otaIsEmbedded\n          }\n        }\n        screenshotUrls\n      }\n      totalCount\n      hasMore\n      statusCounts {\n        new\n        inProgress\n        resolved\n        wontFix\n      }\n    }\n  }\n': typeof types.AdminAppFeedbackDocument;
  '\n  mutation UpdateAppFeedbackStatus($input: UpdateAppFeedbackStatusInput!) {\n    updateAppFeedbackStatus(input: $input) {\n      id\n      source\n      rating\n      comment\n      platform\n      appVersion\n      boardName\n      angle\n      contactConsent\n      createdAt\n      lastMessageAt\n      lastMessagePreview\n      needsReply\n      status\n      resolvedAt\n      resolvedBy\n      githubIssueNumber\n      githubIssueUrl\n      releaseContext {\n        channel\n        branch\n        updateId\n        runtimeVersion\n        isEmbeddedLaunch\n        automaticCanary\n        canaryCheckedAt\n      }\n      reporter {\n        userId\n        email\n        name\n      }\n      context {\n        climbUuid\n        climbName\n        difficulty\n        sessionId\n        sessionName\n        url\n        userAgent\n        diagnostics {\n          schemaVersion\n          reportId\n          launchId\n          previousLaunchId\n          nativeStartupId\n          lastUserOperationId\n          posthogDistinctId\n          posthogSessionId\n          easClientId\n          otaUpdateId\n          otaBranch\n          otaRuntimeVersion\n          previousLaunchCrashed\n          otaIsEmbedded\n        }\n      }\n    }\n  }\n': typeof types.UpdateAppFeedbackStatusDocument;
  '\n  query MyAppBugReports($input: AppBugReportsInput) {\n    myAppBugReports(input: $input) {\n      reports {\n        id\n        comment\n        createdAt\n        status\n        screenshotUrls\n        githubIssueNumber\n        githubIssueUrl\n        canReply\n        lastMessageAt\n        lastMessagePreview\n      }\n      hasMore\n      endCursor\n    }\n  }\n': typeof types.MyAppBugReportsDocument;
  '\n  query AppBugReport($id: ID!) {\n    appBugReport(id: $id) {\n      id\n      comment\n      createdAt\n      status\n      screenshotUrls\n      githubIssueNumber\n      githubIssueUrl\n      canReply\n      lastMessageAt\n      lastMessagePreview\n    }\n  }\n': typeof types.AppBugReportDocument;
  '\n  query AppBugReportMessages($input: AppBugReportMessagesInput!) {\n    appBugReportMessages(input: $input) {\n      messages {\n        id\n        reportId\n        body\n        authorRole\n        deliveryStatus\n        createdAt\n      }\n      hasMore\n      endCursor\n    }\n  }\n': typeof types.AppBugReportMessagesDocument;
  '\n  mutation SendAppBugReportMessage($input: SendAppBugReportMessageInput!) {\n    sendAppBugReportMessage(input: $input) {\n      id\n      reportId\n      body\n      authorRole\n      deliveryStatus\n      createdAt\n    }\n  }\n': typeof types.SendAppBugReportMessageDocument;
  '\n  mutation RetryAppBugReportMessage($id: ID!) {\n    retryAppBugReportMessage(id: $id) {\n      id\n      reportId\n      body\n      authorRole\n      deliveryStatus\n      createdAt\n    }\n  }\n': typeof types.RetryAppBugReportMessageDocument;
  '\n  subscription AppBugReportChanged {\n    appBugReportChanged {\n      reportId\n    }\n  }\n': typeof types.AppBugReportChangedDocument;
  '\n  query GymBoardSetups($gymUuid: ID!) {\n    gymBoards(gymUuid: $gymUuid) {\n      uuid\n      setupSource\n    }\n  }\n': typeof types.GymBoardSetupsDocument;
  '\n  query SearchGymsDirectoryCounts {\n    all: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1 }) {\n      totalCount\n    }\n    kilter: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["kilter"] }) {\n      totalCount\n    }\n    moonboard: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["moonboard"] }) {\n      totalCount\n    }\n    tension: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["tension"] }) {\n      totalCount\n    }\n  }\n': typeof types.SearchGymsDirectoryCountsDocument;
  '\n  query SearchGymsDirectory($input: SearchGymsInput!) {\n    searchGyms(input: $input) {\n      gyms {\n        uuid\n        slug\n        name\n        address\n        latitude\n        longitude\n        isClaimed\n        listingState\n        logoUrl\n        boardCount\n        boardSummaries {\n          boardType\n          angle\n        }\n      }\n      totalCount\n    }\n  }\n': typeof types.SearchGymsDirectoryDocument;
  '\n  query SearchGymsFinder($input: SearchGymsInput!) {\n    searchGyms(input: $input) {\n      gyms {\n        uuid\n        slug\n        name\n        address\n        latitude\n        longitude\n        listingState\n        boardSummaries {\n          boardType\n          angle\n        }\n      }\n      totalCount\n    }\n  }\n': typeof types.SearchGymsFinderDocument;
  '\n  query GymOwnershipLookup($input: GymOwnershipLookupInput!) {\n    gymOwnershipLookup(input: $input) {\n      gym {\n        gymUuid\n        slug\n        name\n        currentOwnerId\n        currentOwnerLabel\n        currentOwnerIsSystem\n        syncFrozenAt\n        isDeleted\n        isMerged\n      }\n      newOwner {\n        userId\n        label\n        email\n      }\n    }\n  }\n': typeof types.GymOwnershipLookupDocument;
  '\n  mutation ReassignGymOwner($input: ReassignGymOwnerInput!) {\n    reassignGymOwner(input: $input) {\n      gymUuid\n      gymName\n      previousOwnerId\n      newOwnerId\n      syncFrozenAt\n    }\n  }\n': typeof types.ReassignGymOwnerDocument;
  '\n  query GetGymToday($gymUuid: ID!) {\n    gymToday(gymUuid: $gymUuid) {\n      climberCount\n      sendCount\n      windowHours\n      climbers {\n        id\n        displayName\n        avatarUrl\n      }\n    }\n  }\n': typeof types.GetGymTodayDocument;
  '\n  query HoldHeatmap($input: ClimbSearchInput!) {\n    holdHeatmap(input: $input) {\n      holdId\n      totalUses\n      startingUses\n      handUses\n      footUses\n      finishUses\n      totalAscents\n      averageDifficulty\n    }\n  }\n': typeof types.HoldHeatmapDocument;
  '\n  mutation CreateInstagramArtwork($input: InstagramArtworkInput!) {\n    createInstagramArtwork(input: $input)\n  }\n': typeof types.CreateInstagramArtworkDocument;
  '\n  fragment LiveSessionFields on LiveSession {\n    sessionId\n    name\n    goal\n    color\n    startedAt\n    lastActivity\n    host {\n      userId\n      displayName\n      avatarUrl\n    }\n    participants {\n      userId\n      displayName\n      avatarUrl\n    }\n    participantCount\n    followedParticipantIds\n    viewerIsMember\n    isPublic\n    board {\n      uuid\n      name\n      slug\n      boardType\n      gymName\n    }\n    boardType\n    angle\n    sendCount\n    flashCount\n    hardestSendGrade\n    currentClimb {\n      name\n      grade\n    }\n    reasons\n  }\n': typeof types.LiveSessionFieldsFragmentDoc;
  '\n  query FollowedLiveSessions($boardUuid: ID, $limit: Int) {\n    followedLiveSessions(boardUuid: $boardUuid, limit: $limit) {\n      ...LiveSessionFields\n    }\n  }\n  \n': typeof types.FollowedLiveSessionsDocument;
  '\n  query BoardLiveSessions($boardId: Int!, $boardUuid: ID) {\n    boardLiveSessions(boardId: $boardId, boardUuid: $boardUuid) {\n      ...LiveSessionFields\n    }\n  }\n  \n': typeof types.BoardLiveSessionsDocument;
  '\n  query FrozenLocationSyncEntities($input: FrozenLocationSyncEntitiesInput!) {\n    frozenLocationSyncEntities(input: $input) {\n      entities {\n        entityType\n        entityUuid\n        slug\n        name\n        boardType\n        isSystemOwned\n        ownerProtected\n        isDeleted\n        deletedAt\n        syncFrozenAt\n        sourceKeys\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.FrozenLocationSyncEntitiesDocument;
  '\n  mutation ClearLocationSyncFreeze($input: ClearLocationSyncFreezeInput!) {\n    clearLocationSyncFreeze(input: $input) {\n      status\n      entityType\n      entityUuid\n      previousSyncFrozenAt\n    }\n  }\n': typeof types.ClearLocationSyncFreezeDocument;
  '\n  query LogExtras($tickUuids: [ID!]!) {\n    logExtras(tickUuids: $tickUuids) {\n      tickUuid\n      likeCount\n      viewerLiked\n      commentCount\n      videoCount\n      audience\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n': typeof types.LogExtrasDocument;
  '\n  query OwnClimbVideo($id: ID!) {\n    climbVideoAccess {\n      canWatch\n    }\n    profile {\n      id\n    }\n    climbVideo(id: $id) {\n      ...ClimbVideoFields\n    }\n  }\n  \n': typeof types.OwnClimbVideoDocument;
  '\n  query GetLogbookImportOffer($activeBoardType: String) {\n    logbookImportOffer(activeBoardType: $activeBoardType) {\n      audience\n      boardType\n      tickCount\n      sendCount\n      firstClimbedAt\n    }\n  }\n': typeof types.GetLogbookImportOfferDocument;
  '\n  query GetLogbookImportOfferBeforeFirstBoard {\n    logbookImportOfferBeforeFirstBoard\n  }\n': typeof types.GetLogbookImportOfferBeforeFirstBoardDocument;
  '\n  mutation RecordLogbookImportOffer($event: LogbookImportOfferEvent!) {\n    recordLogbookImportOffer(event: $event)\n  }\n': typeof types.RecordLogbookImportOfferDocument;
  '\n  query GetLogbookImports {\n    logbookImports {\n      boardType\n      state\n      ticksAdded\n      startedAt\n      finishedAt\n      arrivalSeenAt\n    }\n  }\n': typeof types.GetLogbookImportsDocument;
  '\n  query GetLogbookArrival($boardType: String!) {\n    logbookArrival(boardType: $boardType) {\n      boardType\n      tickCount\n      sendCount\n      flashCount\n      firstClimbedAt\n      hardestSend {\n        ...ArrivalClimbFields\n      }\n      goToClimb {\n        ...ArrivalClimbFields\n      }\n      goToSendCount\n      gradeCounts {\n        difficulty\n        count\n      }\n      seenAt\n    }\n  }\n\n  fragment ArrivalClimbFields on ArrivalClimb {\n    climbUuid\n    name\n    angle\n    isMirror\n    difficulty\n    frames\n    layoutId\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n    climbedAt\n  }\n': typeof types.GetLogbookArrivalDocument;
  '\n  mutation MarkLogbookArrivalSeen($boardType: String!) {\n    markLogbookArrivalSeen(boardType: $boardType)\n  }\n': typeof types.MarkLogbookArrivalSeenDocument;
  '\n  query GetUserAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {\n    userAscentsFeed(userId: $userId, input: $input) {\n      items {\n        uuid\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        boardId\n        boardDisplayName\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        difficultyName\n        consensusDifficulty\n        consensusDifficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        qualityAverage\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        climbedAt\n        frames\n        hasBetaVideo\n        sessionId\n        importedFrom\n      }\n      sessions {\n        sessionId\n        origin\n        isLive\n        viewerCanEdit\n        viewerCanShareArtwork\n        name\n        firstTickAt\n        lastTickAt\n        durationMinutes\n        boardTypes\n        wallLabels\n        participantCount\n        climbCount\n        tickCount\n        totalSends\n        totalFlashes\n        hardestGrade\n        hardestDifficulty\n        upvotes\n        commentCount\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n': typeof types.GetUserAscentsFeedWithSessionsDocument;
  '\n  query GetUserGroupedAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {\n    userGroupedAscentsFeed(userId: $userId, input: $input) {\n      nextGroupPage {\n        offset\n        groupItemOffset\n      }\n      groups {\n        key\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        frames\n        difficultyName\n        isBenchmark\n        isNoMatch\n        characteristics\n        date\n        flashCount\n        sendCount\n        attemptCount\n        bestQuality\n        latestComment\n        items {\n          uuid\n          climbUuid\n          climbName\n          setterUsername\n          boardType\n          boardId\n          boardDisplayName\n          layoutId\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          angle\n          isMirror\n          status\n          attemptCount\n          quality\n          effectiveQuality\n          difficulty\n          difficultyName\n          consensusDifficulty\n          consensusDifficultyName\n          boardseshDifficulty\n          boardseshConfidence\n          qualityAverage\n          isBenchmark\n          isNoMatch\n          characteristics\n          comment\n          climbedAt\n          frames\n          hasBetaVideo\n          sessionId\n          importedFrom\n        }\n      }\n      sessions {\n        sessionId\n        origin\n        isLive\n        viewerCanEdit\n        viewerCanShareArtwork\n        name\n        firstTickAt\n        lastTickAt\n        durationMinutes\n        boardTypes\n        wallLabels\n        participantCount\n        climbCount\n        tickCount\n        totalSends\n        totalFlashes\n        hardestGrade\n        hardestDifficulty\n        upvotes\n        commentCount\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n': typeof types.GetUserGroupedAscentsFeedWithSessionsDocument;
  '\n  query GetNewBenchmarksForMe($boardUuid: ID, $perBoard: Int) {\n    newBenchmarksForMe(boardUuid: $boardUuid, perBoard: $perBoard) {\n      fitKey\n      boards {\n        uuid\n        name\n        slug\n        boardType\n        layoutId\n        sizeId\n        setIds\n        angle\n        isAngleAdjustable\n      }\n      benchmarkTerm\n      totalNew\n      inGradeCount\n      newestMarkedAt\n      climbs {\n        angle\n        markedAt\n        inGradeRange\n        climb {\n          uuid\n          layoutId\n          boardType\n          setter_username\n          name\n          description\n          frames\n          framesCount\n          framesPace\n          controllerRouteUuid\n          angle\n          ascensionist_count\n          difficulty\n          quality_average\n          stars\n          difficulty_error\n          benchmark_difficulty\n          boardseshDifficulty\n          boardseshConfidence\n          compatibleSizeIds\n          characteristics\n          is_no_match\n        }\n      }\n    }\n  }\n': typeof types.GetNewBenchmarksForMeDocument;
  '\n  query GetNewClimbFeed($input: NewClimbFeedInput!) {\n    newClimbFeed(input: $input) {\n      items {\n        uuid\n        name\n        boardType\n        layoutId\n        setterDisplayName\n        setterAvatarUrl\n        angle\n        frames\n        difficultyName\n        isNoMatch\n        createdAt\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetNewClimbFeedDocument;
  '\n  query GetMyNewClimbSubscriptions {\n    myNewClimbSubscriptions {\n      id\n      boardType\n      layoutId\n      createdAt\n    }\n  }\n': typeof types.GetMyNewClimbSubscriptionsDocument;
  '\n  mutation SubscribeNewClimbs($input: NewClimbSubscriptionInput!) {\n    subscribeNewClimbs(input: $input)\n  }\n': typeof types.SubscribeNewClimbsDocument;
  '\n  mutation UnsubscribeNewClimbs($input: NewClimbSubscriptionInput!) {\n    unsubscribeNewClimbs(input: $input)\n  }\n': typeof types.UnsubscribeNewClimbsDocument;
  '\n  subscription OnNewClimbCreated($boardType: String!, $layoutId: Int!) {\n    newClimbCreated(boardType: $boardType, layoutId: $layoutId) {\n      climb {\n        uuid\n        name\n        boardType\n        layoutId\n        setterDisplayName\n        setterAvatarUrl\n        angle\n        frames\n        difficultyName\n        isNoMatch\n        createdAt\n      }\n    }\n  }\n': typeof types.OnNewClimbCreatedDocument;
  '\n  query CheckMoonBoardClimbDuplicates($input: CheckMoonBoardClimbDuplicatesInput!) {\n    checkMoonBoardClimbDuplicates(input: $input) {\n      clientKey\n      exists\n      existingClimbUuid\n      existingClimbName\n    }\n  }\n': typeof types.CheckMoonBoardClimbDuplicatesDocument;
  '\n  query SimilarClimbs($input: SimilarClimbsInput!) {\n    similarClimbs(input: $input) {\n      uuid\n      name\n      setterUsername\n      angle\n      layoutId\n      frames\n      difficultyName\n      qualityAverage\n      ascensionistCount\n      compatibleSizeIds\n      characteristics\n      similarity\n      sharedHoldCount\n      candidateHoldCount\n      targetHoldCount\n    }\n  }\n': typeof types.SimilarClimbsDocument;
  '\n  mutation SaveClimb($input: SaveClimbInput!) {\n    saveClimb(input: $input) {\n      uuid\n      replayed\n      controllerRouteUuid\n      synced\n      createdAt\n      publishedAt\n    }\n  }\n': typeof types.SaveClimbDocument;
  '\n  mutation SaveMoonBoardClimb($input: SaveMoonBoardClimbInput!) {\n    saveMoonBoardClimb(input: $input) {\n      uuid\n      synced\n      createdAt\n      publishedAt\n    }\n  }\n': typeof types.SaveMoonBoardClimbDocument;
  '\n  mutation UpdateClimb($input: UpdateClimbInput!) {\n    updateClimb(input: $input) {\n      uuid\n      createdAt\n      publishedAt\n      isDraft\n    }\n  }\n': typeof types.UpdateClimbDocument;
  '\n  query ClimbUpdateReceipt($clientMutationId: ID!, $climbUuid: ID!, $boardType: String!, $sprayWallUuid: String) {\n    climbUpdateReceipt(\n      clientMutationId: $clientMutationId\n      climbUuid: $climbUuid\n      boardType: $boardType\n      sprayWallUuid: $sprayWallUuid\n    ) {\n      uuid\n      createdAt\n      publishedAt\n      isDraft\n    }\n  }\n': typeof types.ClimbUpdateReceiptDocument;
  '\n  mutation DeleteDraftClimb($uuid: ID!, $boardType: String!) {\n    deleteDraftClimb(uuid: $uuid, boardType: $boardType)\n  }\n': typeof types.DeleteDraftClimbDocument;
  '\n  mutation DeleteClimb($uuid: ID!, $boardType: String!) {\n    deleteClimb(uuid: $uuid, boardType: $boardType)\n  }\n': typeof types.DeleteClimbDocument;
  '\n  query GetNotifications($unreadOnly: Boolean, $limit: Int, $offset: Int) {\n    notifications(unreadOnly: $unreadOnly, limit: $limit, offset: $offset) {\n      notifications {\n        uuid\n        type\n        actorId\n        actorDisplayName\n        actorAvatarUrl\n        entityType\n        entityId\n        commentBody\n        climbName\n        climbUuid\n        boardType\n        proposalUuid\n        proposalType\n        proposalValue\n        sprayWallName\n        sprayWallUuid\n        sprayVersionId\n        sprayResetOfWallUuid\n        isRead\n        createdAt\n      }\n      totalCount\n      unreadCount\n      hasMore\n    }\n  }\n': typeof types.GetNotificationsDocument;
  '\n  query GetGroupedNotifications($limit: Int, $offset: Int) {\n    groupedNotifications(limit: $limit, offset: $offset) {\n      groups {\n        uuid\n        type\n        entityType\n        entityId\n        actorCount\n        actors {\n          id\n          displayName\n          avatarUrl\n        }\n        commentBody\n        climbName\n        climbUuid\n        boardType\n        climbLayoutId\n        climbAngle\n        climbFrames\n        climbCompatibleSizeIds\n        climbCharacteristics\n        threadEntityType\n        threadEntityId\n        proposalUuid\n        proposalType\n        proposalValue\n        setterUsername\n        gymName\n        sprayWallName\n        sprayWallUuid\n        sprayVersionId\n        sprayResetOfWallUuid\n        \n        \n        commentUuid\n        parentCommentUuid\n        isRead\n        createdAt\n      }\n      totalCount\n      unreadCount\n      hasMore\n    }\n  }\n': typeof types.GetGroupedNotificationsDocument;
  '\n  query GetUnreadNotificationCount {\n    unreadNotificationCount\n  }\n': typeof types.GetUnreadNotificationCountDocument;
  '\n  query GetNotificationActors($input: NotificationActorsInput!) {\n    notificationActors(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetNotificationActorsDocument;
  '\n  mutation MarkNotificationRead($notificationUuid: ID!) {\n    markNotificationRead(notificationUuid: $notificationUuid)\n  }\n': typeof types.MarkNotificationReadDocument;
  '\n  mutation MarkGroupNotificationsRead($type: NotificationType!, $entityType: SocialEntityType, $entityId: String) {\n    markGroupNotificationsRead(type: $type, entityType: $entityType, entityId: $entityId)\n  }\n': typeof types.MarkGroupNotificationsReadDocument;
  '\n  mutation MarkAllNotificationsRead {\n    markAllNotificationsRead\n  }\n': typeof types.MarkAllNotificationsReadDocument;
  '\n  query RequestNotification($notificationUuid: ID!) {\n    requestNotification(notificationUuid: $notificationUuid) {\n      uuid\n      type\n      entityType\n      entityId\n      actorCount\n      actors {\n        id\n        displayName\n        avatarUrl\n      }\n      boardType\n      isRead\n      createdAt\n    }\n  }\n': typeof types.RequestNotificationDocument;
  '\n  mutation RecordOfflineWriteObservations($input: RecordOfflineWriteObservationsInput!) {\n    recordOfflineWriteObservations(input: $input) {\n      receipts {\n        deliveryId\n        revision\n        serverAcceptedAt\n        serverRejectedAt\n      }\n    }\n  }\n': typeof types.RecordOfflineWriteObservationsDocument;
  '\n  query ResolvePartnerSessionHistory($exportId: ID!) {\n    resolvePartnerSessionHistory(exportId: $exportId)\n  }\n': typeof types.ResolvePartnerSessionHistoryDocument;
  '\n  query SearchPlaces($query: String!) {\n    searchPlaces(query: $query) {\n      id\n      name\n      region\n      country\n      countryCode\n      latitude\n      longitude\n    }\n  }\n': typeof types.SearchPlacesDocument;
  '\n  fragment PlaylistFields on Playlist {\n    id\n    uuid\n    boardType\n    layoutId\n    name\n    description\n    isPublic\n    color\n    icon\n    createdAt\n    updatedAt\n    lastAccessedAt\n    climbCount\n    userRole\n    followerCount\n    isFollowedByMe\n    isPinnedByMe\n  }\n': typeof types.PlaylistFieldsFragmentDoc;
  '\n  \n  query GetUserPlaylists($input: GetUserPlaylistsInput!) {\n    userPlaylists(input: $input) {\n      ...PlaylistFields\n    }\n  }\n': typeof types.GetUserPlaylistsDocument;
  '\n  \n  query GetAllUserPlaylists($input: GetAllUserPlaylistsInput!) {\n    allUserPlaylists(input: $input) {\n      playlists {\n        ...PlaylistFields\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetAllUserPlaylistsDocument;
  '\n  \n  query GetMyPinnedPlaylists($input: GetMyPinnedPlaylistsInput!) {\n    myPinnedPlaylists(input: $input) {\n      ...PlaylistFields\n    }\n  }\n': typeof types.GetMyPinnedPlaylistsDocument;
  '\n  mutation PinPlaylist($input: PinPlaylistInput!) {\n    pinPlaylist(input: $input)\n  }\n': typeof types.PinPlaylistDocument;
  '\n  mutation UnpinPlaylist($input: PinPlaylistInput!) {\n    unpinPlaylist(input: $input)\n  }\n': typeof types.UnpinPlaylistDocument;
  '\n  \n  query GetPlaylist($playlistId: ID!) {\n    playlist(playlistId: $playlistId) {\n      ...PlaylistFields\n      creator {\n        userId\n        displayName\n        avatarUrl\n      }\n      saveCount\n      isSavedByMe\n      primaryLayoutId\n      layoutName\n      gradeSummary {\n        gradedClimbCount\n        p10Difficulty\n        p90Difficulty\n      }\n    }\n  }\n': typeof types.GetPlaylistDocument;
  '\n  query GetPlaylistsForClimb($input: GetPlaylistsForClimbInput!) {\n    playlistsForClimb(input: $input)\n  }\n': typeof types.GetPlaylistsForClimbDocument;
  '\n  query GetPlaylistsForClimbs($input: GetPlaylistsForClimbsInput!) {\n    playlistsForClimbs(input: $input) {\n      climbUuid\n      playlistUuids\n    }\n  }\n': typeof types.GetPlaylistsForClimbsDocument;
  '\n  \n  mutation CreatePlaylist($input: CreatePlaylistInput!) {\n    createPlaylist(input: $input) {\n      ...PlaylistFields\n    }\n  }\n': typeof types.CreatePlaylistDocument;
  '\n  \n  mutation UpdatePlaylist($input: UpdatePlaylistInput!) {\n    updatePlaylist(input: $input) {\n      ...PlaylistFields\n    }\n  }\n': typeof types.UpdatePlaylistDocument;
  '\n  mutation DeletePlaylist($playlistId: ID!) {\n    deletePlaylist(playlistId: $playlistId)\n  }\n': typeof types.DeletePlaylistDocument;
  '\n  mutation AddClimbToPlaylist($input: AddClimbToPlaylistInput!) {\n    addClimbToPlaylist(input: $input) {\n      id\n      playlistId\n      climbUuid\n      angle\n      position\n      addedAt\n      wasAlreadyInPlaylist\n    }\n  }\n': typeof types.AddClimbToPlaylistDocument;
  '\n  mutation RemoveClimbFromPlaylist($input: RemoveClimbFromPlaylistInput!) {\n    removeClimbFromPlaylist(input: $input)\n  }\n': typeof types.RemoveClimbFromPlaylistDocument;
  '\n  mutation ReorderPlaylistClimb($input: ReorderPlaylistClimbInput!) {\n    reorderPlaylistClimb(input: $input)\n  }\n': typeof types.ReorderPlaylistClimbDocument;
  '\n  query GetPlaylistClimbs($input: GetPlaylistClimbsInput!) {\n    playlistClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        myDifficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      unfilteredCount\n      hasMore\n    }\n  }\n': typeof types.GetPlaylistClimbsDocument;
  '\n  query GetPlaylistSetters($input: PlaylistSettersInput!) {\n    playlistSetters(input: $input) {\n      username\n      climbCount\n    }\n  }\n': typeof types.GetPlaylistSettersDocument;
  '\n  query DiscoverPlaylists($input: DiscoverPlaylistsInput!) {\n    discoverPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        name\n        description\n        color\n        icon\n        createdAt\n        updatedAt\n        climbCount\n        creatorId\n        creatorName\n        primaryLayoutId\n        isGeneratedRecommendation\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.DiscoverPlaylistsDocument;
  '\n  query GetPlaylistScopeCounts($input: PlaylistScopeCountsInput!) {\n    playlistScopeCounts(input: $input) {\n      boardType\n      layoutId\n      layoutCount\n      boardTypeCount\n      allBoardsCount\n      otherLayouts {\n        layoutId\n        layoutName\n        count\n      }\n    }\n  }\n': typeof types.GetPlaylistScopeCountsDocument;
  '\n  query GetPlaylistCreators($input: GetPlaylistCreatorsInput!) {\n    playlistCreators(input: $input) {\n      userId\n      displayName\n      playlistCount\n    }\n  }\n': typeof types.GetPlaylistCreatorsDocument;
  '\n  mutation UpdatePlaylistLastAccessed($playlistId: ID!) {\n    updatePlaylistLastAccessed(playlistId: $playlistId)\n  }\n': typeof types.UpdatePlaylistLastAccessedDocument;
  '\n  query SearchPlaylists($input: SearchPlaylistsInput!) {\n    searchPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        primaryLayoutId\n        layoutName\n        name\n        description\n        color\n        icon\n        climbCount\n        creatorId\n        creatorName\n        isGeneratedRecommendation\n        createdAt\n        updatedAt\n        generatedKind\n        generatedAngle\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n      creators {\n        userId\n        displayName\n        avatarUrl\n        playlistCount\n      }\n    }\n  }\n': typeof types.SearchPlaylistsDocument;
  '\n  mutation FollowPlaylist($input: FollowPlaylistInput!) {\n    followPlaylist(input: $input)\n  }\n': typeof types.FollowPlaylistDocument;
  '\n  mutation UnfollowPlaylist($input: FollowPlaylistInput!) {\n    unfollowPlaylist(input: $input)\n  }\n': typeof types.UnfollowPlaylistDocument;
  '\n  query GetSmartPlaylist($input: GetSmartPlaylistInput!) {\n    smartPlaylist(input: $input) {\n      meta {\n        type\n        userId\n        userName\n        userAvatar\n        climbCount\n      }\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        myDifficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      unfilteredCount\n      hasMore\n    }\n  }\n': typeof types.GetSmartPlaylistDocument;
  '\n  query GetMySmartPlaylistCounts {\n    mySmartPlaylistCounts {\n      type\n      count\n    }\n  }\n': typeof types.GetMySmartPlaylistCountsDocument;
  '\n  query GetMyDraftClimbCount {\n    myDraftClimbCount\n  }\n': typeof types.GetMyDraftClimbCountDocument;
  '\n  mutation SavePlaylist($input: SavePlaylistInput!) {\n    savePlaylist(input: $input)\n  }\n': typeof types.SavePlaylistDocument;
  '\n  mutation UnsavePlaylist($input: SavePlaylistInput!) {\n    unsavePlaylist(input: $input)\n  }\n': typeof types.UnsavePlaylistDocument;
  '\n  \n  query GetLibraryPlaylists($input: GetAllUserPlaylistsInput!) {\n    allUserPlaylists(input: $input) {\n      playlists {\n        ...PlaylistFields\n        creator {\n          userId\n          displayName\n          avatarUrl\n        }\n        primaryLayoutId\n        layoutName\n      }\n      totalCount\n      hasMore\n      otherBoardsCount\n    }\n  }\n': typeof types.GetLibraryPlaylistsDocument;
  '\n  query GetUserPublicPlaylists($input: UserPublicPlaylistsInput!) {\n    userPublicPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        name\n        description\n        color\n        icon\n        createdAt\n        updatedAt\n        climbCount\n        creatorId\n        creatorName\n        creator {\n          userId\n          displayName\n          avatarUrl\n        }\n        saveCount\n        primaryLayoutId\n        layoutName\n        isGeneratedRecommendation\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetUserPublicPlaylistsDocument;
  '\n  query PrivacySettings {\n    privacySettings {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n': typeof types.PrivacySettingsDocument;
  '\n  mutation UpdatePrivacySettings($input: UpdatePrivacySettingsInput!) {\n    updatePrivacySettings(input: $input) {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n': typeof types.UpdatePrivacySettingsDocument;
  '\n  mutation SetAnonymousOnForeignBoards($enabled: Boolean!) {\n    setAnonymousOnForeignBoards(enabled: $enabled) {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n': typeof types.SetAnonymousOnForeignBoardsDocument;
  '\n  query IncomingFollowRequests {\n    incomingFollowRequests {\n      requesterId\n      recipientId\n      createdAt\n      displayName\n      avatarUrl\n    }\n  }\n': typeof types.IncomingFollowRequestsDocument;
  '\n  query PrivacyRelationship($userId: ID!) {\n    privacyRelationship(userId: $userId) {\n      userId\n      isPrivate\n      isFollowing\n      requestPending\n    }\n  }\n': typeof types.PrivacyRelationshipDocument;
  '\n  mutation RequestFollow($userId: ID!) {\n    requestFollow(userId: $userId) {\n      userId\n      isPrivate\n      isFollowing\n      requestPending\n    }\n  }\n': typeof types.RequestFollowDocument;
  '\n  mutation CancelFollowRequest($userId: ID!) {\n    cancelFollowRequest(userId: $userId)\n  }\n': typeof types.CancelFollowRequestDocument;
  '\n  mutation ApproveFollowRequest($userId: ID!) {\n    approveFollowRequest(userId: $userId)\n  }\n': typeof types.ApproveFollowRequestDocument;
  '\n  mutation DeclineFollowRequest($userId: ID!) {\n    declineFollowRequest(userId: $userId)\n  }\n': typeof types.DeclineFollowRequestDocument;
  '\n  mutation RemoveFollower($userId: ID!) {\n    removeFollower(userId: $userId)\n  }\n': typeof types.RemoveFollowerDocument;
  '\n  mutation SetContentAudience($input: SetContentAudienceInput!) {\n    setContentAudience(input: $input)\n  }\n': typeof types.SetContentAudienceDocument;
  '\n  query ContentAudience($entityType: PrivacyContentType!, $entityId: ID!) {\n    contentAudience(entityType: $entityType, entityId: $entityId) {\n      audience\n      isExplicit\n      canEdit\n    }\n  }\n': typeof types.ContentAudienceDocument;
  '\n  query ResourcePrivacy($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    resourcePrivacy(kind: $kind, resourceId: $resourceId) {\n      kind\n      resourceId\n      ownerId\n      audience\n      locationAudience\n      inheritFollowers\n      listedToFollowers\n      revision\n    }\n  }\n': typeof types.ResourcePrivacyDocument;
  '\n  mutation UpdateResourcePrivacy($input: UpdateResourcePrivacyInput!) {\n    updateResourcePrivacy(input: $input) {\n      kind\n      resourceId\n      ownerId\n      audience\n      locationAudience\n      inheritFollowers\n      listedToFollowers\n      revision\n    }\n  }\n': typeof types.UpdateResourcePrivacyDocument;
  '\n  query ResourceAccessRequests($kind: PrivacyResourceKind!, $resourceId: ID!, $offset: Int, $userIds: [ID!]) {\n    resourceAccessRequests(kind: $kind, resourceId: $resourceId, offset: $offset, userIds: $userIds) {\n      userId\n      status\n      invitedBy\n      displayName\n      avatarUrl\n    }\n  }\n': typeof types.ResourceAccessRequestsDocument;
  '\n  mutation ApproveResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    approveResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n': typeof types.ApproveResourceAccessDocument;
  '\n  mutation RevokeResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    revokeResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n': typeof types.RevokeResourceAccessDocument;
  '\n  mutation RequestResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    requestResourceAccess(kind: $kind, resourceId: $resourceId)\n  }\n': typeof types.RequestResourceAccessDocument;
  '\n  mutation DeclineResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    declineResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n': typeof types.DeclineResourceAccessDocument;
  '\n  mutation CancelResourceAccessRequest($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    cancelResourceAccessRequest(kind: $kind, resourceId: $resourceId)\n  }\n': typeof types.CancelResourceAccessRequestDocument;
  '\n  mutation InviteResourceMember($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    inviteResourceMember(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n': typeof types.InviteResourceMemberDocument;
  '\n  query ProfilePrivacy($userId: ID!) {\n    publicProfile(userId: $userId) {\n      isPrivate\n      canViewActivity\n    }\n  }\n': typeof types.ProfilePrivacyDocument;
  '\n  query BoardShareLink($boardUuid: ID!) {\n    boardShareLink(boardUuid: $boardUuid) {\n      boardUuid\n      token\n      path\n      createdAt\n    }\n  }\n': typeof types.BoardShareLinkDocument;
  '\n  mutation ResetBoardShareLink($boardUuid: ID!) {\n    resetBoardShareLink(boardUuid: $boardUuid) {\n      boardUuid\n      token\n      path\n      createdAt\n    }\n  }\n': typeof types.ResetBoardShareLinkDocument;
  '\n  mutation RedeemBoardShareLink($token: String!) {\n    redeemBoardShareLink(token: $token) {\n      boardUuid\n      slug\n    }\n  }\n': typeof types.RedeemBoardShareLinkDocument;
  '\n  query BoardShareLinkPreview($token: String!) {\n    boardShareLinkPreview(token: $token) {\n      name\n    }\n  }\n': typeof types.BoardShareLinkPreviewDocument;
  '\n  query BoardShareLinkEligibility($token: String!) {\n    boardShareLinkPreview(token: $token) {\n      name\n      boardType\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n': typeof types.BoardShareLinkEligibilityDocument;
  '\n  fragment ProfileBenchmarkSetupFields on ProfileBenchmarkSetup {\n    boardType\n    layoutId\n    angle\n    benchmarkTerm\n    sizeId\n    setIds\n    done\n    total\n    firstSendsInPeriod\n    completedGradesInPeriod\n  }\n\n  fragment ProfileBenchmarkGradeFields on ProfileBenchmarkGrade {\n    difficulty\n    done\n    total\n    completedOn\n  }\n\n  query GetProfileBenchmarks($userId: ID!, $input: ProfileBenchmarksInput!) {\n    profileBenchmarks(userId: $userId, input: $input) {\n      setup {\n        ...ProfileBenchmarkSetupFields\n      }\n      setups {\n        ...ProfileBenchmarkSetupFields\n      }\n      grades {\n        ...ProfileBenchmarkGradeFields\n      }\n      overall {\n        done\n        total\n      }\n      closest {\n        ...ProfileBenchmarkGradeFields\n      }\n      period {\n        month\n        year\n        firstSends\n        examples {\n          boardType\n          layoutId\n          climbUuid\n          climbName\n          angle\n          difficulty\n          status\n          climbedAt\n          date\n          frames\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n        }\n        completedGrades\n      }\n      timeZone\n    }\n  }\n': typeof types.ProfileBenchmarkSetupFieldsFragmentDoc;
  '\n  fragment ProfileGradeRefFields on ProfileGradeRef {\n    difficulty\n    boardType\n  }\n\n  fragment ProfileSummaryTotalsFields on ProfileSummaryTotals {\n    ticks\n    sends\n    flashes\n    sessions\n    climbingDays\n    hardest {\n      ...ProfileGradeRefFields\n    }\n    hasImportedTicks\n  }\n\n  fragment ProfileGradePyramidRowFields on ProfileGradePyramidRow {\n    difficulty\n    boardType\n    sends\n    flashes\n  }\n\n  fragment ProfileTopSendFields on ProfileTopSend {\n    boardType\n    layoutId\n    climbUuid\n    climbName\n    angle\n    isMirror\n    difficulty\n    status\n    climbedAt\n    date\n    frames\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n\n  query GetProfileSummary($userId: ID!, $input: ProfileSummaryInput!) {\n    profileSummary(userId: $userId, input: $input) {\n      scope {\n        period\n        month\n        year\n        requestedPeriod\n        requestedMonth\n        requestedYear\n        fellBackToAllTime\n        boardType\n        layoutId\n        availableMonths\n        availableYears\n        timeZone\n      }\n      hero {\n        key\n        params {\n          sends\n          sessions\n          climbingDays\n          month\n          year\n          hardest {\n            ...ProfileGradeRefFields\n          }\n        }\n      }\n      totals {\n        ...ProfileSummaryTotalsFields\n      }\n      boards {\n        boardType\n        layoutId\n        sends\n        ticks\n      }\n      angles {\n        angle\n        sends\n        ticks\n      }\n      gradePyramid {\n        ...ProfileGradePyramidRowFields\n      }\n      topSends {\n        ...ProfileTopSendFields\n      }\n      monthSeries {\n        month\n        sends\n        flashes\n        ticks\n        hardest {\n          ...ProfileGradeRefFields\n        }\n        climbingDays\n      }\n      weekSeries {\n        weekStart\n        sends\n        ticks\n        sessions\n        climbingDays\n      }\n      consistency {\n        activeWeeks\n        totalWeeks\n      }\n      focusMonth\n      recap {\n        month\n        kind\n        totals {\n          ...ProfileSummaryTotalsFields\n        }\n        grades {\n          ...ProfileGradePyramidRowFields\n        }\n        topSend {\n          ...ProfileTopSendFields\n        }\n        sessions {\n          key\n          date\n          startedAt\n          ticks\n          tiles {\n            difficulty\n            status\n            boardType\n          }\n        }\n      }\n      yearRecap {\n        year\n        status\n        sends\n        recap {\n          year\n          totals {\n            ...ProfileSummaryTotalsFields\n          }\n          months {\n            month\n            sends\n            climbingDays\n          }\n          climbedDates\n          busiestDay {\n            date\n            sends\n          }\n          boards {\n            boardType\n            sends\n          }\n          topBoard {\n            boardType\n            layoutId\n            sends\n            climbingDays\n            angle\n            everySendAtAngle\n            others {\n              boardType\n              layoutId\n              sends\n            }\n          }\n          topSends {\n            ...ProfileTopSendFields\n          }\n          grades {\n            ...ProfileGradePyramidRowFields\n          }\n        }\n      }\n    }\n  }\n': typeof types.ProfileGradeRefFieldsFragmentDoc;
  '\n  mutation CreateProfileRecapShareLink($input: ProfileRecapShareLinkInput!) {\n    createProfileRecapShareLink(input: $input) {\n      url\n      expiresAt\n    }\n  }\n': typeof types.CreateProfileRecapShareLinkDocument;
  '\n  fragment ProfileChartBars on ProfileChartBar {\n    key\n    label\n    segments {\n      key\n      label\n      value\n    }\n  }\n\n  query GetProfileCharts($userId: ID!, $input: ProfileSummaryInput!) {\n    profileSummary(userId: $userId, input: $input) {\n      charts {\n        activityCount\n        layoutNames {\n          key\n          label\n        }\n        weeklyBars {\n          ...ProfileChartBars\n        }\n        overviewBars {\n          ...ProfileChartBars\n        }\n        aggregatedStackedBars {\n          bars {\n            ...ProfileChartBars\n          }\n          legend {\n            key\n            label\n          }\n        }\n        aggregatedFlashRedpointBars {\n          key\n          label\n          values {\n            key\n            label\n            value\n          }\n        }\n        vPointsTimeline {\n          weekLabels\n          series {\n            layoutKey\n            displayName\n            data\n          }\n          totalPoints\n        }\n        activityHeatmap {\n          weeks\n          startDate\n          endDate\n          maxCount\n          days {\n            date\n            count\n          }\n        }\n        hardestSend {\n          label\n          difficulty\n        }\n        hardestFlash {\n          label\n          difficulty\n        }\n        periodComparison {\n          mode\n          current {\n            sends\n            startDate\n            endDate\n          }\n          previous {\n            sends\n            startDate\n            endDate\n          }\n          sendsDelta\n          sendsPercentChange\n        }\n      }\n    }\n  }\n': typeof types.ProfileChartBarsFragmentDoc;
  '\n  query GetClimbProposals($input: GetClimbProposalsInput!) {\n    climbProposals(input: $input) {\n      proposals {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetClimbProposalsDocument;
  '\n  query GetClimbCommunityStatus($climbUuid: String!, $boardType: String!, $angle: Int!) {\n    climbCommunityStatus(climbUuid: $climbUuid, boardType: $boardType, angle: $angle) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      freezeReason\n      openProposalCount\n      outlierAnalysis {\n        isOutlier\n        currentGrade\n        neighborAverage\n        neighborCount\n        gradeDifference\n      }\n      updatedAt\n    }\n  }\n': typeof types.GetClimbCommunityStatusDocument;
  '\n  query GetBulkClimbCommunityStatus($climbUuids: [String!]!, $boardType: String!, $angle: Int!) {\n    bulkClimbCommunityStatus(climbUuids: $climbUuids, boardType: $boardType, angle: $angle) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      freezeReason\n      openProposalCount\n      updatedAt\n    }\n  }\n': typeof types.GetBulkClimbCommunityStatusDocument;
  '\n  query BrowseProposals($input: BrowseProposalsInput!) {\n    browseProposals(input: $input) {\n      proposals {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.BrowseProposalsDocument;
  '\n  query GetClimbClassicStatus($climbUuid: String!, $boardType: String!) {\n    climbClassicStatus(climbUuid: $climbUuid, boardType: $boardType) {\n      climbUuid\n      boardType\n      isClassic\n      updatedAt\n    }\n  }\n': typeof types.GetClimbClassicStatusDocument;
  '\n  mutation CreateProposal($input: CreateProposalInput!) {\n    createProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n': typeof types.CreateProposalDocument;
  '\n  mutation VoteOnProposal($input: VoteOnProposalInput!) {\n    voteOnProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      resolvedAt\n      resolvedBy\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n': typeof types.VoteOnProposalDocument;
  '\n  mutation ResolveProposal($input: ResolveProposalInput!) {\n    resolveProposal(input: $input) {\n      uuid\n      status\n      resolvedAt\n      resolvedBy\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n': typeof types.ResolveProposalDocument;
  '\n  mutation DeleteProposal($input: DeleteProposalInput!) {\n    deleteProposal(input: $input)\n  }\n': typeof types.DeleteProposalDocument;
  '\n  mutation ReportClimb($input: ReportClimbInput!) {\n    reportClimb(input: $input) {\n      status\n      proposal {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n    }\n  }\n': typeof types.ReportClimbDocument;
  '\n  mutation SetterOverrideCommunityStatus($input: SetterOverrideInput!) {\n    setterOverrideCommunityStatus(input: $input) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      updatedAt\n    }\n  }\n': typeof types.SetterOverrideCommunityStatusDocument;
  '\n  mutation FreezeClimb($input: FreezeClimbInput!) {\n    freezeClimb(input: $input)\n  }\n': typeof types.FreezeClimbDocument;
  '\n  query GetCommunityRoles($boardType: String) {\n    communityRoles(boardType: $boardType) {\n      id\n      userId\n      userDisplayName\n      userAvatarUrl\n      role\n      boardType\n      grantedBy\n      grantedByDisplayName\n      createdAt\n    }\n  }\n': typeof types.GetCommunityRolesDocument;
  '\n  query GetMyRoles {\n    myRoles {\n      id\n      userId\n      role\n      boardType\n      createdAt\n    }\n  }\n': typeof types.GetMyRolesDocument;
  '\n  mutation GrantRole($input: GrantRoleInput!) {\n    grantRole(input: $input) {\n      id\n      userId\n      userDisplayName\n      userAvatarUrl\n      role\n      boardType\n      grantedBy\n      grantedByDisplayName\n      createdAt\n    }\n  }\n': typeof types.GrantRoleDocument;
  '\n  mutation RevokeRole($input: RevokeRoleInput!) {\n    revokeRole(input: $input)\n  }\n': typeof types.RevokeRoleDocument;
  '\n  query GetCommunitySettings($scope: String!, $scopeKey: String!) {\n    communitySettings(scope: $scope, scopeKey: $scopeKey) {\n      id\n      scope\n      scopeKey\n      key\n      value\n      setBy\n      createdAt\n      updatedAt\n    }\n  }\n': typeof types.GetCommunitySettingsDocument;
  '\n  mutation SetCommunitySettings($input: SetCommunitySettingInput!) {\n    setCommunitySettings(input: $input) {\n      id\n      scope\n      scopeKey\n      key\n      value\n      setBy\n      createdAt\n      updatedAt\n    }\n  }\n': typeof types.SetCommunitySettingsDocument;
  '\n  mutation ResolveProposalFeed($input: ResolveProposalInput!) {\n    resolveProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      resolvedAt\n      resolvedBy\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n': typeof types.ResolveProposalFeedDocument;
  '\n  query PublicClimbRelatedContent($input: PublicClimbRelatedContentInput!) {\n    publicClimbRelatedContent(input: $input) {\n      similarStatus\n      nearbyStatus\n      nearbyGrade\n      betaStatus\n      betaHasMore\n      hostedVideoStatus\n      hostedVideoCount\n      similarClimbs {\n        uuid\n        name\n        setterUsername\n        angle\n        layoutId\n        frames\n        difficultyName\n        qualityAverage\n        ascensionistCount\n        compatibleSizeIds\n        requiredSetIds\n        characteristics\n        similarity\n        sharedHoldCount\n        candidateHoldCount\n        targetHoldCount\n      }\n      nearbyClimbs {\n        uuid\n        name\n        setterUsername\n        angle\n        layoutId\n        frames\n        difficultyName\n        qualityAverage\n        ascensionistCount\n        compatibleSizeIds\n        requiredSetIds\n        characteristics\n        similarity\n        sharedHoldCount\n        candidateHoldCount\n        targetHoldCount\n      }\n      betaLinks {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n': typeof types.PublicClimbRelatedContentDocument;
  '\n  query GetPublicProfile($userId: ID!) {\n    publicProfile(userId: $userId) {\n      id\n      displayName\n      avatarUrl\n      instagramUrl\n      followerCount\n      followingCount\n      isFollowedByMe\n      contributionStanding {\n        rung\n        lifetimePoints\n      }\n    }\n  }\n': typeof types.GetPublicProfileDocument;
  '\n  query QaPreviews($prNumbers: [Int!]!, $includeBuilding: Boolean) {\n    qaPreviews(prNumbers: $prNumbers, includeBuilding: $includeBuilding) {\n      prNumber\n      branch\n      title\n      url\n      author\n      isDraft\n      headSha\n      headCommittedAt\n      updatedAt\n      risk\n      riskReason\n      testPlan\n      testPlanSteps\n      otaBuild\n      labels {\n        name\n        color\n      }\n      myLatestVerdict {\n        id\n        prNumber\n        branch\n        verdict\n        comment\n        headSha\n        createdAt\n        githubCommentUrl\n      }\n    }\n  }\n': typeof types.QaPreviewsDocument;
  '\n  mutation SubmitQaVerdict($input: SubmitQaVerdictInput!) {\n    submitQaVerdict(input: $input) {\n      id\n      prNumber\n      branch\n      verdict\n      comment\n      headSha\n      createdAt\n      githubCommentUrl\n    }\n  }\n': typeof types.SubmitQaVerdictDocument;
  '\n  query MobileReleaseStatus($input: MobileReleaseStatusInput!) {\n    mobileReleaseStatus(input: $input) {\n      channel\n      branch\n      updateId\n      runtimeVersion\n      isEmbeddedLaunch\n      automaticCanary\n      canaryCheckedAt\n    }\n  }\n': typeof types.MobileReleaseStatusDocument;
  '\n  query ProposalReportReleaseContexts($proposalUuid: ID!) {\n    proposalReportReleaseContexts(proposalUuid: $proposalUuid) {\n      commentUuid\n      releaseContext {\n        channel\n        branch\n        updateId\n        runtimeVersion\n        isEmbeddedLaunch\n        automaticCanary\n        canaryCheckedAt\n      }\n    }\n  }\n': typeof types.ProposalReportReleaseContextsDocument;
  '\n  query SavedClimbDocuments($boardType: String!, $layoutId: Int!, $climbUuid: ID!, $sprayWallUuid: ID) {\n    syncClimbDocuments(\n      boardType: $boardType\n      layoutId: $layoutId\n      climbUuid: $climbUuid\n      sprayWallUuid: $sprayWallUuid\n    ) {\n      viewerId\n      climb\n      stats\n    }\n  }\n': typeof types.SavedClimbDocumentsDocument;
  '\n  query GetSessionWorkouts($sessionId: ID!) {\n    sessionWorkouts(sessionId: $sessionId) {\n      userId\n      displayName\n      avatarUrl\n      offPlan\n      offPlanTickUuids\n      updatedAt\n      stages {\n        id\n        kind\n        isCoolDown\n        targetGrade\n        repsPerSet\n        sets\n        intervalSeconds\n        restSeconds\n        tally {\n          sent\n          attempts\n          skipped\n          climbs\n        }\n        climbs {\n          queueItemUuid\n          climbUuid\n          angle\n          isMirror\n          name\n          grade\n          boardType\n          layoutId\n          frames\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          reps\n          tickUuids\n          skipped\n        }\n      }\n    }\n  }\n': typeof types.GetSessionWorkoutsDocument;
  '\n  query GetSessionWorkoutHeadlines($sessionIds: [ID!]!) {\n    sessionWorkoutHeadlines(sessionIds: $sessionIds) {\n      sessionId\n      userId\n      mainKind\n      mainTargetGrade\n      mainTargetBoardType\n      secondMainKind\n      blockCount\n      extraMainBlocks\n    }\n  }\n': typeof types.GetSessionWorkoutHeadlinesDocument;
  '\n  query GetMySmartPlaylistCountsForBoard($boardUuid: String!, $sizeId: Int, $angle: Int) {\n    mySmartPlaylistCounts(boardUuid: $boardUuid, sizeId: $sizeId, angle: $angle) {\n      type\n      count\n    }\n  }\n': typeof types.GetMySmartPlaylistCountsForBoardDocument;
  '\n  mutation FollowUser($input: FollowInput!) {\n    followUser(input: $input)\n  }\n': typeof types.FollowUserDocument;
  '\n  mutation UnfollowUser($input: FollowInput!) {\n    unfollowUser(input: $input)\n  }\n': typeof types.UnfollowUserDocument;
  '\n  query GetFollowers($input: FollowListInput!) {\n    followers(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetFollowersDocument;
  '\n  query GetFollowing($input: FollowListInput!) {\n    following(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetFollowingDocument;
  '\n  query IsFollowing($userId: ID!) {\n    isFollowing(userId: $userId)\n  }\n': typeof types.IsFollowingDocument;
  '\n  query SearchUsers($input: SearchUsersInput!) {\n    searchUsers(input: $input) {\n      results {\n        user {\n          id\n          displayName\n          avatarUrl\n          followerCount\n          followingCount\n          isFollowedByMe\n        }\n        recentAscentCount\n        matchReason\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.SearchUsersDocument;
  '\n  query GetFollowingAscentsFeed($input: FollowingAscentsFeedInput) {\n    followingAscentsFeed(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        difficulty\n        difficultyName\n        isBenchmark\n        isNoMatch\n        comment\n        climbedAt\n        frames\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetFollowingAscentsFeedDocument;
  '\n  query GetGlobalAscentsFeed($input: FollowingAscentsFeedInput) {\n    globalAscentsFeed(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        difficulty\n        difficultyName\n        isBenchmark\n        isNoMatch\n        comment\n        climbedAt\n        frames\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetGlobalAscentsFeedDocument;
  '\n  query GetFollowingClimbAscents($input: FollowingClimbAscentsInput!) {\n    followingClimbAscents(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n        upvotes\n        downvotes\n        commentCount\n      }\n      hasMore\n      summary {\n        climberCount\n        senderCount\n        byAngle {\n          angle\n          climberCount\n          senderCount\n        }\n      }\n    }\n  }\n': typeof types.GetFollowingClimbAscentsDocument;
  '\n  mutation FollowSetter($input: FollowSetterInput!) {\n    followSetter(input: $input)\n  }\n': typeof types.FollowSetterDocument;
  '\n  mutation UnfollowSetter($input: FollowSetterInput!) {\n    unfollowSetter(input: $input)\n  }\n': typeof types.UnfollowSetterDocument;
  '\n  query GetSetterProfile($input: SetterProfileInput!) {\n    setterProfile(input: $input) {\n      username\n      climbCount\n      boardTypes\n      followerCount\n      isFollowedByMe\n      linkedUserId\n      linkedUserDisplayName\n      linkedUserAvatarUrl\n    }\n  }\n': typeof types.GetSetterProfileDocument;
  '\n  query GetSetterClimbsFull($input: SetterClimbsFullInput!) {\n    setterClimbsFull(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetSetterClimbsFullDocument;
  '\n  query GetUserClimbs($input: UserClimbsInput!) {\n    userClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n        is_draft\n        userId\n        updated_at\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetUserClimbsDocument;
  '\n  query SearchUsersAndSetters($input: SearchUsersInput!) {\n    searchUsersAndSetters(input: $input) {\n      results {\n        user {\n          id\n          displayName\n          avatarUrl\n          followerCount\n          followingCount\n          isFollowedByMe\n        }\n        setter {\n          username\n          climbCount\n          boardTypes\n          isFollowedByMe\n        }\n        recentAscentCount\n        matchReason\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.SearchUsersAndSettersDocument;
  '\n  query GetFollowedAuthors {\n    followedAuthors {\n      setterUsernames\n      users {\n        userId\n        boardAccounts {\n          boardType\n          username\n        }\n      }\n    }\n  }\n': typeof types.GetFollowedAuthorsDocument;
  '\n  fragment SprayDetectionFields on SprayWallDetection {\n    id\n    wallUuid\n    versionId\n    status\n    modelVersion\n    error\n    createdAt\n    queuePosition\n    retryAt\n    finishedAt\n    result {\n      width\n      height\n      candidates {\n        cx\n        cy\n        r\n        confidence\n        outline\n      }\n    }\n  }\n': typeof types.SprayDetectionFieldsFragmentDoc;
  '\n  \n  query SprayDetection($wallUuid: ID!, $versionId: ID!) {\n    sprayWallDetectionForVersion(wallUuid: $wallUuid, versionId: $versionId) {\n      ...SprayDetectionFields\n    }\n  }\n': typeof types.SprayDetectionDocument;
  '\n  \n  mutation RequestSprayDetection($input: RequestSprayWallDetectionInput!) {\n    requestSprayWallDetection(input: $input) {\n      ...SprayDetectionFields\n    }\n  }\n': typeof types.RequestSprayDetectionDocument;
  '\n  \n  mutation RetrySprayDetection($id: ID!) {\n    retrySprayWallDetection(id: $id) {\n      ...SprayDetectionFields\n    }\n  }\n': typeof types.RetrySprayDetectionDocument;
  '\n  query SprayWallImportProgress($wallUuids: [ID!]!) {\n    sprayWallImportProgress(wallUuids: $wallUuids) {\n      wallUuid\n      versionId\n      detectionId\n      stage\n      queuePosition\n      retryAt\n      resetOfWallUuid\n    }\n  }\n': typeof types.SprayWallImportProgressDocument;
  '\n  query GetMyClimbOpinion($boardType: String!, $climbUuid: String!, $angle: Int!) {\n    getMyClimbOpinion(boardType: $boardType, climbUuid: $climbUuid, angle: $angle) {\n      boardType\n      climbUuid\n      angle\n      quality\n      difficulty\n      ratingUpdatedAt\n      difficultyUpdatedAt\n      updatedAt\n    }\n  }\n': typeof types.GetMyClimbOpinionDocument;
  '\n  query GetTicks($input: GetTicksInput!) {\n    ticks(input: $input) {\n      uuid\n      climbUuid\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      currentOpinion {\n        boardType\n        climbUuid\n        angle\n        quality\n        difficulty\n        ratingUpdatedAt\n        difficultyUpdatedAt\n        updatedAt\n      }\n      effectiveQuality\n      difficulty\n      boardseshDifficulty\n      boardseshConfidence\n      isBenchmark\n      comment\n      climbedAt\n      upvotes\n      downvotes\n      commentCount\n    }\n  }\n': typeof types.GetTicksDocument;
  '\n  query GetUserTicks($userId: ID!, $boardType: String!) {\n    userTicks(userId: $userId, boardType: $boardType) {\n      climbUuid\n      angle\n      status\n      attemptCount\n      difficulty\n      effectiveDifficulty\n      climbedAt\n      layoutId\n      boardDisplayName\n    }\n  }\n': typeof types.GetUserTicksDocument;
  '\n  query GetUserTicksPage($userId: ID!, $boardType: String, $first: Int, $after: String) {\n    userTicksPage(userId: $userId, boardType: $boardType, first: $first, after: $after) {\n      items {\n        uuid\n        boardType\n        climbUuid\n        climbedAt\n        status\n        angle\n        isMirror\n        attemptCount\n        quality\n        difficulty\n        comment\n        boardDisplayName\n      }\n      nextCursor\n      requiresSignIn\n    }\n  }\n': typeof types.GetUserTicksPageDocument;
  '\n  query GetUserTickCountsByBoard($userId: ID!) {\n    userTickCountsByBoard(userId: $userId) {\n      boardType\n      count\n    }\n  }\n': typeof types.GetUserTickCountsByBoardDocument;
  '\n  mutation SaveTick($input: SaveTickInput!) {\n    saveTick(input: $input) {\n      uuid\n      climbUuid\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      difficulty\n      comment\n      climbedAt\n    }\n  }\n': typeof types.SaveTickDocument;
  '\n  mutation DeleteTick($uuid: ID!) {\n    deleteTick(uuid: $uuid)\n  }\n': typeof types.DeleteTickDocument;
  '\n  query GetUserAscentsFeed($userId: ID!, $input: AscentFeedInput) {\n    userAscentsFeed(userId: $userId, input: $input) {\n      items {\n        uuid\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        boardId\n        boardDisplayName\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        difficultyName\n        consensusDifficulty\n        consensusDifficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        qualityAverage\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        climbedAt\n        frames\n        hasBetaVideo\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n': typeof types.GetUserAscentsFeedDocument;
  '\n  query GetUserLoggedSetters($userId: ID!, $input: UserLoggedSettersInput) {\n    userLoggedSetters(userId: $userId, input: $input) {\n      setterUsername\n      tickCount\n    }\n  }\n': typeof types.GetUserLoggedSettersDocument;
  '\n  query GetUserAscentCaptionMatches($userId: ID!, $caption: String!) {\n    userAscentCaptionMatches(userId: $userId, caption: $caption) {\n      uuid\n      climbUuid\n      climbName\n      setterUsername\n      boardType\n      boardId\n      boardDisplayName\n      layoutId\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      effectiveQuality\n      difficulty\n      difficultyName\n      consensusDifficulty\n      consensusDifficultyName\n      boardseshDifficulty\n      boardseshConfidence\n      qualityAverage\n      isBenchmark\n      isNoMatch\n      characteristics\n      comment\n      climbedAt\n      frames\n      hasBetaVideo\n    }\n  }\n': typeof types.GetUserAscentCaptionMatchesDocument;
  '\n  query GetUserGroupedAscentsFeed($userId: ID!, $input: AscentFeedInput) {\n    userGroupedAscentsFeed(userId: $userId, input: $input) {\n      nextGroupPage {\n        offset\n        groupItemOffset\n      }\n      groups {\n        key\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        frames\n        difficultyName\n        isBenchmark\n        isNoMatch\n        characteristics\n        date\n        flashCount\n        sendCount\n        attemptCount\n        bestQuality\n        latestComment\n        items {\n          uuid\n          climbUuid\n          climbName\n          setterUsername\n          boardType\n          boardId\n          boardDisplayName\n          layoutId\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          angle\n          isMirror\n          status\n          attemptCount\n          quality\n          effectiveQuality\n          difficulty\n          difficultyName\n          consensusDifficulty\n          consensusDifficultyName\n          boardseshDifficulty\n          boardseshConfidence\n          qualityAverage\n          isBenchmark\n          isNoMatch\n          characteristics\n          comment\n          climbedAt\n          frames\n          hasBetaVideo\n        }\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n': typeof types.GetUserGroupedAscentsFeedDocument;
  '\n  query GetUserProfileStats($userId: ID!) {\n    userProfileStats(userId: $userId) {\n      totalDistinctClimbs\n      layoutStats {\n        layoutKey\n        boardType\n        layoutId\n        distinctClimbCount\n        gradeCounts {\n          grade\n          count\n        }\n      }\n    }\n  }\n': typeof types.GetUserProfileStatsDocument;
  '\n  query GetUserClimbPercentile($userId: ID!) {\n    userClimbPercentile(userId: $userId) {\n      totalDistinctClimbs\n      percentile\n      totalActiveUsers\n    }\n  }\n': typeof types.GetUserClimbPercentileDocument;
  '\n  mutation UpdateTick($uuid: ID!, $input: UpdateTickInput!) {\n    updateTick(uuid: $uuid, input: $input) {\n      uuid\n      boardId\n      boardDisplayName\n      status\n      attemptCount\n      quality\n      difficulty\n      isBenchmark\n      comment\n      climbedAt\n      angle\n      updatedAt\n    }\n  }\n': typeof types.UpdateTickDocument;
  '\n  query TickBoardOptions($tickUuid: ID!, $limit: Int, $offset: Int) {\n    tickBoardOptions(tickUuid: $tickUuid, limit: $limit, offset: $offset) {\n      currentBoard {\n        uuid\n        name\n        boardType\n        layoutId\n        sizeId\n        setIds\n      }\n      boards {\n        uuid\n        name\n        boardType\n        layoutId\n        sizeId\n        setIds\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.TickBoardOptionsDocument;
  '\n  query BlockedUsers {\n    blockedUsers {\n      id\n      displayName\n      avatarUrl\n      blockedAt\n    }\n  }\n': typeof types.BlockedUsersDocument;
  '\n  mutation BlockUser($userId: ID!) {\n    blockUser(userId: $userId)\n  }\n': typeof types.BlockUserDocument;
  '\n  mutation UnblockUser($userId: ID!) {\n    unblockUser(userId: $userId)\n  }\n': typeof types.UnblockUserDocument;
  '\n  fragment UserDataExportStatusFields on UserDataExportStatus {\n    boardType\n    period\n    status\n    refreshAt\n    requestedAt\n    completedAt\n    retryAt\n    error\n    errorCode\n    files {\n      format\n      filename\n      fileSize\n      exportedAt\n      expiresAt\n    }\n  }\n': typeof types.UserDataExportStatusFieldsFragmentDoc;
  '\n  query GetUserDataExport($boardType: String!, $period: String) {\n    userDataExport(boardType: $boardType, period: $period) {\n      ...UserDataExportStatusFields\n    }\n  }\n  \n': typeof types.GetUserDataExportDocument;
  '\n  mutation RequestUserDataExport($boardType: String!) {\n    requestUserDataExport(boardType: $boardType) {\n      ...UserDataExportStatusFields\n    }\n  }\n  \n': typeof types.RequestUserDataExportDocument;
  '\n  query GetUserDataExportDownload($boardType: String!, $period: String!, $format: UserDataExportFormat!) {\n    userDataExportDownload(boardType: $boardType, period: $period, format: $format) {\n      url\n      expiresAt\n      filename\n    }\n  }\n': typeof types.GetUserDataExportDownloadDocument;
  '\n  query GetWeekOnBoard($input: WeekOnBoardInput!) {\n    weekOnBoard(input: $input) {\n      level {\n        boardType\n        layoutId\n        minGrade\n        maxGrade\n        source\n        bestGrade\n      }\n      trending {\n        ...WeekOnBoardListFields\n      }\n      new {\n        ...WeekOnBoardListFields\n      }\n    }\n  }\n  fragment WeekOnBoardListFields on WeekOnBoardList {\n    step\n    grades {\n      minGrade\n      maxGrade\n    }\n    totalCount\n    climbs {\n      reason {\n        climbUuid\n        isNew\n        countKind\n        count\n        usualCount\n        sends\n        firstAscentAt\n        topAngle\n        grade\n        gradeSource\n        tag\n        isSetterFollowed\n        followedClimberCount\n        followedClimbers {\n          id\n          displayName\n          avatarUrl\n        }\n      }\n      climb {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n    }\n  }\n': typeof types.GetWeekOnBoardDocument;
  '\n  query GetWeekOnBoardPlaylist($input: GetSmartPlaylistInput!) {\n    smartPlaylist(input: $input) {\n      meta {\n        type\n        userId\n        userName\n        userAvatar\n        climbCount\n      }\n      step\n      reasons {\n        climbUuid\n        isNew\n        countKind\n        count\n        usualCount\n        sends\n        firstAscentAt\n        topAngle\n        grade\n        gradeSource\n        tag\n        isSetterFollowed\n        followedClimberCount\n        followedClimbers {\n          id\n          displayName\n          avatarUrl\n        }\n      }\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n': typeof types.GetWeekOnBoardPlaylistDocument;
};
const documents: Documents = {
  '\n  query GetAuthenticatedUserId {\n    authenticatedUserId\n  }\n': types.GetAuthenticatedUserIdDocument,
  '\n  query GetDeleteAccountInfo {\n    deleteAccountInfo {\n      publishedClimbCount\n    }\n  }\n':
    types.GetDeleteAccountInfoDocument,
  '\n  mutation DeleteAccount($input: DeleteAccountInput!) {\n    deleteAccount(input: $input)\n  }\n':
    types.DeleteAccountDocument,
  '\n  query GetActivityFeed($input: ActivityFeedInput) {\n    activityFeed(input: $input) {\n      items {\n        id\n        type\n        entityType\n        entityId\n        boardUuid\n        actorId\n        actorDisplayName\n        actorAvatarUrl\n        climbName\n        climbUuid\n        boardType\n        layoutId\n        gradeName\n        status\n        angle\n        frames\n        setterUsername\n        commentBody\n        isMirror\n        isBenchmark\n        isNoMatch\n        difficulty\n        difficultyName\n        quality\n        attemptCount\n        comment\n        commentCount\n        createdAt\n      }\n      cursor\n      hasMore\n    }\n  }\n':
    types.GetActivityFeedDocument,
  '\n  fragment SessionFeedItemFields on SessionFeedItem {\n    sessionId\n    sessionType\n    sessionName\n    ownerUserId\n    participants {\n      userId\n      displayName\n      avatarUrl\n      sends\n      flashes\n      attempts\n    }\n    totalSends\n    totalFlashes\n    totalAttempts\n    tickCount\n    gradeDistribution {\n      grade\n      flash\n      send\n      attempt\n    }\n    boardTypes\n    hardestGrade\n    firstTickAt\n    lastTickAt\n    durationMinutes\n    goal\n    notes\n    upvotes\n    downvotes\n    voteScore\n    commentCount\n    hardestSend {\n      uuid\n      userId\n      climbUuid\n      climbName\n      boardType\n      layoutId\n      renderBoard {\n        layoutId\n        sizeId\n        setIds\n      }\n      angle\n      status\n      attemptCount\n      difficulty\n      difficultyName\n      boardseshDifficulty\n      boardseshConfidence\n      quality\n      isMirror\n      isBenchmark\n      isNoMatch\n      characteristics\n      comment\n      frames\n      setterUsername\n      climbedAt\n    }\n    featuredBeta {\n      tick {\n        uuid\n        userId\n        climbUuid\n        climbName\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        status\n        attemptCount\n        difficulty\n        difficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        quality\n        isMirror\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        frames\n        setterUsername\n        climbedAt\n      }\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n    socialEntityType\n    socialEntityId\n  }\n':
    types.SessionFeedItemFieldsFragmentDoc,
  '\n  query GetSessionGroupedFeed($input: ActivityFeedInput) {\n    sessionGroupedFeed(input: $input) {\n      sessions {\n        ...SessionFeedItemFields\n      }\n      cursor\n      hasMore\n    }\n  }\n  \n':
    types.GetSessionGroupedFeedDocument,
  '\n  fragment CrewClimbFields on ActivityFeedItem {\n    id\n    type\n    entityType\n    entityId\n    actorId\n    actorDisplayName\n    actorAvatarUrl\n    climbUuid\n    climbName\n    boardType\n    layoutId\n    setterUsername\n    frames\n    description\n    framesPace\n    angle\n    difficultyName\n    ascensionistCount\n    qualityAverage\n    isBenchmark\n    isNoMatch\n    createdAt\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n':
    types.CrewClimbFieldsFragmentDoc,
  '\n  query GetCrewFeed($input: CrewFeedInput) {\n    crewFeed(input: $input) {\n      items {\n        __typename\n        ... on CrewSessionItem {\n          id\n          occurredAt\n          session {\n            ...SessionFeedItemFields\n            videos {\n              ...ClimbVideoFields\n              largePosterUrl\n            }\n            videoCount\n          }\n        }\n        ... on CrewClimbItem {\n          id\n          occurredAt\n          climb {\n            ...CrewClimbFields\n          }\n        }\n        ... on CrewClimbGroupItem {\n          id\n          occurredAt\n          totalCount\n          climbs {\n            ...CrewClimbFields\n          }\n        }\n      }\n      cursor\n      hasMore\n    }\n  }\n  \n  \n  \n':
    types.GetCrewFeedDocument,
  '\n  query GetSessionDetailWithArtwork($sessionId: ID!) {\n    sessionDetail(sessionId: $sessionId) {\n      sessionId\n      artworkScope\n      sessionType\n      sessionName\n      ownerUserId\n      participants {\n        userId\n        displayName\n        avatarUrl\n        sends\n        flashes\n        attempts\n      }\n      totalSends\n      totalFlashes\n      totalAttempts\n      tickCount\n      gradeDistribution {\n        grade\n        flash\n        send\n        attempt\n      }\n      boardTypes\n      hardestGrade\n      firstTickAt\n      lastTickAt\n      durationMinutes\n      goal\n      notes\n      upvotes\n      downvotes\n      voteScore\n      commentCount\n      healthKitWorkoutId\n      ticks {\n        uuid\n        userId\n        climbUuid\n        climbName\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        status\n        attemptCount\n        difficulty\n        difficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        quality\n        isMirror\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        frames\n        setterUsername\n        climbedAt\n        upvotes\n        totalAttempts\n        betaLinks {\n          climbUuid\n          link\n          foreignUsername\n          angle\n          thumbnail\n          isListed\n          createdAt\n          tickUuid\n          # boardId is kept for BetaLinksGqlRow type parity and flows through\n          # dedupeBetaLinks — it is not displayed by the session-detail carousel.\n          boardId\n        }\n      }\n    }\n  }\n':
    types.GetSessionDetailWithArtworkDocument,
  '\n  query GetSessionLogNames($sessionId: ID!) {\n    sessionDetail(sessionId: $sessionId) {\n      ticks {\n        uuid\n        boardType\n        climbUuid\n        climbName\n        layoutId\n      }\n    }\n  }\n':
    types.GetSessionLogNamesDocument,
  '\n  mutation SetSessionHealthKitWorkoutId($sessionId: ID!, $workoutId: String!) {\n    setSessionHealthKitWorkoutId(sessionId: $sessionId, workoutId: $workoutId)\n  }\n':
    types.SetSessionHealthKitWorkoutIdDocument,
  '\n  fragment AnalyticsConsentFields on AnalyticsConsent {\n    analytics\n    version\n    source\n    decidedAt\n  }\n':
    types.AnalyticsConsentFieldsFragmentDoc,
  '\n  query GetMyAnalyticsConsent {\n    myAnalyticsConsent {\n      ...AnalyticsConsentFields\n    }\n  }\n  \n':
    types.GetMyAnalyticsConsentDocument,
  '\n  mutation SetAnalyticsConsent($input: SetAnalyticsConsentInput!) {\n    setAnalyticsConsent(input: $input) {\n      ...AnalyticsConsentFields\n    }\n  }\n  \n':
    types.SetAnalyticsConsentDocument,
  '\n  query GetConsentRegion {\n    consentRegion {\n      countryCode\n      promptRequired\n      globalPrivacyControl\n    }\n  }\n':
    types.GetConsentRegionDocument,
  '\n  query AppWorkout($id: ID!) {\n    appWorkout(id: $id) {\n      id\n      clientId\n      status\n      title\n      sourceAppName\n      notes\n      spec\n      expiresAt\n      sessionId\n      sessionPlan\n    }\n  }\n':
    types.AppWorkoutDocument,
  '\n  mutation AttachAppWorkout($workoutId: ID!, $sessionId: ID!) {\n    attachAppWorkout(workoutId: $workoutId, sessionId: $sessionId)\n  }\n':
    types.AttachAppWorkoutDocument,
  '\n  mutation RecordAppWorkoutPlan($workoutId: ID!, $plan: JSON!) {\n    recordAppWorkoutPlan(workoutId: $workoutId, plan: $plan)\n  }\n':
    types.RecordAppWorkoutPlanDocument,
  '\n  mutation LeaveSessionAndFinishGuestWorkout($sessionId: ID!) {\n    leaveSession(finishGuestWorkoutIn: $sessionId)\n  }\n':
    types.LeaveSessionAndFinishGuestWorkoutDocument,
  '\n  mutation ExchangeAppleAdsAttribution($token: String!, $consent: AppleAdsConsentInput!) {\n    exchangeAppleAdsAttribution(token: $token, consent: $consent) {\n      status\n      retryAfterSeconds\n      retryReason\n      attribution {\n        orgId\n        campaignId\n        adGroupId\n        keywordId\n        adId\n        conversionType\n        claimType\n        countryOrRegion\n        supplyPlacement\n      }\n    }\n  }\n':
    types.ExchangeAppleAdsAttributionDocument,
  '\n  mutation ReportBetaLink($input: ReportBetaLinkInput!) {\n    reportBetaLink(input: $input)\n  }\n':
    types.ReportBetaLinkDocument,
  '\n  query BetaLinkReports($limit: Int, $cursor: String) {\n    betaLinkReports(limit: $limit, cursor: $cursor) {\n      items {\n        id\n        boardType\n        climbUuid\n        climbName\n        link\n        thumbnail\n        postedBy\n        addedBy {\n          id\n          displayName\n          avatarUrl\n        }\n        isOnClimb\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n      }\n      nextCursor\n      totalCount\n    }\n  }\n':
    types.BetaLinkReportsDocument,
  '\n  mutation ResolveBetaLinkReports($input: ResolveBetaLinkReportsInput!) {\n    resolveBetaLinkReports(input: $input)\n  }\n':
    types.ResolveBetaLinkReportsDocument,
  '\n  query BetaLinkTakenOffReason($notificationUuid: ID!) {\n    betaLinkTakenOffReason(notificationUuid: $notificationUuid)\n  }\n':
    types.BetaLinkTakenOffReasonDocument,
  '\n  query GetBetaLinks($boardType: String!, $climbUuid: String!) {\n    betaLinks(boardType: $boardType, climbUuid: $climbUuid) {\n      climbUuid\n      link\n      foreignUsername\n      angle\n      thumbnail\n      isListed\n      createdAt\n      tickUuid\n      boardId\n    }\n  }\n':
    types.GetBetaLinksDocument,
  '\n  mutation AttachBetaLink($input: AttachBetaLinkInput!) {\n    attachBetaLink(input: $input)\n  }\n':
    types.AttachBetaLinkDocument,
  '\n  query GetRecentBetaLinks($limit: Int, $boardType: String, $layoutId: Int) {\n    recentBetaLinks(limit: $limit, boardType: $boardType, layoutId: $layoutId) {\n      climbName\n      boardType\n      layoutId\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n':
    types.GetRecentBetaLinksDocument,
  '\n  query GetUserBetaLinks($userId: String!, $limit: Int, $offset: Int) {\n    userBetaLinks(userId: $userId, limit: $limit, offset: $offset) {\n      climbName\n      boardType\n      layoutId\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n':
    types.GetUserBetaLinksDocument,
  '\n  query BetaLinkPreview($link: String!) {\n    betaLinkPreview(link: $link) {\n      link\n      thumbnail\n      username\n      caption\n    }\n  }\n':
    types.BetaLinkPreviewDocument,
  '\n  query InstagramBetaScan($input: InstagramBetaScanInput!) {\n    instagramBetaScan(input: $input) {\n      scanned\n      parsed\n      missing {\n        shortcode\n        link\n        climbUuid\n        climbName\n        boardType\n        angle\n      }\n      alreadyLinked {\n        shortcode\n        link\n        climbUuid\n        climbName\n        boardType\n        angle\n      }\n      ambiguous {\n        shortcode\n        link\n        parsedName\n        boardType\n        angle\n        candidates {\n          climbUuid\n          name\n          layoutId\n          setterUsername\n        }\n      }\n      unmatched {\n        shortcode\n        link\n        parsedName\n        reason\n      }\n    }\n  }\n':
    types.InstagramBetaScanDocument,
  '\n  query BoardseshGrade($boardName: String!, $climbUuid: String!, $angle: Int!) {\n    boardseshGrade(boardName: $boardName, climbUuid: $climbUuid, angle: $angle) {\n      localGrade\n      universalGrade\n      contentGrade\n      gradeLow\n      gradeHigh\n      confidence\n      ascensionistCount\n      modelVersion\n      computedAt\n    }\n  }\n':
    types.BoardseshGradeDocument,
  '\n  query BoardseshGradesForAngles($boardName: String!, $climbUuid: String!) {\n    boardseshGradesForAngles(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      localGrade\n      universalGrade\n      contentGrade\n      gradeLow\n      gradeHigh\n      confidence\n      ascensionistCount\n      modelVersion\n      computedAt\n    }\n  }\n':
    types.BoardseshGradesForAnglesDocument,
  '\n  query MyClimbLater {\n    myClimbLater {\n      boardType\n      climbUuid\n      angle\n      savedAt\n      isSent\n      savedUuids\n    }\n  }\n':
    types.MyClimbLaterDocument,
  '\n  mutation AddClimbLater($input: AddClimbLaterInput!) {\n    addClimbLater(input: $input)\n  }\n':
    types.AddClimbLaterDocument,
  '\n  mutation RemoveClimbLater($input: RemoveClimbLaterInput!) {\n    removeClimbLater(input: $input)\n  }\n':
    types.RemoveClimbLaterDocument,
  '\n  query ClimbLaterClearPreview {\n    climbLaterClearPreview {\n      climbCount\n      sentCount\n      savedBefore\n    }\n  }\n':
    types.ClimbLaterClearPreviewDocument,
  '\n  mutation ClearClimbLaterList($input: ClearClimbLaterListInput!) {\n    clearClimbLaterList(input: $input) {\n      removed {\n        boardType\n        climbUuid\n        savedUuids\n      }\n      confirmAgain\n    }\n  }\n':
    types.ClearClimbLaterListDocument,
  '\n  query GetClimbLogs($input: ClimbLogsInput!) {\n    climbLogs(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n        upvotes\n        userVote\n        commentCount\n        sharedSends\n      }\n      cursor\n      hasMore\n      climberCount\n    }\n  }\n':
    types.GetClimbLogsDocument,
  '\n  query GetClimbLogsWithoutSocial($input: ClimbLogsInput!) {\n    climbLogs(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n      }\n      cursor\n      hasMore\n    }\n  }\n':
    types.GetClimbLogsWithoutSocialDocument,
  '\n  query ClimbStatsForAngles($boardName: String!, $climbUuid: ID!) {\n    climbStatsForAngles(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n':
    types.ClimbStatsForAnglesDocument,
  '\n  subscription ClimbStatsUpdated($boardType: String!, $layoutId: Int!) {\n    climbStatsUpdated(boardType: $boardType, layoutId: $layoutId) {\n      boardType\n      layoutId\n      climbUuid\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n':
    types.ClimbStatsUpdatedDocument,
  '\n  query ClimbStatsForClimbs($boardName: String!, $climbUuids: [ID!]!) {\n    climbStatsForClimbs(boardName: $boardName, climbUuids: $climbUuids) {\n      climbUuid\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n':
    types.ClimbStatsForClimbsDocument,
  '\n  query ClimbStatsHistory($boardName: String!, $climbUuid: ID!) {\n    climbStatsHistory(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      createdAt\n    }\n  }\n':
    types.ClimbStatsHistoryDocument,
  '\n  query ClimbVideoNotificationSettings {\n    climbVideoNotificationSettings {\n      likes\n      comments\n      commentPushes\n    }\n  }\n':
    types.ClimbVideoNotificationSettingsDocument,
  '\n  mutation SetClimbVideoNotificationSettings($input: ClimbVideoNotificationSettingsInput!) {\n    setClimbVideoNotificationSettings(input: $input) {\n      likes\n      comments\n      commentPushes\n    }\n  }\n':
    types.SetClimbVideoNotificationSettingsDocument,
  '\n  mutation ReportClimbVideo($id: ID!, $reason: ClimbVideoReportReason!, $note: String) {\n    reportClimbVideo(id: $id, reason: $reason, note: $note)\n  }\n':
    types.ReportClimbVideoDocument,
  '\n  mutation AppealClimbVideo($id: ID!, $note: String) {\n    appealClimbVideo(id: $id, note: $note)\n  }\n':
    types.AppealClimbVideoDocument,
  '\n  mutation RemoveClimbVideoFromWall($id: ID!) {\n    removeClimbVideoFromWall(id: $id)\n  }\n':
    types.RemoveClimbVideoFromWallDocument,
  '\n  query ClimbVideoReports($limit: Int, $cursor: String) {\n    climbVideoReports(limit: $limit, cursor: $cursor) {\n      items {\n        video {\n          ...ClimbVideoFields\n        }\n        playback {\n          hlsUrl\n          mp4Url\n          posterUrl\n          expiresAt\n        }\n        revision\n        waitingSince\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          hidVideo\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        appealNote\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n  \n':
    types.ClimbVideoReportsDocument,
  '\n  mutation ResolveClimbVideoReports(\n    $id: ID!\n    $decision: ClimbVideoDecision!\n    $revision: Int!\n    $reason: ClimbVideoReportReason\n  ) {\n    resolveClimbVideoReports(id: $id, decision: $decision, revision: $revision, reason: $reason)\n  }\n':
    types.ResolveClimbVideoReportsDocument,
  '\n  query ClimbVideoPostingStops($limit: Int, $offset: Int) {\n    climbVideoPostingStops(limit: $limit, offset: $offset) {\n      climber {\n        id\n        displayName\n        avatarUrl\n      }\n      stoppedAt\n    }\n  }\n':
    types.ClimbVideoPostingStopsDocument,
  '\n  mutation SetClimbVideoPosting($userId: ID!, $allowed: Boolean!) {\n    setClimbVideoPosting(userId: $userId, allowed: $allowed)\n  }\n':
    types.SetClimbVideoPostingDocument,
  '\n  mutation SaveClimbVideoWatches($watches: [ClimbVideoWatchInput!]!, $sentAt: String!) {\n    saveClimbVideoWatches(watches: $watches, sentAt: $sentAt)\n  }\n':
    types.SaveClimbVideoWatchesDocument,
  '\n  query VideoWatchHistory {\n    videoWatchHistory\n    videoWatchDetail\n  }\n': types.VideoWatchHistoryDocument,
  '\n  mutation SetVideoWatchHistory($enabled: Boolean!) {\n    setVideoWatchHistory(enabled: $enabled)\n  }\n':
    types.SetVideoWatchHistoryDocument,
  '\n  mutation ClearClimbVideoWatches {\n    clearClimbVideoWatches\n  }\n': types.ClearClimbVideoWatchesDocument,
  '\n  query ClimbVideoAccess {\n    climbVideoAccess {\n      canPost\n      canWatch\n      commentsOpen\n      postingStopped\n      rulesAccepted\n      rulesVersion\n    }\n  }\n':
    types.ClimbVideoAccessDocument,
  '\n  fragment ClimbVideoFields on ClimbVideo {\n    id\n    boardName\n    climbUuid\n    climbName\n    logUuid\n    layoutId\n    difficulty\n    angle\n    isMirror\n    state\n    failure\n    isMine\n    climber {\n      id\n      displayName\n      avatarUrl\n    }\n    postedAt\n    durationMs\n    width\n    height\n    hasAudio\n    posterUrl\n    removedReason\n    removedUntil\n    appeal\n    board {\n      uuid\n      name\n      gymUuid\n      gymName\n      seenBy\n    }\n    namesLostBoard\n    wallSize {\n      id\n      label\n    }\n    likeCount\n    viewerLiked\n    commentCount\n  }\n':
    types.ClimbVideoFieldsFragmentDoc,
  '\n  query ClimbVideos($boardName: String!, $climbUuid: String!) {\n    climbVideos(boardName: $boardName, climbUuid: $climbUuid) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n':
    types.ClimbVideosDocument,
  '\n  query UserVideos($userId: ID!, $limit: Int, $offset: Int) {\n    userVideos(userId: $userId, limit: $limit, offset: $offset) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n':
    types.UserVideosDocument,
  '\n  query ClimbVideo($id: ID!) {\n    climbVideo(id: $id) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n':
    types.ClimbVideoDocument,
  '\n  query ClimbVideoFeed($boardName: String!, $layoutId: Int!, $angle: Int!, $first: Int, $after: String) {\n    climbVideoFeed(boardName: $boardName, layoutId: $layoutId, angle: $angle, first: $first, after: $after) {\n      items {\n        reason\n        video {\n          ...ClimbVideoFields\n          linksElsewhere\n        }\n      }\n      endCursor\n      hasMore\n      openForHome\n    }\n  }\n  \n':
    types.ClimbVideoFeedDocument,
  '\n  query ClimbVideoCounts($climbs: [ClimbVideoCountInput!]!) {\n    climbVideoCounts(climbs: $climbs) {\n      boardName\n      climbUuid\n      count\n      unwatchedCount\n      newSinceCount\n      newest {\n        id\n        postedAt\n      }\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n':
    types.ClimbVideoCountsDocument,
  '\n  query CrewVideoRings($first: Int) {\n    crewVideoRings(first: $first) {\n      climber {\n        id\n        displayName\n        avatarUrl\n      }\n      latestPostedAt\n      unwatchedCount\n      unwatchedVideoIds\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n':
    types.CrewVideoRingsDocument,
  '\n  query ClimbVideoPlayback($id: ID!) {\n    climbVideoPlayback(id: $id) {\n      hlsUrl\n      mp4Url\n      posterUrl\n      expiresAt\n    }\n  }\n':
    types.ClimbVideoPlaybackDocument,
  '\n  query ClimbVideoPlaybacks($ids: [ID!]!) {\n    climbVideoPlaybacks(ids: $ids) {\n      id\n      playback {\n        hlsUrl\n        mp4Url\n        posterUrl\n        expiresAt\n      }\n    }\n  }\n':
    types.ClimbVideoPlaybacksDocument,
  '\n  mutation PostClimbVideo($input: PostClimbVideoInput!) {\n    postClimbVideo(input: $input) {\n      id\n      state\n      failure\n      partSize\n      urls\n      uploadedParts\n    }\n  }\n':
    types.PostClimbVideoDocument,
  '\n  mutation AcceptClimbVideoRules($version: Int!) {\n    acceptClimbVideoRules(version: $version)\n  }\n':
    types.AcceptClimbVideoRulesDocument,
  '\n  mutation DeleteClimbVideo($id: ID!) {\n    deleteClimbVideo(id: $id)\n  }\n': types.DeleteClimbVideoDocument,
  '\n  mutation RemoveCommentFromClimbVideo($commentUuid: ID!) {\n    removeCommentFromClimbVideo(commentUuid: $commentUuid)\n  }\n':
    types.RemoveCommentFromClimbVideoDocument,
  '\n  query ClimbVideoBoards($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!]) {\n    climbVideoBoards(boardName: $boardName, climbUuid: $climbUuid, alsoBoardUuids: $alsoBoardUuids) {\n      boards {\n        uuid\n        name\n        gymUuid\n        gymName\n        seenBy\n      }\n      loggedOnUuid\n      wallSizes {\n        id\n        label\n      }\n    }\n  }\n':
    types.ClimbVideoBoardsDocument,
  '\n  query ClimbVideoBoardsForLog($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!], $tickUuid: ID) {\n    climbVideoBoards(\n      boardName: $boardName\n      climbUuid: $climbUuid\n      alsoBoardUuids: $alsoBoardUuids\n      tickUuid: $tickUuid\n    ) {\n      boards {\n        uuid\n        name\n        gymUuid\n        gymName\n        seenBy\n      }\n      loggedOnUuid\n      wallSizes {\n        id\n        label\n      }\n    }\n  }\n':
    types.ClimbVideoBoardsForLogDocument,
  '\n  mutation SetClimbVideoBoard($id: ID!, $boardUuid: ID) {\n    setClimbVideoBoard(id: $id, boardUuid: $boardUuid) {\n      ...ClimbVideoFields\n    }\n  }\n  \n':
    types.SetClimbVideoBoardDocument,
  '\n  mutation SetClimbVideoWallSize($id: ID!, $wallSizeId: Int!) {\n    setClimbVideoBoard(id: $id, wallSizeId: $wallSizeId) {\n      ...ClimbVideoFields\n    }\n  }\n  \n':
    types.SetClimbVideoWallSizeDocument,
  '\n  mutation SetClimbVideoLog($id: ID!, $tickUuid: ID!) {\n    setClimbVideoLog(id: $id, tickUuid: $tickUuid) {\n      ...ClimbVideoFields\n    }\n  }\n  \n':
    types.SetClimbVideoLogDocument,
  '\n  query LogVideoCounts($tickUuids: [ID!]!) {\n    logExtras(tickUuids: $tickUuids) {\n      tickUuid\n      videoCount\n    }\n  }\n':
    types.LogVideoCountsDocument,
  '\n  mutation DeleteTickWithVideos($uuid: ID!) {\n    deleteTick(uuid: $uuid, withVideos: true)\n  }\n':
    types.DeleteTickWithVideosDocument,
  '\n  mutation ReportClimber($userId: ID!, $reason: ClimberReportReason!, $note: String) {\n    reportClimber(userId: $userId, reason: $reason, note: $note)\n  }\n':
    types.ReportClimberDocument,
  '\n  query ClimberReports($limit: Int, $cursor: String) {\n    climberReports(limit: $limit, cursor: $cursor) {\n      items {\n        climber {\n          id\n          displayName\n          avatarUrl\n        }\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          nameThen\n          pictureChanged\n          createdAt\n          outcome\n          adminNote\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n':
    types.ClimberReportsDocument,
  '\n  mutation ResolveClimberReports($climberId: ID!, $decision: ClimberReportDecision!, $upTo: ID!, $note: String) {\n    resolveClimberReports(climberId: $climberId, decision: $decision, upTo: $upTo, note: $note)\n  }\n':
    types.ResolveClimberReportsDocument,
  '\n  mutation ReportComment($commentUuid: ID!, $reason: CommentReportReason!, $note: String) {\n    reportComment(commentUuid: $commentUuid, reason: $reason, note: $note)\n  }\n':
    types.ReportCommentDocument,
  '\n  query CommentReports($limit: Int, $cursor: String) {\n    commentReports(limit: $limit, cursor: $cursor) {\n      items {\n        commentUuid\n        entityType\n        entityId\n        author {\n          id\n          displayName\n          avatarUrl\n        }\n        body\n        repliesTo\n        commentedAt\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          bodyThen\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n':
    types.CommentReportsDocument,
  '\n  mutation ResolveCommentReports($commentUuid: ID!, $decision: CommentReportDecision!, $upTo: ID!) {\n    resolveCommentReports(commentUuid: $commentUuid, decision: $decision, upTo: $upTo)\n  }\n':
    types.ResolveCommentReportsDocument,
  '\n  query GetGlobalCommentFeed($input: GlobalCommentFeedInput) {\n    globalCommentFeed(input: $input) {\n      comments {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        entityType\n        entityId\n        parentCommentUuid\n        body\n        isDeleted\n        replyCount\n        upvotes\n        downvotes\n        voteScore\n        userVote\n        createdAt\n        updatedAt\n      }\n      totalCount\n      hasMore\n      cursor\n    }\n  }\n':
    types.GetGlobalCommentFeedDocument,
  '\n  query GetComments($input: CommentsInput!) {\n    comments(input: $input) {\n      comments {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        entityType\n        entityId\n        parentCommentUuid\n        body\n        isDeleted\n        replyCount\n        upvotes\n        downvotes\n        voteScore\n        userVote\n        createdAt\n        updatedAt\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetCommentsDocument,
  '\n  query GetVoteSummary($entityType: SocialEntityType!, $entityId: String!) {\n    voteSummary(entityType: $entityType, entityId: $entityId) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n':
    types.GetVoteSummaryDocument,
  '\n  query GetBulkVoteSummaries($input: BulkVoteSummaryInput!) {\n    bulkVoteSummaries(input: $input) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n':
    types.GetBulkVoteSummariesDocument,
  '\n  mutation AddComment($input: AddCommentInput!) {\n    addComment(input: $input) {\n      uuid\n      userId\n      userDisplayName\n      userAvatarUrl\n      entityType\n      entityId\n      parentCommentUuid\n      body\n      isDeleted\n      replyCount\n      upvotes\n      downvotes\n      voteScore\n      userVote\n      createdAt\n      updatedAt\n    }\n  }\n':
    types.AddCommentDocument,
  '\n  mutation UpdateComment($input: UpdateCommentInput!) {\n    updateComment(input: $input) {\n      uuid\n      userId\n      userDisplayName\n      userAvatarUrl\n      entityType\n      entityId\n      parentCommentUuid\n      body\n      isDeleted\n      replyCount\n      upvotes\n      downvotes\n      voteScore\n      userVote\n      createdAt\n      updatedAt\n    }\n  }\n':
    types.UpdateCommentDocument,
  '\n  mutation DeleteComment($commentUuid: ID!) {\n    deleteComment(commentUuid: $commentUuid)\n  }\n':
    types.DeleteCommentDocument,
  '\n  mutation Vote($input: VoteInput!) {\n    vote(input: $input) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n':
    types.VoteDocument,
  '\n  query GetBoardUpcomingComp($boardUuid: ID!) {\n    boardUpcomingComp(boardUuid: $boardUuid) {\n      uuid\n      gymUuid\n      boardUuid\n      name\n      startsAt\n      status\n      registrationUrl\n      categoryCount\n    }\n  }\n':
    types.GetBoardUpcomingCompDocument,
  '\n  query GetPublicComp($compUuid: ID!) {\n    comp(compUuid: $compUuid) {\n      uuid\n      gymUuid\n      boardUuid\n      boardName\n      name\n      description\n      registrationUrl\n      startsAt\n      status\n      categories {\n        uuid\n        name\n        angle\n        lives\n        format\n        status\n        position\n        plannedStartAt\n        divisions {\n          uuid\n          name\n          startRungPosition\n          position\n        }\n        revealedRungs {\n          uuid\n          position\n          climbUuid\n          mirrored\n          gradeLabel\n          state\n          climbName\n          frames\n        }\n        entrants {\n          uuid\n          divisionUuid\n          screenName\n          runningOrder\n          status\n        }\n      }\n    }\n  }\n':
    types.GetPublicCompDocument,
  '\n  query GetMyConnectedApps {\n    myConnectedApps {\n      apps {\n        connectionId\n        name\n        publisherName\n        scopes\n        connectedAt\n        lastUsedAt\n        suspended\n      }\n      partnerAppsEnabled\n    }\n  }\n':
    types.GetMyConnectedAppsDocument,
  '\n  query GetPartnerAppsEnabled {\n    partnerAppsEnabled\n  }\n': types.GetPartnerAppsEnabledDocument,
  '\n  mutation DisconnectApp($connectionId: ID!) {\n    disconnectApp(connectionId: $connectionId)\n  }\n':
    types.DisconnectAppDocument,
  '\n  query GetMyContributionStanding {\n    myContributionStanding {\n      lifetimePoints\n      climbingPoints\n      settingPoints\n      helpPoints\n      communityPoints\n      pointsThisMonth\n      rung\n      rungFloor\n      nextRungAt\n      shownOnProfile\n    }\n  }\n':
    types.GetMyContributionStandingDocument,
  '\n  query GetMyContributionHistory($first: Int, $after: String) {\n    myContributionHistory(first: $first, after: $after) {\n      groups {\n        period\n        periodKind\n        kind\n        climb {\n          uuid\n          boardType\n          name\n          frames\n          layoutId\n        }\n        unreadableClimb\n        boardType\n        angle\n        count\n        points\n        revoked\n        revokeReason\n      }\n      cursor\n      hasMore\n    }\n  }\n':
    types.GetMyContributionHistoryDocument,
  '\n  mutation CreateSession($input: CreateSessionInput!) {\n    createSession(input: $input) {\n      id\n      name\n      boardPath\n      goal\n      isPublic\n      isPermanent\n      color\n      startedAt\n    }\n  }\n':
    types.CreateSessionDocument,
  '\n  mutation AddFavorite($input: AddFavoriteInput!) {\n    addFavorite(input: $input)\n  }\n':
    types.AddFavoriteDocument,
  '\n  mutation RemoveFavorite($input: RemoveFavoriteInput!) {\n    removeFavorite(input: $input)\n  }\n':
    types.RemoveFavoriteDocument,
  '\n  query UserFavoritesCounts {\n    userFavoritesCounts {\n      boardName\n      count\n    }\n  }\n':
    types.UserFavoritesCountsDocument,
  '\n  query UserActiveBoards {\n    userActiveBoards\n  }\n': types.UserActiveBoardsDocument,
  '\n  query GetUserFavoriteClimbs($input: GetUserFavoriteClimbsInput!) {\n    userFavoriteClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetUserFavoriteClimbsDocument,
  '\n  mutation SubmitAppFeedback($input: SubmitAppFeedbackInput!) {\n    submitAppFeedback(input: $input)\n  }\n':
    types.SubmitAppFeedbackDocument,
  '\n  query AdminAppFeedback($input: AdminAppFeedbackInput) {\n    adminAppFeedback(input: $input) {\n      reports {\n        id\n        source\n        rating\n        comment\n        platform\n        appVersion\n        boardName\n        angle\n        contactConsent\n        createdAt\n        lastMessageAt\n        lastMessagePreview\n        needsReply\n        status\n        resolvedAt\n        resolvedBy\n        githubIssueNumber\n        githubIssueUrl\n        releaseContext {\n          channel\n          branch\n          updateId\n          runtimeVersion\n          isEmbeddedLaunch\n          automaticCanary\n          canaryCheckedAt\n        }\n        reporter {\n          userId\n          email\n          name\n        }\n        context {\n          climbUuid\n          climbName\n          difficulty\n          sessionId\n          sessionName\n          url\n          userAgent\n          diagnostics {\n            schemaVersion\n            reportId\n            launchId\n            previousLaunchId\n            nativeStartupId\n            lastUserOperationId\n            posthogDistinctId\n            posthogSessionId\n            easClientId\n            otaUpdateId\n            otaBranch\n            otaRuntimeVersion\n            previousLaunchCrashed\n            otaIsEmbedded\n          }\n        }\n        screenshotUrls\n      }\n      totalCount\n      hasMore\n      statusCounts {\n        new\n        inProgress\n        resolved\n        wontFix\n      }\n    }\n  }\n':
    types.AdminAppFeedbackDocument,
  '\n  mutation UpdateAppFeedbackStatus($input: UpdateAppFeedbackStatusInput!) {\n    updateAppFeedbackStatus(input: $input) {\n      id\n      source\n      rating\n      comment\n      platform\n      appVersion\n      boardName\n      angle\n      contactConsent\n      createdAt\n      lastMessageAt\n      lastMessagePreview\n      needsReply\n      status\n      resolvedAt\n      resolvedBy\n      githubIssueNumber\n      githubIssueUrl\n      releaseContext {\n        channel\n        branch\n        updateId\n        runtimeVersion\n        isEmbeddedLaunch\n        automaticCanary\n        canaryCheckedAt\n      }\n      reporter {\n        userId\n        email\n        name\n      }\n      context {\n        climbUuid\n        climbName\n        difficulty\n        sessionId\n        sessionName\n        url\n        userAgent\n        diagnostics {\n          schemaVersion\n          reportId\n          launchId\n          previousLaunchId\n          nativeStartupId\n          lastUserOperationId\n          posthogDistinctId\n          posthogSessionId\n          easClientId\n          otaUpdateId\n          otaBranch\n          otaRuntimeVersion\n          previousLaunchCrashed\n          otaIsEmbedded\n        }\n      }\n    }\n  }\n':
    types.UpdateAppFeedbackStatusDocument,
  '\n  query MyAppBugReports($input: AppBugReportsInput) {\n    myAppBugReports(input: $input) {\n      reports {\n        id\n        comment\n        createdAt\n        status\n        screenshotUrls\n        githubIssueNumber\n        githubIssueUrl\n        canReply\n        lastMessageAt\n        lastMessagePreview\n      }\n      hasMore\n      endCursor\n    }\n  }\n':
    types.MyAppBugReportsDocument,
  '\n  query AppBugReport($id: ID!) {\n    appBugReport(id: $id) {\n      id\n      comment\n      createdAt\n      status\n      screenshotUrls\n      githubIssueNumber\n      githubIssueUrl\n      canReply\n      lastMessageAt\n      lastMessagePreview\n    }\n  }\n':
    types.AppBugReportDocument,
  '\n  query AppBugReportMessages($input: AppBugReportMessagesInput!) {\n    appBugReportMessages(input: $input) {\n      messages {\n        id\n        reportId\n        body\n        authorRole\n        deliveryStatus\n        createdAt\n      }\n      hasMore\n      endCursor\n    }\n  }\n':
    types.AppBugReportMessagesDocument,
  '\n  mutation SendAppBugReportMessage($input: SendAppBugReportMessageInput!) {\n    sendAppBugReportMessage(input: $input) {\n      id\n      reportId\n      body\n      authorRole\n      deliveryStatus\n      createdAt\n    }\n  }\n':
    types.SendAppBugReportMessageDocument,
  '\n  mutation RetryAppBugReportMessage($id: ID!) {\n    retryAppBugReportMessage(id: $id) {\n      id\n      reportId\n      body\n      authorRole\n      deliveryStatus\n      createdAt\n    }\n  }\n':
    types.RetryAppBugReportMessageDocument,
  '\n  subscription AppBugReportChanged {\n    appBugReportChanged {\n      reportId\n    }\n  }\n':
    types.AppBugReportChangedDocument,
  '\n  query GymBoardSetups($gymUuid: ID!) {\n    gymBoards(gymUuid: $gymUuid) {\n      uuid\n      setupSource\n    }\n  }\n':
    types.GymBoardSetupsDocument,
  '\n  query SearchGymsDirectoryCounts {\n    all: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1 }) {\n      totalCount\n    }\n    kilter: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["kilter"] }) {\n      totalCount\n    }\n    moonboard: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["moonboard"] }) {\n      totalCount\n    }\n    tension: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["tension"] }) {\n      totalCount\n    }\n  }\n':
    types.SearchGymsDirectoryCountsDocument,
  '\n  query SearchGymsDirectory($input: SearchGymsInput!) {\n    searchGyms(input: $input) {\n      gyms {\n        uuid\n        slug\n        name\n        address\n        latitude\n        longitude\n        isClaimed\n        listingState\n        logoUrl\n        boardCount\n        boardSummaries {\n          boardType\n          angle\n        }\n      }\n      totalCount\n    }\n  }\n':
    types.SearchGymsDirectoryDocument,
  '\n  query SearchGymsFinder($input: SearchGymsInput!) {\n    searchGyms(input: $input) {\n      gyms {\n        uuid\n        slug\n        name\n        address\n        latitude\n        longitude\n        listingState\n        boardSummaries {\n          boardType\n          angle\n        }\n      }\n      totalCount\n    }\n  }\n':
    types.SearchGymsFinderDocument,
  '\n  query GymOwnershipLookup($input: GymOwnershipLookupInput!) {\n    gymOwnershipLookup(input: $input) {\n      gym {\n        gymUuid\n        slug\n        name\n        currentOwnerId\n        currentOwnerLabel\n        currentOwnerIsSystem\n        syncFrozenAt\n        isDeleted\n        isMerged\n      }\n      newOwner {\n        userId\n        label\n        email\n      }\n    }\n  }\n':
    types.GymOwnershipLookupDocument,
  '\n  mutation ReassignGymOwner($input: ReassignGymOwnerInput!) {\n    reassignGymOwner(input: $input) {\n      gymUuid\n      gymName\n      previousOwnerId\n      newOwnerId\n      syncFrozenAt\n    }\n  }\n':
    types.ReassignGymOwnerDocument,
  '\n  query GetGymToday($gymUuid: ID!) {\n    gymToday(gymUuid: $gymUuid) {\n      climberCount\n      sendCount\n      windowHours\n      climbers {\n        id\n        displayName\n        avatarUrl\n      }\n    }\n  }\n':
    types.GetGymTodayDocument,
  '\n  query HoldHeatmap($input: ClimbSearchInput!) {\n    holdHeatmap(input: $input) {\n      holdId\n      totalUses\n      startingUses\n      handUses\n      footUses\n      finishUses\n      totalAscents\n      averageDifficulty\n    }\n  }\n':
    types.HoldHeatmapDocument,
  '\n  mutation CreateInstagramArtwork($input: InstagramArtworkInput!) {\n    createInstagramArtwork(input: $input)\n  }\n':
    types.CreateInstagramArtworkDocument,
  '\n  fragment LiveSessionFields on LiveSession {\n    sessionId\n    name\n    goal\n    color\n    startedAt\n    lastActivity\n    host {\n      userId\n      displayName\n      avatarUrl\n    }\n    participants {\n      userId\n      displayName\n      avatarUrl\n    }\n    participantCount\n    followedParticipantIds\n    viewerIsMember\n    isPublic\n    board {\n      uuid\n      name\n      slug\n      boardType\n      gymName\n    }\n    boardType\n    angle\n    sendCount\n    flashCount\n    hardestSendGrade\n    currentClimb {\n      name\n      grade\n    }\n    reasons\n  }\n':
    types.LiveSessionFieldsFragmentDoc,
  '\n  query FollowedLiveSessions($boardUuid: ID, $limit: Int) {\n    followedLiveSessions(boardUuid: $boardUuid, limit: $limit) {\n      ...LiveSessionFields\n    }\n  }\n  \n':
    types.FollowedLiveSessionsDocument,
  '\n  query BoardLiveSessions($boardId: Int!, $boardUuid: ID) {\n    boardLiveSessions(boardId: $boardId, boardUuid: $boardUuid) {\n      ...LiveSessionFields\n    }\n  }\n  \n':
    types.BoardLiveSessionsDocument,
  '\n  query FrozenLocationSyncEntities($input: FrozenLocationSyncEntitiesInput!) {\n    frozenLocationSyncEntities(input: $input) {\n      entities {\n        entityType\n        entityUuid\n        slug\n        name\n        boardType\n        isSystemOwned\n        ownerProtected\n        isDeleted\n        deletedAt\n        syncFrozenAt\n        sourceKeys\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.FrozenLocationSyncEntitiesDocument,
  '\n  mutation ClearLocationSyncFreeze($input: ClearLocationSyncFreezeInput!) {\n    clearLocationSyncFreeze(input: $input) {\n      status\n      entityType\n      entityUuid\n      previousSyncFrozenAt\n    }\n  }\n':
    types.ClearLocationSyncFreezeDocument,
  '\n  query LogExtras($tickUuids: [ID!]!) {\n    logExtras(tickUuids: $tickUuids) {\n      tickUuid\n      likeCount\n      viewerLiked\n      commentCount\n      videoCount\n      audience\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n':
    types.LogExtrasDocument,
  '\n  query OwnClimbVideo($id: ID!) {\n    climbVideoAccess {\n      canWatch\n    }\n    profile {\n      id\n    }\n    climbVideo(id: $id) {\n      ...ClimbVideoFields\n    }\n  }\n  \n':
    types.OwnClimbVideoDocument,
  '\n  query GetLogbookImportOffer($activeBoardType: String) {\n    logbookImportOffer(activeBoardType: $activeBoardType) {\n      audience\n      boardType\n      tickCount\n      sendCount\n      firstClimbedAt\n    }\n  }\n':
    types.GetLogbookImportOfferDocument,
  '\n  query GetLogbookImportOfferBeforeFirstBoard {\n    logbookImportOfferBeforeFirstBoard\n  }\n':
    types.GetLogbookImportOfferBeforeFirstBoardDocument,
  '\n  mutation RecordLogbookImportOffer($event: LogbookImportOfferEvent!) {\n    recordLogbookImportOffer(event: $event)\n  }\n':
    types.RecordLogbookImportOfferDocument,
  '\n  query GetLogbookImports {\n    logbookImports {\n      boardType\n      state\n      ticksAdded\n      startedAt\n      finishedAt\n      arrivalSeenAt\n    }\n  }\n':
    types.GetLogbookImportsDocument,
  '\n  query GetLogbookArrival($boardType: String!) {\n    logbookArrival(boardType: $boardType) {\n      boardType\n      tickCount\n      sendCount\n      flashCount\n      firstClimbedAt\n      hardestSend {\n        ...ArrivalClimbFields\n      }\n      goToClimb {\n        ...ArrivalClimbFields\n      }\n      goToSendCount\n      gradeCounts {\n        difficulty\n        count\n      }\n      seenAt\n    }\n  }\n\n  fragment ArrivalClimbFields on ArrivalClimb {\n    climbUuid\n    name\n    angle\n    isMirror\n    difficulty\n    frames\n    layoutId\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n    climbedAt\n  }\n':
    types.GetLogbookArrivalDocument,
  '\n  mutation MarkLogbookArrivalSeen($boardType: String!) {\n    markLogbookArrivalSeen(boardType: $boardType)\n  }\n':
    types.MarkLogbookArrivalSeenDocument,
  '\n  query GetUserAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {\n    userAscentsFeed(userId: $userId, input: $input) {\n      items {\n        uuid\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        boardId\n        boardDisplayName\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        difficultyName\n        consensusDifficulty\n        consensusDifficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        qualityAverage\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        climbedAt\n        frames\n        hasBetaVideo\n        sessionId\n        importedFrom\n      }\n      sessions {\n        sessionId\n        origin\n        isLive\n        viewerCanEdit\n        viewerCanShareArtwork\n        name\n        firstTickAt\n        lastTickAt\n        durationMinutes\n        boardTypes\n        wallLabels\n        participantCount\n        climbCount\n        tickCount\n        totalSends\n        totalFlashes\n        hardestGrade\n        hardestDifficulty\n        upvotes\n        commentCount\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n':
    types.GetUserAscentsFeedWithSessionsDocument,
  '\n  query GetUserGroupedAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {\n    userGroupedAscentsFeed(userId: $userId, input: $input) {\n      nextGroupPage {\n        offset\n        groupItemOffset\n      }\n      groups {\n        key\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        frames\n        difficultyName\n        isBenchmark\n        isNoMatch\n        characteristics\n        date\n        flashCount\n        sendCount\n        attemptCount\n        bestQuality\n        latestComment\n        items {\n          uuid\n          climbUuid\n          climbName\n          setterUsername\n          boardType\n          boardId\n          boardDisplayName\n          layoutId\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          angle\n          isMirror\n          status\n          attemptCount\n          quality\n          effectiveQuality\n          difficulty\n          difficultyName\n          consensusDifficulty\n          consensusDifficultyName\n          boardseshDifficulty\n          boardseshConfidence\n          qualityAverage\n          isBenchmark\n          isNoMatch\n          characteristics\n          comment\n          climbedAt\n          frames\n          hasBetaVideo\n          sessionId\n          importedFrom\n        }\n      }\n      sessions {\n        sessionId\n        origin\n        isLive\n        viewerCanEdit\n        viewerCanShareArtwork\n        name\n        firstTickAt\n        lastTickAt\n        durationMinutes\n        boardTypes\n        wallLabels\n        participantCount\n        climbCount\n        tickCount\n        totalSends\n        totalFlashes\n        hardestGrade\n        hardestDifficulty\n        upvotes\n        commentCount\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n':
    types.GetUserGroupedAscentsFeedWithSessionsDocument,
  '\n  query GetNewBenchmarksForMe($boardUuid: ID, $perBoard: Int) {\n    newBenchmarksForMe(boardUuid: $boardUuid, perBoard: $perBoard) {\n      fitKey\n      boards {\n        uuid\n        name\n        slug\n        boardType\n        layoutId\n        sizeId\n        setIds\n        angle\n        isAngleAdjustable\n      }\n      benchmarkTerm\n      totalNew\n      inGradeCount\n      newestMarkedAt\n      climbs {\n        angle\n        markedAt\n        inGradeRange\n        climb {\n          uuid\n          layoutId\n          boardType\n          setter_username\n          name\n          description\n          frames\n          framesCount\n          framesPace\n          controllerRouteUuid\n          angle\n          ascensionist_count\n          difficulty\n          quality_average\n          stars\n          difficulty_error\n          benchmark_difficulty\n          boardseshDifficulty\n          boardseshConfidence\n          compatibleSizeIds\n          characteristics\n          is_no_match\n        }\n      }\n    }\n  }\n':
    types.GetNewBenchmarksForMeDocument,
  '\n  query GetNewClimbFeed($input: NewClimbFeedInput!) {\n    newClimbFeed(input: $input) {\n      items {\n        uuid\n        name\n        boardType\n        layoutId\n        setterDisplayName\n        setterAvatarUrl\n        angle\n        frames\n        difficultyName\n        isNoMatch\n        createdAt\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetNewClimbFeedDocument,
  '\n  query GetMyNewClimbSubscriptions {\n    myNewClimbSubscriptions {\n      id\n      boardType\n      layoutId\n      createdAt\n    }\n  }\n':
    types.GetMyNewClimbSubscriptionsDocument,
  '\n  mutation SubscribeNewClimbs($input: NewClimbSubscriptionInput!) {\n    subscribeNewClimbs(input: $input)\n  }\n':
    types.SubscribeNewClimbsDocument,
  '\n  mutation UnsubscribeNewClimbs($input: NewClimbSubscriptionInput!) {\n    unsubscribeNewClimbs(input: $input)\n  }\n':
    types.UnsubscribeNewClimbsDocument,
  '\n  subscription OnNewClimbCreated($boardType: String!, $layoutId: Int!) {\n    newClimbCreated(boardType: $boardType, layoutId: $layoutId) {\n      climb {\n        uuid\n        name\n        boardType\n        layoutId\n        setterDisplayName\n        setterAvatarUrl\n        angle\n        frames\n        difficultyName\n        isNoMatch\n        createdAt\n      }\n    }\n  }\n':
    types.OnNewClimbCreatedDocument,
  '\n  query CheckMoonBoardClimbDuplicates($input: CheckMoonBoardClimbDuplicatesInput!) {\n    checkMoonBoardClimbDuplicates(input: $input) {\n      clientKey\n      exists\n      existingClimbUuid\n      existingClimbName\n    }\n  }\n':
    types.CheckMoonBoardClimbDuplicatesDocument,
  '\n  query SimilarClimbs($input: SimilarClimbsInput!) {\n    similarClimbs(input: $input) {\n      uuid\n      name\n      setterUsername\n      angle\n      layoutId\n      frames\n      difficultyName\n      qualityAverage\n      ascensionistCount\n      compatibleSizeIds\n      characteristics\n      similarity\n      sharedHoldCount\n      candidateHoldCount\n      targetHoldCount\n    }\n  }\n':
    types.SimilarClimbsDocument,
  '\n  mutation SaveClimb($input: SaveClimbInput!) {\n    saveClimb(input: $input) {\n      uuid\n      replayed\n      controllerRouteUuid\n      synced\n      createdAt\n      publishedAt\n    }\n  }\n':
    types.SaveClimbDocument,
  '\n  mutation SaveMoonBoardClimb($input: SaveMoonBoardClimbInput!) {\n    saveMoonBoardClimb(input: $input) {\n      uuid\n      synced\n      createdAt\n      publishedAt\n    }\n  }\n':
    types.SaveMoonBoardClimbDocument,
  '\n  mutation UpdateClimb($input: UpdateClimbInput!) {\n    updateClimb(input: $input) {\n      uuid\n      createdAt\n      publishedAt\n      isDraft\n    }\n  }\n':
    types.UpdateClimbDocument,
  '\n  query ClimbUpdateReceipt($clientMutationId: ID!, $climbUuid: ID!, $boardType: String!, $sprayWallUuid: String) {\n    climbUpdateReceipt(\n      clientMutationId: $clientMutationId\n      climbUuid: $climbUuid\n      boardType: $boardType\n      sprayWallUuid: $sprayWallUuid\n    ) {\n      uuid\n      createdAt\n      publishedAt\n      isDraft\n    }\n  }\n':
    types.ClimbUpdateReceiptDocument,
  '\n  mutation DeleteDraftClimb($uuid: ID!, $boardType: String!) {\n    deleteDraftClimb(uuid: $uuid, boardType: $boardType)\n  }\n':
    types.DeleteDraftClimbDocument,
  '\n  mutation DeleteClimb($uuid: ID!, $boardType: String!) {\n    deleteClimb(uuid: $uuid, boardType: $boardType)\n  }\n':
    types.DeleteClimbDocument,
  '\n  query GetNotifications($unreadOnly: Boolean, $limit: Int, $offset: Int) {\n    notifications(unreadOnly: $unreadOnly, limit: $limit, offset: $offset) {\n      notifications {\n        uuid\n        type\n        actorId\n        actorDisplayName\n        actorAvatarUrl\n        entityType\n        entityId\n        commentBody\n        climbName\n        climbUuid\n        boardType\n        proposalUuid\n        proposalType\n        proposalValue\n        sprayWallName\n        sprayWallUuid\n        sprayVersionId\n        sprayResetOfWallUuid\n        isRead\n        createdAt\n      }\n      totalCount\n      unreadCount\n      hasMore\n    }\n  }\n':
    types.GetNotificationsDocument,
  '\n  query GetGroupedNotifications($limit: Int, $offset: Int) {\n    groupedNotifications(limit: $limit, offset: $offset) {\n      groups {\n        uuid\n        type\n        entityType\n        entityId\n        actorCount\n        actors {\n          id\n          displayName\n          avatarUrl\n        }\n        commentBody\n        climbName\n        climbUuid\n        boardType\n        climbLayoutId\n        climbAngle\n        climbFrames\n        climbCompatibleSizeIds\n        climbCharacteristics\n        threadEntityType\n        threadEntityId\n        proposalUuid\n        proposalType\n        proposalValue\n        setterUsername\n        gymName\n        sprayWallName\n        sprayWallUuid\n        sprayVersionId\n        sprayResetOfWallUuid\n        \n        \n        commentUuid\n        parentCommentUuid\n        isRead\n        createdAt\n      }\n      totalCount\n      unreadCount\n      hasMore\n    }\n  }\n':
    types.GetGroupedNotificationsDocument,
  '\n  query GetUnreadNotificationCount {\n    unreadNotificationCount\n  }\n':
    types.GetUnreadNotificationCountDocument,
  '\n  query GetNotificationActors($input: NotificationActorsInput!) {\n    notificationActors(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetNotificationActorsDocument,
  '\n  mutation MarkNotificationRead($notificationUuid: ID!) {\n    markNotificationRead(notificationUuid: $notificationUuid)\n  }\n':
    types.MarkNotificationReadDocument,
  '\n  mutation MarkGroupNotificationsRead($type: NotificationType!, $entityType: SocialEntityType, $entityId: String) {\n    markGroupNotificationsRead(type: $type, entityType: $entityType, entityId: $entityId)\n  }\n':
    types.MarkGroupNotificationsReadDocument,
  '\n  mutation MarkAllNotificationsRead {\n    markAllNotificationsRead\n  }\n':
    types.MarkAllNotificationsReadDocument,
  '\n  query RequestNotification($notificationUuid: ID!) {\n    requestNotification(notificationUuid: $notificationUuid) {\n      uuid\n      type\n      entityType\n      entityId\n      actorCount\n      actors {\n        id\n        displayName\n        avatarUrl\n      }\n      boardType\n      isRead\n      createdAt\n    }\n  }\n':
    types.RequestNotificationDocument,
  '\n  mutation RecordOfflineWriteObservations($input: RecordOfflineWriteObservationsInput!) {\n    recordOfflineWriteObservations(input: $input) {\n      receipts {\n        deliveryId\n        revision\n        serverAcceptedAt\n        serverRejectedAt\n      }\n    }\n  }\n':
    types.RecordOfflineWriteObservationsDocument,
  '\n  query ResolvePartnerSessionHistory($exportId: ID!) {\n    resolvePartnerSessionHistory(exportId: $exportId)\n  }\n':
    types.ResolvePartnerSessionHistoryDocument,
  '\n  query SearchPlaces($query: String!) {\n    searchPlaces(query: $query) {\n      id\n      name\n      region\n      country\n      countryCode\n      latitude\n      longitude\n    }\n  }\n':
    types.SearchPlacesDocument,
  '\n  fragment PlaylistFields on Playlist {\n    id\n    uuid\n    boardType\n    layoutId\n    name\n    description\n    isPublic\n    color\n    icon\n    createdAt\n    updatedAt\n    lastAccessedAt\n    climbCount\n    userRole\n    followerCount\n    isFollowedByMe\n    isPinnedByMe\n  }\n':
    types.PlaylistFieldsFragmentDoc,
  '\n  \n  query GetUserPlaylists($input: GetUserPlaylistsInput!) {\n    userPlaylists(input: $input) {\n      ...PlaylistFields\n    }\n  }\n':
    types.GetUserPlaylistsDocument,
  '\n  \n  query GetAllUserPlaylists($input: GetAllUserPlaylistsInput!) {\n    allUserPlaylists(input: $input) {\n      playlists {\n        ...PlaylistFields\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetAllUserPlaylistsDocument,
  '\n  \n  query GetMyPinnedPlaylists($input: GetMyPinnedPlaylistsInput!) {\n    myPinnedPlaylists(input: $input) {\n      ...PlaylistFields\n    }\n  }\n':
    types.GetMyPinnedPlaylistsDocument,
  '\n  mutation PinPlaylist($input: PinPlaylistInput!) {\n    pinPlaylist(input: $input)\n  }\n':
    types.PinPlaylistDocument,
  '\n  mutation UnpinPlaylist($input: PinPlaylistInput!) {\n    unpinPlaylist(input: $input)\n  }\n':
    types.UnpinPlaylistDocument,
  '\n  \n  query GetPlaylist($playlistId: ID!) {\n    playlist(playlistId: $playlistId) {\n      ...PlaylistFields\n      creator {\n        userId\n        displayName\n        avatarUrl\n      }\n      saveCount\n      isSavedByMe\n      primaryLayoutId\n      layoutName\n      gradeSummary {\n        gradedClimbCount\n        p10Difficulty\n        p90Difficulty\n      }\n    }\n  }\n':
    types.GetPlaylistDocument,
  '\n  query GetPlaylistsForClimb($input: GetPlaylistsForClimbInput!) {\n    playlistsForClimb(input: $input)\n  }\n':
    types.GetPlaylistsForClimbDocument,
  '\n  query GetPlaylistsForClimbs($input: GetPlaylistsForClimbsInput!) {\n    playlistsForClimbs(input: $input) {\n      climbUuid\n      playlistUuids\n    }\n  }\n':
    types.GetPlaylistsForClimbsDocument,
  '\n  \n  mutation CreatePlaylist($input: CreatePlaylistInput!) {\n    createPlaylist(input: $input) {\n      ...PlaylistFields\n    }\n  }\n':
    types.CreatePlaylistDocument,
  '\n  \n  mutation UpdatePlaylist($input: UpdatePlaylistInput!) {\n    updatePlaylist(input: $input) {\n      ...PlaylistFields\n    }\n  }\n':
    types.UpdatePlaylistDocument,
  '\n  mutation DeletePlaylist($playlistId: ID!) {\n    deletePlaylist(playlistId: $playlistId)\n  }\n':
    types.DeletePlaylistDocument,
  '\n  mutation AddClimbToPlaylist($input: AddClimbToPlaylistInput!) {\n    addClimbToPlaylist(input: $input) {\n      id\n      playlistId\n      climbUuid\n      angle\n      position\n      addedAt\n      wasAlreadyInPlaylist\n    }\n  }\n':
    types.AddClimbToPlaylistDocument,
  '\n  mutation RemoveClimbFromPlaylist($input: RemoveClimbFromPlaylistInput!) {\n    removeClimbFromPlaylist(input: $input)\n  }\n':
    types.RemoveClimbFromPlaylistDocument,
  '\n  mutation ReorderPlaylistClimb($input: ReorderPlaylistClimbInput!) {\n    reorderPlaylistClimb(input: $input)\n  }\n':
    types.ReorderPlaylistClimbDocument,
  '\n  query GetPlaylistClimbs($input: GetPlaylistClimbsInput!) {\n    playlistClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        myDifficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      unfilteredCount\n      hasMore\n    }\n  }\n':
    types.GetPlaylistClimbsDocument,
  '\n  query GetPlaylistSetters($input: PlaylistSettersInput!) {\n    playlistSetters(input: $input) {\n      username\n      climbCount\n    }\n  }\n':
    types.GetPlaylistSettersDocument,
  '\n  query DiscoverPlaylists($input: DiscoverPlaylistsInput!) {\n    discoverPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        name\n        description\n        color\n        icon\n        createdAt\n        updatedAt\n        climbCount\n        creatorId\n        creatorName\n        primaryLayoutId\n        isGeneratedRecommendation\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.DiscoverPlaylistsDocument,
  '\n  query GetPlaylistScopeCounts($input: PlaylistScopeCountsInput!) {\n    playlistScopeCounts(input: $input) {\n      boardType\n      layoutId\n      layoutCount\n      boardTypeCount\n      allBoardsCount\n      otherLayouts {\n        layoutId\n        layoutName\n        count\n      }\n    }\n  }\n':
    types.GetPlaylistScopeCountsDocument,
  '\n  query GetPlaylistCreators($input: GetPlaylistCreatorsInput!) {\n    playlistCreators(input: $input) {\n      userId\n      displayName\n      playlistCount\n    }\n  }\n':
    types.GetPlaylistCreatorsDocument,
  '\n  mutation UpdatePlaylistLastAccessed($playlistId: ID!) {\n    updatePlaylistLastAccessed(playlistId: $playlistId)\n  }\n':
    types.UpdatePlaylistLastAccessedDocument,
  '\n  query SearchPlaylists($input: SearchPlaylistsInput!) {\n    searchPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        primaryLayoutId\n        layoutName\n        name\n        description\n        color\n        icon\n        climbCount\n        creatorId\n        creatorName\n        isGeneratedRecommendation\n        createdAt\n        updatedAt\n        generatedKind\n        generatedAngle\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n      creators {\n        userId\n        displayName\n        avatarUrl\n        playlistCount\n      }\n    }\n  }\n':
    types.SearchPlaylistsDocument,
  '\n  mutation FollowPlaylist($input: FollowPlaylistInput!) {\n    followPlaylist(input: $input)\n  }\n':
    types.FollowPlaylistDocument,
  '\n  mutation UnfollowPlaylist($input: FollowPlaylistInput!) {\n    unfollowPlaylist(input: $input)\n  }\n':
    types.UnfollowPlaylistDocument,
  '\n  query GetSmartPlaylist($input: GetSmartPlaylistInput!) {\n    smartPlaylist(input: $input) {\n      meta {\n        type\n        userId\n        userName\n        userAvatar\n        climbCount\n      }\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        myDifficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      unfilteredCount\n      hasMore\n    }\n  }\n':
    types.GetSmartPlaylistDocument,
  '\n  query GetMySmartPlaylistCounts {\n    mySmartPlaylistCounts {\n      type\n      count\n    }\n  }\n':
    types.GetMySmartPlaylistCountsDocument,
  '\n  query GetMyDraftClimbCount {\n    myDraftClimbCount\n  }\n': types.GetMyDraftClimbCountDocument,
  '\n  mutation SavePlaylist($input: SavePlaylistInput!) {\n    savePlaylist(input: $input)\n  }\n':
    types.SavePlaylistDocument,
  '\n  mutation UnsavePlaylist($input: SavePlaylistInput!) {\n    unsavePlaylist(input: $input)\n  }\n':
    types.UnsavePlaylistDocument,
  '\n  \n  query GetLibraryPlaylists($input: GetAllUserPlaylistsInput!) {\n    allUserPlaylists(input: $input) {\n      playlists {\n        ...PlaylistFields\n        creator {\n          userId\n          displayName\n          avatarUrl\n        }\n        primaryLayoutId\n        layoutName\n      }\n      totalCount\n      hasMore\n      otherBoardsCount\n    }\n  }\n':
    types.GetLibraryPlaylistsDocument,
  '\n  query GetUserPublicPlaylists($input: UserPublicPlaylistsInput!) {\n    userPublicPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        name\n        description\n        color\n        icon\n        createdAt\n        updatedAt\n        climbCount\n        creatorId\n        creatorName\n        creator {\n          userId\n          displayName\n          avatarUrl\n        }\n        saveCount\n        primaryLayoutId\n        layoutName\n        isGeneratedRecommendation\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetUserPublicPlaylistsDocument,
  '\n  query PrivacySettings {\n    privacySettings {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n':
    types.PrivacySettingsDocument,
  '\n  mutation UpdatePrivacySettings($input: UpdatePrivacySettingsInput!) {\n    updatePrivacySettings(input: $input) {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n':
    types.UpdatePrivacySettingsDocument,
  '\n  mutation SetAnonymousOnForeignBoards($enabled: Boolean!) {\n    setAnonymousOnForeignBoards(enabled: $enabled) {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n':
    types.SetAnonymousOnForeignBoardsDocument,
  '\n  query IncomingFollowRequests {\n    incomingFollowRequests {\n      requesterId\n      recipientId\n      createdAt\n      displayName\n      avatarUrl\n    }\n  }\n':
    types.IncomingFollowRequestsDocument,
  '\n  query PrivacyRelationship($userId: ID!) {\n    privacyRelationship(userId: $userId) {\n      userId\n      isPrivate\n      isFollowing\n      requestPending\n    }\n  }\n':
    types.PrivacyRelationshipDocument,
  '\n  mutation RequestFollow($userId: ID!) {\n    requestFollow(userId: $userId) {\n      userId\n      isPrivate\n      isFollowing\n      requestPending\n    }\n  }\n':
    types.RequestFollowDocument,
  '\n  mutation CancelFollowRequest($userId: ID!) {\n    cancelFollowRequest(userId: $userId)\n  }\n':
    types.CancelFollowRequestDocument,
  '\n  mutation ApproveFollowRequest($userId: ID!) {\n    approveFollowRequest(userId: $userId)\n  }\n':
    types.ApproveFollowRequestDocument,
  '\n  mutation DeclineFollowRequest($userId: ID!) {\n    declineFollowRequest(userId: $userId)\n  }\n':
    types.DeclineFollowRequestDocument,
  '\n  mutation RemoveFollower($userId: ID!) {\n    removeFollower(userId: $userId)\n  }\n':
    types.RemoveFollowerDocument,
  '\n  mutation SetContentAudience($input: SetContentAudienceInput!) {\n    setContentAudience(input: $input)\n  }\n':
    types.SetContentAudienceDocument,
  '\n  query ContentAudience($entityType: PrivacyContentType!, $entityId: ID!) {\n    contentAudience(entityType: $entityType, entityId: $entityId) {\n      audience\n      isExplicit\n      canEdit\n    }\n  }\n':
    types.ContentAudienceDocument,
  '\n  query ResourcePrivacy($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    resourcePrivacy(kind: $kind, resourceId: $resourceId) {\n      kind\n      resourceId\n      ownerId\n      audience\n      locationAudience\n      inheritFollowers\n      listedToFollowers\n      revision\n    }\n  }\n':
    types.ResourcePrivacyDocument,
  '\n  mutation UpdateResourcePrivacy($input: UpdateResourcePrivacyInput!) {\n    updateResourcePrivacy(input: $input) {\n      kind\n      resourceId\n      ownerId\n      audience\n      locationAudience\n      inheritFollowers\n      listedToFollowers\n      revision\n    }\n  }\n':
    types.UpdateResourcePrivacyDocument,
  '\n  query ResourceAccessRequests($kind: PrivacyResourceKind!, $resourceId: ID!, $offset: Int, $userIds: [ID!]) {\n    resourceAccessRequests(kind: $kind, resourceId: $resourceId, offset: $offset, userIds: $userIds) {\n      userId\n      status\n      invitedBy\n      displayName\n      avatarUrl\n    }\n  }\n':
    types.ResourceAccessRequestsDocument,
  '\n  mutation ApproveResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    approveResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n':
    types.ApproveResourceAccessDocument,
  '\n  mutation RevokeResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    revokeResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n':
    types.RevokeResourceAccessDocument,
  '\n  mutation RequestResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    requestResourceAccess(kind: $kind, resourceId: $resourceId)\n  }\n':
    types.RequestResourceAccessDocument,
  '\n  mutation DeclineResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    declineResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n':
    types.DeclineResourceAccessDocument,
  '\n  mutation CancelResourceAccessRequest($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    cancelResourceAccessRequest(kind: $kind, resourceId: $resourceId)\n  }\n':
    types.CancelResourceAccessRequestDocument,
  '\n  mutation InviteResourceMember($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    inviteResourceMember(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n':
    types.InviteResourceMemberDocument,
  '\n  query ProfilePrivacy($userId: ID!) {\n    publicProfile(userId: $userId) {\n      isPrivate\n      canViewActivity\n    }\n  }\n':
    types.ProfilePrivacyDocument,
  '\n  query BoardShareLink($boardUuid: ID!) {\n    boardShareLink(boardUuid: $boardUuid) {\n      boardUuid\n      token\n      path\n      createdAt\n    }\n  }\n':
    types.BoardShareLinkDocument,
  '\n  mutation ResetBoardShareLink($boardUuid: ID!) {\n    resetBoardShareLink(boardUuid: $boardUuid) {\n      boardUuid\n      token\n      path\n      createdAt\n    }\n  }\n':
    types.ResetBoardShareLinkDocument,
  '\n  mutation RedeemBoardShareLink($token: String!) {\n    redeemBoardShareLink(token: $token) {\n      boardUuid\n      slug\n    }\n  }\n':
    types.RedeemBoardShareLinkDocument,
  '\n  query BoardShareLinkPreview($token: String!) {\n    boardShareLinkPreview(token: $token) {\n      name\n    }\n  }\n':
    types.BoardShareLinkPreviewDocument,
  '\n  query BoardShareLinkEligibility($token: String!) {\n    boardShareLinkPreview(token: $token) {\n      name\n      boardType\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n':
    types.BoardShareLinkEligibilityDocument,
  '\n  fragment ProfileBenchmarkSetupFields on ProfileBenchmarkSetup {\n    boardType\n    layoutId\n    angle\n    benchmarkTerm\n    sizeId\n    setIds\n    done\n    total\n    firstSendsInPeriod\n    completedGradesInPeriod\n  }\n\n  fragment ProfileBenchmarkGradeFields on ProfileBenchmarkGrade {\n    difficulty\n    done\n    total\n    completedOn\n  }\n\n  query GetProfileBenchmarks($userId: ID!, $input: ProfileBenchmarksInput!) {\n    profileBenchmarks(userId: $userId, input: $input) {\n      setup {\n        ...ProfileBenchmarkSetupFields\n      }\n      setups {\n        ...ProfileBenchmarkSetupFields\n      }\n      grades {\n        ...ProfileBenchmarkGradeFields\n      }\n      overall {\n        done\n        total\n      }\n      closest {\n        ...ProfileBenchmarkGradeFields\n      }\n      period {\n        month\n        year\n        firstSends\n        examples {\n          boardType\n          layoutId\n          climbUuid\n          climbName\n          angle\n          difficulty\n          status\n          climbedAt\n          date\n          frames\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n        }\n        completedGrades\n      }\n      timeZone\n    }\n  }\n':
    types.ProfileBenchmarkSetupFieldsFragmentDoc,
  '\n  fragment ProfileGradeRefFields on ProfileGradeRef {\n    difficulty\n    boardType\n  }\n\n  fragment ProfileSummaryTotalsFields on ProfileSummaryTotals {\n    ticks\n    sends\n    flashes\n    sessions\n    climbingDays\n    hardest {\n      ...ProfileGradeRefFields\n    }\n    hasImportedTicks\n  }\n\n  fragment ProfileGradePyramidRowFields on ProfileGradePyramidRow {\n    difficulty\n    boardType\n    sends\n    flashes\n  }\n\n  fragment ProfileTopSendFields on ProfileTopSend {\n    boardType\n    layoutId\n    climbUuid\n    climbName\n    angle\n    isMirror\n    difficulty\n    status\n    climbedAt\n    date\n    frames\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n\n  query GetProfileSummary($userId: ID!, $input: ProfileSummaryInput!) {\n    profileSummary(userId: $userId, input: $input) {\n      scope {\n        period\n        month\n        year\n        requestedPeriod\n        requestedMonth\n        requestedYear\n        fellBackToAllTime\n        boardType\n        layoutId\n        availableMonths\n        availableYears\n        timeZone\n      }\n      hero {\n        key\n        params {\n          sends\n          sessions\n          climbingDays\n          month\n          year\n          hardest {\n            ...ProfileGradeRefFields\n          }\n        }\n      }\n      totals {\n        ...ProfileSummaryTotalsFields\n      }\n      boards {\n        boardType\n        layoutId\n        sends\n        ticks\n      }\n      angles {\n        angle\n        sends\n        ticks\n      }\n      gradePyramid {\n        ...ProfileGradePyramidRowFields\n      }\n      topSends {\n        ...ProfileTopSendFields\n      }\n      monthSeries {\n        month\n        sends\n        flashes\n        ticks\n        hardest {\n          ...ProfileGradeRefFields\n        }\n        climbingDays\n      }\n      weekSeries {\n        weekStart\n        sends\n        ticks\n        sessions\n        climbingDays\n      }\n      consistency {\n        activeWeeks\n        totalWeeks\n      }\n      focusMonth\n      recap {\n        month\n        kind\n        totals {\n          ...ProfileSummaryTotalsFields\n        }\n        grades {\n          ...ProfileGradePyramidRowFields\n        }\n        topSend {\n          ...ProfileTopSendFields\n        }\n        sessions {\n          key\n          date\n          startedAt\n          ticks\n          tiles {\n            difficulty\n            status\n            boardType\n          }\n        }\n      }\n      yearRecap {\n        year\n        status\n        sends\n        recap {\n          year\n          totals {\n            ...ProfileSummaryTotalsFields\n          }\n          months {\n            month\n            sends\n            climbingDays\n          }\n          climbedDates\n          busiestDay {\n            date\n            sends\n          }\n          boards {\n            boardType\n            sends\n          }\n          topBoard {\n            boardType\n            layoutId\n            sends\n            climbingDays\n            angle\n            everySendAtAngle\n            others {\n              boardType\n              layoutId\n              sends\n            }\n          }\n          topSends {\n            ...ProfileTopSendFields\n          }\n          grades {\n            ...ProfileGradePyramidRowFields\n          }\n        }\n      }\n    }\n  }\n':
    types.ProfileGradeRefFieldsFragmentDoc,
  '\n  mutation CreateProfileRecapShareLink($input: ProfileRecapShareLinkInput!) {\n    createProfileRecapShareLink(input: $input) {\n      url\n      expiresAt\n    }\n  }\n':
    types.CreateProfileRecapShareLinkDocument,
  '\n  fragment ProfileChartBars on ProfileChartBar {\n    key\n    label\n    segments {\n      key\n      label\n      value\n    }\n  }\n\n  query GetProfileCharts($userId: ID!, $input: ProfileSummaryInput!) {\n    profileSummary(userId: $userId, input: $input) {\n      charts {\n        activityCount\n        layoutNames {\n          key\n          label\n        }\n        weeklyBars {\n          ...ProfileChartBars\n        }\n        overviewBars {\n          ...ProfileChartBars\n        }\n        aggregatedStackedBars {\n          bars {\n            ...ProfileChartBars\n          }\n          legend {\n            key\n            label\n          }\n        }\n        aggregatedFlashRedpointBars {\n          key\n          label\n          values {\n            key\n            label\n            value\n          }\n        }\n        vPointsTimeline {\n          weekLabels\n          series {\n            layoutKey\n            displayName\n            data\n          }\n          totalPoints\n        }\n        activityHeatmap {\n          weeks\n          startDate\n          endDate\n          maxCount\n          days {\n            date\n            count\n          }\n        }\n        hardestSend {\n          label\n          difficulty\n        }\n        hardestFlash {\n          label\n          difficulty\n        }\n        periodComparison {\n          mode\n          current {\n            sends\n            startDate\n            endDate\n          }\n          previous {\n            sends\n            startDate\n            endDate\n          }\n          sendsDelta\n          sendsPercentChange\n        }\n      }\n    }\n  }\n':
    types.ProfileChartBarsFragmentDoc,
  '\n  query GetClimbProposals($input: GetClimbProposalsInput!) {\n    climbProposals(input: $input) {\n      proposals {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetClimbProposalsDocument,
  '\n  query GetClimbCommunityStatus($climbUuid: String!, $boardType: String!, $angle: Int!) {\n    climbCommunityStatus(climbUuid: $climbUuid, boardType: $boardType, angle: $angle) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      freezeReason\n      openProposalCount\n      outlierAnalysis {\n        isOutlier\n        currentGrade\n        neighborAverage\n        neighborCount\n        gradeDifference\n      }\n      updatedAt\n    }\n  }\n':
    types.GetClimbCommunityStatusDocument,
  '\n  query GetBulkClimbCommunityStatus($climbUuids: [String!]!, $boardType: String!, $angle: Int!) {\n    bulkClimbCommunityStatus(climbUuids: $climbUuids, boardType: $boardType, angle: $angle) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      freezeReason\n      openProposalCount\n      updatedAt\n    }\n  }\n':
    types.GetBulkClimbCommunityStatusDocument,
  '\n  query BrowseProposals($input: BrowseProposalsInput!) {\n    browseProposals(input: $input) {\n      proposals {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.BrowseProposalsDocument,
  '\n  query GetClimbClassicStatus($climbUuid: String!, $boardType: String!) {\n    climbClassicStatus(climbUuid: $climbUuid, boardType: $boardType) {\n      climbUuid\n      boardType\n      isClassic\n      updatedAt\n    }\n  }\n':
    types.GetClimbClassicStatusDocument,
  '\n  mutation CreateProposal($input: CreateProposalInput!) {\n    createProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n':
    types.CreateProposalDocument,
  '\n  mutation VoteOnProposal($input: VoteOnProposalInput!) {\n    voteOnProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      resolvedAt\n      resolvedBy\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n':
    types.VoteOnProposalDocument,
  '\n  mutation ResolveProposal($input: ResolveProposalInput!) {\n    resolveProposal(input: $input) {\n      uuid\n      status\n      resolvedAt\n      resolvedBy\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n':
    types.ResolveProposalDocument,
  '\n  mutation DeleteProposal($input: DeleteProposalInput!) {\n    deleteProposal(input: $input)\n  }\n':
    types.DeleteProposalDocument,
  '\n  mutation ReportClimb($input: ReportClimbInput!) {\n    reportClimb(input: $input) {\n      status\n      proposal {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n    }\n  }\n':
    types.ReportClimbDocument,
  '\n  mutation SetterOverrideCommunityStatus($input: SetterOverrideInput!) {\n    setterOverrideCommunityStatus(input: $input) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      updatedAt\n    }\n  }\n':
    types.SetterOverrideCommunityStatusDocument,
  '\n  mutation FreezeClimb($input: FreezeClimbInput!) {\n    freezeClimb(input: $input)\n  }\n':
    types.FreezeClimbDocument,
  '\n  query GetCommunityRoles($boardType: String) {\n    communityRoles(boardType: $boardType) {\n      id\n      userId\n      userDisplayName\n      userAvatarUrl\n      role\n      boardType\n      grantedBy\n      grantedByDisplayName\n      createdAt\n    }\n  }\n':
    types.GetCommunityRolesDocument,
  '\n  query GetMyRoles {\n    myRoles {\n      id\n      userId\n      role\n      boardType\n      createdAt\n    }\n  }\n':
    types.GetMyRolesDocument,
  '\n  mutation GrantRole($input: GrantRoleInput!) {\n    grantRole(input: $input) {\n      id\n      userId\n      userDisplayName\n      userAvatarUrl\n      role\n      boardType\n      grantedBy\n      grantedByDisplayName\n      createdAt\n    }\n  }\n':
    types.GrantRoleDocument,
  '\n  mutation RevokeRole($input: RevokeRoleInput!) {\n    revokeRole(input: $input)\n  }\n': types.RevokeRoleDocument,
  '\n  query GetCommunitySettings($scope: String!, $scopeKey: String!) {\n    communitySettings(scope: $scope, scopeKey: $scopeKey) {\n      id\n      scope\n      scopeKey\n      key\n      value\n      setBy\n      createdAt\n      updatedAt\n    }\n  }\n':
    types.GetCommunitySettingsDocument,
  '\n  mutation SetCommunitySettings($input: SetCommunitySettingInput!) {\n    setCommunitySettings(input: $input) {\n      id\n      scope\n      scopeKey\n      key\n      value\n      setBy\n      createdAt\n      updatedAt\n    }\n  }\n':
    types.SetCommunitySettingsDocument,
  '\n  mutation ResolveProposalFeed($input: ResolveProposalInput!) {\n    resolveProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      resolvedAt\n      resolvedBy\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n':
    types.ResolveProposalFeedDocument,
  '\n  query PublicClimbRelatedContent($input: PublicClimbRelatedContentInput!) {\n    publicClimbRelatedContent(input: $input) {\n      similarStatus\n      nearbyStatus\n      nearbyGrade\n      betaStatus\n      betaHasMore\n      hostedVideoStatus\n      hostedVideoCount\n      similarClimbs {\n        uuid\n        name\n        setterUsername\n        angle\n        layoutId\n        frames\n        difficultyName\n        qualityAverage\n        ascensionistCount\n        compatibleSizeIds\n        requiredSetIds\n        characteristics\n        similarity\n        sharedHoldCount\n        candidateHoldCount\n        targetHoldCount\n      }\n      nearbyClimbs {\n        uuid\n        name\n        setterUsername\n        angle\n        layoutId\n        frames\n        difficultyName\n        qualityAverage\n        ascensionistCount\n        compatibleSizeIds\n        requiredSetIds\n        characteristics\n        similarity\n        sharedHoldCount\n        candidateHoldCount\n        targetHoldCount\n      }\n      betaLinks {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n':
    types.PublicClimbRelatedContentDocument,
  '\n  query GetPublicProfile($userId: ID!) {\n    publicProfile(userId: $userId) {\n      id\n      displayName\n      avatarUrl\n      instagramUrl\n      followerCount\n      followingCount\n      isFollowedByMe\n      contributionStanding {\n        rung\n        lifetimePoints\n      }\n    }\n  }\n':
    types.GetPublicProfileDocument,
  '\n  query QaPreviews($prNumbers: [Int!]!, $includeBuilding: Boolean) {\n    qaPreviews(prNumbers: $prNumbers, includeBuilding: $includeBuilding) {\n      prNumber\n      branch\n      title\n      url\n      author\n      isDraft\n      headSha\n      headCommittedAt\n      updatedAt\n      risk\n      riskReason\n      testPlan\n      testPlanSteps\n      otaBuild\n      labels {\n        name\n        color\n      }\n      myLatestVerdict {\n        id\n        prNumber\n        branch\n        verdict\n        comment\n        headSha\n        createdAt\n        githubCommentUrl\n      }\n    }\n  }\n':
    types.QaPreviewsDocument,
  '\n  mutation SubmitQaVerdict($input: SubmitQaVerdictInput!) {\n    submitQaVerdict(input: $input) {\n      id\n      prNumber\n      branch\n      verdict\n      comment\n      headSha\n      createdAt\n      githubCommentUrl\n    }\n  }\n':
    types.SubmitQaVerdictDocument,
  '\n  query MobileReleaseStatus($input: MobileReleaseStatusInput!) {\n    mobileReleaseStatus(input: $input) {\n      channel\n      branch\n      updateId\n      runtimeVersion\n      isEmbeddedLaunch\n      automaticCanary\n      canaryCheckedAt\n    }\n  }\n':
    types.MobileReleaseStatusDocument,
  '\n  query ProposalReportReleaseContexts($proposalUuid: ID!) {\n    proposalReportReleaseContexts(proposalUuid: $proposalUuid) {\n      commentUuid\n      releaseContext {\n        channel\n        branch\n        updateId\n        runtimeVersion\n        isEmbeddedLaunch\n        automaticCanary\n        canaryCheckedAt\n      }\n    }\n  }\n':
    types.ProposalReportReleaseContextsDocument,
  '\n  query SavedClimbDocuments($boardType: String!, $layoutId: Int!, $climbUuid: ID!, $sprayWallUuid: ID) {\n    syncClimbDocuments(\n      boardType: $boardType\n      layoutId: $layoutId\n      climbUuid: $climbUuid\n      sprayWallUuid: $sprayWallUuid\n    ) {\n      viewerId\n      climb\n      stats\n    }\n  }\n':
    types.SavedClimbDocumentsDocument,
  '\n  query GetSessionWorkouts($sessionId: ID!) {\n    sessionWorkouts(sessionId: $sessionId) {\n      userId\n      displayName\n      avatarUrl\n      offPlan\n      offPlanTickUuids\n      updatedAt\n      stages {\n        id\n        kind\n        isCoolDown\n        targetGrade\n        repsPerSet\n        sets\n        intervalSeconds\n        restSeconds\n        tally {\n          sent\n          attempts\n          skipped\n          climbs\n        }\n        climbs {\n          queueItemUuid\n          climbUuid\n          angle\n          isMirror\n          name\n          grade\n          boardType\n          layoutId\n          frames\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          reps\n          tickUuids\n          skipped\n        }\n      }\n    }\n  }\n':
    types.GetSessionWorkoutsDocument,
  '\n  query GetSessionWorkoutHeadlines($sessionIds: [ID!]!) {\n    sessionWorkoutHeadlines(sessionIds: $sessionIds) {\n      sessionId\n      userId\n      mainKind\n      mainTargetGrade\n      mainTargetBoardType\n      secondMainKind\n      blockCount\n      extraMainBlocks\n    }\n  }\n':
    types.GetSessionWorkoutHeadlinesDocument,
  '\n  query GetMySmartPlaylistCountsForBoard($boardUuid: String!, $sizeId: Int, $angle: Int) {\n    mySmartPlaylistCounts(boardUuid: $boardUuid, sizeId: $sizeId, angle: $angle) {\n      type\n      count\n    }\n  }\n':
    types.GetMySmartPlaylistCountsForBoardDocument,
  '\n  mutation FollowUser($input: FollowInput!) {\n    followUser(input: $input)\n  }\n': types.FollowUserDocument,
  '\n  mutation UnfollowUser($input: FollowInput!) {\n    unfollowUser(input: $input)\n  }\n':
    types.UnfollowUserDocument,
  '\n  query GetFollowers($input: FollowListInput!) {\n    followers(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetFollowersDocument,
  '\n  query GetFollowing($input: FollowListInput!) {\n    following(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetFollowingDocument,
  '\n  query IsFollowing($userId: ID!) {\n    isFollowing(userId: $userId)\n  }\n': types.IsFollowingDocument,
  '\n  query SearchUsers($input: SearchUsersInput!) {\n    searchUsers(input: $input) {\n      results {\n        user {\n          id\n          displayName\n          avatarUrl\n          followerCount\n          followingCount\n          isFollowedByMe\n        }\n        recentAscentCount\n        matchReason\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.SearchUsersDocument,
  '\n  query GetFollowingAscentsFeed($input: FollowingAscentsFeedInput) {\n    followingAscentsFeed(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        difficulty\n        difficultyName\n        isBenchmark\n        isNoMatch\n        comment\n        climbedAt\n        frames\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetFollowingAscentsFeedDocument,
  '\n  query GetGlobalAscentsFeed($input: FollowingAscentsFeedInput) {\n    globalAscentsFeed(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        difficulty\n        difficultyName\n        isBenchmark\n        isNoMatch\n        comment\n        climbedAt\n        frames\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetGlobalAscentsFeedDocument,
  '\n  query GetFollowingClimbAscents($input: FollowingClimbAscentsInput!) {\n    followingClimbAscents(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n        upvotes\n        downvotes\n        commentCount\n      }\n      hasMore\n      summary {\n        climberCount\n        senderCount\n        byAngle {\n          angle\n          climberCount\n          senderCount\n        }\n      }\n    }\n  }\n':
    types.GetFollowingClimbAscentsDocument,
  '\n  mutation FollowSetter($input: FollowSetterInput!) {\n    followSetter(input: $input)\n  }\n':
    types.FollowSetterDocument,
  '\n  mutation UnfollowSetter($input: FollowSetterInput!) {\n    unfollowSetter(input: $input)\n  }\n':
    types.UnfollowSetterDocument,
  '\n  query GetSetterProfile($input: SetterProfileInput!) {\n    setterProfile(input: $input) {\n      username\n      climbCount\n      boardTypes\n      followerCount\n      isFollowedByMe\n      linkedUserId\n      linkedUserDisplayName\n      linkedUserAvatarUrl\n    }\n  }\n':
    types.GetSetterProfileDocument,
  '\n  query GetSetterClimbsFull($input: SetterClimbsFullInput!) {\n    setterClimbsFull(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetSetterClimbsFullDocument,
  '\n  query GetUserClimbs($input: UserClimbsInput!) {\n    userClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n        is_draft\n        userId\n        updated_at\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetUserClimbsDocument,
  '\n  query SearchUsersAndSetters($input: SearchUsersInput!) {\n    searchUsersAndSetters(input: $input) {\n      results {\n        user {\n          id\n          displayName\n          avatarUrl\n          followerCount\n          followingCount\n          isFollowedByMe\n        }\n        setter {\n          username\n          climbCount\n          boardTypes\n          isFollowedByMe\n        }\n        recentAscentCount\n        matchReason\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.SearchUsersAndSettersDocument,
  '\n  query GetFollowedAuthors {\n    followedAuthors {\n      setterUsernames\n      users {\n        userId\n        boardAccounts {\n          boardType\n          username\n        }\n      }\n    }\n  }\n':
    types.GetFollowedAuthorsDocument,
  '\n  fragment SprayDetectionFields on SprayWallDetection {\n    id\n    wallUuid\n    versionId\n    status\n    modelVersion\n    error\n    createdAt\n    queuePosition\n    retryAt\n    finishedAt\n    result {\n      width\n      height\n      candidates {\n        cx\n        cy\n        r\n        confidence\n        outline\n      }\n    }\n  }\n':
    types.SprayDetectionFieldsFragmentDoc,
  '\n  \n  query SprayDetection($wallUuid: ID!, $versionId: ID!) {\n    sprayWallDetectionForVersion(wallUuid: $wallUuid, versionId: $versionId) {\n      ...SprayDetectionFields\n    }\n  }\n':
    types.SprayDetectionDocument,
  '\n  \n  mutation RequestSprayDetection($input: RequestSprayWallDetectionInput!) {\n    requestSprayWallDetection(input: $input) {\n      ...SprayDetectionFields\n    }\n  }\n':
    types.RequestSprayDetectionDocument,
  '\n  \n  mutation RetrySprayDetection($id: ID!) {\n    retrySprayWallDetection(id: $id) {\n      ...SprayDetectionFields\n    }\n  }\n':
    types.RetrySprayDetectionDocument,
  '\n  query SprayWallImportProgress($wallUuids: [ID!]!) {\n    sprayWallImportProgress(wallUuids: $wallUuids) {\n      wallUuid\n      versionId\n      detectionId\n      stage\n      queuePosition\n      retryAt\n      resetOfWallUuid\n    }\n  }\n':
    types.SprayWallImportProgressDocument,
  '\n  query GetMyClimbOpinion($boardType: String!, $climbUuid: String!, $angle: Int!) {\n    getMyClimbOpinion(boardType: $boardType, climbUuid: $climbUuid, angle: $angle) {\n      boardType\n      climbUuid\n      angle\n      quality\n      difficulty\n      ratingUpdatedAt\n      difficultyUpdatedAt\n      updatedAt\n    }\n  }\n':
    types.GetMyClimbOpinionDocument,
  '\n  query GetTicks($input: GetTicksInput!) {\n    ticks(input: $input) {\n      uuid\n      climbUuid\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      currentOpinion {\n        boardType\n        climbUuid\n        angle\n        quality\n        difficulty\n        ratingUpdatedAt\n        difficultyUpdatedAt\n        updatedAt\n      }\n      effectiveQuality\n      difficulty\n      boardseshDifficulty\n      boardseshConfidence\n      isBenchmark\n      comment\n      climbedAt\n      upvotes\n      downvotes\n      commentCount\n    }\n  }\n':
    types.GetTicksDocument,
  '\n  query GetUserTicks($userId: ID!, $boardType: String!) {\n    userTicks(userId: $userId, boardType: $boardType) {\n      climbUuid\n      angle\n      status\n      attemptCount\n      difficulty\n      effectiveDifficulty\n      climbedAt\n      layoutId\n      boardDisplayName\n    }\n  }\n':
    types.GetUserTicksDocument,
  '\n  query GetUserTicksPage($userId: ID!, $boardType: String, $first: Int, $after: String) {\n    userTicksPage(userId: $userId, boardType: $boardType, first: $first, after: $after) {\n      items {\n        uuid\n        boardType\n        climbUuid\n        climbedAt\n        status\n        angle\n        isMirror\n        attemptCount\n        quality\n        difficulty\n        comment\n        boardDisplayName\n      }\n      nextCursor\n      requiresSignIn\n    }\n  }\n':
    types.GetUserTicksPageDocument,
  '\n  query GetUserTickCountsByBoard($userId: ID!) {\n    userTickCountsByBoard(userId: $userId) {\n      boardType\n      count\n    }\n  }\n':
    types.GetUserTickCountsByBoardDocument,
  '\n  mutation SaveTick($input: SaveTickInput!) {\n    saveTick(input: $input) {\n      uuid\n      climbUuid\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      difficulty\n      comment\n      climbedAt\n    }\n  }\n':
    types.SaveTickDocument,
  '\n  mutation DeleteTick($uuid: ID!) {\n    deleteTick(uuid: $uuid)\n  }\n': types.DeleteTickDocument,
  '\n  query GetUserAscentsFeed($userId: ID!, $input: AscentFeedInput) {\n    userAscentsFeed(userId: $userId, input: $input) {\n      items {\n        uuid\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        boardId\n        boardDisplayName\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        difficultyName\n        consensusDifficulty\n        consensusDifficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        qualityAverage\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        climbedAt\n        frames\n        hasBetaVideo\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n':
    types.GetUserAscentsFeedDocument,
  '\n  query GetUserLoggedSetters($userId: ID!, $input: UserLoggedSettersInput) {\n    userLoggedSetters(userId: $userId, input: $input) {\n      setterUsername\n      tickCount\n    }\n  }\n':
    types.GetUserLoggedSettersDocument,
  '\n  query GetUserAscentCaptionMatches($userId: ID!, $caption: String!) {\n    userAscentCaptionMatches(userId: $userId, caption: $caption) {\n      uuid\n      climbUuid\n      climbName\n      setterUsername\n      boardType\n      boardId\n      boardDisplayName\n      layoutId\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      effectiveQuality\n      difficulty\n      difficultyName\n      consensusDifficulty\n      consensusDifficultyName\n      boardseshDifficulty\n      boardseshConfidence\n      qualityAverage\n      isBenchmark\n      isNoMatch\n      characteristics\n      comment\n      climbedAt\n      frames\n      hasBetaVideo\n    }\n  }\n':
    types.GetUserAscentCaptionMatchesDocument,
  '\n  query GetUserGroupedAscentsFeed($userId: ID!, $input: AscentFeedInput) {\n    userGroupedAscentsFeed(userId: $userId, input: $input) {\n      nextGroupPage {\n        offset\n        groupItemOffset\n      }\n      groups {\n        key\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        frames\n        difficultyName\n        isBenchmark\n        isNoMatch\n        characteristics\n        date\n        flashCount\n        sendCount\n        attemptCount\n        bestQuality\n        latestComment\n        items {\n          uuid\n          climbUuid\n          climbName\n          setterUsername\n          boardType\n          boardId\n          boardDisplayName\n          layoutId\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          angle\n          isMirror\n          status\n          attemptCount\n          quality\n          effectiveQuality\n          difficulty\n          difficultyName\n          consensusDifficulty\n          consensusDifficultyName\n          boardseshDifficulty\n          boardseshConfidence\n          qualityAverage\n          isBenchmark\n          isNoMatch\n          characteristics\n          comment\n          climbedAt\n          frames\n          hasBetaVideo\n        }\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n':
    types.GetUserGroupedAscentsFeedDocument,
  '\n  query GetUserProfileStats($userId: ID!) {\n    userProfileStats(userId: $userId) {\n      totalDistinctClimbs\n      layoutStats {\n        layoutKey\n        boardType\n        layoutId\n        distinctClimbCount\n        gradeCounts {\n          grade\n          count\n        }\n      }\n    }\n  }\n':
    types.GetUserProfileStatsDocument,
  '\n  query GetUserClimbPercentile($userId: ID!) {\n    userClimbPercentile(userId: $userId) {\n      totalDistinctClimbs\n      percentile\n      totalActiveUsers\n    }\n  }\n':
    types.GetUserClimbPercentileDocument,
  '\n  mutation UpdateTick($uuid: ID!, $input: UpdateTickInput!) {\n    updateTick(uuid: $uuid, input: $input) {\n      uuid\n      boardId\n      boardDisplayName\n      status\n      attemptCount\n      quality\n      difficulty\n      isBenchmark\n      comment\n      climbedAt\n      angle\n      updatedAt\n    }\n  }\n':
    types.UpdateTickDocument,
  '\n  query TickBoardOptions($tickUuid: ID!, $limit: Int, $offset: Int) {\n    tickBoardOptions(tickUuid: $tickUuid, limit: $limit, offset: $offset) {\n      currentBoard {\n        uuid\n        name\n        boardType\n        layoutId\n        sizeId\n        setIds\n      }\n      boards {\n        uuid\n        name\n        boardType\n        layoutId\n        sizeId\n        setIds\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.TickBoardOptionsDocument,
  '\n  query BlockedUsers {\n    blockedUsers {\n      id\n      displayName\n      avatarUrl\n      blockedAt\n    }\n  }\n':
    types.BlockedUsersDocument,
  '\n  mutation BlockUser($userId: ID!) {\n    blockUser(userId: $userId)\n  }\n': types.BlockUserDocument,
  '\n  mutation UnblockUser($userId: ID!) {\n    unblockUser(userId: $userId)\n  }\n': types.UnblockUserDocument,
  '\n  fragment UserDataExportStatusFields on UserDataExportStatus {\n    boardType\n    period\n    status\n    refreshAt\n    requestedAt\n    completedAt\n    retryAt\n    error\n    errorCode\n    files {\n      format\n      filename\n      fileSize\n      exportedAt\n      expiresAt\n    }\n  }\n':
    types.UserDataExportStatusFieldsFragmentDoc,
  '\n  query GetUserDataExport($boardType: String!, $period: String) {\n    userDataExport(boardType: $boardType, period: $period) {\n      ...UserDataExportStatusFields\n    }\n  }\n  \n':
    types.GetUserDataExportDocument,
  '\n  mutation RequestUserDataExport($boardType: String!) {\n    requestUserDataExport(boardType: $boardType) {\n      ...UserDataExportStatusFields\n    }\n  }\n  \n':
    types.RequestUserDataExportDocument,
  '\n  query GetUserDataExportDownload($boardType: String!, $period: String!, $format: UserDataExportFormat!) {\n    userDataExportDownload(boardType: $boardType, period: $period, format: $format) {\n      url\n      expiresAt\n      filename\n    }\n  }\n':
    types.GetUserDataExportDownloadDocument,
  '\n  query GetWeekOnBoard($input: WeekOnBoardInput!) {\n    weekOnBoard(input: $input) {\n      level {\n        boardType\n        layoutId\n        minGrade\n        maxGrade\n        source\n        bestGrade\n      }\n      trending {\n        ...WeekOnBoardListFields\n      }\n      new {\n        ...WeekOnBoardListFields\n      }\n    }\n  }\n  fragment WeekOnBoardListFields on WeekOnBoardList {\n    step\n    grades {\n      minGrade\n      maxGrade\n    }\n    totalCount\n    climbs {\n      reason {\n        climbUuid\n        isNew\n        countKind\n        count\n        usualCount\n        sends\n        firstAscentAt\n        topAngle\n        grade\n        gradeSource\n        tag\n        isSetterFollowed\n        followedClimberCount\n        followedClimbers {\n          id\n          displayName\n          avatarUrl\n        }\n      }\n      climb {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n    }\n  }\n':
    types.GetWeekOnBoardDocument,
  '\n  query GetWeekOnBoardPlaylist($input: GetSmartPlaylistInput!) {\n    smartPlaylist(input: $input) {\n      meta {\n        type\n        userId\n        userName\n        userAvatar\n        climbCount\n      }\n      step\n      reasons {\n        climbUuid\n        isNew\n        countKind\n        count\n        usualCount\n        sends\n        firstAscentAt\n        topAngle\n        grade\n        gradeSource\n        tag\n        isSetterFollowed\n        followedClimberCount\n        followedClimbers {\n          id\n          displayName\n          avatarUrl\n        }\n      }\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n':
    types.GetWeekOnBoardPlaylistDocument,
};

/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 *
 *
 * @example
 * ```ts
 * const query = graphql(`query GetUser($id: ID!) { user(id: $id) { name } }`);
 * ```
 *
 * The query argument is unknown!
 * Please regenerate the types.
 */
export function graphql(source: string): unknown;

/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetAuthenticatedUserId {\n    authenticatedUserId\n  }\n',
): (typeof documents)['\n  query GetAuthenticatedUserId {\n    authenticatedUserId\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetDeleteAccountInfo {\n    deleteAccountInfo {\n      publishedClimbCount\n    }\n  }\n',
): (typeof documents)['\n  query GetDeleteAccountInfo {\n    deleteAccountInfo {\n      publishedClimbCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeleteAccount($input: DeleteAccountInput!) {\n    deleteAccount(input: $input)\n  }\n',
): (typeof documents)['\n  mutation DeleteAccount($input: DeleteAccountInput!) {\n    deleteAccount(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetActivityFeed($input: ActivityFeedInput) {\n    activityFeed(input: $input) {\n      items {\n        id\n        type\n        entityType\n        entityId\n        boardUuid\n        actorId\n        actorDisplayName\n        actorAvatarUrl\n        climbName\n        climbUuid\n        boardType\n        layoutId\n        gradeName\n        status\n        angle\n        frames\n        setterUsername\n        commentBody\n        isMirror\n        isBenchmark\n        isNoMatch\n        difficulty\n        difficultyName\n        quality\n        attemptCount\n        comment\n        commentCount\n        createdAt\n      }\n      cursor\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetActivityFeed($input: ActivityFeedInput) {\n    activityFeed(input: $input) {\n      items {\n        id\n        type\n        entityType\n        entityId\n        boardUuid\n        actorId\n        actorDisplayName\n        actorAvatarUrl\n        climbName\n        climbUuid\n        boardType\n        layoutId\n        gradeName\n        status\n        angle\n        frames\n        setterUsername\n        commentBody\n        isMirror\n        isBenchmark\n        isNoMatch\n        difficulty\n        difficultyName\n        quality\n        attemptCount\n        comment\n        commentCount\n        createdAt\n      }\n      cursor\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment SessionFeedItemFields on SessionFeedItem {\n    sessionId\n    sessionType\n    sessionName\n    ownerUserId\n    participants {\n      userId\n      displayName\n      avatarUrl\n      sends\n      flashes\n      attempts\n    }\n    totalSends\n    totalFlashes\n    totalAttempts\n    tickCount\n    gradeDistribution {\n      grade\n      flash\n      send\n      attempt\n    }\n    boardTypes\n    hardestGrade\n    firstTickAt\n    lastTickAt\n    durationMinutes\n    goal\n    notes\n    upvotes\n    downvotes\n    voteScore\n    commentCount\n    hardestSend {\n      uuid\n      userId\n      climbUuid\n      climbName\n      boardType\n      layoutId\n      renderBoard {\n        layoutId\n        sizeId\n        setIds\n      }\n      angle\n      status\n      attemptCount\n      difficulty\n      difficultyName\n      boardseshDifficulty\n      boardseshConfidence\n      quality\n      isMirror\n      isBenchmark\n      isNoMatch\n      characteristics\n      comment\n      frames\n      setterUsername\n      climbedAt\n    }\n    featuredBeta {\n      tick {\n        uuid\n        userId\n        climbUuid\n        climbName\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        status\n        attemptCount\n        difficulty\n        difficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        quality\n        isMirror\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        frames\n        setterUsername\n        climbedAt\n      }\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n    socialEntityType\n    socialEntityId\n  }\n',
): (typeof documents)['\n  fragment SessionFeedItemFields on SessionFeedItem {\n    sessionId\n    sessionType\n    sessionName\n    ownerUserId\n    participants {\n      userId\n      displayName\n      avatarUrl\n      sends\n      flashes\n      attempts\n    }\n    totalSends\n    totalFlashes\n    totalAttempts\n    tickCount\n    gradeDistribution {\n      grade\n      flash\n      send\n      attempt\n    }\n    boardTypes\n    hardestGrade\n    firstTickAt\n    lastTickAt\n    durationMinutes\n    goal\n    notes\n    upvotes\n    downvotes\n    voteScore\n    commentCount\n    hardestSend {\n      uuid\n      userId\n      climbUuid\n      climbName\n      boardType\n      layoutId\n      renderBoard {\n        layoutId\n        sizeId\n        setIds\n      }\n      angle\n      status\n      attemptCount\n      difficulty\n      difficultyName\n      boardseshDifficulty\n      boardseshConfidence\n      quality\n      isMirror\n      isBenchmark\n      isNoMatch\n      characteristics\n      comment\n      frames\n      setterUsername\n      climbedAt\n    }\n    featuredBeta {\n      tick {\n        uuid\n        userId\n        climbUuid\n        climbName\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        status\n        attemptCount\n        difficulty\n        difficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        quality\n        isMirror\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        frames\n        setterUsername\n        climbedAt\n      }\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n    socialEntityType\n    socialEntityId\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetSessionGroupedFeed($input: ActivityFeedInput) {\n    sessionGroupedFeed(input: $input) {\n      sessions {\n        ...SessionFeedItemFields\n      }\n      cursor\n      hasMore\n    }\n  }\n  \n',
): (typeof documents)['\n  query GetSessionGroupedFeed($input: ActivityFeedInput) {\n    sessionGroupedFeed(input: $input) {\n      sessions {\n        ...SessionFeedItemFields\n      }\n      cursor\n      hasMore\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment CrewClimbFields on ActivityFeedItem {\n    id\n    type\n    entityType\n    entityId\n    actorId\n    actorDisplayName\n    actorAvatarUrl\n    climbUuid\n    climbName\n    boardType\n    layoutId\n    setterUsername\n    frames\n    description\n    framesPace\n    angle\n    difficultyName\n    ascensionistCount\n    qualityAverage\n    isBenchmark\n    isNoMatch\n    createdAt\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n',
): (typeof documents)['\n  fragment CrewClimbFields on ActivityFeedItem {\n    id\n    type\n    entityType\n    entityId\n    actorId\n    actorDisplayName\n    actorAvatarUrl\n    climbUuid\n    climbName\n    boardType\n    layoutId\n    setterUsername\n    frames\n    description\n    framesPace\n    angle\n    difficultyName\n    ascensionistCount\n    qualityAverage\n    isBenchmark\n    isNoMatch\n    createdAt\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetCrewFeed($input: CrewFeedInput) {\n    crewFeed(input: $input) {\n      items {\n        __typename\n        ... on CrewSessionItem {\n          id\n          occurredAt\n          session {\n            ...SessionFeedItemFields\n            videos {\n              ...ClimbVideoFields\n              largePosterUrl\n            }\n            videoCount\n          }\n        }\n        ... on CrewClimbItem {\n          id\n          occurredAt\n          climb {\n            ...CrewClimbFields\n          }\n        }\n        ... on CrewClimbGroupItem {\n          id\n          occurredAt\n          totalCount\n          climbs {\n            ...CrewClimbFields\n          }\n        }\n      }\n      cursor\n      hasMore\n    }\n  }\n  \n  \n  \n',
): (typeof documents)['\n  query GetCrewFeed($input: CrewFeedInput) {\n    crewFeed(input: $input) {\n      items {\n        __typename\n        ... on CrewSessionItem {\n          id\n          occurredAt\n          session {\n            ...SessionFeedItemFields\n            videos {\n              ...ClimbVideoFields\n              largePosterUrl\n            }\n            videoCount\n          }\n        }\n        ... on CrewClimbItem {\n          id\n          occurredAt\n          climb {\n            ...CrewClimbFields\n          }\n        }\n        ... on CrewClimbGroupItem {\n          id\n          occurredAt\n          totalCount\n          climbs {\n            ...CrewClimbFields\n          }\n        }\n      }\n      cursor\n      hasMore\n    }\n  }\n  \n  \n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetSessionDetailWithArtwork($sessionId: ID!) {\n    sessionDetail(sessionId: $sessionId) {\n      sessionId\n      artworkScope\n      sessionType\n      sessionName\n      ownerUserId\n      participants {\n        userId\n        displayName\n        avatarUrl\n        sends\n        flashes\n        attempts\n      }\n      totalSends\n      totalFlashes\n      totalAttempts\n      tickCount\n      gradeDistribution {\n        grade\n        flash\n        send\n        attempt\n      }\n      boardTypes\n      hardestGrade\n      firstTickAt\n      lastTickAt\n      durationMinutes\n      goal\n      notes\n      upvotes\n      downvotes\n      voteScore\n      commentCount\n      healthKitWorkoutId\n      ticks {\n        uuid\n        userId\n        climbUuid\n        climbName\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        status\n        attemptCount\n        difficulty\n        difficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        quality\n        isMirror\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        frames\n        setterUsername\n        climbedAt\n        upvotes\n        totalAttempts\n        betaLinks {\n          climbUuid\n          link\n          foreignUsername\n          angle\n          thumbnail\n          isListed\n          createdAt\n          tickUuid\n          # boardId is kept for BetaLinksGqlRow type parity and flows through\n          # dedupeBetaLinks — it is not displayed by the session-detail carousel.\n          boardId\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetSessionDetailWithArtwork($sessionId: ID!) {\n    sessionDetail(sessionId: $sessionId) {\n      sessionId\n      artworkScope\n      sessionType\n      sessionName\n      ownerUserId\n      participants {\n        userId\n        displayName\n        avatarUrl\n        sends\n        flashes\n        attempts\n      }\n      totalSends\n      totalFlashes\n      totalAttempts\n      tickCount\n      gradeDistribution {\n        grade\n        flash\n        send\n        attempt\n      }\n      boardTypes\n      hardestGrade\n      firstTickAt\n      lastTickAt\n      durationMinutes\n      goal\n      notes\n      upvotes\n      downvotes\n      voteScore\n      commentCount\n      healthKitWorkoutId\n      ticks {\n        uuid\n        userId\n        climbUuid\n        climbName\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        status\n        attemptCount\n        difficulty\n        difficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        quality\n        isMirror\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        frames\n        setterUsername\n        climbedAt\n        upvotes\n        totalAttempts\n        betaLinks {\n          climbUuid\n          link\n          foreignUsername\n          angle\n          thumbnail\n          isListed\n          createdAt\n          tickUuid\n          # boardId is kept for BetaLinksGqlRow type parity and flows through\n          # dedupeBetaLinks — it is not displayed by the session-detail carousel.\n          boardId\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetSessionLogNames($sessionId: ID!) {\n    sessionDetail(sessionId: $sessionId) {\n      ticks {\n        uuid\n        boardType\n        climbUuid\n        climbName\n        layoutId\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetSessionLogNames($sessionId: ID!) {\n    sessionDetail(sessionId: $sessionId) {\n      ticks {\n        uuid\n        boardType\n        climbUuid\n        climbName\n        layoutId\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetSessionHealthKitWorkoutId($sessionId: ID!, $workoutId: String!) {\n    setSessionHealthKitWorkoutId(sessionId: $sessionId, workoutId: $workoutId)\n  }\n',
): (typeof documents)['\n  mutation SetSessionHealthKitWorkoutId($sessionId: ID!, $workoutId: String!) {\n    setSessionHealthKitWorkoutId(sessionId: $sessionId, workoutId: $workoutId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment AnalyticsConsentFields on AnalyticsConsent {\n    analytics\n    version\n    source\n    decidedAt\n  }\n',
): (typeof documents)['\n  fragment AnalyticsConsentFields on AnalyticsConsent {\n    analytics\n    version\n    source\n    decidedAt\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMyAnalyticsConsent {\n    myAnalyticsConsent {\n      ...AnalyticsConsentFields\n    }\n  }\n  \n',
): (typeof documents)['\n  query GetMyAnalyticsConsent {\n    myAnalyticsConsent {\n      ...AnalyticsConsentFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetAnalyticsConsent($input: SetAnalyticsConsentInput!) {\n    setAnalyticsConsent(input: $input) {\n      ...AnalyticsConsentFields\n    }\n  }\n  \n',
): (typeof documents)['\n  mutation SetAnalyticsConsent($input: SetAnalyticsConsentInput!) {\n    setAnalyticsConsent(input: $input) {\n      ...AnalyticsConsentFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetConsentRegion {\n    consentRegion {\n      countryCode\n      promptRequired\n      globalPrivacyControl\n    }\n  }\n',
): (typeof documents)['\n  query GetConsentRegion {\n    consentRegion {\n      countryCode\n      promptRequired\n      globalPrivacyControl\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query AppWorkout($id: ID!) {\n    appWorkout(id: $id) {\n      id\n      clientId\n      status\n      title\n      sourceAppName\n      notes\n      spec\n      expiresAt\n      sessionId\n      sessionPlan\n    }\n  }\n',
): (typeof documents)['\n  query AppWorkout($id: ID!) {\n    appWorkout(id: $id) {\n      id\n      clientId\n      status\n      title\n      sourceAppName\n      notes\n      spec\n      expiresAt\n      sessionId\n      sessionPlan\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation AttachAppWorkout($workoutId: ID!, $sessionId: ID!) {\n    attachAppWorkout(workoutId: $workoutId, sessionId: $sessionId)\n  }\n',
): (typeof documents)['\n  mutation AttachAppWorkout($workoutId: ID!, $sessionId: ID!) {\n    attachAppWorkout(workoutId: $workoutId, sessionId: $sessionId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RecordAppWorkoutPlan($workoutId: ID!, $plan: JSON!) {\n    recordAppWorkoutPlan(workoutId: $workoutId, plan: $plan)\n  }\n',
): (typeof documents)['\n  mutation RecordAppWorkoutPlan($workoutId: ID!, $plan: JSON!) {\n    recordAppWorkoutPlan(workoutId: $workoutId, plan: $plan)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation LeaveSessionAndFinishGuestWorkout($sessionId: ID!) {\n    leaveSession(finishGuestWorkoutIn: $sessionId)\n  }\n',
): (typeof documents)['\n  mutation LeaveSessionAndFinishGuestWorkout($sessionId: ID!) {\n    leaveSession(finishGuestWorkoutIn: $sessionId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ExchangeAppleAdsAttribution($token: String!, $consent: AppleAdsConsentInput!) {\n    exchangeAppleAdsAttribution(token: $token, consent: $consent) {\n      status\n      retryAfterSeconds\n      retryReason\n      attribution {\n        orgId\n        campaignId\n        adGroupId\n        keywordId\n        adId\n        conversionType\n        claimType\n        countryOrRegion\n        supplyPlacement\n      }\n    }\n  }\n',
): (typeof documents)['\n  mutation ExchangeAppleAdsAttribution($token: String!, $consent: AppleAdsConsentInput!) {\n    exchangeAppleAdsAttribution(token: $token, consent: $consent) {\n      status\n      retryAfterSeconds\n      retryReason\n      attribution {\n        orgId\n        campaignId\n        adGroupId\n        keywordId\n        adId\n        conversionType\n        claimType\n        countryOrRegion\n        supplyPlacement\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ReportBetaLink($input: ReportBetaLinkInput!) {\n    reportBetaLink(input: $input)\n  }\n',
): (typeof documents)['\n  mutation ReportBetaLink($input: ReportBetaLinkInput!) {\n    reportBetaLink(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BetaLinkReports($limit: Int, $cursor: String) {\n    betaLinkReports(limit: $limit, cursor: $cursor) {\n      items {\n        id\n        boardType\n        climbUuid\n        climbName\n        link\n        thumbnail\n        postedBy\n        addedBy {\n          id\n          displayName\n          avatarUrl\n        }\n        isOnClimb\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n      }\n      nextCursor\n      totalCount\n    }\n  }\n',
): (typeof documents)['\n  query BetaLinkReports($limit: Int, $cursor: String) {\n    betaLinkReports(limit: $limit, cursor: $cursor) {\n      items {\n        id\n        boardType\n        climbUuid\n        climbName\n        link\n        thumbnail\n        postedBy\n        addedBy {\n          id\n          displayName\n          avatarUrl\n        }\n        isOnClimb\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n      }\n      nextCursor\n      totalCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ResolveBetaLinkReports($input: ResolveBetaLinkReportsInput!) {\n    resolveBetaLinkReports(input: $input)\n  }\n',
): (typeof documents)['\n  mutation ResolveBetaLinkReports($input: ResolveBetaLinkReportsInput!) {\n    resolveBetaLinkReports(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BetaLinkTakenOffReason($notificationUuid: ID!) {\n    betaLinkTakenOffReason(notificationUuid: $notificationUuid)\n  }\n',
): (typeof documents)['\n  query BetaLinkTakenOffReason($notificationUuid: ID!) {\n    betaLinkTakenOffReason(notificationUuid: $notificationUuid)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetBetaLinks($boardType: String!, $climbUuid: String!) {\n    betaLinks(boardType: $boardType, climbUuid: $climbUuid) {\n      climbUuid\n      link\n      foreignUsername\n      angle\n      thumbnail\n      isListed\n      createdAt\n      tickUuid\n      boardId\n    }\n  }\n',
): (typeof documents)['\n  query GetBetaLinks($boardType: String!, $climbUuid: String!) {\n    betaLinks(boardType: $boardType, climbUuid: $climbUuid) {\n      climbUuid\n      link\n      foreignUsername\n      angle\n      thumbnail\n      isListed\n      createdAt\n      tickUuid\n      boardId\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation AttachBetaLink($input: AttachBetaLinkInput!) {\n    attachBetaLink(input: $input)\n  }\n',
): (typeof documents)['\n  mutation AttachBetaLink($input: AttachBetaLinkInput!) {\n    attachBetaLink(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetRecentBetaLinks($limit: Int, $boardType: String, $layoutId: Int) {\n    recentBetaLinks(limit: $limit, boardType: $boardType, layoutId: $layoutId) {\n      climbName\n      boardType\n      layoutId\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetRecentBetaLinks($limit: Int, $boardType: String, $layoutId: Int) {\n    recentBetaLinks(limit: $limit, boardType: $boardType, layoutId: $layoutId) {\n      climbName\n      boardType\n      layoutId\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserBetaLinks($userId: String!, $limit: Int, $offset: Int) {\n    userBetaLinks(userId: $userId, limit: $limit, offset: $offset) {\n      climbName\n      boardType\n      layoutId\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetUserBetaLinks($userId: String!, $limit: Int, $offset: Int) {\n    userBetaLinks(userId: $userId, limit: $limit, offset: $offset) {\n      climbName\n      boardType\n      layoutId\n      betaLink {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BetaLinkPreview($link: String!) {\n    betaLinkPreview(link: $link) {\n      link\n      thumbnail\n      username\n      caption\n    }\n  }\n',
): (typeof documents)['\n  query BetaLinkPreview($link: String!) {\n    betaLinkPreview(link: $link) {\n      link\n      thumbnail\n      username\n      caption\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query InstagramBetaScan($input: InstagramBetaScanInput!) {\n    instagramBetaScan(input: $input) {\n      scanned\n      parsed\n      missing {\n        shortcode\n        link\n        climbUuid\n        climbName\n        boardType\n        angle\n      }\n      alreadyLinked {\n        shortcode\n        link\n        climbUuid\n        climbName\n        boardType\n        angle\n      }\n      ambiguous {\n        shortcode\n        link\n        parsedName\n        boardType\n        angle\n        candidates {\n          climbUuid\n          name\n          layoutId\n          setterUsername\n        }\n      }\n      unmatched {\n        shortcode\n        link\n        parsedName\n        reason\n      }\n    }\n  }\n',
): (typeof documents)['\n  query InstagramBetaScan($input: InstagramBetaScanInput!) {\n    instagramBetaScan(input: $input) {\n      scanned\n      parsed\n      missing {\n        shortcode\n        link\n        climbUuid\n        climbName\n        boardType\n        angle\n      }\n      alreadyLinked {\n        shortcode\n        link\n        climbUuid\n        climbName\n        boardType\n        angle\n      }\n      ambiguous {\n        shortcode\n        link\n        parsedName\n        boardType\n        angle\n        candidates {\n          climbUuid\n          name\n          layoutId\n          setterUsername\n        }\n      }\n      unmatched {\n        shortcode\n        link\n        parsedName\n        reason\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BoardseshGrade($boardName: String!, $climbUuid: String!, $angle: Int!) {\n    boardseshGrade(boardName: $boardName, climbUuid: $climbUuid, angle: $angle) {\n      localGrade\n      universalGrade\n      contentGrade\n      gradeLow\n      gradeHigh\n      confidence\n      ascensionistCount\n      modelVersion\n      computedAt\n    }\n  }\n',
): (typeof documents)['\n  query BoardseshGrade($boardName: String!, $climbUuid: String!, $angle: Int!) {\n    boardseshGrade(boardName: $boardName, climbUuid: $climbUuid, angle: $angle) {\n      localGrade\n      universalGrade\n      contentGrade\n      gradeLow\n      gradeHigh\n      confidence\n      ascensionistCount\n      modelVersion\n      computedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BoardseshGradesForAngles($boardName: String!, $climbUuid: String!) {\n    boardseshGradesForAngles(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      localGrade\n      universalGrade\n      contentGrade\n      gradeLow\n      gradeHigh\n      confidence\n      ascensionistCount\n      modelVersion\n      computedAt\n    }\n  }\n',
): (typeof documents)['\n  query BoardseshGradesForAngles($boardName: String!, $climbUuid: String!) {\n    boardseshGradesForAngles(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      localGrade\n      universalGrade\n      contentGrade\n      gradeLow\n      gradeHigh\n      confidence\n      ascensionistCount\n      modelVersion\n      computedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query MyClimbLater {\n    myClimbLater {\n      boardType\n      climbUuid\n      angle\n      savedAt\n      isSent\n      savedUuids\n    }\n  }\n',
): (typeof documents)['\n  query MyClimbLater {\n    myClimbLater {\n      boardType\n      climbUuid\n      angle\n      savedAt\n      isSent\n      savedUuids\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation AddClimbLater($input: AddClimbLaterInput!) {\n    addClimbLater(input: $input)\n  }\n',
): (typeof documents)['\n  mutation AddClimbLater($input: AddClimbLaterInput!) {\n    addClimbLater(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RemoveClimbLater($input: RemoveClimbLaterInput!) {\n    removeClimbLater(input: $input)\n  }\n',
): (typeof documents)['\n  mutation RemoveClimbLater($input: RemoveClimbLaterInput!) {\n    removeClimbLater(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbLaterClearPreview {\n    climbLaterClearPreview {\n      climbCount\n      sentCount\n      savedBefore\n    }\n  }\n',
): (typeof documents)['\n  query ClimbLaterClearPreview {\n    climbLaterClearPreview {\n      climbCount\n      sentCount\n      savedBefore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ClearClimbLaterList($input: ClearClimbLaterListInput!) {\n    clearClimbLaterList(input: $input) {\n      removed {\n        boardType\n        climbUuid\n        savedUuids\n      }\n      confirmAgain\n    }\n  }\n',
): (typeof documents)['\n  mutation ClearClimbLaterList($input: ClearClimbLaterListInput!) {\n    clearClimbLaterList(input: $input) {\n      removed {\n        boardType\n        climbUuid\n        savedUuids\n      }\n      confirmAgain\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetClimbLogs($input: ClimbLogsInput!) {\n    climbLogs(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n        upvotes\n        userVote\n        commentCount\n        sharedSends\n      }\n      cursor\n      hasMore\n      climberCount\n    }\n  }\n',
): (typeof documents)['\n  query GetClimbLogs($input: ClimbLogsInput!) {\n    climbLogs(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n        upvotes\n        userVote\n        commentCount\n        sharedSends\n      }\n      cursor\n      hasMore\n      climberCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetClimbLogsWithoutSocial($input: ClimbLogsInput!) {\n    climbLogs(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n      }\n      cursor\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetClimbLogsWithoutSocial($input: ClimbLogsInput!) {\n    climbLogs(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n      }\n      cursor\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbStatsForAngles($boardName: String!, $climbUuid: ID!) {\n    climbStatsForAngles(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n',
): (typeof documents)['\n  query ClimbStatsForAngles($boardName: String!, $climbUuid: ID!) {\n    climbStatsForAngles(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  subscription ClimbStatsUpdated($boardType: String!, $layoutId: Int!) {\n    climbStatsUpdated(boardType: $boardType, layoutId: $layoutId) {\n      boardType\n      layoutId\n      climbUuid\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n',
): (typeof documents)['\n  subscription ClimbStatsUpdated($boardType: String!, $layoutId: Int!) {\n    climbStatsUpdated(boardType: $boardType, layoutId: $layoutId) {\n      boardType\n      layoutId\n      climbUuid\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbStatsForClimbs($boardName: String!, $climbUuids: [ID!]!) {\n    climbStatsForClimbs(boardName: $boardName, climbUuids: $climbUuids) {\n      climbUuid\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n',
): (typeof documents)['\n  query ClimbStatsForClimbs($boardName: String!, $climbUuids: [ID!]!) {\n    climbStatsForClimbs(boardName: $boardName, climbUuids: $climbUuids) {\n      climbUuid\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      difficulty\n      faUsername\n      faAt\n      syncSeq\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbStatsHistory($boardName: String!, $climbUuid: ID!) {\n    climbStatsHistory(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  query ClimbStatsHistory($boardName: String!, $climbUuid: ID!) {\n    climbStatsHistory(boardName: $boardName, climbUuid: $climbUuid) {\n      angle\n      ascensionistCount\n      qualityAverage\n      difficultyAverage\n      displayDifficulty\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoNotificationSettings {\n    climbVideoNotificationSettings {\n      likes\n      comments\n      commentPushes\n    }\n  }\n',
): (typeof documents)['\n  query ClimbVideoNotificationSettings {\n    climbVideoNotificationSettings {\n      likes\n      comments\n      commentPushes\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetClimbVideoNotificationSettings($input: ClimbVideoNotificationSettingsInput!) {\n    setClimbVideoNotificationSettings(input: $input) {\n      likes\n      comments\n      commentPushes\n    }\n  }\n',
): (typeof documents)['\n  mutation SetClimbVideoNotificationSettings($input: ClimbVideoNotificationSettingsInput!) {\n    setClimbVideoNotificationSettings(input: $input) {\n      likes\n      comments\n      commentPushes\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ReportClimbVideo($id: ID!, $reason: ClimbVideoReportReason!, $note: String) {\n    reportClimbVideo(id: $id, reason: $reason, note: $note)\n  }\n',
): (typeof documents)['\n  mutation ReportClimbVideo($id: ID!, $reason: ClimbVideoReportReason!, $note: String) {\n    reportClimbVideo(id: $id, reason: $reason, note: $note)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation AppealClimbVideo($id: ID!, $note: String) {\n    appealClimbVideo(id: $id, note: $note)\n  }\n',
): (typeof documents)['\n  mutation AppealClimbVideo($id: ID!, $note: String) {\n    appealClimbVideo(id: $id, note: $note)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RemoveClimbVideoFromWall($id: ID!) {\n    removeClimbVideoFromWall(id: $id)\n  }\n',
): (typeof documents)['\n  mutation RemoveClimbVideoFromWall($id: ID!) {\n    removeClimbVideoFromWall(id: $id)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoReports($limit: Int, $cursor: String) {\n    climbVideoReports(limit: $limit, cursor: $cursor) {\n      items {\n        video {\n          ...ClimbVideoFields\n        }\n        playback {\n          hlsUrl\n          mp4Url\n          posterUrl\n          expiresAt\n        }\n        revision\n        waitingSince\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          hidVideo\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        appealNote\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n  \n',
): (typeof documents)['\n  query ClimbVideoReports($limit: Int, $cursor: String) {\n    climbVideoReports(limit: $limit, cursor: $cursor) {\n      items {\n        video {\n          ...ClimbVideoFields\n        }\n        playback {\n          hlsUrl\n          mp4Url\n          posterUrl\n          expiresAt\n        }\n        revision\n        waitingSince\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          hidVideo\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        appealNote\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ResolveClimbVideoReports(\n    $id: ID!\n    $decision: ClimbVideoDecision!\n    $revision: Int!\n    $reason: ClimbVideoReportReason\n  ) {\n    resolveClimbVideoReports(id: $id, decision: $decision, revision: $revision, reason: $reason)\n  }\n',
): (typeof documents)['\n  mutation ResolveClimbVideoReports(\n    $id: ID!\n    $decision: ClimbVideoDecision!\n    $revision: Int!\n    $reason: ClimbVideoReportReason\n  ) {\n    resolveClimbVideoReports(id: $id, decision: $decision, revision: $revision, reason: $reason)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoPostingStops($limit: Int, $offset: Int) {\n    climbVideoPostingStops(limit: $limit, offset: $offset) {\n      climber {\n        id\n        displayName\n        avatarUrl\n      }\n      stoppedAt\n    }\n  }\n',
): (typeof documents)['\n  query ClimbVideoPostingStops($limit: Int, $offset: Int) {\n    climbVideoPostingStops(limit: $limit, offset: $offset) {\n      climber {\n        id\n        displayName\n        avatarUrl\n      }\n      stoppedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetClimbVideoPosting($userId: ID!, $allowed: Boolean!) {\n    setClimbVideoPosting(userId: $userId, allowed: $allowed)\n  }\n',
): (typeof documents)['\n  mutation SetClimbVideoPosting($userId: ID!, $allowed: Boolean!) {\n    setClimbVideoPosting(userId: $userId, allowed: $allowed)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SaveClimbVideoWatches($watches: [ClimbVideoWatchInput!]!, $sentAt: String!) {\n    saveClimbVideoWatches(watches: $watches, sentAt: $sentAt)\n  }\n',
): (typeof documents)['\n  mutation SaveClimbVideoWatches($watches: [ClimbVideoWatchInput!]!, $sentAt: String!) {\n    saveClimbVideoWatches(watches: $watches, sentAt: $sentAt)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query VideoWatchHistory {\n    videoWatchHistory\n    videoWatchDetail\n  }\n',
): (typeof documents)['\n  query VideoWatchHistory {\n    videoWatchHistory\n    videoWatchDetail\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetVideoWatchHistory($enabled: Boolean!) {\n    setVideoWatchHistory(enabled: $enabled)\n  }\n',
): (typeof documents)['\n  mutation SetVideoWatchHistory($enabled: Boolean!) {\n    setVideoWatchHistory(enabled: $enabled)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ClearClimbVideoWatches {\n    clearClimbVideoWatches\n  }\n',
): (typeof documents)['\n  mutation ClearClimbVideoWatches {\n    clearClimbVideoWatches\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoAccess {\n    climbVideoAccess {\n      canPost\n      canWatch\n      commentsOpen\n      postingStopped\n      rulesAccepted\n      rulesVersion\n    }\n  }\n',
): (typeof documents)['\n  query ClimbVideoAccess {\n    climbVideoAccess {\n      canPost\n      canWatch\n      commentsOpen\n      postingStopped\n      rulesAccepted\n      rulesVersion\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment ClimbVideoFields on ClimbVideo {\n    id\n    boardName\n    climbUuid\n    climbName\n    logUuid\n    layoutId\n    difficulty\n    angle\n    isMirror\n    state\n    failure\n    isMine\n    climber {\n      id\n      displayName\n      avatarUrl\n    }\n    postedAt\n    durationMs\n    width\n    height\n    hasAudio\n    posterUrl\n    removedReason\n    removedUntil\n    appeal\n    board {\n      uuid\n      name\n      gymUuid\n      gymName\n      seenBy\n    }\n    namesLostBoard\n    wallSize {\n      id\n      label\n    }\n    likeCount\n    viewerLiked\n    commentCount\n  }\n',
): (typeof documents)['\n  fragment ClimbVideoFields on ClimbVideo {\n    id\n    boardName\n    climbUuid\n    climbName\n    logUuid\n    layoutId\n    difficulty\n    angle\n    isMirror\n    state\n    failure\n    isMine\n    climber {\n      id\n      displayName\n      avatarUrl\n    }\n    postedAt\n    durationMs\n    width\n    height\n    hasAudio\n    posterUrl\n    removedReason\n    removedUntil\n    appeal\n    board {\n      uuid\n      name\n      gymUuid\n      gymName\n      seenBy\n    }\n    namesLostBoard\n    wallSize {\n      id\n      label\n    }\n    likeCount\n    viewerLiked\n    commentCount\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideos($boardName: String!, $climbUuid: String!) {\n    climbVideos(boardName: $boardName, climbUuid: $climbUuid) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n',
): (typeof documents)['\n  query ClimbVideos($boardName: String!, $climbUuid: String!) {\n    climbVideos(boardName: $boardName, climbUuid: $climbUuid) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query UserVideos($userId: ID!, $limit: Int, $offset: Int) {\n    userVideos(userId: $userId, limit: $limit, offset: $offset) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n',
): (typeof documents)['\n  query UserVideos($userId: ID!, $limit: Int, $offset: Int) {\n    userVideos(userId: $userId, limit: $limit, offset: $offset) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideo($id: ID!) {\n    climbVideo(id: $id) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n',
): (typeof documents)['\n  query ClimbVideo($id: ID!) {\n    climbVideo(id: $id) {\n      ...ClimbVideoFields\n      linksElsewhere\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoFeed($boardName: String!, $layoutId: Int!, $angle: Int!, $first: Int, $after: String) {\n    climbVideoFeed(boardName: $boardName, layoutId: $layoutId, angle: $angle, first: $first, after: $after) {\n      items {\n        reason\n        video {\n          ...ClimbVideoFields\n          linksElsewhere\n        }\n      }\n      endCursor\n      hasMore\n      openForHome\n    }\n  }\n  \n',
): (typeof documents)['\n  query ClimbVideoFeed($boardName: String!, $layoutId: Int!, $angle: Int!, $first: Int, $after: String) {\n    climbVideoFeed(boardName: $boardName, layoutId: $layoutId, angle: $angle, first: $first, after: $after) {\n      items {\n        reason\n        video {\n          ...ClimbVideoFields\n          linksElsewhere\n        }\n      }\n      endCursor\n      hasMore\n      openForHome\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoCounts($climbs: [ClimbVideoCountInput!]!) {\n    climbVideoCounts(climbs: $climbs) {\n      boardName\n      climbUuid\n      count\n      unwatchedCount\n      newSinceCount\n      newest {\n        id\n        postedAt\n      }\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n',
): (typeof documents)['\n  query ClimbVideoCounts($climbs: [ClimbVideoCountInput!]!) {\n    climbVideoCounts(climbs: $climbs) {\n      boardName\n      climbUuid\n      count\n      unwatchedCount\n      newSinceCount\n      newest {\n        id\n        postedAt\n      }\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query CrewVideoRings($first: Int) {\n    crewVideoRings(first: $first) {\n      climber {\n        id\n        displayName\n        avatarUrl\n      }\n      latestPostedAt\n      unwatchedCount\n      unwatchedVideoIds\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n',
): (typeof documents)['\n  query CrewVideoRings($first: Int) {\n    crewVideoRings(first: $first) {\n      climber {\n        id\n        displayName\n        avatarUrl\n      }\n      latestPostedAt\n      unwatchedCount\n      unwatchedVideoIds\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoPlayback($id: ID!) {\n    climbVideoPlayback(id: $id) {\n      hlsUrl\n      mp4Url\n      posterUrl\n      expiresAt\n    }\n  }\n',
): (typeof documents)['\n  query ClimbVideoPlayback($id: ID!) {\n    climbVideoPlayback(id: $id) {\n      hlsUrl\n      mp4Url\n      posterUrl\n      expiresAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoPlaybacks($ids: [ID!]!) {\n    climbVideoPlaybacks(ids: $ids) {\n      id\n      playback {\n        hlsUrl\n        mp4Url\n        posterUrl\n        expiresAt\n      }\n    }\n  }\n',
): (typeof documents)['\n  query ClimbVideoPlaybacks($ids: [ID!]!) {\n    climbVideoPlaybacks(ids: $ids) {\n      id\n      playback {\n        hlsUrl\n        mp4Url\n        posterUrl\n        expiresAt\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation PostClimbVideo($input: PostClimbVideoInput!) {\n    postClimbVideo(input: $input) {\n      id\n      state\n      failure\n      partSize\n      urls\n      uploadedParts\n    }\n  }\n',
): (typeof documents)['\n  mutation PostClimbVideo($input: PostClimbVideoInput!) {\n    postClimbVideo(input: $input) {\n      id\n      state\n      failure\n      partSize\n      urls\n      uploadedParts\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation AcceptClimbVideoRules($version: Int!) {\n    acceptClimbVideoRules(version: $version)\n  }\n',
): (typeof documents)['\n  mutation AcceptClimbVideoRules($version: Int!) {\n    acceptClimbVideoRules(version: $version)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeleteClimbVideo($id: ID!) {\n    deleteClimbVideo(id: $id)\n  }\n',
): (typeof documents)['\n  mutation DeleteClimbVideo($id: ID!) {\n    deleteClimbVideo(id: $id)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RemoveCommentFromClimbVideo($commentUuid: ID!) {\n    removeCommentFromClimbVideo(commentUuid: $commentUuid)\n  }\n',
): (typeof documents)['\n  mutation RemoveCommentFromClimbVideo($commentUuid: ID!) {\n    removeCommentFromClimbVideo(commentUuid: $commentUuid)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoBoards($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!]) {\n    climbVideoBoards(boardName: $boardName, climbUuid: $climbUuid, alsoBoardUuids: $alsoBoardUuids) {\n      boards {\n        uuid\n        name\n        gymUuid\n        gymName\n        seenBy\n      }\n      loggedOnUuid\n      wallSizes {\n        id\n        label\n      }\n    }\n  }\n',
): (typeof documents)['\n  query ClimbVideoBoards($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!]) {\n    climbVideoBoards(boardName: $boardName, climbUuid: $climbUuid, alsoBoardUuids: $alsoBoardUuids) {\n      boards {\n        uuid\n        name\n        gymUuid\n        gymName\n        seenBy\n      }\n      loggedOnUuid\n      wallSizes {\n        id\n        label\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbVideoBoardsForLog($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!], $tickUuid: ID) {\n    climbVideoBoards(\n      boardName: $boardName\n      climbUuid: $climbUuid\n      alsoBoardUuids: $alsoBoardUuids\n      tickUuid: $tickUuid\n    ) {\n      boards {\n        uuid\n        name\n        gymUuid\n        gymName\n        seenBy\n      }\n      loggedOnUuid\n      wallSizes {\n        id\n        label\n      }\n    }\n  }\n',
): (typeof documents)['\n  query ClimbVideoBoardsForLog($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!], $tickUuid: ID) {\n    climbVideoBoards(\n      boardName: $boardName\n      climbUuid: $climbUuid\n      alsoBoardUuids: $alsoBoardUuids\n      tickUuid: $tickUuid\n    ) {\n      boards {\n        uuid\n        name\n        gymUuid\n        gymName\n        seenBy\n      }\n      loggedOnUuid\n      wallSizes {\n        id\n        label\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetClimbVideoBoard($id: ID!, $boardUuid: ID) {\n    setClimbVideoBoard(id: $id, boardUuid: $boardUuid) {\n      ...ClimbVideoFields\n    }\n  }\n  \n',
): (typeof documents)['\n  mutation SetClimbVideoBoard($id: ID!, $boardUuid: ID) {\n    setClimbVideoBoard(id: $id, boardUuid: $boardUuid) {\n      ...ClimbVideoFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetClimbVideoWallSize($id: ID!, $wallSizeId: Int!) {\n    setClimbVideoBoard(id: $id, wallSizeId: $wallSizeId) {\n      ...ClimbVideoFields\n    }\n  }\n  \n',
): (typeof documents)['\n  mutation SetClimbVideoWallSize($id: ID!, $wallSizeId: Int!) {\n    setClimbVideoBoard(id: $id, wallSizeId: $wallSizeId) {\n      ...ClimbVideoFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetClimbVideoLog($id: ID!, $tickUuid: ID!) {\n    setClimbVideoLog(id: $id, tickUuid: $tickUuid) {\n      ...ClimbVideoFields\n    }\n  }\n  \n',
): (typeof documents)['\n  mutation SetClimbVideoLog($id: ID!, $tickUuid: ID!) {\n    setClimbVideoLog(id: $id, tickUuid: $tickUuid) {\n      ...ClimbVideoFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query LogVideoCounts($tickUuids: [ID!]!) {\n    logExtras(tickUuids: $tickUuids) {\n      tickUuid\n      videoCount\n    }\n  }\n',
): (typeof documents)['\n  query LogVideoCounts($tickUuids: [ID!]!) {\n    logExtras(tickUuids: $tickUuids) {\n      tickUuid\n      videoCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeleteTickWithVideos($uuid: ID!) {\n    deleteTick(uuid: $uuid, withVideos: true)\n  }\n',
): (typeof documents)['\n  mutation DeleteTickWithVideos($uuid: ID!) {\n    deleteTick(uuid: $uuid, withVideos: true)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ReportClimber($userId: ID!, $reason: ClimberReportReason!, $note: String) {\n    reportClimber(userId: $userId, reason: $reason, note: $note)\n  }\n',
): (typeof documents)['\n  mutation ReportClimber($userId: ID!, $reason: ClimberReportReason!, $note: String) {\n    reportClimber(userId: $userId, reason: $reason, note: $note)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimberReports($limit: Int, $cursor: String) {\n    climberReports(limit: $limit, cursor: $cursor) {\n      items {\n        climber {\n          id\n          displayName\n          avatarUrl\n        }\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          nameThen\n          pictureChanged\n          createdAt\n          outcome\n          adminNote\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n',
): (typeof documents)['\n  query ClimberReports($limit: Int, $cursor: String) {\n    climberReports(limit: $limit, cursor: $cursor) {\n      items {\n        climber {\n          id\n          displayName\n          avatarUrl\n        }\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          nameThen\n          pictureChanged\n          createdAt\n          outcome\n          adminNote\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ResolveClimberReports($climberId: ID!, $decision: ClimberReportDecision!, $upTo: ID!, $note: String) {\n    resolveClimberReports(climberId: $climberId, decision: $decision, upTo: $upTo, note: $note)\n  }\n',
): (typeof documents)['\n  mutation ResolveClimberReports($climberId: ID!, $decision: ClimberReportDecision!, $upTo: ID!, $note: String) {\n    resolveClimberReports(climberId: $climberId, decision: $decision, upTo: $upTo, note: $note)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ReportComment($commentUuid: ID!, $reason: CommentReportReason!, $note: String) {\n    reportComment(commentUuid: $commentUuid, reason: $reason, note: $note)\n  }\n',
): (typeof documents)['\n  mutation ReportComment($commentUuid: ID!, $reason: CommentReportReason!, $note: String) {\n    reportComment(commentUuid: $commentUuid, reason: $reason, note: $note)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query CommentReports($limit: Int, $cursor: String) {\n    commentReports(limit: $limit, cursor: $cursor) {\n      items {\n        commentUuid\n        entityType\n        entityId\n        author {\n          id\n          displayName\n          avatarUrl\n        }\n        body\n        repliesTo\n        commentedAt\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          bodyThen\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n',
): (typeof documents)['\n  query CommentReports($limit: Int, $cursor: String) {\n    commentReports(limit: $limit, cursor: $cursor) {\n      items {\n        commentUuid\n        entityType\n        entityId\n        author {\n          id\n          displayName\n          avatarUrl\n        }\n        body\n        repliesTo\n        commentedAt\n        reports {\n          id\n          reason\n          note\n          reporter {\n            id\n            displayName\n            avatarUrl\n          }\n          bodyThen\n          createdAt\n          outcome\n          resolvedAt\n        }\n        waitingReports\n        waitingSince\n        upTo\n        postingStopped\n      }\n      nextCursor\n      totalCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ResolveCommentReports($commentUuid: ID!, $decision: CommentReportDecision!, $upTo: ID!) {\n    resolveCommentReports(commentUuid: $commentUuid, decision: $decision, upTo: $upTo)\n  }\n',
): (typeof documents)['\n  mutation ResolveCommentReports($commentUuid: ID!, $decision: CommentReportDecision!, $upTo: ID!) {\n    resolveCommentReports(commentUuid: $commentUuid, decision: $decision, upTo: $upTo)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetGlobalCommentFeed($input: GlobalCommentFeedInput) {\n    globalCommentFeed(input: $input) {\n      comments {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        entityType\n        entityId\n        parentCommentUuid\n        body\n        isDeleted\n        replyCount\n        upvotes\n        downvotes\n        voteScore\n        userVote\n        createdAt\n        updatedAt\n      }\n      totalCount\n      hasMore\n      cursor\n    }\n  }\n',
): (typeof documents)['\n  query GetGlobalCommentFeed($input: GlobalCommentFeedInput) {\n    globalCommentFeed(input: $input) {\n      comments {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        entityType\n        entityId\n        parentCommentUuid\n        body\n        isDeleted\n        replyCount\n        upvotes\n        downvotes\n        voteScore\n        userVote\n        createdAt\n        updatedAt\n      }\n      totalCount\n      hasMore\n      cursor\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetComments($input: CommentsInput!) {\n    comments(input: $input) {\n      comments {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        entityType\n        entityId\n        parentCommentUuid\n        body\n        isDeleted\n        replyCount\n        upvotes\n        downvotes\n        voteScore\n        userVote\n        createdAt\n        updatedAt\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetComments($input: CommentsInput!) {\n    comments(input: $input) {\n      comments {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        entityType\n        entityId\n        parentCommentUuid\n        body\n        isDeleted\n        replyCount\n        upvotes\n        downvotes\n        voteScore\n        userVote\n        createdAt\n        updatedAt\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetVoteSummary($entityType: SocialEntityType!, $entityId: String!) {\n    voteSummary(entityType: $entityType, entityId: $entityId) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n',
): (typeof documents)['\n  query GetVoteSummary($entityType: SocialEntityType!, $entityId: String!) {\n    voteSummary(entityType: $entityType, entityId: $entityId) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetBulkVoteSummaries($input: BulkVoteSummaryInput!) {\n    bulkVoteSummaries(input: $input) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n',
): (typeof documents)['\n  query GetBulkVoteSummaries($input: BulkVoteSummaryInput!) {\n    bulkVoteSummaries(input: $input) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation AddComment($input: AddCommentInput!) {\n    addComment(input: $input) {\n      uuid\n      userId\n      userDisplayName\n      userAvatarUrl\n      entityType\n      entityId\n      parentCommentUuid\n      body\n      isDeleted\n      replyCount\n      upvotes\n      downvotes\n      voteScore\n      userVote\n      createdAt\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation AddComment($input: AddCommentInput!) {\n    addComment(input: $input) {\n      uuid\n      userId\n      userDisplayName\n      userAvatarUrl\n      entityType\n      entityId\n      parentCommentUuid\n      body\n      isDeleted\n      replyCount\n      upvotes\n      downvotes\n      voteScore\n      userVote\n      createdAt\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UpdateComment($input: UpdateCommentInput!) {\n    updateComment(input: $input) {\n      uuid\n      userId\n      userDisplayName\n      userAvatarUrl\n      entityType\n      entityId\n      parentCommentUuid\n      body\n      isDeleted\n      replyCount\n      upvotes\n      downvotes\n      voteScore\n      userVote\n      createdAt\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation UpdateComment($input: UpdateCommentInput!) {\n    updateComment(input: $input) {\n      uuid\n      userId\n      userDisplayName\n      userAvatarUrl\n      entityType\n      entityId\n      parentCommentUuid\n      body\n      isDeleted\n      replyCount\n      upvotes\n      downvotes\n      voteScore\n      userVote\n      createdAt\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeleteComment($commentUuid: ID!) {\n    deleteComment(commentUuid: $commentUuid)\n  }\n',
): (typeof documents)['\n  mutation DeleteComment($commentUuid: ID!) {\n    deleteComment(commentUuid: $commentUuid)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation Vote($input: VoteInput!) {\n    vote(input: $input) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n',
): (typeof documents)['\n  mutation Vote($input: VoteInput!) {\n    vote(input: $input) {\n      entityType\n      entityId\n      upvotes\n      downvotes\n      voteScore\n      userVote\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetBoardUpcomingComp($boardUuid: ID!) {\n    boardUpcomingComp(boardUuid: $boardUuid) {\n      uuid\n      gymUuid\n      boardUuid\n      name\n      startsAt\n      status\n      registrationUrl\n      categoryCount\n    }\n  }\n',
): (typeof documents)['\n  query GetBoardUpcomingComp($boardUuid: ID!) {\n    boardUpcomingComp(boardUuid: $boardUuid) {\n      uuid\n      gymUuid\n      boardUuid\n      name\n      startsAt\n      status\n      registrationUrl\n      categoryCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPublicComp($compUuid: ID!) {\n    comp(compUuid: $compUuid) {\n      uuid\n      gymUuid\n      boardUuid\n      boardName\n      name\n      description\n      registrationUrl\n      startsAt\n      status\n      categories {\n        uuid\n        name\n        angle\n        lives\n        format\n        status\n        position\n        plannedStartAt\n        divisions {\n          uuid\n          name\n          startRungPosition\n          position\n        }\n        revealedRungs {\n          uuid\n          position\n          climbUuid\n          mirrored\n          gradeLabel\n          state\n          climbName\n          frames\n        }\n        entrants {\n          uuid\n          divisionUuid\n          screenName\n          runningOrder\n          status\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetPublicComp($compUuid: ID!) {\n    comp(compUuid: $compUuid) {\n      uuid\n      gymUuid\n      boardUuid\n      boardName\n      name\n      description\n      registrationUrl\n      startsAt\n      status\n      categories {\n        uuid\n        name\n        angle\n        lives\n        format\n        status\n        position\n        plannedStartAt\n        divisions {\n          uuid\n          name\n          startRungPosition\n          position\n        }\n        revealedRungs {\n          uuid\n          position\n          climbUuid\n          mirrored\n          gradeLabel\n          state\n          climbName\n          frames\n        }\n        entrants {\n          uuid\n          divisionUuid\n          screenName\n          runningOrder\n          status\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMyConnectedApps {\n    myConnectedApps {\n      apps {\n        connectionId\n        name\n        publisherName\n        scopes\n        connectedAt\n        lastUsedAt\n        suspended\n      }\n      partnerAppsEnabled\n    }\n  }\n',
): (typeof documents)['\n  query GetMyConnectedApps {\n    myConnectedApps {\n      apps {\n        connectionId\n        name\n        publisherName\n        scopes\n        connectedAt\n        lastUsedAt\n        suspended\n      }\n      partnerAppsEnabled\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPartnerAppsEnabled {\n    partnerAppsEnabled\n  }\n',
): (typeof documents)['\n  query GetPartnerAppsEnabled {\n    partnerAppsEnabled\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DisconnectApp($connectionId: ID!) {\n    disconnectApp(connectionId: $connectionId)\n  }\n',
): (typeof documents)['\n  mutation DisconnectApp($connectionId: ID!) {\n    disconnectApp(connectionId: $connectionId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMyContributionStanding {\n    myContributionStanding {\n      lifetimePoints\n      climbingPoints\n      settingPoints\n      helpPoints\n      communityPoints\n      pointsThisMonth\n      rung\n      rungFloor\n      nextRungAt\n      shownOnProfile\n    }\n  }\n',
): (typeof documents)['\n  query GetMyContributionStanding {\n    myContributionStanding {\n      lifetimePoints\n      climbingPoints\n      settingPoints\n      helpPoints\n      communityPoints\n      pointsThisMonth\n      rung\n      rungFloor\n      nextRungAt\n      shownOnProfile\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMyContributionHistory($first: Int, $after: String) {\n    myContributionHistory(first: $first, after: $after) {\n      groups {\n        period\n        periodKind\n        kind\n        climb {\n          uuid\n          boardType\n          name\n          frames\n          layoutId\n        }\n        unreadableClimb\n        boardType\n        angle\n        count\n        points\n        revoked\n        revokeReason\n      }\n      cursor\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetMyContributionHistory($first: Int, $after: String) {\n    myContributionHistory(first: $first, after: $after) {\n      groups {\n        period\n        periodKind\n        kind\n        climb {\n          uuid\n          boardType\n          name\n          frames\n          layoutId\n        }\n        unreadableClimb\n        boardType\n        angle\n        count\n        points\n        revoked\n        revokeReason\n      }\n      cursor\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation CreateSession($input: CreateSessionInput!) {\n    createSession(input: $input) {\n      id\n      name\n      boardPath\n      goal\n      isPublic\n      isPermanent\n      color\n      startedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation CreateSession($input: CreateSessionInput!) {\n    createSession(input: $input) {\n      id\n      name\n      boardPath\n      goal\n      isPublic\n      isPermanent\n      color\n      startedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation AddFavorite($input: AddFavoriteInput!) {\n    addFavorite(input: $input)\n  }\n',
): (typeof documents)['\n  mutation AddFavorite($input: AddFavoriteInput!) {\n    addFavorite(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RemoveFavorite($input: RemoveFavoriteInput!) {\n    removeFavorite(input: $input)\n  }\n',
): (typeof documents)['\n  mutation RemoveFavorite($input: RemoveFavoriteInput!) {\n    removeFavorite(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query UserFavoritesCounts {\n    userFavoritesCounts {\n      boardName\n      count\n    }\n  }\n',
): (typeof documents)['\n  query UserFavoritesCounts {\n    userFavoritesCounts {\n      boardName\n      count\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query UserActiveBoards {\n    userActiveBoards\n  }\n',
): (typeof documents)['\n  query UserActiveBoards {\n    userActiveBoards\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserFavoriteClimbs($input: GetUserFavoriteClimbsInput!) {\n    userFavoriteClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetUserFavoriteClimbs($input: GetUserFavoriteClimbsInput!) {\n    userFavoriteClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SubmitAppFeedback($input: SubmitAppFeedbackInput!) {\n    submitAppFeedback(input: $input)\n  }\n',
): (typeof documents)['\n  mutation SubmitAppFeedback($input: SubmitAppFeedbackInput!) {\n    submitAppFeedback(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query AdminAppFeedback($input: AdminAppFeedbackInput) {\n    adminAppFeedback(input: $input) {\n      reports {\n        id\n        source\n        rating\n        comment\n        platform\n        appVersion\n        boardName\n        angle\n        contactConsent\n        createdAt\n        lastMessageAt\n        lastMessagePreview\n        needsReply\n        status\n        resolvedAt\n        resolvedBy\n        githubIssueNumber\n        githubIssueUrl\n        releaseContext {\n          channel\n          branch\n          updateId\n          runtimeVersion\n          isEmbeddedLaunch\n          automaticCanary\n          canaryCheckedAt\n        }\n        reporter {\n          userId\n          email\n          name\n        }\n        context {\n          climbUuid\n          climbName\n          difficulty\n          sessionId\n          sessionName\n          url\n          userAgent\n          diagnostics {\n            schemaVersion\n            reportId\n            launchId\n            previousLaunchId\n            nativeStartupId\n            lastUserOperationId\n            posthogDistinctId\n            posthogSessionId\n            easClientId\n            otaUpdateId\n            otaBranch\n            otaRuntimeVersion\n            previousLaunchCrashed\n            otaIsEmbedded\n          }\n        }\n        screenshotUrls\n      }\n      totalCount\n      hasMore\n      statusCounts {\n        new\n        inProgress\n        resolved\n        wontFix\n      }\n    }\n  }\n',
): (typeof documents)['\n  query AdminAppFeedback($input: AdminAppFeedbackInput) {\n    adminAppFeedback(input: $input) {\n      reports {\n        id\n        source\n        rating\n        comment\n        platform\n        appVersion\n        boardName\n        angle\n        contactConsent\n        createdAt\n        lastMessageAt\n        lastMessagePreview\n        needsReply\n        status\n        resolvedAt\n        resolvedBy\n        githubIssueNumber\n        githubIssueUrl\n        releaseContext {\n          channel\n          branch\n          updateId\n          runtimeVersion\n          isEmbeddedLaunch\n          automaticCanary\n          canaryCheckedAt\n        }\n        reporter {\n          userId\n          email\n          name\n        }\n        context {\n          climbUuid\n          climbName\n          difficulty\n          sessionId\n          sessionName\n          url\n          userAgent\n          diagnostics {\n            schemaVersion\n            reportId\n            launchId\n            previousLaunchId\n            nativeStartupId\n            lastUserOperationId\n            posthogDistinctId\n            posthogSessionId\n            easClientId\n            otaUpdateId\n            otaBranch\n            otaRuntimeVersion\n            previousLaunchCrashed\n            otaIsEmbedded\n          }\n        }\n        screenshotUrls\n      }\n      totalCount\n      hasMore\n      statusCounts {\n        new\n        inProgress\n        resolved\n        wontFix\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UpdateAppFeedbackStatus($input: UpdateAppFeedbackStatusInput!) {\n    updateAppFeedbackStatus(input: $input) {\n      id\n      source\n      rating\n      comment\n      platform\n      appVersion\n      boardName\n      angle\n      contactConsent\n      createdAt\n      lastMessageAt\n      lastMessagePreview\n      needsReply\n      status\n      resolvedAt\n      resolvedBy\n      githubIssueNumber\n      githubIssueUrl\n      releaseContext {\n        channel\n        branch\n        updateId\n        runtimeVersion\n        isEmbeddedLaunch\n        automaticCanary\n        canaryCheckedAt\n      }\n      reporter {\n        userId\n        email\n        name\n      }\n      context {\n        climbUuid\n        climbName\n        difficulty\n        sessionId\n        sessionName\n        url\n        userAgent\n        diagnostics {\n          schemaVersion\n          reportId\n          launchId\n          previousLaunchId\n          nativeStartupId\n          lastUserOperationId\n          posthogDistinctId\n          posthogSessionId\n          easClientId\n          otaUpdateId\n          otaBranch\n          otaRuntimeVersion\n          previousLaunchCrashed\n          otaIsEmbedded\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  mutation UpdateAppFeedbackStatus($input: UpdateAppFeedbackStatusInput!) {\n    updateAppFeedbackStatus(input: $input) {\n      id\n      source\n      rating\n      comment\n      platform\n      appVersion\n      boardName\n      angle\n      contactConsent\n      createdAt\n      lastMessageAt\n      lastMessagePreview\n      needsReply\n      status\n      resolvedAt\n      resolvedBy\n      githubIssueNumber\n      githubIssueUrl\n      releaseContext {\n        channel\n        branch\n        updateId\n        runtimeVersion\n        isEmbeddedLaunch\n        automaticCanary\n        canaryCheckedAt\n      }\n      reporter {\n        userId\n        email\n        name\n      }\n      context {\n        climbUuid\n        climbName\n        difficulty\n        sessionId\n        sessionName\n        url\n        userAgent\n        diagnostics {\n          schemaVersion\n          reportId\n          launchId\n          previousLaunchId\n          nativeStartupId\n          lastUserOperationId\n          posthogDistinctId\n          posthogSessionId\n          easClientId\n          otaUpdateId\n          otaBranch\n          otaRuntimeVersion\n          previousLaunchCrashed\n          otaIsEmbedded\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query MyAppBugReports($input: AppBugReportsInput) {\n    myAppBugReports(input: $input) {\n      reports {\n        id\n        comment\n        createdAt\n        status\n        screenshotUrls\n        githubIssueNumber\n        githubIssueUrl\n        canReply\n        lastMessageAt\n        lastMessagePreview\n      }\n      hasMore\n      endCursor\n    }\n  }\n',
): (typeof documents)['\n  query MyAppBugReports($input: AppBugReportsInput) {\n    myAppBugReports(input: $input) {\n      reports {\n        id\n        comment\n        createdAt\n        status\n        screenshotUrls\n        githubIssueNumber\n        githubIssueUrl\n        canReply\n        lastMessageAt\n        lastMessagePreview\n      }\n      hasMore\n      endCursor\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query AppBugReport($id: ID!) {\n    appBugReport(id: $id) {\n      id\n      comment\n      createdAt\n      status\n      screenshotUrls\n      githubIssueNumber\n      githubIssueUrl\n      canReply\n      lastMessageAt\n      lastMessagePreview\n    }\n  }\n',
): (typeof documents)['\n  query AppBugReport($id: ID!) {\n    appBugReport(id: $id) {\n      id\n      comment\n      createdAt\n      status\n      screenshotUrls\n      githubIssueNumber\n      githubIssueUrl\n      canReply\n      lastMessageAt\n      lastMessagePreview\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query AppBugReportMessages($input: AppBugReportMessagesInput!) {\n    appBugReportMessages(input: $input) {\n      messages {\n        id\n        reportId\n        body\n        authorRole\n        deliveryStatus\n        createdAt\n      }\n      hasMore\n      endCursor\n    }\n  }\n',
): (typeof documents)['\n  query AppBugReportMessages($input: AppBugReportMessagesInput!) {\n    appBugReportMessages(input: $input) {\n      messages {\n        id\n        reportId\n        body\n        authorRole\n        deliveryStatus\n        createdAt\n      }\n      hasMore\n      endCursor\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SendAppBugReportMessage($input: SendAppBugReportMessageInput!) {\n    sendAppBugReportMessage(input: $input) {\n      id\n      reportId\n      body\n      authorRole\n      deliveryStatus\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  mutation SendAppBugReportMessage($input: SendAppBugReportMessageInput!) {\n    sendAppBugReportMessage(input: $input) {\n      id\n      reportId\n      body\n      authorRole\n      deliveryStatus\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RetryAppBugReportMessage($id: ID!) {\n    retryAppBugReportMessage(id: $id) {\n      id\n      reportId\n      body\n      authorRole\n      deliveryStatus\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  mutation RetryAppBugReportMessage($id: ID!) {\n    retryAppBugReportMessage(id: $id) {\n      id\n      reportId\n      body\n      authorRole\n      deliveryStatus\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  subscription AppBugReportChanged {\n    appBugReportChanged {\n      reportId\n    }\n  }\n',
): (typeof documents)['\n  subscription AppBugReportChanged {\n    appBugReportChanged {\n      reportId\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GymBoardSetups($gymUuid: ID!) {\n    gymBoards(gymUuid: $gymUuid) {\n      uuid\n      setupSource\n    }\n  }\n',
): (typeof documents)['\n  query GymBoardSetups($gymUuid: ID!) {\n    gymBoards(gymUuid: $gymUuid) {\n      uuid\n      setupSource\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SearchGymsDirectoryCounts {\n    all: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1 }) {\n      totalCount\n    }\n    kilter: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["kilter"] }) {\n      totalCount\n    }\n    moonboard: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["moonboard"] }) {\n      totalCount\n    }\n    tension: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["tension"] }) {\n      totalCount\n    }\n  }\n',
): (typeof documents)['\n  query SearchGymsDirectoryCounts {\n    all: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1 }) {\n      totalCount\n    }\n    kilter: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["kilter"] }) {\n      totalCount\n    }\n    moonboard: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["moonboard"] }) {\n      totalCount\n    }\n    tension: searchGyms(input: { requireSlug: true, requireLocation: true, limit: 1, boardTypes: ["tension"] }) {\n      totalCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SearchGymsDirectory($input: SearchGymsInput!) {\n    searchGyms(input: $input) {\n      gyms {\n        uuid\n        slug\n        name\n        address\n        latitude\n        longitude\n        isClaimed\n        listingState\n        logoUrl\n        boardCount\n        boardSummaries {\n          boardType\n          angle\n        }\n      }\n      totalCount\n    }\n  }\n',
): (typeof documents)['\n  query SearchGymsDirectory($input: SearchGymsInput!) {\n    searchGyms(input: $input) {\n      gyms {\n        uuid\n        slug\n        name\n        address\n        latitude\n        longitude\n        isClaimed\n        listingState\n        logoUrl\n        boardCount\n        boardSummaries {\n          boardType\n          angle\n        }\n      }\n      totalCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SearchGymsFinder($input: SearchGymsInput!) {\n    searchGyms(input: $input) {\n      gyms {\n        uuid\n        slug\n        name\n        address\n        latitude\n        longitude\n        listingState\n        boardSummaries {\n          boardType\n          angle\n        }\n      }\n      totalCount\n    }\n  }\n',
): (typeof documents)['\n  query SearchGymsFinder($input: SearchGymsInput!) {\n    searchGyms(input: $input) {\n      gyms {\n        uuid\n        slug\n        name\n        address\n        latitude\n        longitude\n        listingState\n        boardSummaries {\n          boardType\n          angle\n        }\n      }\n      totalCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GymOwnershipLookup($input: GymOwnershipLookupInput!) {\n    gymOwnershipLookup(input: $input) {\n      gym {\n        gymUuid\n        slug\n        name\n        currentOwnerId\n        currentOwnerLabel\n        currentOwnerIsSystem\n        syncFrozenAt\n        isDeleted\n        isMerged\n      }\n      newOwner {\n        userId\n        label\n        email\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GymOwnershipLookup($input: GymOwnershipLookupInput!) {\n    gymOwnershipLookup(input: $input) {\n      gym {\n        gymUuid\n        slug\n        name\n        currentOwnerId\n        currentOwnerLabel\n        currentOwnerIsSystem\n        syncFrozenAt\n        isDeleted\n        isMerged\n      }\n      newOwner {\n        userId\n        label\n        email\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ReassignGymOwner($input: ReassignGymOwnerInput!) {\n    reassignGymOwner(input: $input) {\n      gymUuid\n      gymName\n      previousOwnerId\n      newOwnerId\n      syncFrozenAt\n    }\n  }\n',
): (typeof documents)['\n  mutation ReassignGymOwner($input: ReassignGymOwnerInput!) {\n    reassignGymOwner(input: $input) {\n      gymUuid\n      gymName\n      previousOwnerId\n      newOwnerId\n      syncFrozenAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetGymToday($gymUuid: ID!) {\n    gymToday(gymUuid: $gymUuid) {\n      climberCount\n      sendCount\n      windowHours\n      climbers {\n        id\n        displayName\n        avatarUrl\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetGymToday($gymUuid: ID!) {\n    gymToday(gymUuid: $gymUuid) {\n      climberCount\n      sendCount\n      windowHours\n      climbers {\n        id\n        displayName\n        avatarUrl\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query HoldHeatmap($input: ClimbSearchInput!) {\n    holdHeatmap(input: $input) {\n      holdId\n      totalUses\n      startingUses\n      handUses\n      footUses\n      finishUses\n      totalAscents\n      averageDifficulty\n    }\n  }\n',
): (typeof documents)['\n  query HoldHeatmap($input: ClimbSearchInput!) {\n    holdHeatmap(input: $input) {\n      holdId\n      totalUses\n      startingUses\n      handUses\n      footUses\n      finishUses\n      totalAscents\n      averageDifficulty\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation CreateInstagramArtwork($input: InstagramArtworkInput!) {\n    createInstagramArtwork(input: $input)\n  }\n',
): (typeof documents)['\n  mutation CreateInstagramArtwork($input: InstagramArtworkInput!) {\n    createInstagramArtwork(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment LiveSessionFields on LiveSession {\n    sessionId\n    name\n    goal\n    color\n    startedAt\n    lastActivity\n    host {\n      userId\n      displayName\n      avatarUrl\n    }\n    participants {\n      userId\n      displayName\n      avatarUrl\n    }\n    participantCount\n    followedParticipantIds\n    viewerIsMember\n    isPublic\n    board {\n      uuid\n      name\n      slug\n      boardType\n      gymName\n    }\n    boardType\n    angle\n    sendCount\n    flashCount\n    hardestSendGrade\n    currentClimb {\n      name\n      grade\n    }\n    reasons\n  }\n',
): (typeof documents)['\n  fragment LiveSessionFields on LiveSession {\n    sessionId\n    name\n    goal\n    color\n    startedAt\n    lastActivity\n    host {\n      userId\n      displayName\n      avatarUrl\n    }\n    participants {\n      userId\n      displayName\n      avatarUrl\n    }\n    participantCount\n    followedParticipantIds\n    viewerIsMember\n    isPublic\n    board {\n      uuid\n      name\n      slug\n      boardType\n      gymName\n    }\n    boardType\n    angle\n    sendCount\n    flashCount\n    hardestSendGrade\n    currentClimb {\n      name\n      grade\n    }\n    reasons\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query FollowedLiveSessions($boardUuid: ID, $limit: Int) {\n    followedLiveSessions(boardUuid: $boardUuid, limit: $limit) {\n      ...LiveSessionFields\n    }\n  }\n  \n',
): (typeof documents)['\n  query FollowedLiveSessions($boardUuid: ID, $limit: Int) {\n    followedLiveSessions(boardUuid: $boardUuid, limit: $limit) {\n      ...LiveSessionFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BoardLiveSessions($boardId: Int!, $boardUuid: ID) {\n    boardLiveSessions(boardId: $boardId, boardUuid: $boardUuid) {\n      ...LiveSessionFields\n    }\n  }\n  \n',
): (typeof documents)['\n  query BoardLiveSessions($boardId: Int!, $boardUuid: ID) {\n    boardLiveSessions(boardId: $boardId, boardUuid: $boardUuid) {\n      ...LiveSessionFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query FrozenLocationSyncEntities($input: FrozenLocationSyncEntitiesInput!) {\n    frozenLocationSyncEntities(input: $input) {\n      entities {\n        entityType\n        entityUuid\n        slug\n        name\n        boardType\n        isSystemOwned\n        ownerProtected\n        isDeleted\n        deletedAt\n        syncFrozenAt\n        sourceKeys\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query FrozenLocationSyncEntities($input: FrozenLocationSyncEntitiesInput!) {\n    frozenLocationSyncEntities(input: $input) {\n      entities {\n        entityType\n        entityUuid\n        slug\n        name\n        boardType\n        isSystemOwned\n        ownerProtected\n        isDeleted\n        deletedAt\n        syncFrozenAt\n        sourceKeys\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ClearLocationSyncFreeze($input: ClearLocationSyncFreezeInput!) {\n    clearLocationSyncFreeze(input: $input) {\n      status\n      entityType\n      entityUuid\n      previousSyncFrozenAt\n    }\n  }\n',
): (typeof documents)['\n  mutation ClearLocationSyncFreeze($input: ClearLocationSyncFreezeInput!) {\n    clearLocationSyncFreeze(input: $input) {\n      status\n      entityType\n      entityUuid\n      previousSyncFrozenAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query LogExtras($tickUuids: [ID!]!) {\n    logExtras(tickUuids: $tickUuids) {\n      tickUuid\n      likeCount\n      viewerLiked\n      commentCount\n      videoCount\n      audience\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n',
): (typeof documents)['\n  query LogExtras($tickUuids: [ID!]!) {\n    logExtras(tickUuids: $tickUuids) {\n      tickUuid\n      likeCount\n      viewerLiked\n      commentCount\n      videoCount\n      audience\n      videos {\n        ...ClimbVideoFields\n      }\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query OwnClimbVideo($id: ID!) {\n    climbVideoAccess {\n      canWatch\n    }\n    profile {\n      id\n    }\n    climbVideo(id: $id) {\n      ...ClimbVideoFields\n    }\n  }\n  \n',
): (typeof documents)['\n  query OwnClimbVideo($id: ID!) {\n    climbVideoAccess {\n      canWatch\n    }\n    profile {\n      id\n    }\n    climbVideo(id: $id) {\n      ...ClimbVideoFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetLogbookImportOffer($activeBoardType: String) {\n    logbookImportOffer(activeBoardType: $activeBoardType) {\n      audience\n      boardType\n      tickCount\n      sendCount\n      firstClimbedAt\n    }\n  }\n',
): (typeof documents)['\n  query GetLogbookImportOffer($activeBoardType: String) {\n    logbookImportOffer(activeBoardType: $activeBoardType) {\n      audience\n      boardType\n      tickCount\n      sendCount\n      firstClimbedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetLogbookImportOfferBeforeFirstBoard {\n    logbookImportOfferBeforeFirstBoard\n  }\n',
): (typeof documents)['\n  query GetLogbookImportOfferBeforeFirstBoard {\n    logbookImportOfferBeforeFirstBoard\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RecordLogbookImportOffer($event: LogbookImportOfferEvent!) {\n    recordLogbookImportOffer(event: $event)\n  }\n',
): (typeof documents)['\n  mutation RecordLogbookImportOffer($event: LogbookImportOfferEvent!) {\n    recordLogbookImportOffer(event: $event)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetLogbookImports {\n    logbookImports {\n      boardType\n      state\n      ticksAdded\n      startedAt\n      finishedAt\n      arrivalSeenAt\n    }\n  }\n',
): (typeof documents)['\n  query GetLogbookImports {\n    logbookImports {\n      boardType\n      state\n      ticksAdded\n      startedAt\n      finishedAt\n      arrivalSeenAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetLogbookArrival($boardType: String!) {\n    logbookArrival(boardType: $boardType) {\n      boardType\n      tickCount\n      sendCount\n      flashCount\n      firstClimbedAt\n      hardestSend {\n        ...ArrivalClimbFields\n      }\n      goToClimb {\n        ...ArrivalClimbFields\n      }\n      goToSendCount\n      gradeCounts {\n        difficulty\n        count\n      }\n      seenAt\n    }\n  }\n\n  fragment ArrivalClimbFields on ArrivalClimb {\n    climbUuid\n    name\n    angle\n    isMirror\n    difficulty\n    frames\n    layoutId\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n    climbedAt\n  }\n',
): (typeof documents)['\n  query GetLogbookArrival($boardType: String!) {\n    logbookArrival(boardType: $boardType) {\n      boardType\n      tickCount\n      sendCount\n      flashCount\n      firstClimbedAt\n      hardestSend {\n        ...ArrivalClimbFields\n      }\n      goToClimb {\n        ...ArrivalClimbFields\n      }\n      goToSendCount\n      gradeCounts {\n        difficulty\n        count\n      }\n      seenAt\n    }\n  }\n\n  fragment ArrivalClimbFields on ArrivalClimb {\n    climbUuid\n    name\n    angle\n    isMirror\n    difficulty\n    frames\n    layoutId\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n    climbedAt\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation MarkLogbookArrivalSeen($boardType: String!) {\n    markLogbookArrivalSeen(boardType: $boardType)\n  }\n',
): (typeof documents)['\n  mutation MarkLogbookArrivalSeen($boardType: String!) {\n    markLogbookArrivalSeen(boardType: $boardType)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {\n    userAscentsFeed(userId: $userId, input: $input) {\n      items {\n        uuid\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        boardId\n        boardDisplayName\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        difficultyName\n        consensusDifficulty\n        consensusDifficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        qualityAverage\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        climbedAt\n        frames\n        hasBetaVideo\n        sessionId\n        importedFrom\n      }\n      sessions {\n        sessionId\n        origin\n        isLive\n        viewerCanEdit\n        viewerCanShareArtwork\n        name\n        firstTickAt\n        lastTickAt\n        durationMinutes\n        boardTypes\n        wallLabels\n        participantCount\n        climbCount\n        tickCount\n        totalSends\n        totalFlashes\n        hardestGrade\n        hardestDifficulty\n        upvotes\n        commentCount\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n',
): (typeof documents)['\n  query GetUserAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {\n    userAscentsFeed(userId: $userId, input: $input) {\n      items {\n        uuid\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        boardId\n        boardDisplayName\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        difficultyName\n        consensusDifficulty\n        consensusDifficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        qualityAverage\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        climbedAt\n        frames\n        hasBetaVideo\n        sessionId\n        importedFrom\n      }\n      sessions {\n        sessionId\n        origin\n        isLive\n        viewerCanEdit\n        viewerCanShareArtwork\n        name\n        firstTickAt\n        lastTickAt\n        durationMinutes\n        boardTypes\n        wallLabels\n        participantCount\n        climbCount\n        tickCount\n        totalSends\n        totalFlashes\n        hardestGrade\n        hardestDifficulty\n        upvotes\n        commentCount\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserGroupedAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {\n    userGroupedAscentsFeed(userId: $userId, input: $input) {\n      nextGroupPage {\n        offset\n        groupItemOffset\n      }\n      groups {\n        key\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        frames\n        difficultyName\n        isBenchmark\n        isNoMatch\n        characteristics\n        date\n        flashCount\n        sendCount\n        attemptCount\n        bestQuality\n        latestComment\n        items {\n          uuid\n          climbUuid\n          climbName\n          setterUsername\n          boardType\n          boardId\n          boardDisplayName\n          layoutId\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          angle\n          isMirror\n          status\n          attemptCount\n          quality\n          effectiveQuality\n          difficulty\n          difficultyName\n          consensusDifficulty\n          consensusDifficultyName\n          boardseshDifficulty\n          boardseshConfidence\n          qualityAverage\n          isBenchmark\n          isNoMatch\n          characteristics\n          comment\n          climbedAt\n          frames\n          hasBetaVideo\n          sessionId\n          importedFrom\n        }\n      }\n      sessions {\n        sessionId\n        origin\n        isLive\n        viewerCanEdit\n        viewerCanShareArtwork\n        name\n        firstTickAt\n        lastTickAt\n        durationMinutes\n        boardTypes\n        wallLabels\n        participantCount\n        climbCount\n        tickCount\n        totalSends\n        totalFlashes\n        hardestGrade\n        hardestDifficulty\n        upvotes\n        commentCount\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n',
): (typeof documents)['\n  query GetUserGroupedAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {\n    userGroupedAscentsFeed(userId: $userId, input: $input) {\n      nextGroupPage {\n        offset\n        groupItemOffset\n      }\n      groups {\n        key\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        frames\n        difficultyName\n        isBenchmark\n        isNoMatch\n        characteristics\n        date\n        flashCount\n        sendCount\n        attemptCount\n        bestQuality\n        latestComment\n        items {\n          uuid\n          climbUuid\n          climbName\n          setterUsername\n          boardType\n          boardId\n          boardDisplayName\n          layoutId\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          angle\n          isMirror\n          status\n          attemptCount\n          quality\n          effectiveQuality\n          difficulty\n          difficultyName\n          consensusDifficulty\n          consensusDifficultyName\n          boardseshDifficulty\n          boardseshConfidence\n          qualityAverage\n          isBenchmark\n          isNoMatch\n          characteristics\n          comment\n          climbedAt\n          frames\n          hasBetaVideo\n          sessionId\n          importedFrom\n        }\n      }\n      sessions {\n        sessionId\n        origin\n        isLive\n        viewerCanEdit\n        viewerCanShareArtwork\n        name\n        firstTickAt\n        lastTickAt\n        durationMinutes\n        boardTypes\n        wallLabels\n        participantCount\n        climbCount\n        tickCount\n        totalSends\n        totalFlashes\n        hardestGrade\n        hardestDifficulty\n        upvotes\n        commentCount\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetNewBenchmarksForMe($boardUuid: ID, $perBoard: Int) {\n    newBenchmarksForMe(boardUuid: $boardUuid, perBoard: $perBoard) {\n      fitKey\n      boards {\n        uuid\n        name\n        slug\n        boardType\n        layoutId\n        sizeId\n        setIds\n        angle\n        isAngleAdjustable\n      }\n      benchmarkTerm\n      totalNew\n      inGradeCount\n      newestMarkedAt\n      climbs {\n        angle\n        markedAt\n        inGradeRange\n        climb {\n          uuid\n          layoutId\n          boardType\n          setter_username\n          name\n          description\n          frames\n          framesCount\n          framesPace\n          controllerRouteUuid\n          angle\n          ascensionist_count\n          difficulty\n          quality_average\n          stars\n          difficulty_error\n          benchmark_difficulty\n          boardseshDifficulty\n          boardseshConfidence\n          compatibleSizeIds\n          characteristics\n          is_no_match\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetNewBenchmarksForMe($boardUuid: ID, $perBoard: Int) {\n    newBenchmarksForMe(boardUuid: $boardUuid, perBoard: $perBoard) {\n      fitKey\n      boards {\n        uuid\n        name\n        slug\n        boardType\n        layoutId\n        sizeId\n        setIds\n        angle\n        isAngleAdjustable\n      }\n      benchmarkTerm\n      totalNew\n      inGradeCount\n      newestMarkedAt\n      climbs {\n        angle\n        markedAt\n        inGradeRange\n        climb {\n          uuid\n          layoutId\n          boardType\n          setter_username\n          name\n          description\n          frames\n          framesCount\n          framesPace\n          controllerRouteUuid\n          angle\n          ascensionist_count\n          difficulty\n          quality_average\n          stars\n          difficulty_error\n          benchmark_difficulty\n          boardseshDifficulty\n          boardseshConfidence\n          compatibleSizeIds\n          characteristics\n          is_no_match\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetNewClimbFeed($input: NewClimbFeedInput!) {\n    newClimbFeed(input: $input) {\n      items {\n        uuid\n        name\n        boardType\n        layoutId\n        setterDisplayName\n        setterAvatarUrl\n        angle\n        frames\n        difficultyName\n        isNoMatch\n        createdAt\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetNewClimbFeed($input: NewClimbFeedInput!) {\n    newClimbFeed(input: $input) {\n      items {\n        uuid\n        name\n        boardType\n        layoutId\n        setterDisplayName\n        setterAvatarUrl\n        angle\n        frames\n        difficultyName\n        isNoMatch\n        createdAt\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMyNewClimbSubscriptions {\n    myNewClimbSubscriptions {\n      id\n      boardType\n      layoutId\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  query GetMyNewClimbSubscriptions {\n    myNewClimbSubscriptions {\n      id\n      boardType\n      layoutId\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SubscribeNewClimbs($input: NewClimbSubscriptionInput!) {\n    subscribeNewClimbs(input: $input)\n  }\n',
): (typeof documents)['\n  mutation SubscribeNewClimbs($input: NewClimbSubscriptionInput!) {\n    subscribeNewClimbs(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UnsubscribeNewClimbs($input: NewClimbSubscriptionInput!) {\n    unsubscribeNewClimbs(input: $input)\n  }\n',
): (typeof documents)['\n  mutation UnsubscribeNewClimbs($input: NewClimbSubscriptionInput!) {\n    unsubscribeNewClimbs(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  subscription OnNewClimbCreated($boardType: String!, $layoutId: Int!) {\n    newClimbCreated(boardType: $boardType, layoutId: $layoutId) {\n      climb {\n        uuid\n        name\n        boardType\n        layoutId\n        setterDisplayName\n        setterAvatarUrl\n        angle\n        frames\n        difficultyName\n        isNoMatch\n        createdAt\n      }\n    }\n  }\n',
): (typeof documents)['\n  subscription OnNewClimbCreated($boardType: String!, $layoutId: Int!) {\n    newClimbCreated(boardType: $boardType, layoutId: $layoutId) {\n      climb {\n        uuid\n        name\n        boardType\n        layoutId\n        setterDisplayName\n        setterAvatarUrl\n        angle\n        frames\n        difficultyName\n        isNoMatch\n        createdAt\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query CheckMoonBoardClimbDuplicates($input: CheckMoonBoardClimbDuplicatesInput!) {\n    checkMoonBoardClimbDuplicates(input: $input) {\n      clientKey\n      exists\n      existingClimbUuid\n      existingClimbName\n    }\n  }\n',
): (typeof documents)['\n  query CheckMoonBoardClimbDuplicates($input: CheckMoonBoardClimbDuplicatesInput!) {\n    checkMoonBoardClimbDuplicates(input: $input) {\n      clientKey\n      exists\n      existingClimbUuid\n      existingClimbName\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SimilarClimbs($input: SimilarClimbsInput!) {\n    similarClimbs(input: $input) {\n      uuid\n      name\n      setterUsername\n      angle\n      layoutId\n      frames\n      difficultyName\n      qualityAverage\n      ascensionistCount\n      compatibleSizeIds\n      characteristics\n      similarity\n      sharedHoldCount\n      candidateHoldCount\n      targetHoldCount\n    }\n  }\n',
): (typeof documents)['\n  query SimilarClimbs($input: SimilarClimbsInput!) {\n    similarClimbs(input: $input) {\n      uuid\n      name\n      setterUsername\n      angle\n      layoutId\n      frames\n      difficultyName\n      qualityAverage\n      ascensionistCount\n      compatibleSizeIds\n      characteristics\n      similarity\n      sharedHoldCount\n      candidateHoldCount\n      targetHoldCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SaveClimb($input: SaveClimbInput!) {\n    saveClimb(input: $input) {\n      uuid\n      replayed\n      controllerRouteUuid\n      synced\n      createdAt\n      publishedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation SaveClimb($input: SaveClimbInput!) {\n    saveClimb(input: $input) {\n      uuid\n      replayed\n      controllerRouteUuid\n      synced\n      createdAt\n      publishedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SaveMoonBoardClimb($input: SaveMoonBoardClimbInput!) {\n    saveMoonBoardClimb(input: $input) {\n      uuid\n      synced\n      createdAt\n      publishedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation SaveMoonBoardClimb($input: SaveMoonBoardClimbInput!) {\n    saveMoonBoardClimb(input: $input) {\n      uuid\n      synced\n      createdAt\n      publishedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UpdateClimb($input: UpdateClimbInput!) {\n    updateClimb(input: $input) {\n      uuid\n      createdAt\n      publishedAt\n      isDraft\n    }\n  }\n',
): (typeof documents)['\n  mutation UpdateClimb($input: UpdateClimbInput!) {\n    updateClimb(input: $input) {\n      uuid\n      createdAt\n      publishedAt\n      isDraft\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ClimbUpdateReceipt($clientMutationId: ID!, $climbUuid: ID!, $boardType: String!, $sprayWallUuid: String) {\n    climbUpdateReceipt(\n      clientMutationId: $clientMutationId\n      climbUuid: $climbUuid\n      boardType: $boardType\n      sprayWallUuid: $sprayWallUuid\n    ) {\n      uuid\n      createdAt\n      publishedAt\n      isDraft\n    }\n  }\n',
): (typeof documents)['\n  query ClimbUpdateReceipt($clientMutationId: ID!, $climbUuid: ID!, $boardType: String!, $sprayWallUuid: String) {\n    climbUpdateReceipt(\n      clientMutationId: $clientMutationId\n      climbUuid: $climbUuid\n      boardType: $boardType\n      sprayWallUuid: $sprayWallUuid\n    ) {\n      uuid\n      createdAt\n      publishedAt\n      isDraft\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeleteDraftClimb($uuid: ID!, $boardType: String!) {\n    deleteDraftClimb(uuid: $uuid, boardType: $boardType)\n  }\n',
): (typeof documents)['\n  mutation DeleteDraftClimb($uuid: ID!, $boardType: String!) {\n    deleteDraftClimb(uuid: $uuid, boardType: $boardType)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeleteClimb($uuid: ID!, $boardType: String!) {\n    deleteClimb(uuid: $uuid, boardType: $boardType)\n  }\n',
): (typeof documents)['\n  mutation DeleteClimb($uuid: ID!, $boardType: String!) {\n    deleteClimb(uuid: $uuid, boardType: $boardType)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetNotifications($unreadOnly: Boolean, $limit: Int, $offset: Int) {\n    notifications(unreadOnly: $unreadOnly, limit: $limit, offset: $offset) {\n      notifications {\n        uuid\n        type\n        actorId\n        actorDisplayName\n        actorAvatarUrl\n        entityType\n        entityId\n        commentBody\n        climbName\n        climbUuid\n        boardType\n        proposalUuid\n        proposalType\n        proposalValue\n        sprayWallName\n        sprayWallUuid\n        sprayVersionId\n        sprayResetOfWallUuid\n        isRead\n        createdAt\n      }\n      totalCount\n      unreadCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetNotifications($unreadOnly: Boolean, $limit: Int, $offset: Int) {\n    notifications(unreadOnly: $unreadOnly, limit: $limit, offset: $offset) {\n      notifications {\n        uuid\n        type\n        actorId\n        actorDisplayName\n        actorAvatarUrl\n        entityType\n        entityId\n        commentBody\n        climbName\n        climbUuid\n        boardType\n        proposalUuid\n        proposalType\n        proposalValue\n        sprayWallName\n        sprayWallUuid\n        sprayVersionId\n        sprayResetOfWallUuid\n        isRead\n        createdAt\n      }\n      totalCount\n      unreadCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetGroupedNotifications($limit: Int, $offset: Int) {\n    groupedNotifications(limit: $limit, offset: $offset) {\n      groups {\n        uuid\n        type\n        entityType\n        entityId\n        actorCount\n        actors {\n          id\n          displayName\n          avatarUrl\n        }\n        commentBody\n        climbName\n        climbUuid\n        boardType\n        climbLayoutId\n        climbAngle\n        climbFrames\n        climbCompatibleSizeIds\n        climbCharacteristics\n        threadEntityType\n        threadEntityId\n        proposalUuid\n        proposalType\n        proposalValue\n        setterUsername\n        gymName\n        sprayWallName\n        sprayWallUuid\n        sprayVersionId\n        sprayResetOfWallUuid\n        \n        \n        commentUuid\n        parentCommentUuid\n        isRead\n        createdAt\n      }\n      totalCount\n      unreadCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetGroupedNotifications($limit: Int, $offset: Int) {\n    groupedNotifications(limit: $limit, offset: $offset) {\n      groups {\n        uuid\n        type\n        entityType\n        entityId\n        actorCount\n        actors {\n          id\n          displayName\n          avatarUrl\n        }\n        commentBody\n        climbName\n        climbUuid\n        boardType\n        climbLayoutId\n        climbAngle\n        climbFrames\n        climbCompatibleSizeIds\n        climbCharacteristics\n        threadEntityType\n        threadEntityId\n        proposalUuid\n        proposalType\n        proposalValue\n        setterUsername\n        gymName\n        sprayWallName\n        sprayWallUuid\n        sprayVersionId\n        sprayResetOfWallUuid\n        \n        \n        commentUuid\n        parentCommentUuid\n        isRead\n        createdAt\n      }\n      totalCount\n      unreadCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUnreadNotificationCount {\n    unreadNotificationCount\n  }\n',
): (typeof documents)['\n  query GetUnreadNotificationCount {\n    unreadNotificationCount\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetNotificationActors($input: NotificationActorsInput!) {\n    notificationActors(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetNotificationActors($input: NotificationActorsInput!) {\n    notificationActors(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation MarkNotificationRead($notificationUuid: ID!) {\n    markNotificationRead(notificationUuid: $notificationUuid)\n  }\n',
): (typeof documents)['\n  mutation MarkNotificationRead($notificationUuid: ID!) {\n    markNotificationRead(notificationUuid: $notificationUuid)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation MarkGroupNotificationsRead($type: NotificationType!, $entityType: SocialEntityType, $entityId: String) {\n    markGroupNotificationsRead(type: $type, entityType: $entityType, entityId: $entityId)\n  }\n',
): (typeof documents)['\n  mutation MarkGroupNotificationsRead($type: NotificationType!, $entityType: SocialEntityType, $entityId: String) {\n    markGroupNotificationsRead(type: $type, entityType: $entityType, entityId: $entityId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation MarkAllNotificationsRead {\n    markAllNotificationsRead\n  }\n',
): (typeof documents)['\n  mutation MarkAllNotificationsRead {\n    markAllNotificationsRead\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query RequestNotification($notificationUuid: ID!) {\n    requestNotification(notificationUuid: $notificationUuid) {\n      uuid\n      type\n      entityType\n      entityId\n      actorCount\n      actors {\n        id\n        displayName\n        avatarUrl\n      }\n      boardType\n      isRead\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  query RequestNotification($notificationUuid: ID!) {\n    requestNotification(notificationUuid: $notificationUuid) {\n      uuid\n      type\n      entityType\n      entityId\n      actorCount\n      actors {\n        id\n        displayName\n        avatarUrl\n      }\n      boardType\n      isRead\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RecordOfflineWriteObservations($input: RecordOfflineWriteObservationsInput!) {\n    recordOfflineWriteObservations(input: $input) {\n      receipts {\n        deliveryId\n        revision\n        serverAcceptedAt\n        serverRejectedAt\n      }\n    }\n  }\n',
): (typeof documents)['\n  mutation RecordOfflineWriteObservations($input: RecordOfflineWriteObservationsInput!) {\n    recordOfflineWriteObservations(input: $input) {\n      receipts {\n        deliveryId\n        revision\n        serverAcceptedAt\n        serverRejectedAt\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ResolvePartnerSessionHistory($exportId: ID!) {\n    resolvePartnerSessionHistory(exportId: $exportId)\n  }\n',
): (typeof documents)['\n  query ResolvePartnerSessionHistory($exportId: ID!) {\n    resolvePartnerSessionHistory(exportId: $exportId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SearchPlaces($query: String!) {\n    searchPlaces(query: $query) {\n      id\n      name\n      region\n      country\n      countryCode\n      latitude\n      longitude\n    }\n  }\n',
): (typeof documents)['\n  query SearchPlaces($query: String!) {\n    searchPlaces(query: $query) {\n      id\n      name\n      region\n      country\n      countryCode\n      latitude\n      longitude\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment PlaylistFields on Playlist {\n    id\n    uuid\n    boardType\n    layoutId\n    name\n    description\n    isPublic\n    color\n    icon\n    createdAt\n    updatedAt\n    lastAccessedAt\n    climbCount\n    userRole\n    followerCount\n    isFollowedByMe\n    isPinnedByMe\n  }\n',
): (typeof documents)['\n  fragment PlaylistFields on Playlist {\n    id\n    uuid\n    boardType\n    layoutId\n    name\n    description\n    isPublic\n    color\n    icon\n    createdAt\n    updatedAt\n    lastAccessedAt\n    climbCount\n    userRole\n    followerCount\n    isFollowedByMe\n    isPinnedByMe\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  query GetUserPlaylists($input: GetUserPlaylistsInput!) {\n    userPlaylists(input: $input) {\n      ...PlaylistFields\n    }\n  }\n',
): (typeof documents)['\n  \n  query GetUserPlaylists($input: GetUserPlaylistsInput!) {\n    userPlaylists(input: $input) {\n      ...PlaylistFields\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  query GetAllUserPlaylists($input: GetAllUserPlaylistsInput!) {\n    allUserPlaylists(input: $input) {\n      playlists {\n        ...PlaylistFields\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  \n  query GetAllUserPlaylists($input: GetAllUserPlaylistsInput!) {\n    allUserPlaylists(input: $input) {\n      playlists {\n        ...PlaylistFields\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  query GetMyPinnedPlaylists($input: GetMyPinnedPlaylistsInput!) {\n    myPinnedPlaylists(input: $input) {\n      ...PlaylistFields\n    }\n  }\n',
): (typeof documents)['\n  \n  query GetMyPinnedPlaylists($input: GetMyPinnedPlaylistsInput!) {\n    myPinnedPlaylists(input: $input) {\n      ...PlaylistFields\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation PinPlaylist($input: PinPlaylistInput!) {\n    pinPlaylist(input: $input)\n  }\n',
): (typeof documents)['\n  mutation PinPlaylist($input: PinPlaylistInput!) {\n    pinPlaylist(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UnpinPlaylist($input: PinPlaylistInput!) {\n    unpinPlaylist(input: $input)\n  }\n',
): (typeof documents)['\n  mutation UnpinPlaylist($input: PinPlaylistInput!) {\n    unpinPlaylist(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  query GetPlaylist($playlistId: ID!) {\n    playlist(playlistId: $playlistId) {\n      ...PlaylistFields\n      creator {\n        userId\n        displayName\n        avatarUrl\n      }\n      saveCount\n      isSavedByMe\n      primaryLayoutId\n      layoutName\n      gradeSummary {\n        gradedClimbCount\n        p10Difficulty\n        p90Difficulty\n      }\n    }\n  }\n',
): (typeof documents)['\n  \n  query GetPlaylist($playlistId: ID!) {\n    playlist(playlistId: $playlistId) {\n      ...PlaylistFields\n      creator {\n        userId\n        displayName\n        avatarUrl\n      }\n      saveCount\n      isSavedByMe\n      primaryLayoutId\n      layoutName\n      gradeSummary {\n        gradedClimbCount\n        p10Difficulty\n        p90Difficulty\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPlaylistsForClimb($input: GetPlaylistsForClimbInput!) {\n    playlistsForClimb(input: $input)\n  }\n',
): (typeof documents)['\n  query GetPlaylistsForClimb($input: GetPlaylistsForClimbInput!) {\n    playlistsForClimb(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPlaylistsForClimbs($input: GetPlaylistsForClimbsInput!) {\n    playlistsForClimbs(input: $input) {\n      climbUuid\n      playlistUuids\n    }\n  }\n',
): (typeof documents)['\n  query GetPlaylistsForClimbs($input: GetPlaylistsForClimbsInput!) {\n    playlistsForClimbs(input: $input) {\n      climbUuid\n      playlistUuids\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  mutation CreatePlaylist($input: CreatePlaylistInput!) {\n    createPlaylist(input: $input) {\n      ...PlaylistFields\n    }\n  }\n',
): (typeof documents)['\n  \n  mutation CreatePlaylist($input: CreatePlaylistInput!) {\n    createPlaylist(input: $input) {\n      ...PlaylistFields\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  mutation UpdatePlaylist($input: UpdatePlaylistInput!) {\n    updatePlaylist(input: $input) {\n      ...PlaylistFields\n    }\n  }\n',
): (typeof documents)['\n  \n  mutation UpdatePlaylist($input: UpdatePlaylistInput!) {\n    updatePlaylist(input: $input) {\n      ...PlaylistFields\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeletePlaylist($playlistId: ID!) {\n    deletePlaylist(playlistId: $playlistId)\n  }\n',
): (typeof documents)['\n  mutation DeletePlaylist($playlistId: ID!) {\n    deletePlaylist(playlistId: $playlistId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation AddClimbToPlaylist($input: AddClimbToPlaylistInput!) {\n    addClimbToPlaylist(input: $input) {\n      id\n      playlistId\n      climbUuid\n      angle\n      position\n      addedAt\n      wasAlreadyInPlaylist\n    }\n  }\n',
): (typeof documents)['\n  mutation AddClimbToPlaylist($input: AddClimbToPlaylistInput!) {\n    addClimbToPlaylist(input: $input) {\n      id\n      playlistId\n      climbUuid\n      angle\n      position\n      addedAt\n      wasAlreadyInPlaylist\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RemoveClimbFromPlaylist($input: RemoveClimbFromPlaylistInput!) {\n    removeClimbFromPlaylist(input: $input)\n  }\n',
): (typeof documents)['\n  mutation RemoveClimbFromPlaylist($input: RemoveClimbFromPlaylistInput!) {\n    removeClimbFromPlaylist(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ReorderPlaylistClimb($input: ReorderPlaylistClimbInput!) {\n    reorderPlaylistClimb(input: $input)\n  }\n',
): (typeof documents)['\n  mutation ReorderPlaylistClimb($input: ReorderPlaylistClimbInput!) {\n    reorderPlaylistClimb(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPlaylistClimbs($input: GetPlaylistClimbsInput!) {\n    playlistClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        myDifficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      unfilteredCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetPlaylistClimbs($input: GetPlaylistClimbsInput!) {\n    playlistClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        myDifficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      unfilteredCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPlaylistSetters($input: PlaylistSettersInput!) {\n    playlistSetters(input: $input) {\n      username\n      climbCount\n    }\n  }\n',
): (typeof documents)['\n  query GetPlaylistSetters($input: PlaylistSettersInput!) {\n    playlistSetters(input: $input) {\n      username\n      climbCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query DiscoverPlaylists($input: DiscoverPlaylistsInput!) {\n    discoverPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        name\n        description\n        color\n        icon\n        createdAt\n        updatedAt\n        climbCount\n        creatorId\n        creatorName\n        primaryLayoutId\n        isGeneratedRecommendation\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query DiscoverPlaylists($input: DiscoverPlaylistsInput!) {\n    discoverPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        name\n        description\n        color\n        icon\n        createdAt\n        updatedAt\n        climbCount\n        creatorId\n        creatorName\n        primaryLayoutId\n        isGeneratedRecommendation\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPlaylistScopeCounts($input: PlaylistScopeCountsInput!) {\n    playlistScopeCounts(input: $input) {\n      boardType\n      layoutId\n      layoutCount\n      boardTypeCount\n      allBoardsCount\n      otherLayouts {\n        layoutId\n        layoutName\n        count\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetPlaylistScopeCounts($input: PlaylistScopeCountsInput!) {\n    playlistScopeCounts(input: $input) {\n      boardType\n      layoutId\n      layoutCount\n      boardTypeCount\n      allBoardsCount\n      otherLayouts {\n        layoutId\n        layoutName\n        count\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPlaylistCreators($input: GetPlaylistCreatorsInput!) {\n    playlistCreators(input: $input) {\n      userId\n      displayName\n      playlistCount\n    }\n  }\n',
): (typeof documents)['\n  query GetPlaylistCreators($input: GetPlaylistCreatorsInput!) {\n    playlistCreators(input: $input) {\n      userId\n      displayName\n      playlistCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UpdatePlaylistLastAccessed($playlistId: ID!) {\n    updatePlaylistLastAccessed(playlistId: $playlistId)\n  }\n',
): (typeof documents)['\n  mutation UpdatePlaylistLastAccessed($playlistId: ID!) {\n    updatePlaylistLastAccessed(playlistId: $playlistId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SearchPlaylists($input: SearchPlaylistsInput!) {\n    searchPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        primaryLayoutId\n        layoutName\n        name\n        description\n        color\n        icon\n        climbCount\n        creatorId\n        creatorName\n        isGeneratedRecommendation\n        createdAt\n        updatedAt\n        generatedKind\n        generatedAngle\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n      creators {\n        userId\n        displayName\n        avatarUrl\n        playlistCount\n      }\n    }\n  }\n',
): (typeof documents)['\n  query SearchPlaylists($input: SearchPlaylistsInput!) {\n    searchPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        primaryLayoutId\n        layoutName\n        name\n        description\n        color\n        icon\n        climbCount\n        creatorId\n        creatorName\n        isGeneratedRecommendation\n        createdAt\n        updatedAt\n        generatedKind\n        generatedAngle\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n      creators {\n        userId\n        displayName\n        avatarUrl\n        playlistCount\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation FollowPlaylist($input: FollowPlaylistInput!) {\n    followPlaylist(input: $input)\n  }\n',
): (typeof documents)['\n  mutation FollowPlaylist($input: FollowPlaylistInput!) {\n    followPlaylist(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UnfollowPlaylist($input: FollowPlaylistInput!) {\n    unfollowPlaylist(input: $input)\n  }\n',
): (typeof documents)['\n  mutation UnfollowPlaylist($input: FollowPlaylistInput!) {\n    unfollowPlaylist(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetSmartPlaylist($input: GetSmartPlaylistInput!) {\n    smartPlaylist(input: $input) {\n      meta {\n        type\n        userId\n        userName\n        userAvatar\n        climbCount\n      }\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        myDifficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      unfilteredCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetSmartPlaylist($input: GetSmartPlaylistInput!) {\n    smartPlaylist(input: $input) {\n      meta {\n        type\n        userId\n        userName\n        userAvatar\n        climbCount\n      }\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        myDifficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      unfilteredCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMySmartPlaylistCounts {\n    mySmartPlaylistCounts {\n      type\n      count\n    }\n  }\n',
): (typeof documents)['\n  query GetMySmartPlaylistCounts {\n    mySmartPlaylistCounts {\n      type\n      count\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMyDraftClimbCount {\n    myDraftClimbCount\n  }\n',
): (typeof documents)['\n  query GetMyDraftClimbCount {\n    myDraftClimbCount\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SavePlaylist($input: SavePlaylistInput!) {\n    savePlaylist(input: $input)\n  }\n',
): (typeof documents)['\n  mutation SavePlaylist($input: SavePlaylistInput!) {\n    savePlaylist(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UnsavePlaylist($input: SavePlaylistInput!) {\n    unsavePlaylist(input: $input)\n  }\n',
): (typeof documents)['\n  mutation UnsavePlaylist($input: SavePlaylistInput!) {\n    unsavePlaylist(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  query GetLibraryPlaylists($input: GetAllUserPlaylistsInput!) {\n    allUserPlaylists(input: $input) {\n      playlists {\n        ...PlaylistFields\n        creator {\n          userId\n          displayName\n          avatarUrl\n        }\n        primaryLayoutId\n        layoutName\n      }\n      totalCount\n      hasMore\n      otherBoardsCount\n    }\n  }\n',
): (typeof documents)['\n  \n  query GetLibraryPlaylists($input: GetAllUserPlaylistsInput!) {\n    allUserPlaylists(input: $input) {\n      playlists {\n        ...PlaylistFields\n        creator {\n          userId\n          displayName\n          avatarUrl\n        }\n        primaryLayoutId\n        layoutName\n      }\n      totalCount\n      hasMore\n      otherBoardsCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserPublicPlaylists($input: UserPublicPlaylistsInput!) {\n    userPublicPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        name\n        description\n        color\n        icon\n        createdAt\n        updatedAt\n        climbCount\n        creatorId\n        creatorName\n        creator {\n          userId\n          displayName\n          avatarUrl\n        }\n        saveCount\n        primaryLayoutId\n        layoutName\n        isGeneratedRecommendation\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetUserPublicPlaylists($input: UserPublicPlaylistsInput!) {\n    userPublicPlaylists(input: $input) {\n      playlists {\n        id\n        uuid\n        boardType\n        layoutId\n        name\n        description\n        color\n        icon\n        createdAt\n        updatedAt\n        climbCount\n        creatorId\n        creatorName\n        creator {\n          userId\n          displayName\n          avatarUrl\n        }\n        saveCount\n        primaryLayoutId\n        layoutName\n        isGeneratedRecommendation\n        gradeSummary {\n          gradedClimbCount\n          p10Difficulty\n          p90Difficulty\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query PrivacySettings {\n    privacySettings {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n',
): (typeof documents)['\n  query PrivacySettings {\n    privacySettings {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UpdatePrivacySettings($input: UpdatePrivacySettingsInput!) {\n    updatePrivacySettings(input: $input) {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n',
): (typeof documents)['\n  mutation UpdatePrivacySettings($input: UpdatePrivacySettingsInput!) {\n    updatePrivacySettings(input: $input) {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetAnonymousOnForeignBoards($enabled: Boolean!) {\n    setAnonymousOnForeignBoards(enabled: $enabled) {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n',
): (typeof documents)['\n  mutation SetAnonymousOnForeignBoards($enabled: Boolean!) {\n    setAnonymousOnForeignBoards(enabled: $enabled) {\n      isPrivate\n      privacyRevision\n      defaultSessionAudience\n      anonymousOnForeignBoards\n      enabled\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query IncomingFollowRequests {\n    incomingFollowRequests {\n      requesterId\n      recipientId\n      createdAt\n      displayName\n      avatarUrl\n    }\n  }\n',
): (typeof documents)['\n  query IncomingFollowRequests {\n    incomingFollowRequests {\n      requesterId\n      recipientId\n      createdAt\n      displayName\n      avatarUrl\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query PrivacyRelationship($userId: ID!) {\n    privacyRelationship(userId: $userId) {\n      userId\n      isPrivate\n      isFollowing\n      requestPending\n    }\n  }\n',
): (typeof documents)['\n  query PrivacyRelationship($userId: ID!) {\n    privacyRelationship(userId: $userId) {\n      userId\n      isPrivate\n      isFollowing\n      requestPending\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RequestFollow($userId: ID!) {\n    requestFollow(userId: $userId) {\n      userId\n      isPrivate\n      isFollowing\n      requestPending\n    }\n  }\n',
): (typeof documents)['\n  mutation RequestFollow($userId: ID!) {\n    requestFollow(userId: $userId) {\n      userId\n      isPrivate\n      isFollowing\n      requestPending\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation CancelFollowRequest($userId: ID!) {\n    cancelFollowRequest(userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation CancelFollowRequest($userId: ID!) {\n    cancelFollowRequest(userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ApproveFollowRequest($userId: ID!) {\n    approveFollowRequest(userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation ApproveFollowRequest($userId: ID!) {\n    approveFollowRequest(userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeclineFollowRequest($userId: ID!) {\n    declineFollowRequest(userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation DeclineFollowRequest($userId: ID!) {\n    declineFollowRequest(userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RemoveFollower($userId: ID!) {\n    removeFollower(userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation RemoveFollower($userId: ID!) {\n    removeFollower(userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetContentAudience($input: SetContentAudienceInput!) {\n    setContentAudience(input: $input)\n  }\n',
): (typeof documents)['\n  mutation SetContentAudience($input: SetContentAudienceInput!) {\n    setContentAudience(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ContentAudience($entityType: PrivacyContentType!, $entityId: ID!) {\n    contentAudience(entityType: $entityType, entityId: $entityId) {\n      audience\n      isExplicit\n      canEdit\n    }\n  }\n',
): (typeof documents)['\n  query ContentAudience($entityType: PrivacyContentType!, $entityId: ID!) {\n    contentAudience(entityType: $entityType, entityId: $entityId) {\n      audience\n      isExplicit\n      canEdit\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ResourcePrivacy($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    resourcePrivacy(kind: $kind, resourceId: $resourceId) {\n      kind\n      resourceId\n      ownerId\n      audience\n      locationAudience\n      inheritFollowers\n      listedToFollowers\n      revision\n    }\n  }\n',
): (typeof documents)['\n  query ResourcePrivacy($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    resourcePrivacy(kind: $kind, resourceId: $resourceId) {\n      kind\n      resourceId\n      ownerId\n      audience\n      locationAudience\n      inheritFollowers\n      listedToFollowers\n      revision\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UpdateResourcePrivacy($input: UpdateResourcePrivacyInput!) {\n    updateResourcePrivacy(input: $input) {\n      kind\n      resourceId\n      ownerId\n      audience\n      locationAudience\n      inheritFollowers\n      listedToFollowers\n      revision\n    }\n  }\n',
): (typeof documents)['\n  mutation UpdateResourcePrivacy($input: UpdateResourcePrivacyInput!) {\n    updateResourcePrivacy(input: $input) {\n      kind\n      resourceId\n      ownerId\n      audience\n      locationAudience\n      inheritFollowers\n      listedToFollowers\n      revision\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ResourceAccessRequests($kind: PrivacyResourceKind!, $resourceId: ID!, $offset: Int, $userIds: [ID!]) {\n    resourceAccessRequests(kind: $kind, resourceId: $resourceId, offset: $offset, userIds: $userIds) {\n      userId\n      status\n      invitedBy\n      displayName\n      avatarUrl\n    }\n  }\n',
): (typeof documents)['\n  query ResourceAccessRequests($kind: PrivacyResourceKind!, $resourceId: ID!, $offset: Int, $userIds: [ID!]) {\n    resourceAccessRequests(kind: $kind, resourceId: $resourceId, offset: $offset, userIds: $userIds) {\n      userId\n      status\n      invitedBy\n      displayName\n      avatarUrl\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ApproveResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    approveResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation ApproveResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    approveResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RevokeResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    revokeResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation RevokeResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    revokeResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RequestResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    requestResourceAccess(kind: $kind, resourceId: $resourceId)\n  }\n',
): (typeof documents)['\n  mutation RequestResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    requestResourceAccess(kind: $kind, resourceId: $resourceId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeclineResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    declineResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation DeclineResourceAccess($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    declineResourceAccess(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation CancelResourceAccessRequest($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    cancelResourceAccessRequest(kind: $kind, resourceId: $resourceId)\n  }\n',
): (typeof documents)['\n  mutation CancelResourceAccessRequest($kind: PrivacyResourceKind!, $resourceId: ID!) {\n    cancelResourceAccessRequest(kind: $kind, resourceId: $resourceId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation InviteResourceMember($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    inviteResourceMember(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation InviteResourceMember($kind: PrivacyResourceKind!, $resourceId: ID!, $userId: ID!) {\n    inviteResourceMember(kind: $kind, resourceId: $resourceId, userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ProfilePrivacy($userId: ID!) {\n    publicProfile(userId: $userId) {\n      isPrivate\n      canViewActivity\n    }\n  }\n',
): (typeof documents)['\n  query ProfilePrivacy($userId: ID!) {\n    publicProfile(userId: $userId) {\n      isPrivate\n      canViewActivity\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BoardShareLink($boardUuid: ID!) {\n    boardShareLink(boardUuid: $boardUuid) {\n      boardUuid\n      token\n      path\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  query BoardShareLink($boardUuid: ID!) {\n    boardShareLink(boardUuid: $boardUuid) {\n      boardUuid\n      token\n      path\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ResetBoardShareLink($boardUuid: ID!) {\n    resetBoardShareLink(boardUuid: $boardUuid) {\n      boardUuid\n      token\n      path\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  mutation ResetBoardShareLink($boardUuid: ID!) {\n    resetBoardShareLink(boardUuid: $boardUuid) {\n      boardUuid\n      token\n      path\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RedeemBoardShareLink($token: String!) {\n    redeemBoardShareLink(token: $token) {\n      boardUuid\n      slug\n    }\n  }\n',
): (typeof documents)['\n  mutation RedeemBoardShareLink($token: String!) {\n    redeemBoardShareLink(token: $token) {\n      boardUuid\n      slug\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BoardShareLinkPreview($token: String!) {\n    boardShareLinkPreview(token: $token) {\n      name\n    }\n  }\n',
): (typeof documents)['\n  query BoardShareLinkPreview($token: String!) {\n    boardShareLinkPreview(token: $token) {\n      name\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BoardShareLinkEligibility($token: String!) {\n    boardShareLinkPreview(token: $token) {\n      name\n      boardType\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n',
): (typeof documents)['\n  query BoardShareLinkEligibility($token: String!) {\n    boardShareLinkPreview(token: $token) {\n      name\n      boardType\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment ProfileBenchmarkSetupFields on ProfileBenchmarkSetup {\n    boardType\n    layoutId\n    angle\n    benchmarkTerm\n    sizeId\n    setIds\n    done\n    total\n    firstSendsInPeriod\n    completedGradesInPeriod\n  }\n\n  fragment ProfileBenchmarkGradeFields on ProfileBenchmarkGrade {\n    difficulty\n    done\n    total\n    completedOn\n  }\n\n  query GetProfileBenchmarks($userId: ID!, $input: ProfileBenchmarksInput!) {\n    profileBenchmarks(userId: $userId, input: $input) {\n      setup {\n        ...ProfileBenchmarkSetupFields\n      }\n      setups {\n        ...ProfileBenchmarkSetupFields\n      }\n      grades {\n        ...ProfileBenchmarkGradeFields\n      }\n      overall {\n        done\n        total\n      }\n      closest {\n        ...ProfileBenchmarkGradeFields\n      }\n      period {\n        month\n        year\n        firstSends\n        examples {\n          boardType\n          layoutId\n          climbUuid\n          climbName\n          angle\n          difficulty\n          status\n          climbedAt\n          date\n          frames\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n        }\n        completedGrades\n      }\n      timeZone\n    }\n  }\n',
): (typeof documents)['\n  fragment ProfileBenchmarkSetupFields on ProfileBenchmarkSetup {\n    boardType\n    layoutId\n    angle\n    benchmarkTerm\n    sizeId\n    setIds\n    done\n    total\n    firstSendsInPeriod\n    completedGradesInPeriod\n  }\n\n  fragment ProfileBenchmarkGradeFields on ProfileBenchmarkGrade {\n    difficulty\n    done\n    total\n    completedOn\n  }\n\n  query GetProfileBenchmarks($userId: ID!, $input: ProfileBenchmarksInput!) {\n    profileBenchmarks(userId: $userId, input: $input) {\n      setup {\n        ...ProfileBenchmarkSetupFields\n      }\n      setups {\n        ...ProfileBenchmarkSetupFields\n      }\n      grades {\n        ...ProfileBenchmarkGradeFields\n      }\n      overall {\n        done\n        total\n      }\n      closest {\n        ...ProfileBenchmarkGradeFields\n      }\n      period {\n        month\n        year\n        firstSends\n        examples {\n          boardType\n          layoutId\n          climbUuid\n          climbName\n          angle\n          difficulty\n          status\n          climbedAt\n          date\n          frames\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n        }\n        completedGrades\n      }\n      timeZone\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment ProfileGradeRefFields on ProfileGradeRef {\n    difficulty\n    boardType\n  }\n\n  fragment ProfileSummaryTotalsFields on ProfileSummaryTotals {\n    ticks\n    sends\n    flashes\n    sessions\n    climbingDays\n    hardest {\n      ...ProfileGradeRefFields\n    }\n    hasImportedTicks\n  }\n\n  fragment ProfileGradePyramidRowFields on ProfileGradePyramidRow {\n    difficulty\n    boardType\n    sends\n    flashes\n  }\n\n  fragment ProfileTopSendFields on ProfileTopSend {\n    boardType\n    layoutId\n    climbUuid\n    climbName\n    angle\n    isMirror\n    difficulty\n    status\n    climbedAt\n    date\n    frames\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n\n  query GetProfileSummary($userId: ID!, $input: ProfileSummaryInput!) {\n    profileSummary(userId: $userId, input: $input) {\n      scope {\n        period\n        month\n        year\n        requestedPeriod\n        requestedMonth\n        requestedYear\n        fellBackToAllTime\n        boardType\n        layoutId\n        availableMonths\n        availableYears\n        timeZone\n      }\n      hero {\n        key\n        params {\n          sends\n          sessions\n          climbingDays\n          month\n          year\n          hardest {\n            ...ProfileGradeRefFields\n          }\n        }\n      }\n      totals {\n        ...ProfileSummaryTotalsFields\n      }\n      boards {\n        boardType\n        layoutId\n        sends\n        ticks\n      }\n      angles {\n        angle\n        sends\n        ticks\n      }\n      gradePyramid {\n        ...ProfileGradePyramidRowFields\n      }\n      topSends {\n        ...ProfileTopSendFields\n      }\n      monthSeries {\n        month\n        sends\n        flashes\n        ticks\n        hardest {\n          ...ProfileGradeRefFields\n        }\n        climbingDays\n      }\n      weekSeries {\n        weekStart\n        sends\n        ticks\n        sessions\n        climbingDays\n      }\n      consistency {\n        activeWeeks\n        totalWeeks\n      }\n      focusMonth\n      recap {\n        month\n        kind\n        totals {\n          ...ProfileSummaryTotalsFields\n        }\n        grades {\n          ...ProfileGradePyramidRowFields\n        }\n        topSend {\n          ...ProfileTopSendFields\n        }\n        sessions {\n          key\n          date\n          startedAt\n          ticks\n          tiles {\n            difficulty\n            status\n            boardType\n          }\n        }\n      }\n      yearRecap {\n        year\n        status\n        sends\n        recap {\n          year\n          totals {\n            ...ProfileSummaryTotalsFields\n          }\n          months {\n            month\n            sends\n            climbingDays\n          }\n          climbedDates\n          busiestDay {\n            date\n            sends\n          }\n          boards {\n            boardType\n            sends\n          }\n          topBoard {\n            boardType\n            layoutId\n            sends\n            climbingDays\n            angle\n            everySendAtAngle\n            others {\n              boardType\n              layoutId\n              sends\n            }\n          }\n          topSends {\n            ...ProfileTopSendFields\n          }\n          grades {\n            ...ProfileGradePyramidRowFields\n          }\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  fragment ProfileGradeRefFields on ProfileGradeRef {\n    difficulty\n    boardType\n  }\n\n  fragment ProfileSummaryTotalsFields on ProfileSummaryTotals {\n    ticks\n    sends\n    flashes\n    sessions\n    climbingDays\n    hardest {\n      ...ProfileGradeRefFields\n    }\n    hasImportedTicks\n  }\n\n  fragment ProfileGradePyramidRowFields on ProfileGradePyramidRow {\n    difficulty\n    boardType\n    sends\n    flashes\n  }\n\n  fragment ProfileTopSendFields on ProfileTopSend {\n    boardType\n    layoutId\n    climbUuid\n    climbName\n    angle\n    isMirror\n    difficulty\n    status\n    climbedAt\n    date\n    frames\n    renderBoard {\n      layoutId\n      sizeId\n      setIds\n    }\n  }\n\n  query GetProfileSummary($userId: ID!, $input: ProfileSummaryInput!) {\n    profileSummary(userId: $userId, input: $input) {\n      scope {\n        period\n        month\n        year\n        requestedPeriod\n        requestedMonth\n        requestedYear\n        fellBackToAllTime\n        boardType\n        layoutId\n        availableMonths\n        availableYears\n        timeZone\n      }\n      hero {\n        key\n        params {\n          sends\n          sessions\n          climbingDays\n          month\n          year\n          hardest {\n            ...ProfileGradeRefFields\n          }\n        }\n      }\n      totals {\n        ...ProfileSummaryTotalsFields\n      }\n      boards {\n        boardType\n        layoutId\n        sends\n        ticks\n      }\n      angles {\n        angle\n        sends\n        ticks\n      }\n      gradePyramid {\n        ...ProfileGradePyramidRowFields\n      }\n      topSends {\n        ...ProfileTopSendFields\n      }\n      monthSeries {\n        month\n        sends\n        flashes\n        ticks\n        hardest {\n          ...ProfileGradeRefFields\n        }\n        climbingDays\n      }\n      weekSeries {\n        weekStart\n        sends\n        ticks\n        sessions\n        climbingDays\n      }\n      consistency {\n        activeWeeks\n        totalWeeks\n      }\n      focusMonth\n      recap {\n        month\n        kind\n        totals {\n          ...ProfileSummaryTotalsFields\n        }\n        grades {\n          ...ProfileGradePyramidRowFields\n        }\n        topSend {\n          ...ProfileTopSendFields\n        }\n        sessions {\n          key\n          date\n          startedAt\n          ticks\n          tiles {\n            difficulty\n            status\n            boardType\n          }\n        }\n      }\n      yearRecap {\n        year\n        status\n        sends\n        recap {\n          year\n          totals {\n            ...ProfileSummaryTotalsFields\n          }\n          months {\n            month\n            sends\n            climbingDays\n          }\n          climbedDates\n          busiestDay {\n            date\n            sends\n          }\n          boards {\n            boardType\n            sends\n          }\n          topBoard {\n            boardType\n            layoutId\n            sends\n            climbingDays\n            angle\n            everySendAtAngle\n            others {\n              boardType\n              layoutId\n              sends\n            }\n          }\n          topSends {\n            ...ProfileTopSendFields\n          }\n          grades {\n            ...ProfileGradePyramidRowFields\n          }\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation CreateProfileRecapShareLink($input: ProfileRecapShareLinkInput!) {\n    createProfileRecapShareLink(input: $input) {\n      url\n      expiresAt\n    }\n  }\n',
): (typeof documents)['\n  mutation CreateProfileRecapShareLink($input: ProfileRecapShareLinkInput!) {\n    createProfileRecapShareLink(input: $input) {\n      url\n      expiresAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment ProfileChartBars on ProfileChartBar {\n    key\n    label\n    segments {\n      key\n      label\n      value\n    }\n  }\n\n  query GetProfileCharts($userId: ID!, $input: ProfileSummaryInput!) {\n    profileSummary(userId: $userId, input: $input) {\n      charts {\n        activityCount\n        layoutNames {\n          key\n          label\n        }\n        weeklyBars {\n          ...ProfileChartBars\n        }\n        overviewBars {\n          ...ProfileChartBars\n        }\n        aggregatedStackedBars {\n          bars {\n            ...ProfileChartBars\n          }\n          legend {\n            key\n            label\n          }\n        }\n        aggregatedFlashRedpointBars {\n          key\n          label\n          values {\n            key\n            label\n            value\n          }\n        }\n        vPointsTimeline {\n          weekLabels\n          series {\n            layoutKey\n            displayName\n            data\n          }\n          totalPoints\n        }\n        activityHeatmap {\n          weeks\n          startDate\n          endDate\n          maxCount\n          days {\n            date\n            count\n          }\n        }\n        hardestSend {\n          label\n          difficulty\n        }\n        hardestFlash {\n          label\n          difficulty\n        }\n        periodComparison {\n          mode\n          current {\n            sends\n            startDate\n            endDate\n          }\n          previous {\n            sends\n            startDate\n            endDate\n          }\n          sendsDelta\n          sendsPercentChange\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  fragment ProfileChartBars on ProfileChartBar {\n    key\n    label\n    segments {\n      key\n      label\n      value\n    }\n  }\n\n  query GetProfileCharts($userId: ID!, $input: ProfileSummaryInput!) {\n    profileSummary(userId: $userId, input: $input) {\n      charts {\n        activityCount\n        layoutNames {\n          key\n          label\n        }\n        weeklyBars {\n          ...ProfileChartBars\n        }\n        overviewBars {\n          ...ProfileChartBars\n        }\n        aggregatedStackedBars {\n          bars {\n            ...ProfileChartBars\n          }\n          legend {\n            key\n            label\n          }\n        }\n        aggregatedFlashRedpointBars {\n          key\n          label\n          values {\n            key\n            label\n            value\n          }\n        }\n        vPointsTimeline {\n          weekLabels\n          series {\n            layoutKey\n            displayName\n            data\n          }\n          totalPoints\n        }\n        activityHeatmap {\n          weeks\n          startDate\n          endDate\n          maxCount\n          days {\n            date\n            count\n          }\n        }\n        hardestSend {\n          label\n          difficulty\n        }\n        hardestFlash {\n          label\n          difficulty\n        }\n        periodComparison {\n          mode\n          current {\n            sends\n            startDate\n            endDate\n          }\n          previous {\n            sends\n            startDate\n            endDate\n          }\n          sendsDelta\n          sendsPercentChange\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetClimbProposals($input: GetClimbProposalsInput!) {\n    climbProposals(input: $input) {\n      proposals {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetClimbProposals($input: GetClimbProposalsInput!) {\n    climbProposals(input: $input) {\n      proposals {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetClimbCommunityStatus($climbUuid: String!, $boardType: String!, $angle: Int!) {\n    climbCommunityStatus(climbUuid: $climbUuid, boardType: $boardType, angle: $angle) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      freezeReason\n      openProposalCount\n      outlierAnalysis {\n        isOutlier\n        currentGrade\n        neighborAverage\n        neighborCount\n        gradeDifference\n      }\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  query GetClimbCommunityStatus($climbUuid: String!, $boardType: String!, $angle: Int!) {\n    climbCommunityStatus(climbUuid: $climbUuid, boardType: $boardType, angle: $angle) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      freezeReason\n      openProposalCount\n      outlierAnalysis {\n        isOutlier\n        currentGrade\n        neighborAverage\n        neighborCount\n        gradeDifference\n      }\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetBulkClimbCommunityStatus($climbUuids: [String!]!, $boardType: String!, $angle: Int!) {\n    bulkClimbCommunityStatus(climbUuids: $climbUuids, boardType: $boardType, angle: $angle) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      freezeReason\n      openProposalCount\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  query GetBulkClimbCommunityStatus($climbUuids: [String!]!, $boardType: String!, $angle: Int!) {\n    bulkClimbCommunityStatus(climbUuids: $climbUuids, boardType: $boardType, angle: $angle) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      freezeReason\n      openProposalCount\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BrowseProposals($input: BrowseProposalsInput!) {\n    browseProposals(input: $input) {\n      proposals {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query BrowseProposals($input: BrowseProposalsInput!) {\n    browseProposals(input: $input) {\n      proposals {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetClimbClassicStatus($climbUuid: String!, $boardType: String!) {\n    climbClassicStatus(climbUuid: $climbUuid, boardType: $boardType) {\n      climbUuid\n      boardType\n      isClassic\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  query GetClimbClassicStatus($climbUuid: String!, $boardType: String!) {\n    climbClassicStatus(climbUuid: $climbUuid, boardType: $boardType) {\n      climbUuid\n      boardType\n      isClassic\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation CreateProposal($input: CreateProposalInput!) {\n    createProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n',
): (typeof documents)['\n  mutation CreateProposal($input: CreateProposalInput!) {\n    createProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation VoteOnProposal($input: VoteOnProposalInput!) {\n    voteOnProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      resolvedAt\n      resolvedBy\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n',
): (typeof documents)['\n  mutation VoteOnProposal($input: VoteOnProposalInput!) {\n    voteOnProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      resolvedAt\n      resolvedBy\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ResolveProposal($input: ResolveProposalInput!) {\n    resolveProposal(input: $input) {\n      uuid\n      status\n      resolvedAt\n      resolvedBy\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n',
): (typeof documents)['\n  mutation ResolveProposal($input: ResolveProposalInput!) {\n    resolveProposal(input: $input) {\n      uuid\n      status\n      resolvedAt\n      resolvedBy\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeleteProposal($input: DeleteProposalInput!) {\n    deleteProposal(input: $input)\n  }\n',
): (typeof documents)['\n  mutation DeleteProposal($input: DeleteProposalInput!) {\n    deleteProposal(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ReportClimb($input: ReportClimbInput!) {\n    reportClimb(input: $input) {\n      status\n      proposal {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n    }\n  }\n',
): (typeof documents)['\n  mutation ReportClimb($input: ReportClimbInput!) {\n    reportClimb(input: $input) {\n      status\n      proposal {\n        uuid\n        climbUuid\n        boardType\n        angle\n        proposerId\n        proposerDisplayName\n        proposerAvatarUrl\n        type\n        proposedValue\n        currentValue\n        status\n        reason\n        resolvedAt\n        resolvedBy\n        createdAt\n        weightedUpvotes\n        weightedDownvotes\n        requiredUpvotes\n        userVote\n        climbName\n        frames\n        layoutId\n        climbSetterUsername\n        climbDifficulty\n        climbQualityAverage\n        climbAscensionistCount\n        climbDifficultyError\n        climbBenchmarkDifficulty\n        climbIsNoMatch\n        upvoterCount\n        commentCount\n        climbIsHidden\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetterOverrideCommunityStatus($input: SetterOverrideInput!) {\n    setterOverrideCommunityStatus(input: $input) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation SetterOverrideCommunityStatus($input: SetterOverrideInput!) {\n    setterOverrideCommunityStatus(input: $input) {\n      climbUuid\n      boardType\n      angle\n      communityGrade\n      isBenchmark\n      isClassic\n      isFrozen\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation FreezeClimb($input: FreezeClimbInput!) {\n    freezeClimb(input: $input)\n  }\n',
): (typeof documents)['\n  mutation FreezeClimb($input: FreezeClimbInput!) {\n    freezeClimb(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetCommunityRoles($boardType: String) {\n    communityRoles(boardType: $boardType) {\n      id\n      userId\n      userDisplayName\n      userAvatarUrl\n      role\n      boardType\n      grantedBy\n      grantedByDisplayName\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  query GetCommunityRoles($boardType: String) {\n    communityRoles(boardType: $boardType) {\n      id\n      userId\n      userDisplayName\n      userAvatarUrl\n      role\n      boardType\n      grantedBy\n      grantedByDisplayName\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMyRoles {\n    myRoles {\n      id\n      userId\n      role\n      boardType\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  query GetMyRoles {\n    myRoles {\n      id\n      userId\n      role\n      boardType\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation GrantRole($input: GrantRoleInput!) {\n    grantRole(input: $input) {\n      id\n      userId\n      userDisplayName\n      userAvatarUrl\n      role\n      boardType\n      grantedBy\n      grantedByDisplayName\n      createdAt\n    }\n  }\n',
): (typeof documents)['\n  mutation GrantRole($input: GrantRoleInput!) {\n    grantRole(input: $input) {\n      id\n      userId\n      userDisplayName\n      userAvatarUrl\n      role\n      boardType\n      grantedBy\n      grantedByDisplayName\n      createdAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RevokeRole($input: RevokeRoleInput!) {\n    revokeRole(input: $input)\n  }\n',
): (typeof documents)['\n  mutation RevokeRole($input: RevokeRoleInput!) {\n    revokeRole(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetCommunitySettings($scope: String!, $scopeKey: String!) {\n    communitySettings(scope: $scope, scopeKey: $scopeKey) {\n      id\n      scope\n      scopeKey\n      key\n      value\n      setBy\n      createdAt\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  query GetCommunitySettings($scope: String!, $scopeKey: String!) {\n    communitySettings(scope: $scope, scopeKey: $scopeKey) {\n      id\n      scope\n      scopeKey\n      key\n      value\n      setBy\n      createdAt\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SetCommunitySettings($input: SetCommunitySettingInput!) {\n    setCommunitySettings(input: $input) {\n      id\n      scope\n      scopeKey\n      key\n      value\n      setBy\n      createdAt\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation SetCommunitySettings($input: SetCommunitySettingInput!) {\n    setCommunitySettings(input: $input) {\n      id\n      scope\n      scopeKey\n      key\n      value\n      setBy\n      createdAt\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation ResolveProposalFeed($input: ResolveProposalInput!) {\n    resolveProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      resolvedAt\n      resolvedBy\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n',
): (typeof documents)['\n  mutation ResolveProposalFeed($input: ResolveProposalInput!) {\n    resolveProposal(input: $input) {\n      uuid\n      climbUuid\n      boardType\n      angle\n      proposerId\n      proposerDisplayName\n      proposerAvatarUrl\n      type\n      proposedValue\n      currentValue\n      status\n      reason\n      resolvedAt\n      resolvedBy\n      createdAt\n      weightedUpvotes\n      weightedDownvotes\n      requiredUpvotes\n      userVote\n      climbName\n      frames\n      layoutId\n      climbSetterUsername\n      climbDifficulty\n      climbQualityAverage\n      climbAscensionistCount\n      climbDifficultyError\n      climbBenchmarkDifficulty\n      climbIsNoMatch\n      upvoterCount\n      commentCount\n      climbIsHidden\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query PublicClimbRelatedContent($input: PublicClimbRelatedContentInput!) {\n    publicClimbRelatedContent(input: $input) {\n      similarStatus\n      nearbyStatus\n      nearbyGrade\n      betaStatus\n      betaHasMore\n      hostedVideoStatus\n      hostedVideoCount\n      similarClimbs {\n        uuid\n        name\n        setterUsername\n        angle\n        layoutId\n        frames\n        difficultyName\n        qualityAverage\n        ascensionistCount\n        compatibleSizeIds\n        requiredSetIds\n        characteristics\n        similarity\n        sharedHoldCount\n        candidateHoldCount\n        targetHoldCount\n      }\n      nearbyClimbs {\n        uuid\n        name\n        setterUsername\n        angle\n        layoutId\n        frames\n        difficultyName\n        qualityAverage\n        ascensionistCount\n        compatibleSizeIds\n        requiredSetIds\n        characteristics\n        similarity\n        sharedHoldCount\n        candidateHoldCount\n        targetHoldCount\n      }\n      betaLinks {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n',
): (typeof documents)['\n  query PublicClimbRelatedContent($input: PublicClimbRelatedContentInput!) {\n    publicClimbRelatedContent(input: $input) {\n      similarStatus\n      nearbyStatus\n      nearbyGrade\n      betaStatus\n      betaHasMore\n      hostedVideoStatus\n      hostedVideoCount\n      similarClimbs {\n        uuid\n        name\n        setterUsername\n        angle\n        layoutId\n        frames\n        difficultyName\n        qualityAverage\n        ascensionistCount\n        compatibleSizeIds\n        requiredSetIds\n        characteristics\n        similarity\n        sharedHoldCount\n        candidateHoldCount\n        targetHoldCount\n      }\n      nearbyClimbs {\n        uuid\n        name\n        setterUsername\n        angle\n        layoutId\n        frames\n        difficultyName\n        qualityAverage\n        ascensionistCount\n        compatibleSizeIds\n        requiredSetIds\n        characteristics\n        similarity\n        sharedHoldCount\n        candidateHoldCount\n        targetHoldCount\n      }\n      betaLinks {\n        climbUuid\n        link\n        foreignUsername\n        angle\n        thumbnail\n        isListed\n        createdAt\n        tickUuid\n        boardId\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetPublicProfile($userId: ID!) {\n    publicProfile(userId: $userId) {\n      id\n      displayName\n      avatarUrl\n      instagramUrl\n      followerCount\n      followingCount\n      isFollowedByMe\n      contributionStanding {\n        rung\n        lifetimePoints\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetPublicProfile($userId: ID!) {\n    publicProfile(userId: $userId) {\n      id\n      displayName\n      avatarUrl\n      instagramUrl\n      followerCount\n      followingCount\n      isFollowedByMe\n      contributionStanding {\n        rung\n        lifetimePoints\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query QaPreviews($prNumbers: [Int!]!, $includeBuilding: Boolean) {\n    qaPreviews(prNumbers: $prNumbers, includeBuilding: $includeBuilding) {\n      prNumber\n      branch\n      title\n      url\n      author\n      isDraft\n      headSha\n      headCommittedAt\n      updatedAt\n      risk\n      riskReason\n      testPlan\n      testPlanSteps\n      otaBuild\n      labels {\n        name\n        color\n      }\n      myLatestVerdict {\n        id\n        prNumber\n        branch\n        verdict\n        comment\n        headSha\n        createdAt\n        githubCommentUrl\n      }\n    }\n  }\n',
): (typeof documents)['\n  query QaPreviews($prNumbers: [Int!]!, $includeBuilding: Boolean) {\n    qaPreviews(prNumbers: $prNumbers, includeBuilding: $includeBuilding) {\n      prNumber\n      branch\n      title\n      url\n      author\n      isDraft\n      headSha\n      headCommittedAt\n      updatedAt\n      risk\n      riskReason\n      testPlan\n      testPlanSteps\n      otaBuild\n      labels {\n        name\n        color\n      }\n      myLatestVerdict {\n        id\n        prNumber\n        branch\n        verdict\n        comment\n        headSha\n        createdAt\n        githubCommentUrl\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SubmitQaVerdict($input: SubmitQaVerdictInput!) {\n    submitQaVerdict(input: $input) {\n      id\n      prNumber\n      branch\n      verdict\n      comment\n      headSha\n      createdAt\n      githubCommentUrl\n    }\n  }\n',
): (typeof documents)['\n  mutation SubmitQaVerdict($input: SubmitQaVerdictInput!) {\n    submitQaVerdict(input: $input) {\n      id\n      prNumber\n      branch\n      verdict\n      comment\n      headSha\n      createdAt\n      githubCommentUrl\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query MobileReleaseStatus($input: MobileReleaseStatusInput!) {\n    mobileReleaseStatus(input: $input) {\n      channel\n      branch\n      updateId\n      runtimeVersion\n      isEmbeddedLaunch\n      automaticCanary\n      canaryCheckedAt\n    }\n  }\n',
): (typeof documents)['\n  query MobileReleaseStatus($input: MobileReleaseStatusInput!) {\n    mobileReleaseStatus(input: $input) {\n      channel\n      branch\n      updateId\n      runtimeVersion\n      isEmbeddedLaunch\n      automaticCanary\n      canaryCheckedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query ProposalReportReleaseContexts($proposalUuid: ID!) {\n    proposalReportReleaseContexts(proposalUuid: $proposalUuid) {\n      commentUuid\n      releaseContext {\n        channel\n        branch\n        updateId\n        runtimeVersion\n        isEmbeddedLaunch\n        automaticCanary\n        canaryCheckedAt\n      }\n    }\n  }\n',
): (typeof documents)['\n  query ProposalReportReleaseContexts($proposalUuid: ID!) {\n    proposalReportReleaseContexts(proposalUuid: $proposalUuid) {\n      commentUuid\n      releaseContext {\n        channel\n        branch\n        updateId\n        runtimeVersion\n        isEmbeddedLaunch\n        automaticCanary\n        canaryCheckedAt\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SavedClimbDocuments($boardType: String!, $layoutId: Int!, $climbUuid: ID!, $sprayWallUuid: ID) {\n    syncClimbDocuments(\n      boardType: $boardType\n      layoutId: $layoutId\n      climbUuid: $climbUuid\n      sprayWallUuid: $sprayWallUuid\n    ) {\n      viewerId\n      climb\n      stats\n    }\n  }\n',
): (typeof documents)['\n  query SavedClimbDocuments($boardType: String!, $layoutId: Int!, $climbUuid: ID!, $sprayWallUuid: ID) {\n    syncClimbDocuments(\n      boardType: $boardType\n      layoutId: $layoutId\n      climbUuid: $climbUuid\n      sprayWallUuid: $sprayWallUuid\n    ) {\n      viewerId\n      climb\n      stats\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetSessionWorkouts($sessionId: ID!) {\n    sessionWorkouts(sessionId: $sessionId) {\n      userId\n      displayName\n      avatarUrl\n      offPlan\n      offPlanTickUuids\n      updatedAt\n      stages {\n        id\n        kind\n        isCoolDown\n        targetGrade\n        repsPerSet\n        sets\n        intervalSeconds\n        restSeconds\n        tally {\n          sent\n          attempts\n          skipped\n          climbs\n        }\n        climbs {\n          queueItemUuid\n          climbUuid\n          angle\n          isMirror\n          name\n          grade\n          boardType\n          layoutId\n          frames\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          reps\n          tickUuids\n          skipped\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetSessionWorkouts($sessionId: ID!) {\n    sessionWorkouts(sessionId: $sessionId) {\n      userId\n      displayName\n      avatarUrl\n      offPlan\n      offPlanTickUuids\n      updatedAt\n      stages {\n        id\n        kind\n        isCoolDown\n        targetGrade\n        repsPerSet\n        sets\n        intervalSeconds\n        restSeconds\n        tally {\n          sent\n          attempts\n          skipped\n          climbs\n        }\n        climbs {\n          queueItemUuid\n          climbUuid\n          angle\n          isMirror\n          name\n          grade\n          boardType\n          layoutId\n          frames\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          reps\n          tickUuids\n          skipped\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetSessionWorkoutHeadlines($sessionIds: [ID!]!) {\n    sessionWorkoutHeadlines(sessionIds: $sessionIds) {\n      sessionId\n      userId\n      mainKind\n      mainTargetGrade\n      mainTargetBoardType\n      secondMainKind\n      blockCount\n      extraMainBlocks\n    }\n  }\n',
): (typeof documents)['\n  query GetSessionWorkoutHeadlines($sessionIds: [ID!]!) {\n    sessionWorkoutHeadlines(sessionIds: $sessionIds) {\n      sessionId\n      userId\n      mainKind\n      mainTargetGrade\n      mainTargetBoardType\n      secondMainKind\n      blockCount\n      extraMainBlocks\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMySmartPlaylistCountsForBoard($boardUuid: String!, $sizeId: Int, $angle: Int) {\n    mySmartPlaylistCounts(boardUuid: $boardUuid, sizeId: $sizeId, angle: $angle) {\n      type\n      count\n    }\n  }\n',
): (typeof documents)['\n  query GetMySmartPlaylistCountsForBoard($boardUuid: String!, $sizeId: Int, $angle: Int) {\n    mySmartPlaylistCounts(boardUuid: $boardUuid, sizeId: $sizeId, angle: $angle) {\n      type\n      count\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation FollowUser($input: FollowInput!) {\n    followUser(input: $input)\n  }\n',
): (typeof documents)['\n  mutation FollowUser($input: FollowInput!) {\n    followUser(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UnfollowUser($input: FollowInput!) {\n    unfollowUser(input: $input)\n  }\n',
): (typeof documents)['\n  mutation UnfollowUser($input: FollowInput!) {\n    unfollowUser(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetFollowers($input: FollowListInput!) {\n    followers(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetFollowers($input: FollowListInput!) {\n    followers(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetFollowing($input: FollowListInput!) {\n    following(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetFollowing($input: FollowListInput!) {\n    following(input: $input) {\n      users {\n        id\n        displayName\n        avatarUrl\n        followerCount\n        followingCount\n        isFollowedByMe\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query IsFollowing($userId: ID!) {\n    isFollowing(userId: $userId)\n  }\n',
): (typeof documents)['\n  query IsFollowing($userId: ID!) {\n    isFollowing(userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SearchUsers($input: SearchUsersInput!) {\n    searchUsers(input: $input) {\n      results {\n        user {\n          id\n          displayName\n          avatarUrl\n          followerCount\n          followingCount\n          isFollowedByMe\n        }\n        recentAscentCount\n        matchReason\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query SearchUsers($input: SearchUsersInput!) {\n    searchUsers(input: $input) {\n      results {\n        user {\n          id\n          displayName\n          avatarUrl\n          followerCount\n          followingCount\n          isFollowedByMe\n        }\n        recentAscentCount\n        matchReason\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetFollowingAscentsFeed($input: FollowingAscentsFeedInput) {\n    followingAscentsFeed(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        difficulty\n        difficultyName\n        isBenchmark\n        isNoMatch\n        comment\n        climbedAt\n        frames\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetFollowingAscentsFeed($input: FollowingAscentsFeedInput) {\n    followingAscentsFeed(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        difficulty\n        difficultyName\n        isBenchmark\n        isNoMatch\n        comment\n        climbedAt\n        frames\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetGlobalAscentsFeed($input: FollowingAscentsFeedInput) {\n    globalAscentsFeed(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        difficulty\n        difficultyName\n        isBenchmark\n        isNoMatch\n        comment\n        climbedAt\n        frames\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetGlobalAscentsFeed($input: FollowingAscentsFeedInput) {\n    globalAscentsFeed(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        difficulty\n        difficultyName\n        isBenchmark\n        isNoMatch\n        comment\n        climbedAt\n        frames\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetFollowingClimbAscents($input: FollowingClimbAscentsInput!) {\n    followingClimbAscents(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n        upvotes\n        downvotes\n        commentCount\n      }\n      hasMore\n      summary {\n        climberCount\n        senderCount\n        byAngle {\n          angle\n          climberCount\n          senderCount\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetFollowingClimbAscents($input: FollowingClimbAscentsInput!) {\n    followingClimbAscents(input: $input) {\n      items {\n        uuid\n        userId\n        userDisplayName\n        userAvatarUrl\n        climbUuid\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        comment\n        climbedAt\n        upvotes\n        downvotes\n        commentCount\n      }\n      hasMore\n      summary {\n        climberCount\n        senderCount\n        byAngle {\n          angle\n          climberCount\n          senderCount\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation FollowSetter($input: FollowSetterInput!) {\n    followSetter(input: $input)\n  }\n',
): (typeof documents)['\n  mutation FollowSetter($input: FollowSetterInput!) {\n    followSetter(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UnfollowSetter($input: FollowSetterInput!) {\n    unfollowSetter(input: $input)\n  }\n',
): (typeof documents)['\n  mutation UnfollowSetter($input: FollowSetterInput!) {\n    unfollowSetter(input: $input)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetSetterProfile($input: SetterProfileInput!) {\n    setterProfile(input: $input) {\n      username\n      climbCount\n      boardTypes\n      followerCount\n      isFollowedByMe\n      linkedUserId\n      linkedUserDisplayName\n      linkedUserAvatarUrl\n    }\n  }\n',
): (typeof documents)['\n  query GetSetterProfile($input: SetterProfileInput!) {\n    setterProfile(input: $input) {\n      username\n      climbCount\n      boardTypes\n      followerCount\n      isFollowedByMe\n      linkedUserId\n      linkedUserDisplayName\n      linkedUserAvatarUrl\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetSetterClimbsFull($input: SetterClimbsFullInput!) {\n    setterClimbsFull(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetSetterClimbsFull($input: SetterClimbsFullInput!) {\n    setterClimbsFull(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserClimbs($input: UserClimbsInput!) {\n    userClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n        is_draft\n        userId\n        updated_at\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetUserClimbs($input: UserClimbsInput!) {\n    userClimbs(input: $input) {\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n        is_draft\n        userId\n        updated_at\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SearchUsersAndSetters($input: SearchUsersInput!) {\n    searchUsersAndSetters(input: $input) {\n      results {\n        user {\n          id\n          displayName\n          avatarUrl\n          followerCount\n          followingCount\n          isFollowedByMe\n        }\n        setter {\n          username\n          climbCount\n          boardTypes\n          isFollowedByMe\n        }\n        recentAscentCount\n        matchReason\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query SearchUsersAndSetters($input: SearchUsersInput!) {\n    searchUsersAndSetters(input: $input) {\n      results {\n        user {\n          id\n          displayName\n          avatarUrl\n          followerCount\n          followingCount\n          isFollowedByMe\n        }\n        setter {\n          username\n          climbCount\n          boardTypes\n          isFollowedByMe\n        }\n        recentAscentCount\n        matchReason\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetFollowedAuthors {\n    followedAuthors {\n      setterUsernames\n      users {\n        userId\n        boardAccounts {\n          boardType\n          username\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetFollowedAuthors {\n    followedAuthors {\n      setterUsernames\n      users {\n        userId\n        boardAccounts {\n          boardType\n          username\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment SprayDetectionFields on SprayWallDetection {\n    id\n    wallUuid\n    versionId\n    status\n    modelVersion\n    error\n    createdAt\n    queuePosition\n    retryAt\n    finishedAt\n    result {\n      width\n      height\n      candidates {\n        cx\n        cy\n        r\n        confidence\n        outline\n      }\n    }\n  }\n',
): (typeof documents)['\n  fragment SprayDetectionFields on SprayWallDetection {\n    id\n    wallUuid\n    versionId\n    status\n    modelVersion\n    error\n    createdAt\n    queuePosition\n    retryAt\n    finishedAt\n    result {\n      width\n      height\n      candidates {\n        cx\n        cy\n        r\n        confidence\n        outline\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  query SprayDetection($wallUuid: ID!, $versionId: ID!) {\n    sprayWallDetectionForVersion(wallUuid: $wallUuid, versionId: $versionId) {\n      ...SprayDetectionFields\n    }\n  }\n',
): (typeof documents)['\n  \n  query SprayDetection($wallUuid: ID!, $versionId: ID!) {\n    sprayWallDetectionForVersion(wallUuid: $wallUuid, versionId: $versionId) {\n      ...SprayDetectionFields\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  mutation RequestSprayDetection($input: RequestSprayWallDetectionInput!) {\n    requestSprayWallDetection(input: $input) {\n      ...SprayDetectionFields\n    }\n  }\n',
): (typeof documents)['\n  \n  mutation RequestSprayDetection($input: RequestSprayWallDetectionInput!) {\n    requestSprayWallDetection(input: $input) {\n      ...SprayDetectionFields\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  \n  mutation RetrySprayDetection($id: ID!) {\n    retrySprayWallDetection(id: $id) {\n      ...SprayDetectionFields\n    }\n  }\n',
): (typeof documents)['\n  \n  mutation RetrySprayDetection($id: ID!) {\n    retrySprayWallDetection(id: $id) {\n      ...SprayDetectionFields\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query SprayWallImportProgress($wallUuids: [ID!]!) {\n    sprayWallImportProgress(wallUuids: $wallUuids) {\n      wallUuid\n      versionId\n      detectionId\n      stage\n      queuePosition\n      retryAt\n      resetOfWallUuid\n    }\n  }\n',
): (typeof documents)['\n  query SprayWallImportProgress($wallUuids: [ID!]!) {\n    sprayWallImportProgress(wallUuids: $wallUuids) {\n      wallUuid\n      versionId\n      detectionId\n      stage\n      queuePosition\n      retryAt\n      resetOfWallUuid\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetMyClimbOpinion($boardType: String!, $climbUuid: String!, $angle: Int!) {\n    getMyClimbOpinion(boardType: $boardType, climbUuid: $climbUuid, angle: $angle) {\n      boardType\n      climbUuid\n      angle\n      quality\n      difficulty\n      ratingUpdatedAt\n      difficultyUpdatedAt\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  query GetMyClimbOpinion($boardType: String!, $climbUuid: String!, $angle: Int!) {\n    getMyClimbOpinion(boardType: $boardType, climbUuid: $climbUuid, angle: $angle) {\n      boardType\n      climbUuid\n      angle\n      quality\n      difficulty\n      ratingUpdatedAt\n      difficultyUpdatedAt\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetTicks($input: GetTicksInput!) {\n    ticks(input: $input) {\n      uuid\n      climbUuid\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      currentOpinion {\n        boardType\n        climbUuid\n        angle\n        quality\n        difficulty\n        ratingUpdatedAt\n        difficultyUpdatedAt\n        updatedAt\n      }\n      effectiveQuality\n      difficulty\n      boardseshDifficulty\n      boardseshConfidence\n      isBenchmark\n      comment\n      climbedAt\n      upvotes\n      downvotes\n      commentCount\n    }\n  }\n',
): (typeof documents)['\n  query GetTicks($input: GetTicksInput!) {\n    ticks(input: $input) {\n      uuid\n      climbUuid\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      currentOpinion {\n        boardType\n        climbUuid\n        angle\n        quality\n        difficulty\n        ratingUpdatedAt\n        difficultyUpdatedAt\n        updatedAt\n      }\n      effectiveQuality\n      difficulty\n      boardseshDifficulty\n      boardseshConfidence\n      isBenchmark\n      comment\n      climbedAt\n      upvotes\n      downvotes\n      commentCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserTicks($userId: ID!, $boardType: String!) {\n    userTicks(userId: $userId, boardType: $boardType) {\n      climbUuid\n      angle\n      status\n      attemptCount\n      difficulty\n      effectiveDifficulty\n      climbedAt\n      layoutId\n      boardDisplayName\n    }\n  }\n',
): (typeof documents)['\n  query GetUserTicks($userId: ID!, $boardType: String!) {\n    userTicks(userId: $userId, boardType: $boardType) {\n      climbUuid\n      angle\n      status\n      attemptCount\n      difficulty\n      effectiveDifficulty\n      climbedAt\n      layoutId\n      boardDisplayName\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserTicksPage($userId: ID!, $boardType: String, $first: Int, $after: String) {\n    userTicksPage(userId: $userId, boardType: $boardType, first: $first, after: $after) {\n      items {\n        uuid\n        boardType\n        climbUuid\n        climbedAt\n        status\n        angle\n        isMirror\n        attemptCount\n        quality\n        difficulty\n        comment\n        boardDisplayName\n      }\n      nextCursor\n      requiresSignIn\n    }\n  }\n',
): (typeof documents)['\n  query GetUserTicksPage($userId: ID!, $boardType: String, $first: Int, $after: String) {\n    userTicksPage(userId: $userId, boardType: $boardType, first: $first, after: $after) {\n      items {\n        uuid\n        boardType\n        climbUuid\n        climbedAt\n        status\n        angle\n        isMirror\n        attemptCount\n        quality\n        difficulty\n        comment\n        boardDisplayName\n      }\n      nextCursor\n      requiresSignIn\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserTickCountsByBoard($userId: ID!) {\n    userTickCountsByBoard(userId: $userId) {\n      boardType\n      count\n    }\n  }\n',
): (typeof documents)['\n  query GetUserTickCountsByBoard($userId: ID!) {\n    userTickCountsByBoard(userId: $userId) {\n      boardType\n      count\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation SaveTick($input: SaveTickInput!) {\n    saveTick(input: $input) {\n      uuid\n      climbUuid\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      difficulty\n      comment\n      climbedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation SaveTick($input: SaveTickInput!) {\n    saveTick(input: $input) {\n      uuid\n      climbUuid\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      difficulty\n      comment\n      climbedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation DeleteTick($uuid: ID!) {\n    deleteTick(uuid: $uuid)\n  }\n',
): (typeof documents)['\n  mutation DeleteTick($uuid: ID!) {\n    deleteTick(uuid: $uuid)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserAscentsFeed($userId: ID!, $input: AscentFeedInput) {\n    userAscentsFeed(userId: $userId, input: $input) {\n      items {\n        uuid\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        boardId\n        boardDisplayName\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        difficultyName\n        consensusDifficulty\n        consensusDifficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        qualityAverage\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        climbedAt\n        frames\n        hasBetaVideo\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n',
): (typeof documents)['\n  query GetUserAscentsFeed($userId: ID!, $input: AscentFeedInput) {\n    userAscentsFeed(userId: $userId, input: $input) {\n      items {\n        uuid\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        boardId\n        boardDisplayName\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        status\n        attemptCount\n        quality\n        effectiveQuality\n        difficulty\n        difficultyName\n        consensusDifficulty\n        consensusDifficultyName\n        boardseshDifficulty\n        boardseshConfidence\n        qualityAverage\n        isBenchmark\n        isNoMatch\n        characteristics\n        comment\n        climbedAt\n        frames\n        hasBetaVideo\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserLoggedSetters($userId: ID!, $input: UserLoggedSettersInput) {\n    userLoggedSetters(userId: $userId, input: $input) {\n      setterUsername\n      tickCount\n    }\n  }\n',
): (typeof documents)['\n  query GetUserLoggedSetters($userId: ID!, $input: UserLoggedSettersInput) {\n    userLoggedSetters(userId: $userId, input: $input) {\n      setterUsername\n      tickCount\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserAscentCaptionMatches($userId: ID!, $caption: String!) {\n    userAscentCaptionMatches(userId: $userId, caption: $caption) {\n      uuid\n      climbUuid\n      climbName\n      setterUsername\n      boardType\n      boardId\n      boardDisplayName\n      layoutId\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      effectiveQuality\n      difficulty\n      difficultyName\n      consensusDifficulty\n      consensusDifficultyName\n      boardseshDifficulty\n      boardseshConfidence\n      qualityAverage\n      isBenchmark\n      isNoMatch\n      characteristics\n      comment\n      climbedAt\n      frames\n      hasBetaVideo\n    }\n  }\n',
): (typeof documents)['\n  query GetUserAscentCaptionMatches($userId: ID!, $caption: String!) {\n    userAscentCaptionMatches(userId: $userId, caption: $caption) {\n      uuid\n      climbUuid\n      climbName\n      setterUsername\n      boardType\n      boardId\n      boardDisplayName\n      layoutId\n      angle\n      isMirror\n      status\n      attemptCount\n      quality\n      effectiveQuality\n      difficulty\n      difficultyName\n      consensusDifficulty\n      consensusDifficultyName\n      boardseshDifficulty\n      boardseshConfidence\n      qualityAverage\n      isBenchmark\n      isNoMatch\n      characteristics\n      comment\n      climbedAt\n      frames\n      hasBetaVideo\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserGroupedAscentsFeed($userId: ID!, $input: AscentFeedInput) {\n    userGroupedAscentsFeed(userId: $userId, input: $input) {\n      nextGroupPage {\n        offset\n        groupItemOffset\n      }\n      groups {\n        key\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        frames\n        difficultyName\n        isBenchmark\n        isNoMatch\n        characteristics\n        date\n        flashCount\n        sendCount\n        attemptCount\n        bestQuality\n        latestComment\n        items {\n          uuid\n          climbUuid\n          climbName\n          setterUsername\n          boardType\n          boardId\n          boardDisplayName\n          layoutId\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          angle\n          isMirror\n          status\n          attemptCount\n          quality\n          effectiveQuality\n          difficulty\n          difficultyName\n          consensusDifficulty\n          consensusDifficultyName\n          boardseshDifficulty\n          boardseshConfidence\n          qualityAverage\n          isBenchmark\n          isNoMatch\n          characteristics\n          comment\n          climbedAt\n          frames\n          hasBetaVideo\n        }\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n',
): (typeof documents)['\n  query GetUserGroupedAscentsFeed($userId: ID!, $input: AscentFeedInput) {\n    userGroupedAscentsFeed(userId: $userId, input: $input) {\n      nextGroupPage {\n        offset\n        groupItemOffset\n      }\n      groups {\n        key\n        climbUuid\n        climbName\n        setterUsername\n        boardType\n        layoutId\n        renderBoard {\n          layoutId\n          sizeId\n          setIds\n        }\n        angle\n        isMirror\n        frames\n        difficultyName\n        isBenchmark\n        isNoMatch\n        characteristics\n        date\n        flashCount\n        sendCount\n        attemptCount\n        bestQuality\n        latestComment\n        items {\n          uuid\n          climbUuid\n          climbName\n          setterUsername\n          boardType\n          boardId\n          boardDisplayName\n          layoutId\n          renderBoard {\n            layoutId\n            sizeId\n            setIds\n          }\n          angle\n          isMirror\n          status\n          attemptCount\n          quality\n          effectiveQuality\n          difficulty\n          difficultyName\n          consensusDifficulty\n          consensusDifficultyName\n          boardseshDifficulty\n          boardseshConfidence\n          qualityAverage\n          isBenchmark\n          isNoMatch\n          characteristics\n          comment\n          climbedAt\n          frames\n          hasBetaVideo\n        }\n      }\n      totalCount\n      hasMore\n      requiresSignIn\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserProfileStats($userId: ID!) {\n    userProfileStats(userId: $userId) {\n      totalDistinctClimbs\n      layoutStats {\n        layoutKey\n        boardType\n        layoutId\n        distinctClimbCount\n        gradeCounts {\n          grade\n          count\n        }\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetUserProfileStats($userId: ID!) {\n    userProfileStats(userId: $userId) {\n      totalDistinctClimbs\n      layoutStats {\n        layoutKey\n        boardType\n        layoutId\n        distinctClimbCount\n        gradeCounts {\n          grade\n          count\n        }\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserClimbPercentile($userId: ID!) {\n    userClimbPercentile(userId: $userId) {\n      totalDistinctClimbs\n      percentile\n      totalActiveUsers\n    }\n  }\n',
): (typeof documents)['\n  query GetUserClimbPercentile($userId: ID!) {\n    userClimbPercentile(userId: $userId) {\n      totalDistinctClimbs\n      percentile\n      totalActiveUsers\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UpdateTick($uuid: ID!, $input: UpdateTickInput!) {\n    updateTick(uuid: $uuid, input: $input) {\n      uuid\n      boardId\n      boardDisplayName\n      status\n      attemptCount\n      quality\n      difficulty\n      isBenchmark\n      comment\n      climbedAt\n      angle\n      updatedAt\n    }\n  }\n',
): (typeof documents)['\n  mutation UpdateTick($uuid: ID!, $input: UpdateTickInput!) {\n    updateTick(uuid: $uuid, input: $input) {\n      uuid\n      boardId\n      boardDisplayName\n      status\n      attemptCount\n      quality\n      difficulty\n      isBenchmark\n      comment\n      climbedAt\n      angle\n      updatedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query TickBoardOptions($tickUuid: ID!, $limit: Int, $offset: Int) {\n    tickBoardOptions(tickUuid: $tickUuid, limit: $limit, offset: $offset) {\n      currentBoard {\n        uuid\n        name\n        boardType\n        layoutId\n        sizeId\n        setIds\n      }\n      boards {\n        uuid\n        name\n        boardType\n        layoutId\n        sizeId\n        setIds\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query TickBoardOptions($tickUuid: ID!, $limit: Int, $offset: Int) {\n    tickBoardOptions(tickUuid: $tickUuid, limit: $limit, offset: $offset) {\n      currentBoard {\n        uuid\n        name\n        boardType\n        layoutId\n        sizeId\n        setIds\n      }\n      boards {\n        uuid\n        name\n        boardType\n        layoutId\n        sizeId\n        setIds\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query BlockedUsers {\n    blockedUsers {\n      id\n      displayName\n      avatarUrl\n      blockedAt\n    }\n  }\n',
): (typeof documents)['\n  query BlockedUsers {\n    blockedUsers {\n      id\n      displayName\n      avatarUrl\n      blockedAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation BlockUser($userId: ID!) {\n    blockUser(userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation BlockUser($userId: ID!) {\n    blockUser(userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation UnblockUser($userId: ID!) {\n    unblockUser(userId: $userId)\n  }\n',
): (typeof documents)['\n  mutation UnblockUser($userId: ID!) {\n    unblockUser(userId: $userId)\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  fragment UserDataExportStatusFields on UserDataExportStatus {\n    boardType\n    period\n    status\n    refreshAt\n    requestedAt\n    completedAt\n    retryAt\n    error\n    errorCode\n    files {\n      format\n      filename\n      fileSize\n      exportedAt\n      expiresAt\n    }\n  }\n',
): (typeof documents)['\n  fragment UserDataExportStatusFields on UserDataExportStatus {\n    boardType\n    period\n    status\n    refreshAt\n    requestedAt\n    completedAt\n    retryAt\n    error\n    errorCode\n    files {\n      format\n      filename\n      fileSize\n      exportedAt\n      expiresAt\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserDataExport($boardType: String!, $period: String) {\n    userDataExport(boardType: $boardType, period: $period) {\n      ...UserDataExportStatusFields\n    }\n  }\n  \n',
): (typeof documents)['\n  query GetUserDataExport($boardType: String!, $period: String) {\n    userDataExport(boardType: $boardType, period: $period) {\n      ...UserDataExportStatusFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  mutation RequestUserDataExport($boardType: String!) {\n    requestUserDataExport(boardType: $boardType) {\n      ...UserDataExportStatusFields\n    }\n  }\n  \n',
): (typeof documents)['\n  mutation RequestUserDataExport($boardType: String!) {\n    requestUserDataExport(boardType: $boardType) {\n      ...UserDataExportStatusFields\n    }\n  }\n  \n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetUserDataExportDownload($boardType: String!, $period: String!, $format: UserDataExportFormat!) {\n    userDataExportDownload(boardType: $boardType, period: $period, format: $format) {\n      url\n      expiresAt\n      filename\n    }\n  }\n',
): (typeof documents)['\n  query GetUserDataExportDownload($boardType: String!, $period: String!, $format: UserDataExportFormat!) {\n    userDataExportDownload(boardType: $boardType, period: $period, format: $format) {\n      url\n      expiresAt\n      filename\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetWeekOnBoard($input: WeekOnBoardInput!) {\n    weekOnBoard(input: $input) {\n      level {\n        boardType\n        layoutId\n        minGrade\n        maxGrade\n        source\n        bestGrade\n      }\n      trending {\n        ...WeekOnBoardListFields\n      }\n      new {\n        ...WeekOnBoardListFields\n      }\n    }\n  }\n  fragment WeekOnBoardListFields on WeekOnBoardList {\n    step\n    grades {\n      minGrade\n      maxGrade\n    }\n    totalCount\n    climbs {\n      reason {\n        climbUuid\n        isNew\n        countKind\n        count\n        usualCount\n        sends\n        firstAscentAt\n        topAngle\n        grade\n        gradeSource\n        tag\n        isSetterFollowed\n        followedClimberCount\n        followedClimbers {\n          id\n          displayName\n          avatarUrl\n        }\n      }\n      climb {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n    }\n  }\n',
): (typeof documents)['\n  query GetWeekOnBoard($input: WeekOnBoardInput!) {\n    weekOnBoard(input: $input) {\n      level {\n        boardType\n        layoutId\n        minGrade\n        maxGrade\n        source\n        bestGrade\n      }\n      trending {\n        ...WeekOnBoardListFields\n      }\n      new {\n        ...WeekOnBoardListFields\n      }\n    }\n  }\n  fragment WeekOnBoardListFields on WeekOnBoardList {\n    step\n    grades {\n      minGrade\n      maxGrade\n    }\n    totalCount\n    climbs {\n      reason {\n        climbUuid\n        isNew\n        countKind\n        count\n        usualCount\n        sends\n        firstAscentAt\n        topAngle\n        grade\n        gradeSource\n        tag\n        isSetterFollowed\n        followedClimberCount\n        followedClimbers {\n          id\n          displayName\n          avatarUrl\n        }\n      }\n      climb {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n    }\n  }\n'];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: '\n  query GetWeekOnBoardPlaylist($input: GetSmartPlaylistInput!) {\n    smartPlaylist(input: $input) {\n      meta {\n        type\n        userId\n        userName\n        userAvatar\n        climbCount\n      }\n      step\n      reasons {\n        climbUuid\n        isNew\n        countKind\n        count\n        usualCount\n        sends\n        firstAscentAt\n        topAngle\n        grade\n        gradeSource\n        tag\n        isSetterFollowed\n        followedClimberCount\n        followedClimbers {\n          id\n          displayName\n          avatarUrl\n        }\n      }\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n',
): (typeof documents)['\n  query GetWeekOnBoardPlaylist($input: GetSmartPlaylistInput!) {\n    smartPlaylist(input: $input) {\n      meta {\n        type\n        userId\n        userName\n        userAvatar\n        climbCount\n      }\n      step\n      reasons {\n        climbUuid\n        isNew\n        countKind\n        count\n        usualCount\n        sends\n        firstAscentAt\n        topAngle\n        grade\n        gradeSource\n        tag\n        isSetterFollowed\n        followedClimberCount\n        followedClimbers {\n          id\n          displayName\n          avatarUrl\n        }\n      }\n      climbs {\n        uuid\n        layoutId\n        boardType\n        setter_username\n        name\n        description\n        frames\n        framesCount\n        framesPace\n        controllerRouteUuid\n        angle\n        statsAngle\n        ascensionist_count\n        difficulty\n        quality_average\n        stars\n        difficulty_error\n        benchmark_difficulty\n        boardseshDifficulty\n        boardseshConfidence\n        compatibleSizeIds\n        characteristics\n        is_no_match\n      }\n      totalCount\n      hasMore\n    }\n  }\n'];

export function graphql(source: string) {
  return (documents as any)[source] ?? {};
}

export type DocumentType<TDocumentNode extends DocumentNode<any, any>> =
  TDocumentNode extends DocumentNode<infer TType, any> ? TType : never;
