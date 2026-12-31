import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { ClimbListThumbnail } from '../../ClimbListThumbnail';
import { QUICK_TILE_HEIGHT } from '../../QuickTile';
import { HomeQuickTilesView } from './HomeQuickTilesView';
import { useHomeQuickTiles } from './use-home-quick-tiles';

/** Module-level so `ClimbListThumbnail`'s memo can bail. */
const ART_SIZE = { width: QUICK_TILE_HEIGHT, height: QUICK_TILE_HEIGHT };

/** Jump back in's quick tiles: top project, Climb later, At your level, Your videos. */
export const HomeQuickTiles = memo(function HomeQuickTiles({ projectsShow }: { projectsShow: boolean }) {
  const { top, frames, boardConfig, ...tiles } = useHomeQuickTiles({ projectsShow });
  const { systemColors } = useTheme();
  const climbUuid = top?.latest.climbUuid;
  const projectArt = useMemo(
    () =>
      climbUuid && frames && boardConfig ? (
        <ClimbListThumbnail
          climbUuid={climbUuid}
          frames={frames}
          boardName={boardConfig.boardName}
          layoutId={boardConfig.layoutId}
          sizeId={boardConfig.sizeId}
          setIds={boardConfig.setIds.join(',')}
          size={ART_SIZE}
          cornerRadius={0}
        />
      ) : (
        <View style={[styles.placeholder, { backgroundColor: systemColors.tertiaryFill }]} />
      ),
    [climbUuid, frames, boardConfig, systemColors.tertiaryFill],
  );
  return <HomeQuickTilesView {...tiles} projectArt={projectArt} />;
});

const styles = StyleSheet.create({
  placeholder: ART_SIZE,
});
