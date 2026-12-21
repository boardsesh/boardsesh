import { expect, it } from 'vitest';
import { Kind, parse, visit } from 'graphql';
import { SEARCH_CLIMBS } from '../operations/climb-search';
import { GET_SMART_PLAYLIST, GET_PLAYLIST_CLIMBS } from '../operations/playlists';

it.each([
  ['SearchClimbs', SEARCH_CLIMBS],
  ['GetSmartPlaylist', GET_SMART_PLAYLIST],
  ['GetPlaylistClimbs', GET_PLAYLIST_CLIMBS],
])('%s selects the filtered grade and the angle the send count belongs to', (_operation, document) => {
  const fields: string[] = [];
  visit(parse(document), {
    Field(field) {
      if (field.name.value === 'climbs') {
        for (const selection of field.selectionSet?.selections ?? []) {
          if (selection.kind === Kind.FIELD) {
            fields.push(selection.name.value);
          }
        }
      }
    },
  });
  expect(fields).toEqual(expect.arrayContaining(['myDifficulty', 'statsAngle', 'ascensionist_count', 'difficulty']));
});
